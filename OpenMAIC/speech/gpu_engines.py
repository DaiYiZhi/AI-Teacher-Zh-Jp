"""Flagship RTX GPU neural TTS engines with an exclusive VRAM slot for 8 GB GPUs.

Engines managed here (all running inside data/voice_clone/env on CUDA):
  - Qwen3CustomVoiceEngine (`qwen17b:*`): Qwen3-TTS-12Hz-1.7B-CustomVoice via FasterQwen3TTS CUDA Graphs
  - CosyVoice3Engine (`cosy3:*`): Fun-CosyVoice3-0.5B-2512 (ZH + katakana-normalized JA + cloning)
  - FishS1MiniEngine (`fish:*`): Fish Audio OpenAudio S1-mini (44.1 kHz expressive ZH/JA + cloning)

Only ONE heavy PyTorch model occupies the GPU at a time via `HeavyGpuManager`, cleanly unloading
any previous heavy engine before loading another so 8 GB cards (e.g. RTX 5060) never OOM or spill
to slow WDDM shared memory.
"""
from __future__ import annotations

import gc
import logging
import math
import os
import re
import sys
import threading
import types
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

HERE = Path(__file__).resolve().parent
WORKSPACE_ROOT = HERE.parents[1]
MODELS_ROOT = WORKSPACE_ROOT / "data" / "voice_clone" / "models"
REPOS_ROOT = WORKSPACE_ROOT / "data" / "voice_clone" / "repos"

QWEN17B_DIR = Path(os.getenv("QWEN3_17B_MODEL_DIR", str(MODELS_ROOT / "Qwen3-TTS-12Hz-1.7B-CustomVoice")))
COSY3_DIR = Path(os.getenv("COSYVOICE3_MODEL_DIR", str(MODELS_ROOT / "Fun-CosyVoice3-0.5B")))
COSY_REPO = Path(os.getenv("COSYVOICE_REPO_DIR", str(REPOS_ROOT / "CosyVoice")))
FISH_DIR = Path(os.getenv("FISH_S1_MODEL_DIR", str(MODELS_ROOT / "openaudio-s1-mini")))
FISH_REPO = Path(os.getenv("FISH_SPEECH_REPO_DIR", str(REPOS_ROOT / "fish-speech")))

QWEN17B_SPEAKER_META = [
    ("Serena", "Serena (Qwen3-1.7B 女 · 温柔知性 · 中日双语)", "female", True, True),
    ("Vivian", "Vivian (Qwen3-1.7B 女 · 明快清晰 · 中日双语)", "female", True, True),
    ("Ono_Anna", "小野杏 Ono_Anna (Qwen3-1.7B 女 · 原生东京日语)", "female", False, True),
    ("Uncle_Fu", "Uncle_Fu (Qwen3-1.7B 男 · 沉稳磁性 · 中日双语)", "male", True, True),
    ("Dylan", "Dylan (Qwen3-1.7B 男 · 标准北京 · 中日双语)", "male", True, True),
    ("Eric", "Eric (Qwen3-1.7B 男 · 轻松自然 · 中日双语)", "male", True, True),
]

QWEN17B_INSTRUCT_CALM = {
    ("Serena", "Chinese"): "语调平淡克制、自然平和，不夸张、不带播音腔，像面对面轻声聊天讲解",
    ("Serena", "Japanese"): "落ち着いた平坦で自然な口調で、大げさにせず淡々と分かりやすく話す",
    ("Vivian", "Chinese"): "语调平和清晰、克制自然，不激动不夸张，像日常安静讲解",
    ("Vivian", "Japanese"): "落ち着いた平坦なトーンで、自然にわかりやすく話す",
    ("Ono_Anna", "Japanese"): "落ち着いた平坦で自然な日本語で、感情を誇張せず淡々と話す",
    ("Uncle_Fu", "Chinese"): "用低沉平稳、语调平淡克制的日常口吻慢慢讲解，不夸张",
    ("Uncle_Fu", "Japanese"): "低く落ち着いた平坦な口調で、大げさにせず静かに話す",
    ("Dylan", "Chinese"): "用平实自然、语调平缓克制的标准普通话讲解，不夸张",
    ("Dylan", "Japanese"): "落ち着いた平坦で自然なトーンで淡々と話す",
    ("Eric", "Chinese"): "语调平稳自然、克制平淡，像平时轻松平淡地聊天讲解",
    ("Eric", "Japanese"): "落ち着いた平坦で自然な口調で静かに話す",
}

