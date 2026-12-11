"""Local RTX GPU speech accelerator: Kokoro-82M FP16 + F5-TTS v1 Base (Mandarin) + Qwen3-TTS clone."""
import gc
import io
import json
import os
import re
import sys
import threading
import types
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

from gpu_engines import (
    COSY3_DIR,
    COSY_REPO,
    FISH_DIR,
    FISH_REPO,
    QWEN17B_DIR,
    CosyVoice3Engine,
    FishS1MiniEngine,
    HeavyGpuManager,
    Qwen3CustomVoiceEngine,
    wsola_time_stretch,
)

HOST = os.getenv("VOICE_CLONE_HOST", "127.0.0.1")
PORT = int(os.getenv("VOICE_CLONE_PORT", "18766"))
HERE = Path(__file__).resolve().parent
WORKSPACE_ROOT = HERE.parents[1]
VOICE_REF_DIR = Path(os.getenv("VOICE_REF_DIR", str(WORKSPACE_ROOT / "data" / "voice_ref")))
KOKORO_DIR = Path(os.getenv("KOKORO_MODEL_DIR", str(WORKSPACE_ROOT / "data" / "kokoro")))
F5_MODEL_DIR = Path(
    os.getenv("F5_TTS_MODEL_DIR", str(WORKSPACE_ROOT / "data" / "voice_clone" / "models" / "F5-TTS"))
)
MODEL_DIR = Path(
    os.getenv(
        "QWEN3_TTS_MODEL_DIR",
        str(WORKSPACE_ROOT / "data" / "voice_clone" / "models" / "Qwen3-TTS-12Hz-0.6B-Base"),
    )
)
AUDIO_EXTS = (".wav", ".flac", ".mp3", ".m4a", ".ogg")
_GPU_LOCK = threading.Lock()
_HEAVY_GPU = HeavyGpuManager(_GPU_LOCK)
_KOKORO_GPU_LOCK = threading.Lock()
_WARM_STATE_LOCK = threading.Lock()
_WARMING_ENGINE = ""
_WARM_INFLIGHT: set[str] = set()
LAST_ENGINE_FILE = WORKSPACE_ROOT / "data" / "voice_clone" / ".last_gpu_engine"
VALID_HEAVY_ENGINES = ("qwen17b", "cosy3", "fish", "clone")
_CUDA_DLLS_LOADED = False


def _load_last_engine() -> str:
    try:
        if LAST_ENGINE_FILE.is_file():
            val = LAST_ENGINE_FILE.read_text(encoding="utf-8").strip().lower()
            if val in VALID_HEAVY_ENGINES or val == "f5":
                return val
    except Exception:
        pass
    return ""


def _save_last_engine(name: str) -> None:
    clean = (name or "").strip().lower()
    if clean not in VALID_HEAVY_ENGINES and clean != "f5":
        return
    try:
        LAST_ENGINE_FILE.parent.mkdir(parents=True, exist_ok=True)
        LAST_ENGINE_FILE.write_text(clean, encoding="utf-8")
    except Exception:
        pass


def _get_warming_engine() -> str:
    with _WARM_STATE_LOCK:
        return _WARMING_ENGINE


def _set_warming_engine(name: str) -> None:
    global _WARMING_ENGINE
    with _WARM_STATE_LOCK:
        _WARMING_ENGINE = name


def _voice_to_engine_tag(voice_id: str) -> str:
    v = (voice_id or "").strip().lower()
    if not v:
        return ""
    if v.startswith("qwen17b:"):
        return "qwen17b"
    if v.startswith("cosy3:"):
        return "cosy3"
    if v.startswith("fish:"):
        return "fish"
    if v.startswith("clone:"):
        return "clone"
    if v.startswith("f5:"):
        return "f5"
    if v in ("melo_zh", "openjtalk"):
        return ""
    return "kokoro"


def _resolve_warm_targets(voice: str = "", zh_voice: str = "", ja_voice: str = "", engine_name: str = "") -> list[str]:
    """Resolve non-conflicting GPU warm targets: at most one heavy engine + optional coexisting f5/kokoro."""
    explicit = (engine_name or "").strip().lower()
    if explicit in (*VALID_HEAVY_ENGINES, "f5", "kokoro"):
        return [explicit]
    raw_tags = [
        _voice_to_engine_tag(zh_voice),
        _voice_to_engine_tag(ja_voice),
        _voice_to_engine_tag(voice),
    ]
    heavy = next((t for t in raw_tags if t in VALID_HEAVY_ENGINES), "")
    targets: list[str] = []
    if heavy:
        targets.append(heavy)
    if "f5" in raw_tags and "f5" not in targets:
        targets.append("f5")
    if "kokoro" in raw_tags and "kokoro" not in targets:
        targets.append("kokoro")
    return targets
_ZH_PUNCT_FOR_KOKORO = str.maketrans({
    "，": ", ",
    "。": ". ",
    "！": "! ",
    "？": "? ",
    "、": ", ",
    "；": "; ",
    "：": ": ",
    "（": " ",
    "）": " ",
    "「": " ",
    "」": " ",
    "『": " ",
    "』": " ",
    "【": " ",
    "】": " ",
})


def _preload_cuda_dlls():
    """Expose PyTorch's bundled CUDA 12 + cuDNN 9 DLLs so onnxruntime-gpu uses CUDAExecutionProvider cleanly."""
    global _CUDA_DLLS_LOADED
    if _CUDA_DLLS_LOADED:
        return
    try:
        import torch
        torch_lib = Path(torch.__file__).resolve().parent / "lib"
        if torch_lib.is_dir():
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(str(torch_lib))
            os.environ["PATH"] = str(torch_lib) + os.pathsep + os.environ.get("PATH", "")
    except Exception:
        pass
    _CUDA_DLLS_LOADED = True


