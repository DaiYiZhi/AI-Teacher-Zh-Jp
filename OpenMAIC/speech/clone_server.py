"""Local RTX GPU speech accelerator: Kokoro-82M FP16 (CUDA ~250ms) + Qwen3-TTS-0.6B zero-shot cloning."""
import io
import json
import os
import re
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

HOST = os.getenv("VOICE_CLONE_HOST", "127.0.0.1")
PORT = int(os.getenv("VOICE_CLONE_PORT", "18766"))
HERE = Path(__file__).resolve().parent
WORKSPACE_ROOT = HERE.parents[1]
VOICE_REF_DIR = Path(os.getenv("VOICE_REF_DIR", str(WORKSPACE_ROOT / "data" / "voice_ref")))
KOKORO_DIR = Path(os.getenv("KOKORO_MODEL_DIR", str(WORKSPACE_ROOT / "data" / "kokoro")))
MODEL_DIR = Path(
    os.getenv(
        "QWEN3_TTS_MODEL_DIR",
        str(WORKSPACE_ROOT / "data" / "voice_clone" / "models" / "Qwen3-TTS-12Hz-0.6B-Base"),
    )
)
AUDIO_EXTS = (".wav", ".flac", ".mp3", ".m4a", ".ogg")
_GPU_LOCK = threading.Lock()
_KOKORO_GPU_LOCK = threading.Lock()
_CUDA_DLLS_LOADED = False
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


def _trim_edges(arr: np.ndarray, sample_rate: int, lead_ms: int = 20, trail_ms: int = 35) -> np.ndarray:
    """Trim excess leading/trailing silence so consecutive streamed chunks have no dead gaps."""
    if arr.size < sample_rate // 10:
        return arr
    peak = float(np.max(np.abs(arr)))
    if peak < 1e-4:
        return arr
    thresh = max(0.008, peak * 0.02)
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

    def ensure_loaded(self):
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
                    max_seq_len=1024,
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

    def synthesize(self, text: str, language: str, voice_id: str) -> bytes:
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
        return _pcm16_wav(wavs[0], int(sr))

    def warm(self):
        if not self.model_dir.is_dir() or not _discover_profiles():
            return
        with _GPU_LOCK:
            try:
                model = self.ensure_loaded()
                profiles = _discover_profiles()
                if profiles:
                    first = profiles.get("clone:friend_zh") or next(iter(profiles.values()))
                    if self._use_faster:
                        model.generate_voice_clone(
                            text="你好。",
                            language="Chinese",
                            ref_audio=str(first["audio_path"]),
                            ref_text=first["ref_text"] or "",
                            xvec_only=first["x_vector_only"],
                            max_new_tokens=36,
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
        self.connection.settimeout(60)

    def reply(self, status: int, payload, content_type: str = "application/json"):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            profiles = _discover_profiles()
            self.reply(
                200,
                {
                    "ready": True,
                    "service": "openmaic-voice-clone",
                    "device": self.server.engine._device,
                    "gpu": self.server.engine._gpu_name or self.server.kokoro.provider,
                    "fasterCudaGraph": self.server.engine._use_faster,
                    "cloneWarmed": self.server.engine._warmed,
                    "kokoroGpu": self.server.kokoro.ready,
                    "kokoroProvider": self.server.kokoro.provider,
                    "kokoroModel": self.server.kokoro.model_name,
                    "voices": [
                        {"id": p["id"], "name": p["name"], "gender": p["gender"]}
                        for p in profiles.values()
                    ],
                },
            )
        elif self.path == "/v1/voices":
            profiles = _discover_profiles()
            self.reply(
                200,
                {
                    "ready": True,
                    "device": self.server.engine._device,
                    "gpu": self.server.engine._gpu_name or self.server.kokoro.provider,
                    "kokoroGpu": self.server.kokoro.ready,
                    "kokoroProvider": self.server.kokoro.provider,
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
                },
            )
        else:
            self.reply(404, {"error": "Unknown path"})

    def do_POST(self):
        if self.path not in ("/v1/clone", "/v1/kokoro", "/v1/audio/speech"):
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
            if self.path == "/v1/kokoro":
                wav_bytes = self.server.kokoro.synthesize(
                    text=text,
                    language=str(payload.get("language") or "ja"),
                    voice=str(payload.get("voice") or ""),
                    speed=float(payload.get("speed") or 1.0),
                    blend_voice=str(payload.get("blendVoice") or ""),
                    blend_ratio=float(payload.get("blendRatio") or 0.0),
                )
                return self.reply(200, wav_bytes, "audio/wav")
            voice_id = str(payload.get("voice") or "").strip()
            language = str(payload.get("language") or "").strip().lower()
            if not language:
                language = "ja" if re.search(r"[\u3040-\u30ff]", text) else "zh"
            wav_bytes = self.server.engine.synthesize(text=text, language=language, voice_id=voice_id)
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
    clone_engine = Qwen3CloneEngine(MODEL_DIR)

    def _startup_warm():
        # Warm Kokoro FP16 GPU first (~1.3s) so classroom playback is instant immediately,
        # then warm Qwen3-TTS clone prompt if reference clips exist.
        kokoro_gpu.warm()
        clone_engine.warm()

    threading.Thread(target=_startup_warm, daemon=True).start()
    with ThreadingHTTPServer((HOST, PORT), CloneHandler) as server:
        server.daemon_threads = True
        server.engine = clone_engine
        server.kokoro = kokoro_gpu
        print(f"GPU speech server (Kokoro FP16 + Qwen3-TTS) ready on http://{HOST}:{PORT}", flush=True)
        server.serve_forever()