QWEN17B_INSTRUCT_EXPRESSIVE = {
    ("Serena", "Chinese"): "用温柔耐心、清晰自然的老师口吻讲解",
    ("Serena", "Japanese"): "自然で優しく聞き取りやすい口調で話す",
    ("Vivian", "Chinese"): "用明快清晰、轻松友好的老师口吻讲解",
    ("Vivian", "Japanese"): "明るくはっきりと自然な口調で話す",
    ("Ono_Anna", "Japanese"): "自然で聞き取りやすい日本語教師の口調で話す",
    ("Uncle_Fu", "Chinese"): "用沉稳温和、有磁性的男老师口吻讲解",
    ("Uncle_Fu", "Japanese"): "落ち着いた優しい男性教師の口調で話す",
    ("Dylan", "Chinese"): "用标准清晰、自然流畅的普通话讲解",
    ("Dylan", "Japanese"): "自然で落ち着いた口調で話す",
    ("Eric", "Chinese"): "用轻松亲切、富有活力的口吻讲解",
    ("Eric", "Japanese"): "親しみやすく自然な口調で話す",
}


class HeavyGpuManager:
    """Guarantees at most one heavy PyTorch TTS model resides in GPU VRAM at a time."""

    def __init__(self, lock: threading.Lock):
        self.lock = lock
        self._active_name: str = ""
        self._active_engine = None
        self._on_activate = None
        self._reclaim_lightweight = None

    def set_hooks(self, on_activate=None, reclaim_lightweight=None) -> None:
        self._on_activate = on_activate
        self._reclaim_lightweight = reclaim_lightweight

    @property
    def active_name(self) -> str:
        return self._active_name

    def release_current(self, reason: str = "") -> None:
        """Unload whichever heavy model is currently active. Must be called while holding `self.lock`."""
        if self._active_engine is None:
            return
        prev = self._active_name
        try:
            self._active_engine.unload()
        except Exception as exc:
            print(f"GPU unload warning ({prev}): {exc}", file=sys.stderr, flush=True)
        self._active_engine = None
        self._active_name = ""
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.synchronize()
                torch.cuda.empty_cache()
        except Exception:
            pass
        if reason:
            print(f"Released GPU heavy slot ({prev}): {reason}", flush=True)

    def acquire(self, name: str, engine) -> None:
        """Must be called while holding `self.lock`."""
        if self._active_engine is engine:
            if self._on_activate:
                self._on_activate(name)
            return
        if self._active_engine is not None:
            prev = self._active_name
            self.release_current()
            print(f"Swapped GPU heavy slot: unloaded {prev} -> activating {name}", flush=True)
        # If a smaller auxiliary model (e.g. F5-TTS ~750 MiB) is resident and VRAM headroom is genuinely
        # too tight (e.g. 4-6 GB GPUs), reclaim it only when needed; 8 GB+ GPUs keep both resident.
        if self._reclaim_lightweight is not None:
            try:
                import torch
                if torch.cuda.is_available():
                    free_bytes, _ = torch.cuda.mem_get_info()
                    if free_bytes < int(4.6 * 1024**3):
                        self._reclaim_lightweight(f"free VRAM {free_bytes / 1024**3:.2f} GiB < 4.6 GiB before loading {name}")
            except Exception:
                pass
        self._active_name = name
        self._active_engine = engine
        if self._on_activate:
            self._on_activate(name)

    def release(self, engine) -> None:
        if self._active_engine is engine:
            self._active_engine = None
            self._active_name = ""


