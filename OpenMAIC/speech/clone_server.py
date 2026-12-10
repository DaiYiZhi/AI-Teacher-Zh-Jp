"""Local RTX GPU zero-shot cross-lingual (ZH + JA) voice cloning server using Qwen3-TTS-0.6B-Base."""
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
MODEL_DIR = Path(
    os.getenv(
        "QWEN3_TTS_MODEL_DIR",
        str(WORKSPACE_ROOT / "data" / "voice_clone" / "models" / "Qwen3-TTS-12Hz-0.6B-Base"),
    )
)
AUDIO_EXTS = (".wav", ".flac", ".mp3", ".m4a", ".ogg")
_GPU_LOCK = threading.Lock()


def _pcm16_wav(samples: np.ndarray, sample_rate: int) -> bytes:
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim > 1:
        arr = arr.mean(axis=-1)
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

    # 1. Explicit JSON manifests take priority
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

    # 2. Fallback: raw audio files not claimed by a manifest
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


class Qwen3CloneEngine:
    def __init__(self, model_dir: Path):
        self.model_dir = model_dir
        self._model = None
        self._device = "cpu"
        self._gpu_name = ""
        self._prompt_cache: dict[tuple[str, float], object] = {}

    def ensure_loaded(self):
        if self._model is not None:
            return self._model
        import torch
        from qwen_tts import Qwen3TTSModel

        if not self.model_dir.is_dir():
            raise RuntimeError(f"Qwen3-TTS model directory not found: {self.model_dir}")

        if torch.cuda.is_available():
            self._device = "cuda:0"
            self._gpu_name = torch.cuda.get_device_name(0)
            dtype = torch.bfloat16
        else:
            self._device = "cpu"
            self._gpu_name = "CPU"
            dtype = torch.float32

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
        # Keep cache clean for updated profiles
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
        # Cap generation tokens (12 Hz codec -> ~12 tokens/sec) to prevent runaway decoding loops.
        max_tokens = max(72, min(360, len(text) * 8))
        import torch
        with _GPU_LOCK, torch.inference_mode():
            model = self.ensure_loaded()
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
        with _GPU_LOCK:
            try:
                self.ensure_loaded()
                profiles = _discover_profiles()
                if profiles:
                    first = next(iter(profiles.values()))
                    self._get_prompt(first)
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
                    "gpu": self.server.engine._gpu_name,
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
                    "gpu": self.server.engine._gpu_name,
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
        if self.path not in ("/v1/clone", "/v1/audio/speech"):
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
            wav_bytes = self.server.engine.synthesize(text=text, language=language, voice_id=voice_id)
            return self.reply(200, wav_bytes, "audio/wav")
        except ValueError as exc:
            self.reply(422, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except Exception as exc:
            self.log_error(f"Voice clone failed: {exc}")
            self.reply(500, {"error": f"本地克隆推理失败：{exc}"})


if __name__ == "__main__":
    engine = Qwen3CloneEngine(MODEL_DIR)
    threading.Thread(target=engine.warm, daemon=True).start()
    with ThreadingHTTPServer((HOST, PORT), CloneHandler) as server:
        server.daemon_threads = True
        server.engine = engine
        print(f"Qwen3-TTS voice clone server ready on http://{HOST}:{PORT}", flush=True)
        server.serve_forever()
