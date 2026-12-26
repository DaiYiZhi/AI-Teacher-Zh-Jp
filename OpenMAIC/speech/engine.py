"""Japanese classroom speech inference. All inference inputs are local files."""
import io
import itertools
import json
import math
import os
import re
import sys
import threading
import time
import urllib.request
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

RATE = 16000
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "japanese-speech"
_JTALK_LOCK = threading.Lock()
_MANDARIN_LOCK = threading.Lock()
_KOKORO_LOCK = threading.Lock()
_ASR_LOCK = threading.Lock()
_FUNASR_NANO_LOCK = threading.Lock()
_PHONE_LOCK = threading.Lock()
KOKORO_JA_VOICES = ("jf_alpha", "jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo")
KOKORO_ZH_VOICES = (
    "zf_xiaoxiao",
    "zf_xiaobei",
    "zf_xiaoni",
    "zf_xiaoyi",
    "zm_yunxi",
    "zm_yunjian",
    "zm_yunxia",
    "zm_yunyang",
)
DEFAULT_JA_VOICE = os.getenv("JA_TTS_VOICE", "jf_alpha")
DEFAULT_ZH_VOICE = os.getenv("ZH_TTS_VOICE", "melo_zh")
VOICE_CLONE_URL = os.getenv("VOICE_CLONE_URL", "http://127.0.0.1:18766").rstrip("/")
_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_GPU_KOKORO_DOWN_UNTIL = 0.0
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

def native_path(path):
    """Windows narrow-file APIs can open ASCII paths relative to a Unicode working directory."""
    path = Path(path)
    if os.name == "nt" and path.is_absolute() and not str(path).isascii():
        base = Path.cwd().resolve()
        resolved = path.resolve()
        if resolved.is_relative_to(base):
            relative = resolved.relative_to(base)
            if str(relative).isascii():
                return str(relative)
    return str(path)


@lru_cache(maxsize=1)
def open_jtalk():
    import pyopenjtalk
    if os.name == "nt":
        # Both factories read these byte paths on their first call.
        for key in ("DEFAULT_HTS_VOICE", "OPEN_JTALK_DICT_DIR"):
            filename = native_path(os.fsdecode(getattr(pyopenjtalk, key)))
            setattr(pyopenjtalk, key, filename.encode("utf-8"))
    return pyopenjtalk