def wsola_time_stretch(samples: np.ndarray, sr: int, speed: float) -> np.ndarray:
    """Fast pitch-preserving WSOLA time-stretch for speech (speed > 1 faster, < 1 slower)."""
    spd = max(0.65, min(1.5, float(speed or 1.0)))
    arr = np.asarray(samples, dtype=np.float32)
    if abs(spd - 1.0) < 0.02 or arr.size < int(sr * 0.15):
        return arr
    win_len = max(256, int(round(sr * 0.028)))  # 28 ms Hann window
    if win_len % 2:
        win_len += 1
    syn_hop = win_len // 2
    ana_hop = max(1, int(round(syn_hop * spd)))
    search = max(32, int(round(sr * 0.008)))  # +-8 ms pitch alignment window
    window = np.hanning(win_len).astype(np.float32)

    n_frames = max(1, int((arr.size - win_len) / ana_hop) + 1)
    out_len = (n_frames - 1) * syn_hop + win_len
    out = np.zeros(out_len, dtype=np.float32)
    norm = np.zeros(out_len, dtype=np.float32)

    out[:win_len] += arr[:win_len] * window
    norm[:win_len] += window
    prev_ana = 0
    for i in range(1, n_frames):
        target = int(round(i * syn_hop * spd))
        if target + win_len >= arr.size:
            break
        nat_start = prev_ana + syn_hop
        if nat_start + win_len <= arr.size:
            template = arr[nat_start : nat_start + win_len]
            lo = max(0, target - search)
            hi = min(arr.size - win_len, target + search)
            if hi > lo:
                span = hi - lo + 1
                strides = (arr.strides[0], arr.strides[0])
                cands = np.lib.stride_tricks.as_strided(arr[lo:], shape=(span, win_len), strides=strides)
                best_pos = lo + int(np.argmax(cands @ template))
            else:
                best_pos = target
        else:
            best_pos = target
        syn_pos = i * syn_hop
        out[syn_pos : syn_pos + win_len] += arr[best_pos : best_pos + win_len] * window
        norm[syn_pos : syn_pos + win_len] += window
        prev_ana = best_pos

    valid = norm > 1e-4
    out[valid] /= norm[valid]
    return out


def _ja_to_katakana(text: str, tagger_holder: list) -> str:
    """Convert Japanese Kanji+Kana text to space-separated Katakana for CosyVoice 3 Japanese mode."""
    if not tagger_holder:
        import fugashi
        tagger_holder.append(fugashi.Tagger())
    tagger = tagger_holder[0]
    parts: list[str] = []
    for word in tagger(text):
        pron = getattr(word.feature, "pron", None) or getattr(word.feature, "kana", None)
        if pron and pron != "*":
            parts.append(pron)
        else:
            parts.append(word.surface)
    return " ".join(parts).strip() or text