def _trim_edges(arr: np.ndarray, sample_rate: int, lead_ms: int = 30, trail_ms: int = 40) -> np.ndarray:
    """Trim excess leading/trailing silence while preserving soft Japanese/Chinese initial consonants."""
    if arr.size < int(sample_rate * 0.75):
        return arr
    peak = float(np.max(np.abs(arr)))
    if peak < 1e-4:
        return arr
    thresh = max(0.004, peak * 0.01)
    active = np.flatnonzero(np.abs(arr) > thresh)
    if active.size == 0:
        return arr
    lead_pad = int(sample_rate * lead_ms / 1000)
    trail_pad = int(sample_rate * trail_ms / 1000)
    start = max(0, int(active[0]) - lead_pad)
    end = min(arr.size, int(active[-1]) + 1 + trail_pad)
    return arr[start:end]


def _pcm16_wav(samples: np.ndarray, sample_rate: int) -> bytes:
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=-1)
    arr = _trim_edges(arr, int(sample_rate))
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if peak > 0.99:
        arr = arr * (0.98 / peak)
    pcm = np.clip(arr * 32767.0, -32768, 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setparams((1, 2, int(sample_rate), 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())
    return buf.getvalue()


def _discover_profiles() -> dict[str, dict]:
    """Scan VOICE_REF_DIR for cloned voice manifests (*.json) or raw audio files."""
    profiles: dict[str, dict] = {}
    if not VOICE_REF_DIR.is_dir():
        return profiles

    claimed_audio: set[Path] = set()
    for meta_path in sorted(VOICE_REF_DIR.glob("*.json")):
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(meta, dict):
            continue
        audio_rel = str(meta.get("audio") or "").strip()
        if not audio_rel:
            continue
        audio_path = (VOICE_REF_DIR / audio_rel).resolve()
        if not audio_path.is_file():
            continue
        claimed_audio.add(audio_path)
        pid = re.sub(r"[^a-zA-Z0-9_-]+", "_", meta_path.stem).strip("_") or "voice"
        full_id = f"clone:{pid}"
        profiles[full_id] = {
            "id": full_id,
            "name": str(meta.get("name") or pid),
            "audio_path": audio_path,
            "ref_text": str(meta.get("ref_text") or "").strip(),
            "x_vector_only": bool(meta.get("x_vector_only", not bool(meta.get("ref_text")))),
            "gender": str(meta.get("gender") or "male"),
            "mtime": max(meta_path.stat().st_mtime, audio_path.stat().st_mtime),
        }

    for file_path in sorted(VOICE_REF_DIR.iterdir()):
        if not file_path.is_file() or file_path.suffix.lower() not in AUDIO_EXTS:
            continue
        if file_path.resolve() in claimed_audio:
            continue
        pid = re.sub(r"[^a-zA-Z0-9_-]+", "_", file_path.stem).strip("_") or "voice"
        full_id = f"clone:{pid}"
        if full_id in profiles:
            continue
        txt_path = file_path.with_suffix(".txt")
        ref_text = txt_path.read_text(encoding="utf-8").strip() if txt_path.is_file() else ""
        profiles[full_id] = {
            "id": full_id,
            "name": f"克隆音色 · {file_path.stem}",
            "audio_path": file_path.resolve(),
            "ref_text": ref_text,
            "x_vector_only": not bool(ref_text),
            "gender": "male",
            "mtime": file_path.stat().st_mtime,
        }

    return profiles


def _discover_f5_profiles() -> dict[str, dict]:
    """Discover curated standard-Mandarin F5-TTS voices plus pure-Mandarin user reference clips."""
    profiles: dict[str, dict] = {}
    prompts_dir = F5_MODEL_DIR / "prompts"
    if prompts_dir.is_dir():
        for meta_path in sorted(prompts_dir.glob("*.json")):
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(meta, dict):
                continue
            audio_rel = str(meta.get("audio") or "").strip()
            ref_text = str(meta.get("ref_text") or "").strip()
            if not audio_rel or not ref_text:
                continue
            audio_path = (prompts_dir / audio_rel).resolve()
            if not audio_path.is_file():
                continue
            pid = re.sub(r"[^a-zA-Z0-9_-]+", "_", meta_path.stem).strip("_") or "zh"
            full_id = f"f5:{pid}"
            profiles[full_id] = {
                "id": full_id,
                "name": str(meta.get("name") or pid),
                "audio_path": audio_path,
                "ref_text": ref_text,
                "gender": str(meta.get("gender") or "female"),
                "speed_scale": float(meta.get("speed_scale") or (1.12 if pid == "zh_female" else 1.08)),
                "mtime": max(meta_path.stat().st_mtime, audio_path.stat().st_mtime),
            }
    # Also offer pure-Mandarin user reference clips (no Japanese kana in ref_text) via ultra-fast F5-TTS.
    for clone_id, prof in _discover_profiles().items():
        ref_text = prof.get("ref_text") or ""
        if not ref_text or re.search(r"[\u3040-\u30ff]", ref_text):
            continue
        pid = clone_id.split(":", 1)[1]
        full_id = f"f5:{pid}"
        if full_id in profiles:
            continue
        profiles[full_id] = {
            "id": full_id,
            "name": f"{prof['name']} · F5-TTS 极速中文",
            "audio_path": prof["audio_path"],
            "ref_text": ref_text,
            "gender": prof["gender"],
            "speed_scale": 1.0,
            "mtime": prof["mtime"],
        }
    return profiles


def _load_audio_array(audio_path: Path) -> tuple[np.ndarray, int]:
    """Read WAV/FLAC via soundfile, or decode M4A/MP3/OGG via PyAV."""
    try:
        import soundfile as sf
        data, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
        if data.ndim > 1:
            data = data.mean(axis=1)
        return np.asarray(data, dtype=np.float32), int(sr)
    except Exception:
        import av
        with av.open(str(audio_path)) as container:
            stream = next(s for s in container.streams if s.type == "audio")
            resampler = av.audio.resampler.AudioResampler(format="flt", layout="mono", rate=24000)
            chunks = []
            for frame in container.decode(stream):
                for out_frame in resampler.resample(frame):
                    chunks.append(out_frame.to_ndarray().reshape(-1))
            if not chunks:
                raise ValueError(f"Empty audio file: {audio_path.name}")
            return np.concatenate(chunks).astype(np.float32), 24000


class KokoroGpuEngine:
    """Kokoro-82M FP16 on CUDAExecutionProvider (~250ms per sentence on RTX 5060)."""

    def __init__(self, kokoro_dir: Path):
        self.kokoro_dir = kokoro_dir
        self._kokoro = None
        self._ja_g2p = None
        self._zh_g2p = None
        self.provider = ""
        self.model_name = ""
        self.ready = False

    def _find_model(self) -> tuple[Path | None, Path | None]:
        voices = self.kokoro_dir / "voices-v1.0.bin"
        if not voices.is_file():
            return None, None
        # Prefer FP16/FP32 on CUDA Tensor Cores to avoid INT8 CPU-fallback memcpy overhead.
        for name in ("kokoro-v1.0.fp16.onnx", "kokoro-v1.0.onnx", "kokoro-v1.0.int8.onnx"):
            cand = self.kokoro_dir / name
            if cand.is_file():
                return cand, voices
        return None, None

    def ensure_loaded(self):
        if self._kokoro is not None:
            return self._kokoro
        model_path, voices_path = self._find_model()
        if not model_path or not voices_path:
            return None
        _preload_cuda_dlls()
        import onnxruntime as ort
        from kokoro_onnx import Kokoro

        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        # Cap ORT's CUDA arena so it coexists cleanly with FasterQwen3TTS CUDA Graphs on 8 GB GPUs.
        cuda_opts = {
            "gpu_mem_limit": 768 * 1024 * 1024,
            "arena_extend_strategy": "kSameAsRequested",
            "cudnn_conv_algo_search": "HEURISTIC",
        }
        providers = [("CUDAExecutionProvider", cuda_opts), "CPUExecutionProvider"]
        try:
            sess = ort.InferenceSession(str(model_path), sess_options=opts, providers=providers)
        except Exception:
            sess = ort.InferenceSession(
                str(model_path),
                sess_options=opts,
                providers=["CUDAExecutionProvider", "CPUExecutionProvider"],
            )
        active = sess.get_providers()
        self.provider = active[0] if active else "CPUExecutionProvider"
        self.model_name = model_path.name
        self._kokoro = Kokoro.from_session(sess, str(voices_path))
        self.ready = self.provider == "CUDAExecutionProvider"
        print(f"Kokoro-82M GPU engine loaded: {self.model_name} via {self.provider}", flush=True)
        return self._kokoro

    def _get_g2p(self, language: str):
        if language == "ja":
            if self._ja_g2p is None:
                from misaki import ja as misaki_ja
                g2p_cls = getattr(misaki_ja, "JAG2P", None) or getattr(misaki_ja, "G2P", None)
                self._ja_g2p = g2p_cls() if g2p_cls else None
            return self._ja_g2p
        if self._zh_g2p is None:
            from misaki import zh as misaki_zh
            g2p_cls = getattr(misaki_zh, "ZHG2P", None) or getattr(misaki_zh, "G2P", None)
            self._zh_g2p = g2p_cls() if g2p_cls else None
        return self._zh_g2p

    def synthesize(
        self,
        text: str,
        language: str,
        voice: str = "",
        speed: float = 1.0,
        blend_voice: str = "",
        blend_ratio: float = 0.0,
    ) -> bytes:
        lang = "ja" if (language or "").lower().startswith("ja") else "zh"
        spd = max(0.5, min(2.0, float(speed or 1.0)))
        with _KOKORO_GPU_LOCK:
            kokoro = self.ensure_loaded()
            if kokoro is None:
                raise RuntimeError("Kokoro GPU weights unavailable")
            g2p = self._get_g2p(lang)
            if g2p is None:
                raise RuntimeError(f"Misaki {lang} G2P unavailable")
            out = g2p(text)
            phonemes = out[0] if isinstance(out, tuple) else str(out or "")
            if lang == "zh":
                phonemes = phonemes.translate(_ZH_PUNCT_FOR_KOKORO)
                phonemes = re.sub(r"\s+", " ", phonemes)
            phonemes = phonemes.strip()
            if not phonemes:
                raise ValueError("Empty phonemes after G2P")
            available = set(kokoro.get_voices())
            primary = (voice or "").strip().lower()
            if primary not in available:
                primary = "jf_alpha" if lang == "ja" else "zf_xiaoxiao"
            ratio = max(0.0, min(1.0, float(blend_ratio or 0.0)))
            partner = (blend_voice or "").strip().lower()
            if ratio > 0.0 and partner in available and partner != primary:
                v1 = kokoro.get_voice_style(primary)
                v2 = kokoro.get_voice_style(partner)
                style = ((1.0 - ratio) * v1 + ratio * v2).astype(np.float32)
            else:
                style = primary
            samples, rate = kokoro.create(phonemes, voice=style, speed=spd, is_phonemes=True)
        if samples is None or len(samples) == 0 or int(rate or 0) <= 0:
            raise RuntimeError("Kokoro GPU returned empty audio")
        return _pcm16_wav(samples, int(rate))

    def warm(self):
        with _KOKORO_GPU_LOCK:
            try:
                kokoro = self.ensure_loaded()
                if kokoro is None:
                    return
                ja_g2p = self._get_g2p("ja")
                zh_g2p = self._get_g2p("zh")
                if ja_g2p is not None:
                    ph = ja_g2p("こんにちは")
                    kokoro.create(ph[0] if isinstance(ph, tuple) else str(ph), voice="jf_alpha", speed=1.0, is_phonemes=True)
                if zh_g2p is not None:
                    zh_g2p("你好")
                print(f"Kokoro-82M GPU warm & ready ({self.provider}, {self.model_name})", flush=True)
            except Exception as exc:
                print(f"Kokoro GPU warmup note: {exc}", file=sys.stderr, flush=True)


class F5TtsZhEngine:
    """F5-TTS v1 Base + Vocos-24kHz on CUDA (~0.5-1.1s per sentence, 748 MB VRAM, broadcast Mandarin)."""

    def __init__(self, model_dir: Path):
        self.model_dir = model_dir
        self._model = None
        self._vocoder = None
        self._device = "cpu"
        self._ref_cache: dict[tuple[str, float], tuple[object, str]] = {}
        self.ready = False

    def weights_available(self) -> bool:
        return (
            (self.model_dir / "F5TTS_v1_Base" / "model_1250000.safetensors").is_file()
            and (self.model_dir / "F5TTS_v1_Base" / "vocab.txt").is_file()
            and (self.model_dir / "vocos-mel-24khz" / "pytorch_model.bin").is_file()
        )

    def unload(self):
        self._model = None
        self._vocoder = None
        self._ref_cache.clear()
        self.ready = False

    def ensure_loaded(self):
        if self._model is not None and self._vocoder is not None:
            return self._model, self._vocoder
        if not self.weights_available():
            raise RuntimeError(f"F5-TTS v1 Base weights not found under {self.model_dir}")

        # Avoid importing training-only wandb/datasets via f5_tts.model.__init__ -> trainer.
        if "f5_tts.model.trainer" not in sys.modules:
            stub = types.ModuleType("f5_tts.model.trainer")
            stub.Trainer = None
            sys.modules["f5_tts.model.trainer"] = stub

        import torch
        from importlib.resources import files
        from hydra.utils import get_class
        from omegaconf import OmegaConf
        from f5_tts.infer.utils_infer import load_model, load_vocoder

        self._device = "cuda:0" if torch.cuda.is_available() else "cpu"
        if self._device.startswith("cuda"):
            # F5-TTS (~750 MiB VRAM) coexists cleanly alongside Qwen3-1.7B / CosyVoice 3 / Clone on 8 GB GPUs
            # so F5 (ZH) + Qwen3/Cosy3 (JA) switches with ZERO model swapping. Only evict the heavy slot if
            # free VRAM is genuinely tight (e.g. 4-6 GB GPUs).
            try:
                free_bytes, _ = torch.cuda.mem_get_info()
                if free_bytes < int(1.3 * 1024**3):
                    _HEAVY_GPU.release_current(
                        f"free VRAM {free_bytes / 1024**3:.2f} GiB < 1.3 GiB before loading F5-TTS"
                    )
            except Exception:
                pass
            torch.set_float32_matmul_precision("high")
            torch.backends.cuda.matmul.allow_tf32 = True

        model_cfg = OmegaConf.load(str(files("f5_tts").joinpath("configs/F5TTS_v1_Base.yaml")))
        model_cls = get_class(f"f5_tts.model.{model_cfg.model.backbone}")
        print(f"Loading F5-TTS v1 Base + Vocos on {self._device}...", flush=True)
        self._vocoder = load_vocoder("vocos", True, str(self.model_dir / "vocos-mel-24khz"), self._device)
        self._model = load_model(
            model_cls,
            model_cfg.model.arch,
            str(self.model_dir / "F5TTS_v1_Base" / "model_1250000.safetensors"),
            "vocos",
            str(self.model_dir / "F5TTS_v1_Base" / "vocab.txt"),
            "euler",
            True,
            self._device,
        )
        self.ready = True
        print(f"F5-TTS v1 Base ready on {self._device}", flush=True)
        return self._model, self._vocoder

    def _get_ref(self, profile: dict):
        key = (profile["id"], profile["mtime"])
        cached = self._ref_cache.get(key)
        if cached is not None:
            return cached
        import torch
        import torchaudio

        arr, sr = _load_audio_array(profile["audio_path"])
        audio = torch.from_numpy(arr).unsqueeze(0)
        target_rms = 0.1
        rms = torch.sqrt(torch.mean(torch.square(audio)))
        if float(rms) < target_rms and float(rms) > 1e-6:
            audio = audio * (target_rms / rms)
        if sr != 24000:
            audio = torchaudio.transforms.Resample(sr, 24000)(audio)
        audio = audio.to(self._device)
        ref_text = profile["ref_text"].strip()
        if not ref_text.endswith(("。", "！", "？", ".", "!", "?", " ")):
            ref_text += "。"
        self._ref_cache = {k: v for k, v in self._ref_cache.items() if k[0] != profile["id"]}
        self._ref_cache[key] = (audio, ref_text)
        return audio, ref_text

    def synthesize(self, text: str, voice_id: str = "", speed: float = 1.0, nfe_step: int = 20) -> bytes:
        profiles = _discover_f5_profiles()
        if not profiles:
            raise ValueError("尚未配置 F5-TTS 中文参考音色。")
        profile = profiles.get(voice_id) or profiles.get("f5:zh_female") or next(iter(profiles.values()))
        gen_text = (text or "").strip()
        if not gen_text:
            raise ValueError("中文朗读文本不能为空。")
        if not gen_text.endswith(("。", "！", "？", "，", ".", "!", "?")):
            gen_text += "。"

        import torch

        hop_length = 256
        with _GPU_LOCK, torch.inference_mode():
            model, vocoder = self.ensure_loaded()
            from f5_tts.model.utils import convert_char_to_pinyin
            cond_audio, ref_text = self._get_ref(profile)
            ref_audio_len = cond_audio.shape[-1] // hop_length
            eff_speed = max(0.7, min(1.5, float(speed or 1.0) * float(profile.get("speed_scale") or 1.0)))
            gen_bytes = len(gen_text.encode("utf-8"))
            if gen_bytes < 12:
                # Gently slow ultra-short 1-3 char replies without upstream's extreme 0.3x drag
                eff_speed = max(0.72, eff_speed * 0.82)
            ref_bytes = max(1, len(ref_text.encode("utf-8")))
            est_gen_frames = max(28, int(ref_audio_len / ref_bytes * gen_bytes / eff_speed))
            duration = ref_audio_len + est_gen_frames
            final_text_list = convert_char_to_pinyin([ref_text + gen_text])
            generated, _ = model.sample(
                cond=cond_audio,
                text=final_text_list,
                duration=duration,
                steps=int(nfe_step),
                cfg_strength=2.0,
                sway_sampling_coef=-1.0,
            )
            generated = generated.to(torch.float32)[:, ref_audio_len:, :].permute(0, 2, 1)
            wav = vocoder.decode(generated).squeeze().cpu().numpy()
        if wav is None or wav.size == 0:
            raise RuntimeError("F5-TTS returned empty audio")
        return _pcm16_wav(wav, 24000)

    def warm(self):
        if not self.weights_available() or not _discover_f5_profiles():
            return
        if self.ready and self._model is not None:
            return
        try:
            self.synthesize("好。", voice_id="f5:zh_female", speed=1.0, nfe_step=8)
            print(f"F5-TTS v1 Base warm & ready ({self._device}, {len(_discover_f5_profiles())} voices)", flush=True)
        except Exception as exc:
            print(f"F5-TTS warmup note: {exc}", file=sys.stderr, flush=True)


class Qwen3CloneEngine:
    def __init__(self, model_dir: Path):
        self.model_dir = model_dir
        self._model = None
        self._use_faster = False
        self._warmed = False
        self._device = "cpu"
        self._gpu_name = ""
        self._prompt_cache: dict[tuple[str, float], object] = {}
        self._profile_mtimes: dict[str, float] = {}

    def unload(self):
        self._model = None
        self._use_faster = False
        self._warmed = False
        self._prompt_cache.clear()
        self._profile_mtimes.clear()

    def ensure_loaded(self):
        _HEAVY_GPU.acquire("clone", self)
        if self._model is not None:
            return self._model
        import torch

        if not self.model_dir.is_dir():
            raise RuntimeError(f"Qwen3-TTS model directory not found: {self.model_dir}")

        if torch.cuda.is_available():
            self._device = "cuda:0"
            self._gpu_name = torch.cuda.get_device_name(0)
            dtype = torch.bfloat16
            torch.set_float32_matmul_precision("high")
            torch.backends.cuda.matmul.allow_tf32 = True
        else:
            self._device = "cpu"
            self._gpu_name = "CPU"
            dtype = torch.float32

        # Prefer FasterQwen3TTS (CUDA Graphs -> 5-6x speedup, RTF ~0.38x on RTX 5060)
        if self._device.startswith("cuda"):
            try:
                from faster_qwen3_tts import FasterQwen3TTS
                print(f"Loading FasterQwen3TTS (CUDA Graphs) on {self._device} ({self._gpu_name})...", flush=True)
                self._model = FasterQwen3TTS.from_pretrained(
                    str(self.model_dir),
                    device=self._device,
                    dtype=dtype,
                    max_seq_len=512,
                )
                self._use_faster = True
                print(f"FasterQwen3TTS CUDA Graph engine loaded on {self._device} ({self._gpu_name})", flush=True)
                return self._model
            except Exception as exc:
                print(f"FasterQwen3TTS unavailable, falling back to eager Qwen3TTSModel: {exc}", file=sys.stderr, flush=True)

        from qwen_tts import Qwen3TTSModel
        print(f"Loading Qwen3-TTS-0.6B-Base on {self._device} ({self._gpu_name})...", flush=True)
        load_kwargs = {"device_map": self._device, "dtype": dtype}
        if self._device.startswith("cuda"):
            load_kwargs["attn_implementation"] = "sdpa"
        try:
            self._model = Qwen3TTSModel.from_pretrained(str(self.model_dir), **load_kwargs)
        except Exception:
            load_kwargs.pop("attn_implementation", None)
            self._model = Qwen3TTSModel.from_pretrained(str(self.model_dir), **load_kwargs)
        print(f"Qwen3-TTS voice cloning ready on {self._device} ({self._gpu_name})", flush=True)
        return self._model

    def _get_prompt(self, profile: dict):
        key = (profile["id"], profile["mtime"])
        cached = self._prompt_cache.get(key)
        if cached is not None:
            return cached
        model = self.ensure_loaded()
        audio_arr, sr = _load_audio_array(profile["audio_path"])
        prompt = model.create_voice_clone_prompt(
            ref_audio=(audio_arr, sr),
            ref_text=profile["ref_text"] or None,
            x_vector_only_mode=profile["x_vector_only"],
        )
        self._prompt_cache = {k: v for k, v in self._prompt_cache.items() if k[0] != profile["id"]}
        self._prompt_cache[key] = prompt
        return prompt

    def synthesize(self, text: str, language: str, voice_id: str, speed: float = 1.0) -> bytes:
        profiles = _discover_profiles()
        if not profiles:
            raise ValueError("尚未放入参考录音，请先将参考音频放到 data/voice_ref/。")
        profile = profiles.get(voice_id) or next(iter(profiles.values()))
        lang_lower = (language or "").strip().lower()
        lang_name = "Japanese" if lang_lower.startswith("ja") else "Chinese"
        max_tokens = max(72, min(360, len(text) * 8))
        import torch
        with _GPU_LOCK:
            model = self.ensure_loaded()
            if self._use_faster:
                prev_mtime = self._profile_mtimes.get(profile["id"])
                if prev_mtime is not None and prev_mtime != profile["mtime"]:
                    getattr(model, "_voice_prompt_cache", {}).clear()
                self._profile_mtimes[profile["id"]] = profile["mtime"]
                # Keep append_silence=True on the ICL reference audio so the final Mandarin
                # phoneme never bleeds into Japanese synthesis or suppresses EOS; _trim_edges()
                # strips any excess leading/trailing silence from the synthesized waveform.
                wavs, sr = model.generate_voice_clone(
                    text=text,
                    language=lang_name,
                    ref_audio=str(profile["audio_path"]),
                    ref_text=profile["ref_text"] or "",
                    xvec_only=profile["x_vector_only"],
                    max_new_tokens=max_tokens,
                    append_silence=True,
                )
            else:
                with torch.inference_mode():
                    prompt = self._get_prompt(profile)
                    wavs, sr = model.generate_voice_clone(
                        text=text,
                        language=lang_name,
                        voice_clone_prompt=prompt,
                        max_new_tokens=max_tokens,
                    )
        if not wavs or len(wavs[0]) == 0:
            raise RuntimeError("Qwen3-TTS returned empty audio")
        wav = wsola_time_stretch(np.asarray(wavs[0], dtype=np.float32), int(sr), speed)
        return _pcm16_wav(wav, int(sr))

    def warm(self):
        if not self.model_dir.is_dir() or not _discover_profiles():
            return
        with _GPU_LOCK:
            try:
                model = self.ensure_loaded()
                profiles = _discover_profiles()
                if profiles:
                    first = profiles.get("clone:friend_zh") or next(iter(profiles.values()))
                    if self._warmed and self._model is not None:
                        return
                    if self._use_faster:
                        model.generate_voice_clone(
                            text="好。",
                            language="Chinese",
                            ref_audio=str(first["audio_path"]),
                            ref_text=first["ref_text"] or "",
                            xvec_only=first["x_vector_only"],
                            max_new_tokens=16,
                            append_silence=True,
                        )
                        self._profile_mtimes[first["id"]] = first["mtime"]
                        self._warmed = True
                        print(f"FasterQwen3TTS CUDA graphs captured & warmed: {first['id']} ({first['name']})", flush=True)
                    else:
                        self._get_prompt(first)
                        self._warmed = True
                        print(f"Pre-encoded voice clone prompt: {first['id']} ({first['name']})", flush=True)
            except Exception as exc:
                print(f"Voice clone warmup note: {exc}", file=sys.stderr, flush=True)


class CloneHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(120)

    def reply(self, status: int, payload, content_type: str = "application/json"):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _catalog_payload(self):
        profiles = _discover_profiles()
        f5_profiles = _discover_f5_profiles() if self.server.f5.weights_available() else {}
        q17_zh, q17_ja = self.server.qwen17b.list_voices()
        cv3_zh, cv3_ja = self.server.cosy3.list_voices()
        fish_zh, fish_ja = self.server.fish.list_voices()
        gpu_name = (
            self.server.qwen17b._gpu_name
            or self.server.engine._gpu_name
            or self.server.kokoro.provider
        )
        return {
            "ready": True,
            "service": "openmaic-voice-clone",
            "device": "cuda:0" if (self.server.kokoro.ready or _HEAVY_GPU.active_name) else "cpu",
            "gpu": gpu_name,
            "activeHeavyEngine": _HEAVY_GPU.active_name,
            "warmingEngine": _get_warming_engine(),
            "fasterCudaGraph": self.server.qwen17b._use_faster or self.server.engine._use_faster,
            "qwen17bReady": self.server.qwen17b.weights_available(),
            "qwen17bWarmed": self.server.qwen17b._warmed,
            "cosy3Ready": self.server.cosy3.weights_available(),
            "cosy3Warmed": self.server.cosy3._warmed,
            "fishReady": self.server.fish.weights_available(),
            "fishWarmed": self.server.fish._warmed,
            "cloneWarmed": self.server.engine._warmed,
            "f5Ready": self.server.f5.ready or self.server.f5.weights_available(),
            "f5Warmed": self.server.f5.ready,
            "kokoroGpu": self.server.kokoro.ready,
            "kokoroProvider": self.server.kokoro.provider,
            "kokoroModel": self.server.kokoro.model_name,
            "qwen17bZhVoices": q17_zh,
            "qwen17bJaVoices": q17_ja,
            "cosy3ZhVoices": cv3_zh,
            "cosy3JaVoices": cv3_ja,
            "fishZhVoices": fish_zh,
            "fishJaVoices": fish_ja,
            "f5Voices": [
                {
                    "id": p["id"],
                    "name": p["name"],
                    "engine": "f5-tts",
                    "gender": p["gender"],
                    "blendable": False,
                }
                for p in f5_profiles.values()
            ],
            "voices": [
                {
                    "id": p["id"],
                    "name": p["name"],
                    "engine": "qwen3-clone",
                    "gender": p["gender"],
                    "blendable": False,
                    "hasRefText": bool(p["ref_text"]),
                }
                for p in profiles.values()
            ],
        }

    def do_GET(self):
        if self.path in ("/health", "/v1/voices"):
            self.reply(200, self._catalog_payload())
        else:
            self.reply(404, {"error": "Unknown path"})

    def _is_target_warmed(self, target: str) -> bool:
        if target == "qwen17b":
            return bool(self.server.qwen17b._warmed and self.server.qwen17b._model is not None)
        if target == "cosy3":
            return bool(self.server.cosy3._warmed and self.server.cosy3._cv is not None)
        if target == "fish":
            return bool(self.server.fish._warmed and self.server.fish._llama is not None)
        if target == "clone":
            return bool(self.server.engine._warmed and self.server.engine._model is not None)
        if target == "f5":
            return bool(self.server.f5.ready and self.server.f5._model is not None)
        if target == "kokoro":
            return bool(self.server.kokoro.ready)
        return True

    def _run_warm_target(self, target: str, voice_hint: str = "") -> None:
        if target == "kokoro":
            self.server.kokoro.warm()
            return
        with _WARM_STATE_LOCK:
            if target in _WARM_INFLIGHT:
                return
            _WARM_INFLIGHT.add(target)
        _set_warming_engine(target)
        try:
            if target == "qwen17b":
                self.server.qwen17b.warm()
            elif target == "cosy3":
                vid = voice_hint if voice_hint.lower().startswith("cosy3:") else "cosy3:zh_female"
                self.server.cosy3.warm(vid)
            elif target == "fish":
                vid = voice_hint if voice_hint.lower().startswith("fish:") else "fish:zh_female"
                self.server.fish.warm(vid)
            elif target == "clone":
                self.server.engine.warm()
            elif target == "f5":
                self.server.f5.warm()
        finally:
            global _WARMING_ENGINE
            with _WARM_STATE_LOCK:
                _WARM_INFLIGHT.discard(target)
                if _WARMING_ENGINE == target:
                    _WARMING_ENGINE = ""

    def do_POST(self):
        if self.path == "/v1/warm":
            try:
                size = int(self.headers.get("Content-Length", "0"))
                payload = {}
                if 0 < size <= 8192:
                    raw = json.loads(self.rfile.read(size).decode("utf-8"))
                    if isinstance(raw, dict):
                        payload = raw
                voice_id = str(payload.get("voice") or "").strip()
                zh_voice = str(payload.get("zhVoice") or "").strip()
                ja_voice = str(payload.get("jaVoice") or "").strip()
                engine_name = str(payload.get("engine") or "").strip()
                targets = _resolve_warm_targets(
                    voice=voice_id,
                    zh_voice=zh_voice,
                    ja_voice=ja_voice,
                    engine_name=engine_name,
                )
                pending = [t for t in targets if not self._is_target_warmed(t)]
                if not pending:
                    return self.reply(
                        200,
                        {
                            "ok": True,
                            "status": "already_warm",
                            "targets": targets,
                            "activeHeavyEngine": _HEAVY_GPU.active_name,
                            "warmingEngine": _get_warming_engine(),
                        },
                    )
                hint = zh_voice or ja_voice or voice_id
                def _bg_warm():
                    for tgt in pending:
                        self._run_warm_target(tgt, hint)
                threading.Thread(target=_bg_warm, daemon=True).start()
                return self.reply(
                    202,
                    {
                        "ok": True,
                        "status": "warming",
                        "targets": pending,
                        "activeHeavyEngine": _HEAVY_GPU.active_name,
                        "warmingEngine": pending[0] if pending else _get_warming_engine(),
                    },
                )
            except Exception as exc:
                return self.reply(400, {"ok": False, "error": str(exc)})
        if self.path not in (
            "/v1/clone",
            "/v1/kokoro",
            "/v1/f5",
            "/v1/qwen17b",
            "/v1/cosy3",
            "/v1/fish",
            "/v1/audio/speech",
        ):
            return self.reply(404, {"error": "Unknown path"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536:
                return self.reply(413, {"error": "Payload too large"})
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("Invalid JSON body")
            text = str(payload.get("text") or payload.get("input") or "").strip()
            if not 0 < len(text) <= 1000:
                raise ValueError("文本长度需在 1 至 1000 字之间。")
            voice_id = str(payload.get("voice") or "").strip()
            language = str(payload.get("language") or "").strip().lower()
            if not language:
                language = "ja" if re.search(r"[\u3040-\u30ff]", text) else "zh"
            speed = float(payload.get("speed") or 1.0)
            tone = str(payload.get("tone") or "calm").strip().lower()
            if self.path == "/v1/kokoro":
                wav_bytes = self.server.kokoro.synthesize(
                    text=text,
                    language=language,
                    voice=voice_id,
                    speed=speed,
                    blend_voice=str(payload.get("blendVoice") or ""),
                    blend_ratio=float(payload.get("blendRatio") or 0.0),
                )
                return self.reply(200, wav_bytes, "audio/wav")
            if self.path == "/v1/f5":
                wav_bytes = self.server.f5.synthesize(text=text, voice_id=voice_id, speed=speed)
                return self.reply(200, wav_bytes, "audio/wav")
            if self.path == "/v1/qwen17b":
                wav_bytes = self.server.qwen17b.synthesize(
                    text=text, language=language, voice_id=voice_id, tone=tone, speed=speed
                )
                return self.reply(200, wav_bytes, "audio/wav")
            if self.path == "/v1/cosy3":
                wav_bytes = self.server.cosy3.synthesize(text=text, language=language, voice_id=voice_id, speed=speed)
                return self.reply(200, wav_bytes, "audio/wav")
            if self.path == "/v1/fish":
                wav_bytes = self.server.fish.synthesize(
                    text=text, language=language, voice_id=voice_id, tone=tone, speed=speed
                )
                return self.reply(200, wav_bytes, "audio/wav")
            wav_bytes = self.server.engine.synthesize(text=text, language=language, voice_id=voice_id, speed=speed)
            return self.reply(200, wav_bytes, "audio/wav")
        except ValueError as exc:
            self.reply(422, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except Exception as exc:
            self.log_error(f"GPU speech synthesis failed: {exc}")
            self.reply(500, {"error": f"本地 GPU 语音推理失败：{exc}"})


if __name__ == "__main__":
    kokoro_gpu = KokoroGpuEngine(KOKORO_DIR)
    f5_engine = F5TtsZhEngine(F5_MODEL_DIR)
    clone_engine = Qwen3CloneEngine(MODEL_DIR)
    qwen17b_engine = Qwen3CustomVoiceEngine(QWEN17B_DIR, _HEAVY_GPU, _pcm16_wav)
    cosy3_engine = CosyVoice3Engine(COSY3_DIR, COSY_REPO, _HEAVY_GPU, _discover_f5_profiles, _load_audio_array, _pcm16_wav)
    fish_engine = FishS1MiniEngine(FISH_DIR, FISH_REPO, _HEAVY_GPU, _discover_f5_profiles, _load_audio_array, _pcm16_wav)

    def _reclaim_f5_locked(reason: str = ""):
        if f5_engine._model is not None or f5_engine._vocoder is not None:
            f5_engine.unload()
            gc.collect()
            try:
                import torch
                if torch.cuda.is_available():
                    torch.cuda.synchronize()
                    torch.cuda.empty_cache()
            except Exception:
                pass
            print(f"Reclaimed F5-TTS VRAM: {reason}", flush=True)

    _HEAVY_GPU.set_hooks(on_activate=_save_last_engine, reclaim_lightweight=_reclaim_f5_locked)

    def _warm_preferred_heavy():
        preferred = _load_last_engine()
        order = [preferred] if preferred else []
        for fallback in ("qwen17b", "f5", "clone"):
            if fallback not in order:
                order.append(fallback)
        for name in order:
            if name == "qwen17b" and qwen17b_engine.weights_available():
                _set_warming_engine("qwen17b")
                try:
                    qwen17b_engine.warm()
                finally:
                    if _get_warming_engine() == "qwen17b":
                        _set_warming_engine("")
                return
            if name == "cosy3" and cosy3_engine.weights_available():
                _set_warming_engine("cosy3")
                try:
                    cosy3_engine.warm()
                finally:
                    if _get_warming_engine() == "cosy3":
                        _set_warming_engine("")
                return
            if name == "fish" and fish_engine.weights_available():
                _set_warming_engine("fish")
                try:
                    fish_engine.warm()
                finally:
                    if _get_warming_engine() == "fish":
                        _set_warming_engine("")
                return
            if name == "clone" and clone_engine.model_dir.is_dir() and _discover_profiles():
                _set_warming_engine("clone")
                try:
                    clone_engine.warm()
                finally:
                    if _get_warming_engine() == "clone":
                        _set_warming_engine("")
                return
            if name == "f5" and f5_engine.weights_available() and _discover_f5_profiles():
                _set_warming_engine("f5")
                try:
                    f5_engine.warm()
                finally:
                    if _get_warming_engine() == "f5":
                        _set_warming_engine("")
                return

    # Warm lightweight Kokoro FP16 GPU (ONNX) and the user's last-used PyTorch GPU engine IN PARALLEL
    # so cold-start warmup finishes faster and immediately loads whichever engine the user actually uses.
    threading.Thread(target=kokoro_gpu.warm, daemon=True).start()
    threading.Thread(target=_warm_preferred_heavy, daemon=True).start()
    with ThreadingHTTPServer((HOST, PORT), CloneHandler) as server:
        server.daemon_threads = True
        server.engine = clone_engine
        server.f5 = f5_engine
        server.qwen17b = qwen17b_engine
        server.cosy3 = cosy3_engine
        server.fish = fish_engine
        server.kokoro = kokoro_gpu
        print(
            f"GPU speech server (Kokoro FP16 + Qwen3-1.7B + CosyVoice 3 + Fish S1-mini + F5-TTS) ready on http://{HOST}:{PORT}",
            flush=True,
        )
        server.serve_forever()