def pcm_audio(data, max_seconds=40):
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            rate, frames, channels = wav.getframerate(), wav.getnframes(), wav.getnchannels()
            if not (8000 <= rate <= 96000 and channels in (1, 2) and wav.getsampwidth() == 2
                    and rate // 8 <= frames <= rate * max_seconds):
                raise ValueError("请使用 16 位 PCM WAV，录一段简短的语音再试。")
            raw = wav.readframes(frames)
    except (wave.Error, EOFError) as exc:
        raise ValueError("录音不是可读取的 PCM WAV。") from exc
    if len(raw) != frames * channels * 2:
        raise ValueError("录音不完整，请重新录制。")
    samples = np.frombuffer(raw, dtype="<i2").reshape(-1, channels).mean(axis=1).astype(np.float32) / 32768
    if rate != RATE:
        common = math.gcd(rate, RATE)
        samples = resample_poly(samples, RATE // common, rate // common)
    if np.max(np.abs(samples)) < 0.001:
        raise ValueError("录音中未检测到声音。请检查麦克风后再试。")
    return samples


@lru_cache(maxsize=1)
def mandarin_voice():
    import sherpa_onnx as sherpa
    root = DATA / "models" / "mandarin"
    vits = sherpa.OfflineTtsVitsModelConfig(
        model=native_path(root / "model.int8.onnx"), lexicon=native_path(root / "lexicon.txt"),
        tokens=native_path(root / "tokens.txt"), dict_dir=native_path(root / "dict"))
    model = sherpa.OfflineTtsModelConfig(vits=vits, num_threads=2, provider="cpu")
    rules = ",".join(native_path(root / name) for name in ("phone.fst", "date.fst", "number.fst"))
    return sherpa.OfflineTts(sherpa.OfflineTtsConfig(model=model, rule_fsts=rules))


_ZH_REPLACE = str.maketrans({
    "①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5",
    "⑥": "6", "⑦": "7", "⑧": "8", "⑨": "9", "⑩": "10",
    "→": "，", "⇒": "，", "｜": "，", "|": "，", "/": "，", "：": "，", ":": "，",
    "「": " ", "」": " ", "『": " ", "』": " ", "【": " ", "】": " ",
    "［": " ", "］": " ", "（": "，", "）": "，", "(": "，", ")": "，",
    "～": " ", "〜": " ", "·": " ", "•": " ",
})


def _find_kokoro_files():
    """Locate Kokoro ONNX model & voices.bin in either speech models dir or workspace data/kokoro."""
    candidates = [
        DATA / "models" / "kokoro",
        ROOT.parent / "data" / "kokoro",
    ]
    model_names = ("kokoro-v1.0.int8.onnx", "kokoro-v1.0.fp16.onnx", "kokoro-v1.0.onnx")
    for folder in candidates:
        voices = folder / "voices-v1.0.bin"
        if not voices.is_file():
            continue
        for mname in model_names:
            model = folder / mname
            if model.is_file():
                return model, voices
    return None, None


def _find_parakeet_files(models_dir=None):
    """Locate Parakeet-TDT-CTC-0.6B-JA ONNX model & tokens.txt in speech models dir or workspace data/parakeet-ja."""
    candidates = []
    if models_dir is not None:
        candidates.append(Path(models_dir) / "parakeet-ja")
    for fallback in (DATA / "models" / "parakeet-ja", ROOT.parent / "data" / "parakeet-ja"):
        if fallback not in candidates:
            candidates.append(fallback)
    model_names = ("model.int8.onnx", "model.onnx")
    for folder in candidates:
        tokens = folder / "tokens.txt"
        if not tokens.is_file():
            continue
        for mname in model_names:
            model = folder / mname
            if model.is_file():
                return model, tokens
    return None, None


def ja_asr_backend(models_dir=None):
    """Return active Japanese ASR engine identifier without loading cold models."""
    model_path, tokens_path = _find_parakeet_files(models_dir)
    if model_path and tokens_path:
        return "parakeet-tdt_ctc-0.6b-ja"
    return "sensevoice"


def _find_funasr_nano_files(models_dir=None):
    """Locate Fun-ASR-Nano INT8/FP16/FP32 ONNX weights & Qwen3-0.6B tokenizer in speech models or workspace data/funasr-nano."""
    candidates = []
    if models_dir is not None:
        candidates.append(Path(models_dir) / "funasr-nano")
    for fallback in (DATA / "models" / "funasr-nano", ROOT.parent / "data" / "funasr-nano"):
        if fallback not in candidates:
            candidates.append(fallback)
    enc_names = ("encoder_adaptor.int8.onnx", "encoder_adaptor.onnx")
    llm_names = ("llm.int8.onnx", "llm.fp16.onnx", "llm.onnx")
    emb_names = ("embedding.int8.onnx", "embedding.onnx")
    for folder in candidates:
        tok_dir = folder / "Qwen3-0.6B"
        if not (tok_dir / "tokenizer.json").is_file():
            continue
        enc = next((folder / n for n in enc_names if (folder / n).is_file()), None)
        llm = next((folder / n for n in llm_names if (folder / n).is_file()), None)
        emb = next((folder / n for n in emb_names if (folder / n).is_file()), None)
        if enc and llm and emb:
            return enc, llm, emb, tok_dir
    return None


def zhja_asr_backend(models_dir=None):
    """Return active Mandarin-Japanese code-switching ASR engine identifier without loading cold models."""
    if _find_funasr_nano_files(models_dir):
        return "funasr-nano-2512-int8-cpu"
    return "sensevoice"


def _ensure_kokoro_site_packages():
    """Allow Kokoro/Misaki packages to live alongside weights when the speech venv is read-only."""
    for folder in (DATA / "models" / "kokoro" / "site-packages", ROOT.parent / "data" / "kokoro" / "site-packages"):
        if folder.is_dir():
            text_path = str(folder)
            if text_path not in sys.path:
                sys.path.append(text_path)


def _configure_espeak_paths():
    """Keep the Windows eSpeak DLL's narrow path relative to the classroom root."""
    if os.name != "nt":
        return
    import espeakng_loader

    # Phonemizer resolves its public data_path override to an absolute path.
    # At the DLL boundary, restore the ASCII relative spelling for our bundled
    # dictionary. A bad path can cause espeak_Initialize to exit the process.
    data = Path(espeakng_loader.get_data_path()).resolve()
    relative = native_path(data)
    if relative == str(data):
        return
    from phonemizer.backend.espeak.api import EspeakAPI
    original = EspeakAPI._data_path_argument

    def dictionary_path(path, version, tempdir=None):
        target = relative if Path(path).resolve() == data else path
        return original(target, version, tempdir)

    EspeakAPI._data_path_argument = staticmethod(dictionary_path)


@lru_cache(maxsize=1)
def kokoro_core():
    """Lazy-load shared Kokoro-82M ONNX runtime (supports ZH, JA, EN, and cross-lingual blending)."""
    model_path, voices_path = _find_kokoro_files()
    if not model_path or not voices_path:
        return None
    _ensure_kokoro_site_packages()
    try:
        from kokoro_onnx import Kokoro
        _configure_espeak_paths()
        return Kokoro(native_path(model_path), native_path(voices_path))
    except Exception as exc:
        print(f"Kokoro ONNX unavailable: {exc}", file=sys.stderr, flush=True)
        return None


@lru_cache(maxsize=1)
def kokoro_ja_g2p():
    _ensure_kokoro_site_packages()
    try:
        from misaki import ja as misaki_ja
        g2p_cls = getattr(misaki_ja, "JAG2P", None) or getattr(misaki_ja, "G2P", None)
        if g2p_cls is None:
            print("Kokoro JA G2P disabled: misaki.ja exposes neither JAG2P nor G2P", file=sys.stderr, flush=True)
            return None
        return g2p_cls()
    except Exception as exc:
        print(f"Kokoro JA G2P unavailable: {exc}", file=sys.stderr, flush=True)
        return None


@lru_cache(maxsize=1)
def kokoro_zh_g2p():
    _ensure_kokoro_site_packages()
    try:
        from misaki import zh as misaki_zh
        g2p_cls = getattr(misaki_zh, "ZHG2P", None) or getattr(misaki_zh, "G2P", None)
        if g2p_cls is None:
            return None
        return g2p_cls()
    except Exception as exc:
        print(f"Kokoro ZH G2P unavailable: {exc}", file=sys.stderr, flush=True)
        return None


@lru_cache(maxsize=1)
def kokoro_ja():
    """Backwards-compatible tuple (Kokoro, JAG2P) loader."""
    kokoro = kokoro_core()
    g2p = kokoro_ja_g2p() if kokoro is not None else None
    if kokoro is None or g2p is None:
        return None
    return kokoro, g2p


def ja_tts_backend():
    """Return active Japanese TTS engine identifier without blocking /health during startup warmup."""
    # The warmup thread loads Mandarin first. A probe arriving during that window
    # must not start a second, synchronous model load under the HTTP timeout.
    if not kokoro_ja.cache_info().currsize:
        return "kokoro-82m (warming)"
    if _KOKORO_LOCK.acquire(blocking=False):
        try:
            if kokoro_ja() is not None:
                return f"kokoro-82m ({_resolve_ja_voice()})"
            return "openjtalk"
        finally:
            _KOKORO_LOCK.release()
    return "kokoro-82m (warming)"


def _fetch_clone_voices():
    """Query the local GPU speech sidecar (SBV2 / Fish S2-Pro Q6_K / Fish S1-mini / F5-TTS / Kokoro FP16)."""
    try:
        with _LOCAL_OPENER.open(f"{VOICE_CLONE_URL}/v1/voices", timeout=1.2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if isinstance(data, dict) and data.get("ready"):
                return {
                    "ready": True,
                    "englishEngines": [v for v in ("f5", "fish", "s2pro") if v in data.get("englishEngines", [])],
                    "gpu": str(data.get("gpu") or data.get("device") or ""),
                    "activeHeavyEngine": str(data.get("activeHeavyEngine") or ""),
                    "warmingEngine": str(data.get("warmingEngine") or ""),
                    "kokoroGpu": bool(data.get("kokoroGpu")),
                    "sbv2Ready": bool(data.get("sbv2Ready")),
                    "sbv2Warmed": bool(data.get("sbv2Warmed")),
                    "sbv2JaVoices": list(data.get("sbv2JaVoices") or []),
                    "s2proReady": bool(data.get("s2proReady")),
                    "s2proWarmed": bool(data.get("s2proWarmed")),
                    "activeS2ProQuant": str(data.get("activeS2ProQuant") or ""),
                    "s2proQuants": list(data.get("s2proQuants") or []),
                    "s2proZhVoices": list(data.get("s2proZhVoices") or []),
                    "s2proJaVoices": list(data.get("s2proJaVoices") or []),
                    "fishReady": bool(data.get("fishReady")),
                    "fishWarmed": bool(data.get("fishWarmed")),
                    "fishZhVoices": list(data.get("fishZhVoices") or []),
                    "fishJaVoices": list(data.get("fishJaVoices") or []),
                    "f5Ready": bool(data.get("f5Ready")),
                    "f5Warmed": bool(data.get("f5Warmed")),
                    "f5Voices": list(data.get("f5Voices") or []),
                }
    except Exception:
        pass
    return {
        "ready": False,
        "gpu": "",
        "activeHeavyEngine": "",
        "warmingEngine": "",
        "kokoroGpu": False,
        "sbv2Ready": False,
        "sbv2Warmed": False,
        "sbv2JaVoices": [],
        "s2proReady": False,
        "s2proWarmed": False,
        "activeS2ProQuant": "",
        "s2proQuants": [],
        "s2proZhVoices": [],
        "s2proJaVoices": [],
        "fishReady": False,
        "fishWarmed": False,
        "fishZhVoices": [],
        "fishJaVoices": [],
        "f5Ready": False,
        "f5Warmed": False,
        "f5Voices": [],
    }


def warm_local_voice(voice="", zh_voice="", ja_voice="", engine_name="", release_heavy=False):
    """Ask the local GPU speech sidecar to asynchronously warm the selected voice engine(s)."""
    payload = json.dumps(
        {
            "voice": str(voice or "").strip(),
            "zhVoice": str(zh_voice or "").strip(),
            "jaVoice": str(ja_voice or "").strip(),
            "engine": str(engine_name or "").strip(),
            "releaseHeavy": bool(release_heavy),
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        f"{VOICE_CLONE_URL}/v1/warm",
        data=payload,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with _LOCAL_OPENER.open(req, timeout=2.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if isinstance(data, dict):
                return data
    except Exception as exc:
        return {"ok": False, "status": "unavailable", "error": str(exc)}
    return {"ok": False, "status": "unavailable"}


def _synth_kokoro_gpu(text, language, voice="", speed=1.0, blend_voice="", blend_ratio=0.0):
    """Accelerate Kokoro-82M via local RTX CUDA sidecar (~250ms) when available; return None to fall back to CPU."""
    global _GPU_KOKORO_DOWN_UNTIL
    now = time.monotonic()
    if now < _GPU_KOKORO_DOWN_UNTIL:
        return None, 0
    payload = json.dumps(
        {
            "text": text,
            "language": language,
            "voice": voice,
            "speed": speed,
            "blendVoice": blend_voice,
            "blendRatio": blend_ratio,
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        f"{VOICE_CLONE_URL}/v1/kokoro",
        data=payload,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with _LOCAL_OPENER.open(req, timeout=15) as resp:
            wav_bytes = resp.read()
        with wave.open(io.BytesIO(wav_bytes), "rb") as wav:
            rate = wav.getframerate()
            raw = wav.readframes(wav.getnframes())
        if not raw or rate <= 0:
            return None, 0
        return np.frombuffer(raw, dtype="<i2").astype(np.float32), int(rate)
    except Exception:
        # Back off briefly if GPU sidecar is not installed/running (e.g. CPU portable ZIP)
        _GPU_KOKORO_DOWN_UNTIL = now + 15.0
        return None, 0


def _synth_gpu_sidecar(endpoint, payload, timeout=75):
    """POST JSON payload to the local RTX GPU speech sidecar and decode 16-bit PCM WAV."""
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{VOICE_CLONE_URL}{endpoint}",
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with _LOCAL_OPENER.open(req, timeout=timeout) as resp:
        wav_bytes = resp.read()
    with wave.open(io.BytesIO(wav_bytes), "rb") as wav:
        rate = wav.getframerate()
        frames = wav.getnframes()
        raw = wav.readframes(frames)
    if not raw or rate <= 0:
        return None, 0
    return np.frombuffer(raw, dtype="<i2").astype(np.float32), int(rate)


def _synth_f5_zh(text, voice_id, speed=1.0):
    """Synthesize broadcast-grade standard Mandarin via local RTX F5-TTS v1 Base sidecar."""
    return _synth_gpu_sidecar("/v1/f5", {"text": text, "voice": voice_id, "speed": float(speed or 1.0)}, timeout=60)


def _synth_sbv2(text, voice_id, tone="calm", speed=1.0):
    """Synthesize 44.1 kHz native pitch-accent Japanese via local RTX Style-Bert-VITS2 sidecar."""
    return _synth_gpu_sidecar(
        "/v1/sbv2",
        {"text": text, "voice": voice_id, "tone": tone or "calm", "speed": float(speed or 1.0)},
        timeout=60,
    )


def _synth_s2pro(text, language, voice_id, tone="calm", speed=1.0):
    """Synthesize 44.1 kHz ZH/JA via local RTX Fish Audio S2-Pro Q6_K GGUF sidecar."""
    return _synth_gpu_sidecar(
        "/v1/s2pro",
        {"text": text, "language": language, "voice": voice_id, "tone": tone or "calm", "speed": float(speed or 1.0)},
        timeout=95,
    )


def _synth_fish(text, language, voice_id, tone="calm", speed=1.0):
    """Synthesize 44.1 kHz ZH/JA via local RTX Fish Audio OpenAudio S1-mini sidecar."""
    return _synth_gpu_sidecar(
        "/v1/fish",
        {"text": text, "language": language, "voice": voice_id, "tone": tone or "calm", "speed": float(speed or 1.0)},
        timeout=75,
    )


def list_local_voices():
    """Return available offline ZH, JA, and local GPU voices (SBV2 + Fish S2-Pro Q6_K + Fish S1-mini + F5-TTS + Kokoro)."""
    with _KOKORO_LOCK:
        kokoro = kokoro_core()
        ja_ready = kokoro is not None and kokoro_ja_g2p() is not None
        zh_ready = kokoro is not None and kokoro_zh_g2p() is not None
        available_kokoro = set(kokoro.get_voices()) if kokoro is not None else set()

    clone_info = _fetch_clone_voices()
    sbv2_ja = clone_info["sbv2JaVoices"]
    s2pro_zh = clone_info["s2proZhVoices"]
    s2pro_ja = clone_info["s2proJaVoices"]
    fish_zh = clone_info["fishZhVoices"]
    fish_ja = clone_info["fishJaVoices"]
    f5_voices = clone_info["f5Voices"]

    zh_voices = list(s2pro_zh) + list(fish_zh) + list(f5_voices)
    zh_meta = [
        ("zf_xiaoxiao", "晓晓 (Kokoro 女 · 标准普通话)", "female"),
        ("zf_xiaoyi", "晓伊 (Kokoro 女 · 温柔普通话)", "female"),
        ("zm_yunxi", "云希 (Kokoro 男 · 清朗普通话)", "male"),
        ("zm_yunjian", "云健 (Kokoro 男 · 沉稳普通话)", "male"),
        ("zm_yunxia", "云夏 (Kokoro 男 · 年轻普通话)", "male"),
        ("zm_yunyang", "云扬 (Kokoro 男 · 播报普通话)", "male"),
        ("zf_xiaoni", "晓妮 (Kokoro 女 · 陕西口音)", "female"),
        ("zf_xiaobei", "晓贝 (Kokoro 女 · 东北口音)", "female"),
    ]
    if zh_ready:
        for vid, label, gender in zh_meta:
            if vid in available_kokoro:
                zh_voices.append({"id": vid, "name": label, "engine": "kokoro", "gender": gender, "blendable": True})
    zh_voices.append({"id": "melo_zh", "name": "MeloTTS 离线中文女声（无独显备用）", "engine": "melo", "gender": "female", "blendable": False})

    ja_meta = [
        ("jf_alpha", "Alpha (Kokoro 女 · 清亮标准)", "female"),
        ("jf_gongitsune", "Gongitsune (Kokoro 女 · 柔和叙事)", "female"),
        ("jf_nezumi", "Nezumi (Kokoro 女 · 轻快活泼)", "female"),
        ("jf_tebukuro", "Tebukuro (Kokoro 女 · 温润沉稳)", "female"),
        ("jm_kumo", "Kumo (Kokoro 男 · 沉稳清晰)", "male"),
    ]
    ja_voices = list(sbv2_ja) + list(s2pro_ja) + list(fish_ja)
    if ja_ready:
        for vid, label, gender in ja_meta:
            if vid in available_kokoro:
                ja_voices.append({"id": vid, "name": label, "engine": "kokoro", "gender": gender, "blendable": True})
    ja_voices.append({"id": "openjtalk", "name": "OpenJTalk Mei (旧版机械音对比)", "engine": "openjtalk", "gender": "female", "blendable": False})

    default_zh = (
        f5_voices[0]["id"]
        if clone_info["sbv2Ready"] and clone_info["f5Ready"] and f5_voices
        else fish_zh[0]["id"]
        if clone_info["fishReady"] and fish_zh
        else f5_voices[0]["id"]
        if clone_info["f5Ready"] and f5_voices
        else ("zf_xiaoxiao" if zh_ready else DEFAULT_ZH_VOICE)
    )
    default_ja = (
        sbv2_ja[0]["id"]
        if clone_info["sbv2Ready"] and sbv2_ja
        else fish_ja[0]["id"]
        if clone_info["fishReady"] and fish_ja
        else _resolve_ja_voice()
    )
    return {
        "kokoroReady": ja_ready,
        "kokoroZhReady": zh_ready,
        "kokoroGpu": clone_info["kokoroGpu"],
        "sbv2Ready": bool(clone_info.get("sbv2Ready")),
        "sbv2Warmed": bool(clone_info.get("sbv2Warmed")),
        "s2proReady": bool(clone_info.get("s2proReady")),
        "s2proWarmed": bool(clone_info.get("s2proWarmed")),
        "activeS2ProQuant": str(clone_info.get("activeS2ProQuant") or ""),
        "s2proQuants": list(clone_info.get("s2proQuants") or []),
        "fishReady": bool(clone_info.get("fishReady")),
        "fishWarmed": bool(clone_info.get("fishWarmed")),
        "f5Ready": bool(clone_info.get("f5Ready")),
        "f5Warmed": bool(clone_info.get("f5Warmed")),
        "cloneReady": bool(clone_info.get("ready")),
        "cloneGpu": str(clone_info.get("gpu") or ""),
        "activeHeavyEngine": str(clone_info.get("activeHeavyEngine") or ""),
        "warmingEngine": str(clone_info.get("warmingEngine") or ""),
        "defaultZhVoice": default_zh,
        "defaultJaVoice": default_ja,
        "zhVoices": zh_voices,
        "jaVoices": ja_voices,
        "allKokoroVoices": sorted(available_kokoro),
        "englishEngines": ["kokoro", *clone_info.get("englishEngines", [])] if available_kokoro else [],
    }


def warm_voices():
    """Thread-safe startup pre-warm for Mandarin MeloTTS and Japanese/Chinese Kokoro neural TTS."""
    with _MANDARIN_LOCK:
        try:
            mandarin_voice()
        except Exception as exc:
            print(f"Mandarin TTS warmup skipped: {exc}", file=sys.stderr, flush=True)
    with _KOKORO_LOCK:
        try:
            if kokoro_ja() is not None:
                zh_ok = kokoro_zh_g2p() is not None
                print(
                    f"Japanese neural TTS ready: Kokoro-82M ({_resolve_ja_voice()})"
                    + (" + Kokoro ZH cross-lingual blending" if zh_ok else ""),
                    flush=True,
                )
        except Exception as exc:
            print(f"Kokoro TTS warmup skipped: {exc}", file=sys.stderr, flush=True)


def warm_mandarin():
    """Backwards-compatible alias for warm_voices()."""
    warm_voices()


def _normalize_zh_tts(text):
    cleaned = text.translate(_ZH_REPLACE)
    cleaned = re.sub(r"(\d+(?:\.\d+)?)\s*%", r"百分之\1", cleaned)
    cleaned = re.sub(r"[%#@*_`~^\\]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ，,。、")
    return cleaned


def _silent_wav(rate=RATE, duration_ms=120):
    frames = max(1, int(rate * duration_ms / 1000))
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, int(rate), 0, "NONE", "not compressed"))
        wav.writeframes(bytes(frames * 2))
    return out.getvalue()


def _normalize_pcm_rms(samples, target_rms=3600.0, max_peak=29500.0):
    """Match perceived loudness across MeloTTS, Kokoro ZH/JA, OpenJTalk, and Qwen3-TTS clone."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.size == 0:
        return arr
    # Measure RMS over active non-silent samples so trailing silence does not skew loudness
    active = arr[np.abs(arr) > 120.0]
    rms = float(np.sqrt(np.mean(active * active))) if active.size > 64 else float(np.sqrt(np.mean(arr * arr)))
    if rms < 1.0:
        return arr
    gain = min(target_rms / rms, 8.0)
    peak = float(np.max(np.abs(arr)))
    if peak * gain > max_peak:
        gain = max_peak / peak
    return arr * gain


def _trim_silence_edges(samples, rate, lead_ms=30, trail_ms=40):
    """Trim excess leading/trailing silence while preserving soft initial consonants and short-word context."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.size < int(int(rate) * 0.75):
        return arr
    peak = float(np.max(np.abs(arr)))
    if peak < 120.0:
        return arr
    thresh = max(100.0, peak * 0.01)
    active = np.flatnonzero(np.abs(arr) > thresh)
    if active.size == 0:
        return arr
    lead = int(int(rate) * lead_ms / 1000)
    trail = int(int(rate) * trail_ms / 1000)
    start = max(0, int(active[0]) - lead)
    end = min(arr.size, int(active[-1]) + 1 + trail)
    return arr[start:end]


def _pcm16_wav(samples, rate):
    trimmed = _trim_silence_edges(samples, rate)
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 2, int(rate), 0, "NONE", "not compressed"))
        wav.writeframes(np.clip(trimmed, -32768, 32767).astype("<i2").tobytes())
    return out.getvalue()


def _resample_audio(samples, src_rate, dst_rate):
    samples = np.asarray(samples, dtype=np.float32)
    if len(samples) == 0 or src_rate == dst_rate:
        return samples
    common = math.gcd(int(src_rate), int(dst_rate))
    return resample_poly(samples, int(dst_rate) // common, int(src_rate) // common).astype(np.float32)


def _resolve_ja_voice(voice=""):
    v = (voice or "").strip().lower()
    if v in KOKORO_JA_VOICES:
        return v
    if DEFAULT_JA_VOICE in KOKORO_JA_VOICES:
        return DEFAULT_JA_VOICE
    return "jf_alpha"


def _resolve_kokoro_style(kokoro, primary_voice, fallback_voice, blend_voice="", blend_ratio=0.0):
    available = set(kokoro.get_voices())
    primary = (primary_voice or "").strip().lower()
    if primary not in available:
        primary = fallback_voice if fallback_voice in available else next(iter(available))
    ratio = max(0.0, min(1.0, float(blend_ratio or 0.0)))
    partner = (blend_voice or "").strip().lower()
    if ratio > 0.0 and partner in available and partner != primary:
        v1 = kokoro.get_voice_style(primary)
        v2 = kokoro.get_voice_style(partner)
        return ((1.0 - ratio) * v1 + ratio * v2).astype(np.float32)
    return primary


def _synth_kokoro(text, language, voice="", speed=1.0, blend_voice="", blend_ratio=0.0):
    # Prefer local RTX CUDA FP16 sidecar (~250ms); fall back seamlessly to local CPU ONNX.
    gpu_pcm, gpu_rate = _synth_kokoro_gpu(
        text, language, voice=voice, speed=speed, blend_voice=blend_voice, blend_ratio=blend_ratio
    )
    if gpu_pcm is not None and len(gpu_pcm) > 0 and gpu_rate > 0:
        return gpu_pcm, gpu_rate
    with _KOKORO_LOCK:
        kokoro = kokoro_core()
        if kokoro is None:
            return None, 0
        g2p = kokoro_ja_g2p() if language == "ja" else kokoro_zh_g2p()
        if g2p is None:
            return None, 0
        out = g2p(text)
        phonemes = out[0] if isinstance(out, tuple) else str(out or "")
        if language == "zh":
            phonemes = phonemes.translate(_ZH_PUNCT_FOR_KOKORO)
            phonemes = re.sub(r"\s+", " ", phonemes)
        phonemes = phonemes.strip()
        if not phonemes:
            return None, 0
        fallback = _resolve_ja_voice() if language == "ja" else "zf_xiaoxiao"
        style = _resolve_kokoro_style(kokoro, voice, fallback, blend_voice=blend_voice, blend_ratio=blend_ratio)
        samples, rate = kokoro.create(
            phonemes,
            voice=style,
            speed=speed,
            is_phonemes=True,
        )
    if samples is None or len(samples) == 0 or int(rate or 0) <= 0:
        return None, 0
    return np.asarray(samples, dtype=np.float32) * 32767.0, int(rate)


def _synth_ja_kokoro(text, voice="", speed=1.0, blend_voice="", blend_ratio=0.0):
    return _synth_kokoro(text, "ja", voice=voice, speed=speed, blend_voice=blend_voice, blend_ratio=blend_ratio)


_JA_KANJI_RE = re.compile(r"[\u4e00-\u9fff々〆ヵヶ]")
_JA_INLINE_FURI_RE = re.compile(r"([一-鿿々〆]+)([ぁ-ゖ]*)[（(]([ぁ-ゖァ-ヶー]+)[）)]")
_JA_BRACE_FURI_RE = re.compile(r"\{([一-鿿々〆]+)\|([ぁ-ゖァ-ヶー]+)\}")


def _katakana_to_hiragana(text):
    return "".join(chr(ord(ch) - 0x60) if 0x30A1 <= ord(ch) <= 0x30F6 else ch for ch in text)


def _resolve_furigana(text, use_reading=True):
    """Bind kana only to the immediately preceding kanji and its matching okurigana."""
    def inline(match):
        word, tail, reading = match.groups()
        kana = _katakana_to_hiragana(reading)
        if not kana.endswith(tail) or len(kana) <= len(tail):
            return match.group(0)
        return kana if use_reading else word + tail

    # Handle brace readings last. Their replacement must not become part of
    # the surface text of the next inline annotation.
    text = _JA_INLINE_FURI_RE.sub(inline, text)
    return _JA_BRACE_FURI_RE.sub(lambda m: m.group(2 if use_reading else 1), text)


def ja_reading_tokens(text):
    """Return dictionary spelling and word boundaries for display, never synthesized phones."""
    with _JTALK_LOCK:
        features = open_jtalk().run_frontend(text)
    tokens = []
    offset = 0
    for feature in features:
        surface = feature.get("string") or ""
        if not surface or feature.get("pos") == "記号":
            continue
        # OpenJTalk rewrites numbers and punctuation. Keep the original characters in gaps.
        start = text.find(surface, offset)
        if start == -1:
            continue
        if start > offset:
            tokens.append({"text": text[offset:start]})
        offset = start + len(surface)
        token = {"text": surface}
        reading = feature.get("read")
        if reading and _JA_KANJI_RE.search(surface) and re.fullmatch(r"[ァ-ヶー]+", reading):
            token["kana"] = _katakana_to_hiragana(reading)
        if feature.get("pos") == "助詞" and feature.get("pos_group1") == "接続助詞" and surface in ("て", "で"):
            token["suffix"] = True
        elif feature.get("pos") == "助詞":
            token["particle"] = True
        if feature.get("pos") == "助動詞" or feature.get("pos_group1") == "接尾":
            token["suffix"] = True
        tokens.append(token)
    if offset < len(text):
        tokens.append({"text": text[offset:]})
    return tokens


def ja_kanji_to_kana(text):
    """Convert Japanese Kanji into contextual Hiragana via OpenJTalk MeCab so bilingual TTS never reads Kanji as Chinese."""
    raw = str(text or "")
    if not raw.strip():
        return raw
    # 1. Explicit inline furigana like 大丈夫（だいじょうぶ） or {切|き} takes top priority.
    replaced = _resolve_furigana(raw)
    if not _JA_KANJI_RE.search(replaced):
        return replaced
    try:
        with _JTALK_LOCK:
            features = open_jtalk().run_frontend(replaced)
    except Exception as exc:
        print(f"ja_kanji_to_kana fallback: {exc}", file=sys.stderr, flush=True)
        return replaced
    parts = []
    for feat in features:
        surf = feat.get("string") or ""
        read = feat.get("read") or ""
        if _JA_KANJI_RE.search(surf) and read and read != "*":
            parts.append(_katakana_to_hiragana(read))
        else:
            parts.append(surf)
    converted = "".join(parts).strip()
    return converted or replaced


def _normalize_ja_tts(text, kanji_to_kana=False):
    text = re.sub(r"[（(]\s*[_＿]*\s*[）)]|[_＿]{2,}|…+|\.{3,}", "、", text)
    text = re.sub(r"[。！？!?]+(?=[」』”][ぁ-ゖァ-ヶ、。！？!?])", "", text)
    text = re.sub(r"[「『“][っッ][」』”]", "ちいさいつ", text)
    text = re.sub(r"[「『“]ー[」』”]", "ちょうおん", text)
    text = re.sub(r"[「」『』“”]", "", text)
    if re.fullmatch(r"[っッ][。！？!?]*", text):
        return "ちいさいつ"
    if re.fullmatch(r"ー+[。！？!?]*", text):
        return "ちょうおん"
    if kanji_to_kana:
        cleaned = ja_kanji_to_kana(text)
    else:
        cleaned = _resolve_furigana(text, use_reading=False)
    cleaned = re.sub(r"[［］\[\]（）()　]+", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _synth_segment_pcm(text, language, speed=1.0, voice="", blend_voice="", blend_ratio=0.0, tone="calm", kanji_to_kana=True):
    pcm, rate, _ = _synth_segment_pcm_meta(
        text,
        language,
        speed=speed,
        voice=voice,
        blend_voice=blend_voice,
        blend_ratio=blend_ratio,
        tone=tone,
        kanji_to_kana=kanji_to_kana,
    )
    return pcm, rate


def english_turns(text, voice="", partner=""):
    first = (voice or "bf_emma").strip().lower()
    if not re.fullmatch(r"[ab][fm]_[a-z]+", first):
        raise ValueError("请选择 Kokoro 的美式或英式英语音色。")
    if first.startswith("a"):
        second = "am_michael" if first.startswith("af_") else "af_heart"
    else:
        second = "bm_george" if first.startswith("bf_") else "bf_emma"
    turns = re.split(r"(?m)(?=^[A-Z]:[ \t]*)", text.strip())
    if len(turns) > 41:
        raise ValueError("一次最多朗读 40 轮对话。")
    if partner:
        if not re.fullmatch(r"[ab][fm]_[a-z]+", partner) or partner == first:
            raise ValueError("请为英语对话选择不同的主声和搭档。")
        second = partner
    result = []
    speakers = [first, second]
    for turn in turns:
        label = re.match(r"^([A-Z]):\s*", turn)
        index = ord(label[1]) - ord("A") if label else 0
        line = turn[label.end():].strip() if label else turn.strip()
        if not re.search(r"[a-zA-Z0-9]", line):
            continue
        with _KOKORO_LOCK:
            model = kokoro_core()
            if model is None:
                raise ValueError("英语听力需要本机 Kokoro 模型。")
            if index >= len(speakers):
                # Keep the same accent and a deterministic voice for each participant.
                speakers.extend(sorted(v for v in model.get_voices()
                                       if v.startswith((first[0] + "f_", first[0] + "m_"))
                                       and v not in speakers))
            speaker = speakers[index % len(speakers)]
            if (voice or partner) and speaker not in model.get_voices():
                raise ValueError("本机 Kokoro 没有该英语音色。")
            result.append((speaker, line))
    if not result:
        raise ValueError("请提供英文朗读文本。")
    return result


def _english_reading(text, speed, voice="", partner=""):
    """Render a complete listening passage without speaking the role labels."""
    parts = []
    rate = 0
    for speaker, line in english_turns(text, voice, partner):
        lang = "en-us" if speaker.startswith("a") else "en-gb"
        with _KOKORO_LOCK:
            model = kokoro_core()
            samples, hz = model.create(line, voice=speaker, speed=speed, lang=lang)
        if samples is None or len(samples) == 0 or not hz or (rate and rate != hz):
            raise ValueError("未能生成完整的英语录音。")
        rate = int(hz)
        if parts:
            parts.append(np.zeros(round(rate * 0.35), dtype=np.float32))
        parts.append(_normalize_pcm_rms(np.asarray(samples, dtype=np.float32) * 32767))
    if not parts:
        raise ValueError("请提供英文朗读文本。")
    return np.concatenate(parts), rate, "kokoro-en"


def _synth_segment_pcm_meta(text, language, speed=1.0, voice="", blend_voice="", blend_ratio=0.0, tone="calm", kanji_to_kana=True):
    spd = max(0.5, min(2.0, float(speed or 1.0)))
    if language == "en":
        return _english_reading(text, spd, voice)
    req_voice = (voice or "").strip()
    req_voice_lower = req_voice.lower()
    if language == "zh":
        cleaned = _normalize_zh_tts(text)
        if not cleaned or not re.search(r"[A-Za-z0-9\u4e00-\u9fff]", cleaned):
            return None, 0, "silent"
        effective_zh = req_voice_lower or DEFAULT_ZH_VOICE.strip().lower()
        if effective_zh.startswith(("fish:", "s2pro:")) and re.fullmatch(r"[一-鿿]", cleaned):
            effective_zh = "zf_xiaoxiao"
        zh_vid = req_voice or DEFAULT_ZH_VOICE.strip()
        if effective_zh.startswith("s2pro:"):
            try:
                pcm, rate = _synth_s2pro(cleaned, "zh", zh_vid, tone=tone, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"fish-s2:{zh_vid}"
            except Exception as exc:
                print(f"Fish S2-Pro ZH synth failed, falling back to Kokoro/MeloTTS: {exc}", file=sys.stderr, flush=True)
                effective_zh = "zf_xiaoxiao"
        elif effective_zh.startswith("fish:"):
            try:
                pcm, rate = _synth_fish(cleaned, "zh", zh_vid, tone=tone, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"fish-s1:{zh_vid}"
            except Exception as exc:
                print(f"Fish S1-mini ZH synth failed, falling back to Kokoro/MeloTTS: {exc}", file=sys.stderr, flush=True)
                effective_zh = "zf_xiaoxiao"
        elif effective_zh.startswith("f5:"):
            try:
                pcm, rate = _synth_f5_zh(cleaned, zh_vid, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"f5-tts:{zh_vid}"
            except Exception as exc:
                print(f"F5-TTS ZH synth failed, falling back to Kokoro/MeloTTS: {exc}", file=sys.stderr, flush=True)
                effective_zh = "zf_xiaoxiao"
        if effective_zh and effective_zh != "melo_zh":
            try:
                audio, rate = _synth_kokoro(
                    cleaned,
                    "zh",
                    voice=effective_zh,
                    speed=spd,
                    blend_voice=blend_voice,
                    blend_ratio=blend_ratio,
                )
                if audio is not None and len(audio) > 0 and rate > 0:
                    tag = f"kokoro-zh:{effective_zh}"
                    if blend_voice and float(blend_ratio or 0) > 0:
                        tag += f"+{blend_voice}@{round(float(blend_ratio) * 100)}%"
                    return _normalize_pcm_rms(audio), rate, tag
            except Exception as exc:
                print(f"Kokoro ZH synth failed, falling back to MeloTTS: {exc}", file=sys.stderr, flush=True)
        with _MANDARIN_LOCK:
            generated = mandarin_voice().generate(cleaned, sid=0, speed=spd)
        samples = getattr(generated, "samples", None)
        rate = int(getattr(generated, "sample_rate", 0) or 0)
        if not samples or rate <= 0:
            return None, 0, "silent"
        return _normalize_pcm_rms(np.asarray(samples, dtype=np.float32) * 32767.0), rate, "melo-zh"
    if language == "ja":
        effective_ja = req_voice_lower or DEFAULT_JA_VOICE.strip().lower()
        # Native Japanese Style-Bert-VITS2 uses Japanese DeBERTa + OpenJTalk pitch-accent on original Kanji+Kana;
        # keep Kanji intact (strip inline furigana annotations only) so homophone pitch accents stay 100% accurate.
        use_k2k = False if effective_ja.startswith("sbv2:") else kanji_to_kana
        cleaned = _normalize_ja_tts(text, kanji_to_kana=use_k2k)
        if not cleaned or not re.search(r"[A-Za-z0-9\u3040-\u30ff\u4e00-\u9fff]", cleaned):
            return None, 0, "silent"
        # Generative autoregressive voices can continue a lone particle such as を for several seconds.
        if effective_ja.startswith(("fish:", "s2pro:")) and re.fullmatch(r"[ぁ-ゖァ-ヶ][。！？!?]*", cleaned):
            effective_ja = "jf_alpha"
        ja_vid = req_voice or DEFAULT_JA_VOICE.strip()
        if effective_ja.startswith("sbv2:"):
            try:
                pcm, rate = _synth_sbv2(cleaned, ja_vid, tone=tone, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"sbv2:{ja_vid}"
            except Exception as exc:
                print(f"Style-Bert-VITS2 JA synth failed, falling back to Kokoro/OpenJTalk: {exc}", file=sys.stderr, flush=True)
                effective_ja = _resolve_ja_voice()
        elif effective_ja.startswith("s2pro:"):
            try:
                pcm, rate = _synth_s2pro(cleaned, "ja", ja_vid, tone=tone, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"fish-s2:{ja_vid}"
            except Exception as exc:
                print(f"Fish S2-Pro JA synth failed, falling back to Kokoro/OpenJTalk: {exc}", file=sys.stderr, flush=True)
                effective_ja = _resolve_ja_voice()
        elif effective_ja.startswith("fish:"):
            try:
                pcm, rate = _synth_fish(cleaned, "ja", ja_vid, tone=tone, speed=spd)
                if pcm is not None and len(pcm) > 0 and rate > 0:
                    return _normalize_pcm_rms(pcm), rate, f"fish-s1:{ja_vid}"
            except Exception as exc:
                print(f"Fish S1-mini JA synth failed, falling back to Kokoro/OpenJTalk: {exc}", file=sys.stderr, flush=True)
                effective_ja = _resolve_ja_voice()
        if effective_ja != "openjtalk":
            # Prefer Kokoro-82M neural Japanese voice; fall back cleanly to OpenJTalk if unavailable.
            try:
                audio, rate = _synth_kokoro(
                    cleaned,
                    "ja",
                    voice=effective_ja,
                    speed=spd,
                    blend_voice=blend_voice,
                    blend_ratio=blend_ratio,
                )
                if audio is not None and len(audio) > 0 and rate > 0:
                    tag = f"kokoro-ja:{effective_ja or _resolve_ja_voice()}"
                    if blend_voice and float(blend_ratio or 0) > 0:
                        tag += f"+{blend_voice}@{round(float(blend_ratio) * 100)}%"
                    return _normalize_pcm_rms(audio), rate, tag
            except Exception as exc:
                print(f"Kokoro JA synth failed, falling back to OpenJTalk: {exc}", file=sys.stderr, flush=True)
        with _JTALK_LOCK:
            try:
                audio, rate = open_jtalk().tts(cleaned, speed=spd)
            except TypeError:
                audio, rate = open_jtalk().tts(cleaned)
        if audio is None or len(audio) == 0 or int(rate or 0) <= 0:
            return None, 0, "silent"
        return _normalize_pcm_rms(np.asarray(audio, dtype=np.float32)), int(rate), "openjtalk"
    raise ValueError("示范朗读支持中文和日语。")


def _split_bilingual_segments(text, voice=""):
    """Split arbitrary text into (lang, chunk) pairs for seamless ZH/JA synthesis."""
    cleaned = re.sub(r"[*_`#]+", "", text).strip()
    if not cleaned:
        return []
    voice_lower = (voice or "").strip().lower()
    prefer_ja = voice_lower.startswith(("jf_", "jm_", "ja"))

    if prefer_ja:
        raw_parts = [("ja", cleaned)]
    else:
        # Check if the text looks predominantly Japanese (contains kana with few non-Japanese hints)
        has_kana = bool(re.search(r"[\u3040-\u30ff]", cleaned))
        if not has_kana:
            raw_parts = [("zh", cleaned)]
        else:
            raw_parts = []
            for part in re.split(r"(「[^」]*[\u3040-\u30ff][^」]*」)", cleaned):
                if not part:
                    continue
                if re.match(r"^「[^」]*[\u3040-\u30ff][^」]*」$", part):
                    raw_parts.append(("ja", part[1:-1]))
                else:
                    # Collapse inline Japanese word+furigana (e.g. 切る（きる）) into a single JA reading
                    # so Kanji+okurigana is never split as Chinese + Japanese or read twice.
                    collapsed = re.sub(
                        r"(?:^|(?<=[\s「」『』【】（）()、，,。；;：:·•・/｜|]))"
                        r"([\u4e00-\u9fff々〆ヵヶ]*[\u3040-\u30ffー]+[\u4e00-\u9fff々〆ヵヶ\u3040-\u30ffー]*)"
                        r"[（(]([\u3040-\u30ffー・\s]+)[）)]",
                        lambda m: m.group(2).strip(),
                        part,
                    )
                    for sub in re.split(r"([～〜]?[\u3040-\u30ffー]+(?:[・、\s]?[\u3040-\u30ffー]+)*)", collapsed):
                        if not sub:
                            continue
                        lang = "ja" if re.search(r"[\u3040-\u30ff]", sub) else "zh"
                        raw_parts.append((lang, sub))

    # Split along natural sentence boundaries first, then clause punctuation if a sentence is long.
    max_len = 58
    chunks = []
    for lang, part in raw_parts:
        sentences = re.findall(r"[^。！？!?；;\n]+[。！？!?；;\n]+[」』”’）\)]*|[^。！？!?；;\n]+", part) or [part]
        for sent in sentences:
            sent = sent.strip()
            if not sent:
                continue
            if len(sent) <= max_len:
                chunks.append((lang, sent))
                continue
            clauses = re.findall(r"[^，,：:—…]+[，,：:—…]+[」』”’）\)]*|[^，,：:—…]+", sent) or [sent]
            buf = ""
            for clause in clauses:
                if buf and len(buf) + len(clause) > max_len:
                    if buf.strip():
                        chunks.append((lang, buf.strip()))
                    buf = ""
                if len(clause) <= max_len:
                    buf += clause
                else:
                    if buf.strip():
                        chunks.append((lang, buf.strip()))
                        buf = ""
                    for i in range(0, len(clause), max_len):
                        piece = clause[i : i + max_len].strip()
                        if piece:
                            chunks.append((lang, piece))
            if buf.strip():
                chunks.append((lang, buf.strip()))
    return chunks


def synthesize_bilingual_wav(text, voice="", speed=1.0, blend_voice="", blend_ratio=0.0):
    """OpenAI-compatible /v1/audio/speech synthesizer for the classroom languages."""
    out_rate = 24000
    pause = np.zeros(int(out_rate * 0.08), dtype=np.float32)
    pieces = []
    req_voice = (voice or "").strip().lower()
    # The ZH/JA segmenter treats text without kana as Chinese. Only route Latin
    # text with an English voice to eSpeak, preserving cross-language ZH/JA styles.
    if (re.fullmatch(r"[ab][fm]_[a-z]+", req_voice)
            and re.search(r"[A-Za-z0-9]", text)
            and not re.search(r"[\u3040-\u30ff\u3400-\u9fff]", text)):
        return reference_wav(text, "en", voice=req_voice, speed=speed)
    for lang, chunk in _split_bilingual_segments(text, voice=req_voice):
        seg_voice = req_voice
        seg_blend = blend_voice
        seg_ratio = blend_ratio
        if lang == "ja" and req_voice.startswith(("zf_", "zm_")):
            # Gender-match JA voice & apply subtle cross-lingual timbre blend when caller selected a Kokoro ZH voice.
            seg_voice = "jm_kumo" if req_voice.startswith("zm_") else _resolve_ja_voice()
            if not seg_blend:
                seg_blend = req_voice
                seg_ratio = seg_ratio or 0.3
        elif lang == "zh" and req_voice.startswith(("jf_", "jm_")):
            seg_voice = "zm_yunxi" if req_voice.startswith("jm_") else "zf_xiaoxiao"
            if not seg_blend:
                seg_blend = req_voice
                seg_ratio = seg_ratio or 0.3
        pcm, rate = _synth_segment_pcm(
            chunk, lang, speed=speed, voice=seg_voice, blend_voice=seg_blend, blend_ratio=seg_ratio
        )
        if pcm is None or rate <= 0:
            continue
        if pieces:
            pieces.append(pause)
        pieces.append(_resample_audio(pcm, rate, out_rate))
    if not pieces:
        return _silent_wav(rate=out_rate)
    return _pcm16_wav(np.concatenate(pieces), out_rate)


def reference_wav_with_meta(
    text, language="ja", voice="", speed=1.0, blend_voice="", blend_ratio=0.0, tone="calm", kanji_to_kana=True,
    english_engine="", partner="", purpose="example", cancelled=None,
):
    if language == "en" and english_engine:
        from english_tts import render
        pcm, rate, actual = render(text, voice, partner, speed, english_engine, purpose, cancelled)
        return _pcm16_wav(pcm, rate), actual
    pcm, rate, actual = _synth_segment_pcm_meta(
        text,
        language,
        speed=speed,
        voice=voice,
        blend_voice=blend_voice,
        blend_ratio=blend_ratio,
        tone=tone,
        kanji_to_kana=kanji_to_kana,
    )
    if pcm is None or rate <= 0:
        return _silent_wav(), actual
    return _pcm16_wav(pcm, rate), actual


def reference_wav(text, language="ja", voice="", speed=1.0, blend_voice="", blend_ratio=0.0, tone="calm", kanji_to_kana=True):
    wav, _ = reference_wav_with_meta(
        text,
        language=language,
        voice=voice,
        speed=speed,
        blend_voice=blend_voice,
        blend_ratio=blend_ratio,
        tone=tone,
        kanji_to_kana=kanji_to_kana,
    )
    return wav


def compare_phones(expected, heard):
    """Minimum-edit alignment; offsets refer to the expected phoneme sequence."""
    if not expected or not heard:
        raise ValueError("未能提取可比较的日语音素，请重新朗读。")
    rows, cols = len(expected), len(heard)
    cost = [list(range(cols + 1))]
    for i, target in enumerate(expected, 1):
        prev = cost[-1]
        row = [i]
        for j, actual in enumerate(heard, 1):
            row.append(min(prev[j-1] + (target != actual), prev[j] + 1, row[-1] + 1))
        cost.append(row)
    i, j = rows, cols
    edits = []
    while i or j:
        if i and j and cost[i][j] == cost[i-1][j-1] + (expected[i-1] != heard[j-1]):
            i, j = i-1, j-1
            if expected[i] != heard[j]:
                edits.append(dict(at=i, expected=expected[i], heard=heard[j]))
        elif i and cost[i][j] == cost[i-1][j] + 1:
            i -= 1
            edits.append(dict(at=i, expected=expected[i], heard=""))
        else:
            j -= 1
            edits.append(dict(at=i, expected="", heard=heard[j]))
    edits.reverse()
    score = round(100 * max(0, 1 - len(edits) / rows))
    completeness = round(100 * (1 - sum(not edit["heard"] for edit in edits) / rows))
    return ({"pronScore": score, "accuracyScore": score, "completenessScore": completeness},
            {"expected": expected, "heard": heard, "edits": edits})


def speech_phones(symbols):
    # OpenJTalk marks devoiced vowels in upper case. Both are accepted here.
    skip = {"PAD", "UNK", "SOS", "EOS", "sil", "pau", "sp", "|", ""}
    return [s.lower() if s in ("I", "U") else s for s in symbols if s not in skip]


_ASCII_ONLY_ASR_RE = re.compile(r"^[A-Za-z0-9\s.,!?'\-\"。、！？「」『』（）()]+$")
_LATIN_ASR_RE = re.compile(r"[A-Za-z]")
_CJK_OR_KANA_RE = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")
_HANGUL_ASR_RE = re.compile(r"[\uac00-\ud7a3]")
_IU_VERB_TEXT_RE = re.compile(r"(?:言う|いう)")
_CJK_INTERSPACE_RE = re.compile(
    r"(?<=[\u3001-\u30ff\u3400-\u9fff\uff01-\uffef])\s+(?=[\u3001-\u30ff\u3400-\u9fff\uff01-\uffef])"
)
_ZH_ONLY_HINT_RE = re.compile(
    r"[这那什怎吗呢吧哪们没很还给让把被从向跟对说听读写觉得喜欢意思老师请问为什么怎么什么哪里]"
)


def _clean_parakeet_ja_text(raw_text):
    cleaned = re.sub(r"<\|[^|]*\|>", "", raw_text or "").strip()
    if not cleaned:
        return ""
    return _CJK_INTERSPACE_RE.sub("", cleaned).strip()


def _clean_funasr_nano_text(raw_text):
    cleaned = re.sub(r"<\|[^|]*\|>", "", raw_text or "").strip()
    cleaned = re.sub(r"^(?:语音转写|转写结果)\s*[:：]\s*", "", cleaned).strip()
    if not cleaned:
        return ""
    return _CJK_INTERSPACE_RE.sub("", cleaned).strip()

_PHONE_VOWELS = {"a": "あ", "i": "い", "u": "う", "e": "え", "o": "お"}
_PHONE_CV_TO_HIRA = {
    ("k", "a"): "か", ("k", "i"): "き", ("k", "u"): "く", ("k", "e"): "け", ("k", "o"): "こ",
    ("g", "a"): "が", ("g", "i"): "ぎ", ("g", "u"): "ぐ", ("g", "e"): "げ", ("g", "o"): "ご",
    ("s", "a"): "さ", ("s", "i"): "し", ("s", "u"): "す", ("s", "e"): "せ", ("s", "o"): "そ",
    ("sh", "a"): "しゃ", ("sh", "i"): "し", ("sh", "u"): "しゅ", ("sh", "e"): "しぇ", ("sh", "o"): "しょ",
    ("z", "a"): "ざ", ("z", "i"): "じ", ("z", "u"): "ず", ("z", "e"): "ぜ", ("z", "o"): "ぞ",
    ("j", "a"): "じゃ", ("j", "i"): "じ", ("j", "u"): "じゅ", ("j", "e"): "じぇ", ("j", "o"): "じょ",
    ("t", "a"): "た", ("t", "i"): "てぃ", ("t", "u"): "とぅ", ("t", "e"): "て", ("t", "o"): "と",
    ("ch", "a"): "ちゃ", ("ch", "i"): "ち", ("ch", "u"): "ちゅ", ("ch", "e"): "ちぇ", ("ch", "o"): "ちょ",
    ("ts", "a"): "つぁ", ("ts", "i"): "つぃ", ("ts", "u"): "つ", ("ts", "e"): "つぇ", ("ts", "o"): "つぉ",
    ("d", "a"): "だ", ("d", "i"): "でぃ", ("d", "u"): "どぅ", ("d", "e"): "で", ("d", "o"): "ど",
    ("n", "a"): "な", ("n", "i"): "に", ("n", "u"): "ぬ", ("n", "e"): "ね", ("n", "o"): "の",
    ("h", "a"): "は", ("h", "i"): "ひ", ("h", "u"): "ふ", ("h", "e"): "へ", ("h", "o"): "ほ",
    ("f", "a"): "ふぁ", ("f", "i"): "ふぃ", ("f", "u"): "ふ", ("f", "e"): "ふぇ", ("f", "o"): "ふぉ",
    ("b", "a"): "ば", ("b", "i"): "び", ("b", "u"): "ぶ", ("b", "e"): "べ", ("b", "o"): "ぼ",
    ("p", "a"): "ぱ", ("p", "i"): "ぴ", ("p", "u"): "ぷ", ("p", "e"): "ぺ", ("p", "o"): "ぽ",
    ("m", "a"): "ま", ("m", "i"): "み", ("m", "u"): "む", ("m", "e"): "め", ("m", "o"): "も",
    ("y", "a"): "や", ("y", "i"): "い", ("y", "u"): "ゆ", ("y", "e"): "いぇ", ("y", "o"): "よ",
    ("r", "a"): "ら", ("r", "i"): "り", ("r", "u"): "る", ("r", "e"): "れ", ("r", "o"): "ろ",
    ("w", "a"): "わ", ("w", "i"): "うぃ", ("w", "u"): "う", ("w", "e"): "うぇ", ("w", "o"): "を",
    ("v", "a"): "ゔぁ", ("v", "i"): "ゔぃ", ("v", "u"): "ゔ", ("v", "e"): "ゔぇ", ("v", "o"): "ゔぉ",
    ("ky", "a"): "きゃ", ("ky", "i"): "きぃ", ("ky", "u"): "きゅ", ("ky", "e"): "きぇ", ("ky", "o"): "きょ",
    ("gy", "a"): "ぎゃ", ("gy", "i"): "ぎぃ", ("gy", "u"): "ぎゅ", ("gy", "e"): "ぎぇ", ("gy", "o"): "ぎょ",
    ("ny", "a"): "にゃ", ("ny", "i"): "にぃ", ("ny", "u"): "にゅ", ("ny", "e"): "にぇ", ("ny", "o"): "にょ",
    ("hy", "a"): "ひゃ", ("hy", "i"): "ひぃ", ("hy", "u"): "ひゅ", ("hy", "e"): "ひぇ", ("hy", "o"): "ひょ",
    ("by", "a"): "びゃ", ("by", "i"): "びぃ", ("by", "u"): "びゅ", ("by", "e"): "びぇ", ("by", "o"): "びょ",
    ("py", "a"): "ぴゃ", ("py", "i"): "ぴぃ", ("py", "u"): "ぴゅ", ("py", "e"): "ぴぇ", ("py", "o"): "ぴょ",
    ("my", "a"): "みゃ", ("my", "i"): "みぃ", ("my", "u"): "みゅ", ("my", "e"): "みぇ", ("my", "o"): "みょ",
    ("ry", "a"): "りゃ", ("ry", "i"): "りぃ", ("ry", "u"): "りゅ", ("ry", "e"): "りぇ", ("ry", "o"): "りょ",
    ("ty", "a"): "ちゃ", ("ty", "i"): "てぃ", ("ty", "u"): "てゅ", ("ty", "e"): "ちぇ", ("ty", "o"): "ちょ",
    ("dy", "a"): "ぢゃ", ("dy", "i"): "でぃ", ("dy", "u"): "でゅ", ("dy", "e"): "ぢぇ", ("dy", "o"): "ぢょ",
    ("fy", "a"): "ふゃ", ("fy", "u"): "ふゅ", ("fy", "o"): "ふょ",
    ("kw", "a"): "くぁ", ("gw", "a"): "ぐぁ",
}


def phones_to_hiragana(phones):
    """Convert Japanese wav2vec2/OpenJTalk phoneme sequences into readable Hiragana."""
    out = []
    idx = 0
    total = len(phones)
    while idx < total:
        sym = phones[idx]
        if sym == "cl":
            out.append("っ")
            idx += 1
        elif sym == "N":
            out.append("ん")
            idx += 1
        elif sym in _PHONE_VOWELS:
            out.append(_PHONE_VOWELS[sym])
            idx += 1
        elif idx + 1 < total and (sym, phones[idx + 1]) in _PHONE_CV_TO_HIRA:
            out.append(_PHONE_CV_TO_HIRA[(sym, phones[idx + 1])])
            idx += 2
        else:
            # Stray consonant without vowel (e.g. clipped tail): drop rather than emitting raw ASCII
            idx += 1
    return "".join(out)


def _expected_phone_variants(text, base_expected):
    """Generate accepted standard Tokyo spoken variants alongside OpenJTalk's orthographic G2P.

    In standard spoken Japanese, dictionary-form 言う / いう (and と言う) is routinely pronounced
    [juː] (ゆう / ゆ) rather than orthographic [i.u]. Accepting both prevents unfair 50% penalties.
    """
    variants = [base_expected]
    if _IU_VERB_TEXT_RE.search(text or ""):
        for i in range(len(base_expected) - 1):
            if base_expected[i] == "i" and base_expected[i + 1] == "u":
                # Avoid rewriting inside 言います (i i m a s u) — only when not preceded by another 'i'
                if i > 0 and base_expected[i - 1] == "i":
                    continue
                prefix = base_expected[:i]
                suffix = base_expected[i + 2 :]
                variants.append(prefix + ["y", "u", "u"] + suffix)
                variants.append(prefix + ["y", "u"] + suffix)
                break
    return variants


def _compare_best_variant(expected_variants, heard):
    best_scores, best_comparison = compare_phones(expected_variants[0], heard)
    for alt in expected_variants[1:]:
        scores, comparison = compare_phones(alt, heard)
        if scores["pronScore"] > best_scores["pronScore"] or (
            scores["pronScore"] == best_scores["pronScore"]
            and len(comparison["edits"]) < len(best_comparison["edits"])
        ):
            best_scores, best_comparison = scores, comparison
    return best_scores, best_comparison


def _is_non_japanese_hallucination(text, allow_ascii=False):
    cleaned = (text or "").strip()
    if not cleaned:
        return True
    if _HANGUL_ASR_RE.search(cleaned):
        return True
    if not allow_ascii and _LATIN_ASR_RE.search(cleaned):
        return True
    if not allow_ascii and not _CJK_OR_KANA_RE.search(cleaned):
        return True
    return False


class ClassroomSpeech:
    def __init__(self, models):
        import onnxruntime as ort
        self.models = models
        self.parakeet_files = _find_parakeet_files(models)
        self.funasr_nano_files = _find_funasr_nano_files(models)
        self._funasr_nano_rec = None
        self._funasr_nano_loaded = False
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.phone_model = ort.InferenceSession(str(models / "model_q4.onnx"), options,
                                                providers=["CPUExecutionProvider"])
        vocab = json.loads((models / "vocab.json").read_text(encoding="utf-8"))
        self.symbols = {value: key for key, value in vocab.items()}
        self.recognizer("ja")
        if self.parakeet_files:
            self.parakeet_ja_recognizer()
        if self.funasr_nano_files:
            threading.Thread(target=self.funasr_nano_recognizer, daemon=True).start()

    @lru_cache(maxsize=4)
    def recognizer(self, language):
        import sherpa_onnx
        return sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=native_path(self.models / "model.int8.onnx"), tokens=native_path(self.models / "tokens.txt"),
            language=language, use_itn=True, num_threads=2, provider="cpu")

    @lru_cache(maxsize=1)
    def parakeet_ja_recognizer(self):
        files = getattr(self, "parakeet_files", None)
        if not files:
            return None
        model_path, tokens_path = files
        if not (model_path and tokens_path):
            return None
        import sherpa_onnx
        try:
            return sherpa_onnx.OfflineRecognizer.from_nemo_ctc(
                model=native_path(model_path),
                tokens=native_path(tokens_path),
                num_threads=2,
                sample_rate=RATE,
                feature_dim=80,
                decoding_method="greedy_search",
                provider="cpu",
            )
        except Exception as exc:
            print(f"Parakeet-JA ASR unavailable, falling back to SenseVoice: {exc}", file=sys.stderr, flush=True)
            return None

    def funasr_nano_recognizer(self):
        files = getattr(self, "funasr_nano_files", None)
        if not files:
            return None
        if getattr(self, "_funasr_nano_loaded", False):
            return getattr(self, "_funasr_nano_rec", None)
        with _FUNASR_NANO_LOCK:
            if getattr(self, "_funasr_nano_loaded", False):
                return getattr(self, "_funasr_nano_rec", None)
            enc_path, llm_path, emb_path, tok_dir = files
            import sherpa_onnx
            threads = min(6, max(2, (os.cpu_count() or 4) // 2))
            try:
                self._funasr_nano_rec = sherpa_onnx.OfflineRecognizer.from_funasr_nano(
                    encoder_adaptor=native_path(enc_path),
                    llm=native_path(llm_path),
                    embedding=native_path(emb_path),
                    tokenizer=native_path(tok_dir),
                    num_threads=threads,
                    sample_rate=RATE,
                    feature_dim=80,
                    decoding_method="greedy_search",
                    provider="cpu",
                    user_prompt="语音转写:",
                    max_new_tokens=192,
                    itn=True,
                )
            except Exception as exc:
                print(f"Fun-ASR-Nano unavailable, falling back to SenseVoice: {exc}", file=sys.stderr, flush=True)
                self._funasr_nano_rec = None
            self._funasr_nano_loaded = True
            return self._funasr_nano_rec

    def _decode_funasr_nano(self, padded_audio):
        recognizer = self.funasr_nano_recognizer()
        if recognizer is None or padded_audio is None or len(padded_audio) == 0:
            return ""
        rms = float(np.sqrt(np.mean(np.square(padded_audio))))
        peak = float(np.max(np.abs(padded_audio)))
        if rms < 0.0015 or peak < 0.008:
            return ""
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, padded_audio)
        recognizer.decode_stream(stream)
        return _clean_funasr_nano_text(stream.result.text or "")

    def _decode_parakeet_ja(self, padded_audio):
        recognizer = self.parakeet_ja_recognizer()
        if recognizer is None or padded_audio is None or len(padded_audio) == 0:
            return ""
        rms = float(np.sqrt(np.mean(np.square(padded_audio))))
        peak = float(np.max(np.abs(padded_audio)))
        # Broadcast-trained CTC models can hallucinate subtitle phrases on near-silent audio.
        if rms < 0.0015 or peak < 0.008:
            return ""
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, padded_audio)
        recognizer.decode_stream(stream)
        clean_text = _clean_parakeet_ja_text(stream.result.text or "")
        if not clean_text:
            return ""
        if rms < 0.004 and len(clean_text) >= 10 and getattr(self, "phone_model", None) is not None:
            try:
                if len(self._extract_ja_phones(padded_audio)) < 3:
                    return ""
            except Exception:
                pass
        return clean_text

    def _decode_sensevoice(self, padded_audio, language):
        recognizer = self.recognizer(language)
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, padded_audio)
        recognizer.decode_stream(stream)
        raw_text = stream.result.text or ""
        detected_lang = str(getattr(stream.result, "lang", "") or "").lower()
        clean_text = re.sub(r"<\|[^|]*\|>", "", raw_text).strip()
        return clean_text, detected_lang

    def _extract_ja_phones(self, audio):
        # The model card specifies unnormalised 16 kHz mono audio; short
        # syllables benefit from 150 ms silence on either side.
        samples = np.pad(audio, (2400, 2400))[None, :].astype(np.float32)
        feed = {}
        for item in self.phone_model.get_inputs():
            if item.name == "input_values":
                feed[item.name] = samples
            elif item.name == "attention_mask":
                feed[item.name] = np.ones(samples.shape, dtype=np.int64)
            else:
                raise RuntimeError("Unexpected Japanese phoneme model input: " + item.name)
        with _PHONE_LOCK:
            logits = self.phone_model.run(["logits"], feed)[0][0]
        return speech_phones(self.symbols[int(k)] for k, _ in itertools.groupby(logits.argmax(axis=-1)))

    def _ja_kana_fallback(self, audio):
        if getattr(self, "phone_model", None) is None:
            return ""
        try:
            heard = self._extract_ja_phones(audio)
            return phones_to_hiragana(heard)
        except Exception:
            return ""

    def transcribe(self, audio, language):
        # Short single words (e.g. あらう / きる / いう) benefit from 150ms silence padding
        # on both sides so ASR models do not clip word onset/offset or misclassify as English.
        padded = np.pad(audio, (2400, 2400)).astype(np.float32)
        with _ASR_LOCK:
            if language == "ja":
                parakeet_text = self._decode_parakeet_ja(padded)
                if parakeet_text and not _is_non_japanese_hallucination(parakeet_text, allow_ascii=False):
                    return parakeet_text
                nano_ja = self._decode_funasr_nano(padded)
                if nano_ja and not _is_non_japanese_hallucination(nano_ja, allow_ascii=False):
                    return nano_ja
                text, _ = self._decode_sensevoice(padded, "ja")
                # SenseVoice's multilingual BPE still emits English words like "you" for いう/ゆう
                # even when language="ja". Fall back to the dedicated Japanese phoneme model.
                if _is_non_japanese_hallucination(text, allow_ascii=False):
                    kana = self._ja_kana_fallback(audio)
                    if kana:
                        return kana
                return text
            if language in ("zhja", "ja_zh"):
                nano_text = self._decode_funasr_nano(padded)
                if (
                    nano_text
                    and _CJK_OR_KANA_RE.search(nano_text)
                    and not _HANGUL_ASR_RE.search(nano_text)
                ):
                    return nano_text
                text, detected = self._decode_sensevoice(padded, "auto")
                if "yue" in detected:
                    zh_text, _ = self._decode_sensevoice(padded, "zh")
                    return zh_text or text
                if "ja" in detected and not _ZH_ONLY_HINT_RE.search(text or ""):
                    parakeet_text = self._decode_parakeet_ja(padded)
                    if parakeet_text and not _is_non_japanese_hallucination(parakeet_text, allow_ascii=False):
                        return parakeet_text
                non_zh_ja = (
                    "en" in detected
                    or "ko" in detected
                    or "nospeech" in detected
                    or not text
                    or not _CJK_OR_KANA_RE.search(text)
                    or bool(_ASCII_ONLY_ASR_RE.match(text))
                    or bool(_HANGUL_ASR_RE.search(text))
                )
                if non_zh_ja:
                    parakeet_text = self._decode_parakeet_ja(padded)
                    if parakeet_text and not _is_non_japanese_hallucination(parakeet_text, allow_ascii=False):
                        return parakeet_text
                    ja_text, _ = self._decode_sensevoice(padded, "ja")
                    if ja_text and not _is_non_japanese_hallucination(ja_text, allow_ascii=False):
                        return ja_text
                    kana = self._ja_kana_fallback(audio)
                    if kana:
                        return kana
                    zh_text, _ = self._decode_sensevoice(padded, "zh")
                    if zh_text and _CJK_OR_KANA_RE.search(zh_text):
                        return zh_text
                    return ja_text or text
                return text
            text, _ = self._decode_sensevoice(padded, language)
            return text

    def assess(self, text, audio):
        with _JTALK_LOCK:
            base_expected = speech_phones(open_jtalk().g2p(text).split())
        heard = self._extract_ja_phones(audio)
        variants = _expected_phone_variants(text, base_expected)
        scores, comparison = _compare_best_variant(variants, heard)

        padded = np.pad(audio, (2400, 2400)).astype(np.float32)
        allow_ascii = bool(_LATIN_ASR_RE.search(text or ""))
        with _ASR_LOCK:
            recognized = self._decode_parakeet_ja(padded)
            if _is_non_japanese_hallucination(recognized, allow_ascii=allow_ascii):
                recognized, _ = self._decode_sensevoice(padded, "ja")
        if _is_non_japanese_hallucination(recognized, allow_ascii=allow_ascii):
            recognized = phones_to_hiragana(heard) or recognized
        return dict(referenceText=text, recognizedText=recognized, language="ja-JP",
                    scores=scores, words=[], phoneComparison=comparison)