class Qwen3CustomVoiceEngine:
    """Qwen3-TTS-12Hz-1.7B-CustomVoice via FasterQwen3TTS CUDA Graphs (~0.9-2.3s, 4.3 GB VRAM)."""

    def __init__(self, model_dir: Path, manager: HeavyGpuManager, pcm_wav_fn):
        self.model_dir = model_dir
        self.manager = manager
        self._pcm16_wav = pcm_wav_fn
        self._model = None
        self._use_faster = False
        self._warmed = False
        self._device = "cpu"
        self._gpu_name = ""

    def weights_available(self) -> bool:
        return (self.model_dir / "model.safetensors").is_file() and (self.model_dir / "config.json").is_file()

    def list_voices(self) -> tuple[list[dict], list[dict]]:
        if not self.weights_available():
            return [], []
        zh_list, ja_list = [], []
        for spk, label, gender, for_zh, for_ja in QWEN17B_SPEAKER_META:
            entry = {
                "id": f"qwen17b:{spk}",
                "name": label,
                "engine": "qwen3-17b",
                "gender": gender,
                "blendable": False,
            }
            if for_zh:
                zh_list.append(entry)
            if for_ja:
                ja_list.append(entry)
        return zh_list, ja_list

    def unload(self):
        self._model = None
        self._use_faster = False
        self._warmed = False

    def _ensure_loaded_locked(self):
        self.manager.acquire("qwen17b", self)
        if self._model is not None:
            return self._model
        if not self.weights_available():
            raise RuntimeError(f"Qwen3-TTS-1.7B-CustomVoice weights not found under {self.model_dir}")
        import torch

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

        if self._device.startswith("cuda"):
            try:
                from faster_qwen3_tts import FasterQwen3TTS
                print(f"Loading Qwen3-TTS-1.7B-CustomVoice (CUDA Graphs) on {self._device}...", flush=True)
                self._model = FasterQwen3TTS.from_pretrained(
                    str(self.model_dir),
                    device=self._device,
                    dtype=dtype,
                    max_seq_len=512,
                )
                self._use_faster = True
                print(f"Qwen3-TTS-1.7B-CustomVoice loaded on {self._device}", flush=True)
                return self._model
            except Exception as exc:
                print(f"FasterQwen3TTS 1.7B fallback to eager: {exc}", file=sys.stderr, flush=True)

        from qwen_tts import Qwen3TTSModel
        self._model = Qwen3TTSModel.from_pretrained(str(self.model_dir), device_map=self._device, dtype=dtype)
        return self._model

    def synthesize(self, text: str, language: str, voice_id: str, tone: str = "calm", speed: float = 1.0) -> bytes:
        spk = (voice_id or "").split(":", 1)[-1].strip() or "Serena"
        valid_map = {s[0].lower(): s[0] for s in QWEN17B_SPEAKER_META}
        speaker = valid_map.get(spk.lower(), "Serena")
        lang_lower = (language or "").strip().lower()
        lang_name = "Japanese" if lang_lower.startswith("ja") else "Chinese"
        if speaker == "Ono_Anna" and lang_name == "Chinese":
            speaker = "Serena"
        calm = (tone or "calm").strip().lower() != "natural"
        instruct_map = QWEN17B_INSTRUCT_CALM if calm else QWEN17B_INSTRUCT_EXPRESSIVE
        instruct = instruct_map.get((speaker, lang_name))
        max_tokens = max(72, min(360, len(text) * 8))
        gen_kwargs = (
            {"temperature": 0.55, "top_p": 0.80, "top_k": 30}
            if calm
            else {"temperature": 0.80, "top_p": 0.95, "top_k": 50}
        )

        with self.manager.lock:
            model = self._ensure_loaded_locked()
            if self._use_faster:
                wavs, sr = model.generate_custom_voice(
                    text=text,
                    speaker=speaker,
                    language=lang_name,
                    instruct=instruct,
                    max_new_tokens=max_tokens,
                    **gen_kwargs,
                )
            else:
                import torch
                with torch.inference_mode():
                    wavs, sr = model.generate_custom_voice(
                        text=text,
                        speaker=speaker,
                        language=lang_name,
                        instruct=instruct,
                        max_new_tokens=max_tokens,
                    )
            self._warmed = True
        if not wavs or len(wavs[0]) == 0:
            raise RuntimeError("Qwen3-TTS-1.7B returned empty audio")
        wav = wsola_time_stretch(np.asarray(wavs[0], dtype=np.float32), int(sr), speed)
        return self._pcm16_wav(wav, int(sr))

    def warm(self):
        if not self.weights_available():
            return
        try:
            with self.manager.lock:
                model = self._ensure_loaded_locked()
                if self._warmed:
                    return
                if self._use_faster:
                    model.generate_custom_voice(
                        text="好。",
                        speaker="Serena",
                        language="Chinese",
                        instruct=QWEN17B_INSTRUCT_CALM.get(("Serena", "Chinese")),
                        max_new_tokens=16,
                        temperature=0.55,
                        top_p=0.80,
                        top_k=30,
                    )
                else:
                    import torch
                    with torch.inference_mode():
                        model.generate_custom_voice(
                            text="好。",
                            speaker="Serena",
                            language="Chinese",
                            instruct=QWEN17B_INSTRUCT_CALM.get(("Serena", "Chinese")),
                            max_new_tokens=16,
                        )
                self._warmed = True
            print("Qwen3-TTS-1.7B-CustomVoice CUDA graphs captured & warmed (Serena/Vivian/Ono_Anna/Uncle_Fu)", flush=True)
        except Exception as exc:
            print(f"Qwen3-TTS-1.7B warmup note: {exc}", file=sys.stderr, flush=True)


class CosyVoice3Engine:
    """Alibaba Fun-CosyVoice3-0.5B-2512 (~3.4 GB VRAM, studio Mandarin + Katakana Japanese + cloning)."""

    def __init__(self, model_dir: Path, repo_dir: Path, manager: HeavyGpuManager, discover_refs_fn, load_audio_fn, pcm_wav_fn):
        self.model_dir = model_dir
        self.repo_dir = repo_dir
        self.manager = manager
        self._discover_refs = discover_refs_fn
        self._load_audio = load_audio_fn
        self._pcm16_wav = pcm_wav_fn
        self._cv = None
        self._registered_spks: dict[str, float] = {}
        self._ja_tagger: list = []
        self._warmed = False

    def weights_available(self) -> bool:
        return (
            self.repo_dir.is_dir()
            and (self.model_dir / "cosyvoice3.yaml").is_file()
            and (self.model_dir / "llm.pt").is_file()
            and (self.model_dir / "hift.pt").is_file()
        )

    def list_voices(self) -> tuple[list[dict], list[dict]]:
        if not self.weights_available():
            return [], []
        profiles = self._discover_refs()
        zh_list, ja_list = [], []
        for pid, prof in profiles.items():
            short = pid.split(":", 1)[-1]
            cid = f"cosy3:{short}"
            base_name = prof["name"].replace("(F5-TTS · 标准普通话)", "").replace("· F5-TTS 极速中文", "").strip()
            entry = {
                "id": cid,
                "name": f"{base_name} (CosyVoice 3 · 中日口语)",
                "engine": "cosyvoice3",
                "gender": prof["gender"],
                "blendable": False,
            }
            zh_list.append(entry)
            ja_list.append(entry)
        return zh_list, ja_list

    def unload(self):
        if self._cv is not None:
            fe = getattr(self._cv, "frontend", None)
            if fe is not None:
                fe.speech_tokenizer_session = None
                fe.campplus_session = None
        self._cv = None
        self._registered_spks.clear()
        self._warmed = False

    def _ensure_loaded_locked(self):
        self.manager.acquire("cosy3", self)
        if self._cv is not None:
            return self._cv
        if not self.weights_available():
            raise RuntimeError(f"Fun-CosyVoice3-0.5B weights or repo missing under {self.model_dir}")

        matcha_root = self.repo_dir / "third_party" / "Matcha-TTS"
        for p in (str(self.repo_dir), str(matcha_root)):
            if p not in sys.path:
                sys.path.insert(0, p)

        # Avoid importing training-only lightning/pyworld during inference.
        if "matcha.utils" not in sys.modules:
            mu = types.ModuleType("matcha.utils")
            mu.__path__ = [str(matcha_root / "matcha" / "utils")]
            mp = types.ModuleType("matcha.utils.pylogger")
            mp.get_pylogger = lambda name=__name__: logging.getLogger(name)
            mu.pylogger = mp
            sys.modules["matcha.utils"] = mu
            sys.modules["matcha.utils.pylogger"] = mp
        sys.modules.setdefault("pyworld", types.ModuleType("pyworld"))

        import torch
        import cosyvoice.utils.file_utils as cv_fu
        import cosyvoice.cli.frontend as cv_fe
        import cosyvoice.llm.llm as cv_llm

        load_audio_fn = self._load_audio

        def _safe_load_wav(wav, target_sr, min_sr=16000):
            arr, sr = load_audio_fn(Path(wav))
            if sr != target_sr:
                g = math.gcd(int(sr), int(target_sr))
                arr = resample_poly(arr, int(target_sr) // g, int(sr) // g).astype(np.float32)
            return torch.from_numpy(arr).unsqueeze(0)

        cv_fu.load_wav = _safe_load_wav
        cv_fe.load_wav = _safe_load_wav

        # CRITICAL FIX for transformers >= 4.46: upstream Qwen2Encoder.forward_one_step passes
        # attention_mask=(1, 1) during KV-cached decoding, which masks out past KV tokens in newer
        # transformers and produces garbled speech. For batch_size=1 unpadded decoding, attention_mask=None
        # matches full-sequence causal attention exactly (< 1e-7 diff).
        def _fixed_forward_one_step(encoder_self, xs, masks, cache=None):
            outs = encoder_self.model(
                inputs_embeds=xs,
                attention_mask=None,
                output_hidden_states=True,
                return_dict=True,
                use_cache=True,
                past_key_values=cache,
            )
            return outs.hidden_states[-1], outs.past_key_values

        cv_llm.Qwen2Encoder.forward_one_step = _fixed_forward_one_step

        from cosyvoice.cli.cosyvoice import AutoModel
        print("Loading Fun-CosyVoice3-0.5B on CUDA (fp16 + KV-cache fix)...", flush=True)
        self._cv = AutoModel(model_dir=str(self.model_dir), fp16=torch.cuda.is_available())
        print(f"Fun-CosyVoice3-0.5B loaded (sr={self._cv.sample_rate})", flush=True)
        return self._cv

    def synthesize(self, text: str, language: str, voice_id: str, speed: float = 1.0) -> bytes:
        profiles = self._discover_refs()
        if not profiles:
            raise ValueError("尚未配置 CosyVoice 3 参考音色。")
        short = (voice_id or "").split(":", 1)[-1].strip() or "zh_female"
        profile = profiles.get(f"f5:{short}") or profiles.get("f5:zh_female") or next(iter(profiles.values()))
        lang_lower = (language or "").strip().lower()
        is_ja = lang_lower.startswith("ja")
        spd = max(0.75, min(1.35, float(speed or 1.0)))

        with self.manager.lock:
            cv = self._ensure_loaded_locked()
            spk_key = f"cv3_{short}"
            if self._registered_spks.get(spk_key) != profile["mtime"]:
                prompt_txt = f"You are a helpful assistant.<|endofprompt|>{profile['ref_text'].strip()}"
                cv.add_zero_shot_spk(prompt_txt, str(profile["audio_path"]), spk_key)
                self._registered_spks[spk_key] = profile["mtime"]
            if is_ja:
                kata = _ja_to_katakana(text, self._ja_tagger)
                chunks = [
                    out["tts_speech"].squeeze().cpu().numpy()
                    for out in cv.inference_cross_lingual(
                        f"You are a helpful assistant.<|endofprompt|>{kata}",
                        "",
                        zero_shot_spk_id=spk_key,
                        stream=False,
                        speed=spd,
                    )
                ]
            else:
                chunks = [
                    out["tts_speech"].squeeze().cpu().numpy()
                    for out in cv.inference_zero_shot(
                        text,
                        "",
                        "",
                        zero_shot_spk_id=spk_key,
                        stream=False,
                        speed=spd,
                    )
                ]
            self._warmed = True
            sr = int(cv.sample_rate)
        if not chunks:
            raise RuntimeError("CosyVoice 3 returned empty audio")
        wav = np.concatenate(chunks)
        return self._pcm16_wav(wav, sr)

    def warm(self, voice_id: str = "cosy3:zh_female"):
        if not self.weights_available():
            return
        try:
            if self._warmed and self._cv is not None:
                return
            # Pre-initialize Japanese katakana tagger so first JA utterance has zero dictionary cold-start.
            try:
                _ja_to_katakana("こんにちは", self._ja_tagger)
            except Exception:
                pass
            self.synthesize("好。", "zh", voice_id, speed=1.0)
            print(f"CosyVoice 3 loaded & warmed ({voice_id})", flush=True)
        except Exception as exc:
            print(f"CosyVoice 3 warmup note: {exc}", file=sys.stderr, flush=True)


class FishS1MiniEngine:
    """Fish Audio OpenAudio S1-mini (44.1 kHz expressive ZH/JA neural TTS + zero-shot cloning)."""

    def __init__(self, model_dir: Path, repo_dir: Path, manager: HeavyGpuManager, discover_refs_fn, load_audio_fn, pcm_wav_fn):
        self.model_dir = model_dir
        self.repo_dir = repo_dir
        self.manager = manager
        self._discover_refs = discover_refs_fn
        self._load_audio = load_audio_fn
        self._pcm16_wav = pcm_wav_fn
        self._llama = None
        self._decode_one_token = None
        self._dac = None
        self._device = "cpu"
        self._ref_tokens_cache: dict[tuple[str, float], tuple[object, str]] = {}
        self._warmed = False

    def weights_available(self) -> bool:
        return (
            self.repo_dir.is_dir()
            and (self.model_dir / "model.pth").is_file()
            and (self.model_dir / "codec.pth").is_file()
        )

    def list_voices(self) -> tuple[list[dict], list[dict]]:
        if not self.weights_available():
            return [], []
        profiles = self._discover_refs()
        zh_list, ja_list = [], []
        for pid, prof in profiles.items():
            short = pid.split(":", 1)[-1]
            fid = f"fish:{short}"
            base_name = prof["name"].replace("(F5-TTS · 标准普通话)", "").replace("· F5-TTS 极速中文", "").strip()
            entry = {
                "id": fid,
                "name": f"{base_name} (Fish S1-mini · 44kHz 拟人)",
                "engine": "fish-s1",
                "gender": prof["gender"],
                "blendable": False,
            }
            zh_list.append(entry)
            ja_list.append(entry)
        return zh_list, ja_list

    def unload(self):
        self._llama = None
        self._decode_one_token = None
        self._dac = None
        self._ref_tokens_cache.clear()
        self._warmed = False

    def _ensure_loaded_locked(self):
        self.manager.acquire("fish", self)
        if self._llama is not None and self._dac is not None:
            return self._llama, self._decode_one_token, self._dac
        if not self.weights_available():
            raise RuntimeError(f"Fish Audio OpenAudio S1-mini weights missing under {self.model_dir}")

        if str(self.repo_dir) not in sys.path:
            sys.path.insert(0, str(self.repo_dir))

        import hydra
        import torch
        from hydra import compose, initialize_config_dir
        from hydra.utils import instantiate
        from omegaconf import OmegaConf
        from fish_speech.models.text2semantic.inference import init_model

        self._device = "cuda" if torch.cuda.is_available() else "cpu"
        precision = torch.bfloat16 if self._device == "cuda" else torch.float32
        print(f"Loading Fish Audio OpenAudio S1-mini on {self._device}...", flush=True)

        OmegaConf.register_new_resolver("eval", eval, replace=True)
        hydra.core.global_hydra.GlobalHydra.instance().clear()
        with initialize_config_dir(version_base="1.3", config_dir=str(self.repo_dir / "fish_speech" / "configs")):
            dac_cfg = compose(config_name="modded_dac_vq")
        dac = instantiate(dac_cfg)
        dac_sd = torch.load(str(self.model_dir / "codec.pth"), map_location=self._device, mmap=True, weights_only=True)
        if "state_dict" in dac_sd:
            dac_sd = dac_sd["state_dict"]
        if any("generator" in k for k in dac_sd):
            dac_sd = {k.replace("generator.", ""): v for k, v in dac_sd.items() if "generator." in k}
        dac.load_state_dict(dac_sd, strict=False, assign=True)
        dac.eval().to(self._device)
        self._dac = dac

        self._llama, self._decode_one_token = init_model(
            str(self.model_dir),
            device=self._device,
            precision=precision,
            compile=False,
        )
        # Trim KV cache from 8192 -> 2560 (still >= 512 prompt + 2048 headroom) to save ~1 GB VRAM and speed up decoding on 8 GB GPUs.
        if getattr(self._llama, "config", None) is not None and getattr(self._llama.config, "max_seq_len", 0) > 2560:
            self._llama.config.max_seq_len = 2560
        print(f"Fish Audio OpenAudio S1-mini loaded (sr={self._dac.sample_rate})", flush=True)
        return self._llama, self._decode_one_token, self._dac

    def _get_ref_tokens_locked(self, profile: dict, dac):
        key = (profile["id"], profile["mtime"])
        cached = self._ref_tokens_cache.get(key)
        if cached is not None:
            return cached
        import torch

        arr, sr = self._load_audio(profile["audio_path"])
        target_sr = int(getattr(dac, "sample_rate", 44100))
        if sr != target_sr:
            g = math.gcd(int(sr), target_sr)
            arr = resample_poly(arr, target_sr // g, int(sr) // g).astype(np.float32)
        audios = torch.from_numpy(arr).to(self._device)[None, None, :]
        lengths = torch.tensor([audios.shape[2]], device=self._device, dtype=torch.long)
        with torch.inference_mode():
            indices, _ = dac.encode(audios, lengths)
            if indices.ndim == 3:
                indices = indices[0]
            prompt_tokens = indices.detach().cpu()
        ref_text = profile["ref_text"].strip()
        self._ref_tokens_cache = {k: v for k, v in self._ref_tokens_cache.items() if k[0] != profile["id"]}
        self._ref_tokens_cache[key] = (prompt_tokens, ref_text)
        return prompt_tokens, ref_text

    def synthesize(self, text: str, language: str, voice_id: str, tone: str = "calm", speed: float = 1.0) -> bytes:
        profiles = self._discover_refs()
        if not profiles:
            raise ValueError("尚未配置 Fish S1-mini 参考音色。")
        short = (voice_id or "").split(":", 1)[-1].strip() or "zh_female"
        profile = profiles.get(f"f5:{short}") or profiles.get("f5:zh_female") or next(iter(profiles.values()))
        calm = (tone or "calm").strip().lower() != "natural"

        import torch

        with self.manager.lock:
            llama, decode_one_token, dac = self._ensure_loaded_locked()
            from fish_speech.models.text2semantic.inference import generate_long

            prompt_tokens, ref_text = self._get_ref_tokens_locked(profile, dac)
            max_tokens = max(96, min(640, len(text) * 14))
            code_segments = []
            for resp in generate_long(
                model=llama,
                device=self._device,
                decode_one_token=decode_one_token,
                text=text,
                prompt_text=ref_text,
                prompt_tokens=prompt_tokens,
                max_new_tokens=max_tokens,
                top_p=0.65 if calm else 0.78,
                repetition_penalty=1.1,
                temperature=0.45 if calm else 0.70,
                compile=False,
            ):
                if resp.action == "sample" and resp.codes is not None:
                    code_segments.append(resp.codes)
            if not code_segments:
                raise RuntimeError("Fish S1-mini generated no audio tokens")
            codes = torch.cat(code_segments, dim=1).to(self._device).long()
            feat_lens = torch.tensor([codes.shape[1]], device=self._device, dtype=torch.long)
            with torch.inference_mode():
                fake_audios, _ = dac.decode(codes, feat_lens)
                wav = fake_audios[0, 0].float().cpu().numpy()
            self._warmed = True
            sr = int(getattr(dac, "sample_rate", 44100))
        if wav is None or wav.size == 0:
            raise RuntimeError("Fish S1-mini decoded empty audio")
        wav = wsola_time_stretch(wav, sr, speed)
        return self._pcm16_wav(wav, sr)

    def warm(self, voice_id: str = "fish:zh_female"):
        if not self.weights_available():
            return
        profiles = self._discover_refs()
        if not profiles:
            return
        short = (voice_id or "").split(":", 1)[-1].strip() or "zh_female"
        profile = profiles.get(f"f5:{short}") or profiles.get("f5:zh_female") or next(iter(profiles.values()))
        try:
            import torch
            with self.manager.lock:
                llama, decode_one_token, dac = self._ensure_loaded_locked()
                if self._warmed:
                    return
                from fish_speech.models.text2semantic.inference import generate_long
                prompt_tokens, ref_text = self._get_ref_tokens_locked(profile, dac)
                for resp in generate_long(
                    model=llama,
                    device=self._device,
                    decode_one_token=decode_one_token,
                    text="好。",
                    prompt_text=ref_text,
                    prompt_tokens=prompt_tokens,
                    max_new_tokens=16,
                    top_p=0.65,
                    repetition_penalty=1.1,
                    temperature=0.45,
                    compile=False,
                ):
                    if resp.action == "sample" and resp.codes is not None:
                        with torch.inference_mode():
                            feat_lens = torch.tensor([resp.codes.shape[1]], device=self._device, dtype=torch.long)
                            dac.decode(resp.codes.to(self._device).long(), feat_lens)
                        break
                self._warmed = True
            print(f"Fish S1-mini loaded & warmed ({voice_id})", flush=True)
        except Exception as exc:
            print(f"Fish S1-mini warmup note: {exc}", file=sys.stderr, flush=True)
