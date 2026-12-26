"""Flagship RTX GPU neural TTS engines with an exclusive VRAM slot for 8 GB GPUs.

Engines managed here (running on CUDA):
  - StyleBertVits2Engine (`sbv2:*`): Native Japanese 44.1 kHz JP-Extra VITS + DeBERTa pitch-accent (~2.0 GB VRAM)
  - FishS2ProEngine (`s2pro:*`): Fish Audio S2-Pro Q6_K GGUF via llama-server `/tts` (44.1 kHz, ~5.4 GB VRAM)
  - FishS1MiniEngine (`fish:*`): Fish Audio OpenAudio S1-mini (44.1 kHz expressive ZH/JA + cloning, ~3.5 GB VRAM)

`HeavyGpuManager` guarantees at most one heavy engine occupies GPU VRAM at a time so 8 GB cards
(e.g. RTX 5060 Laptop) never OOM or spill into slow shared system memory.
"""
from __future__ import annotations

import atexit
import base64
import gc
import io
import json
import math
import os
import subprocess
import sys
import threading
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

HERE = Path(__file__).resolve().parent
WORKSPACE_ROOT = HERE.parents[1]
MODELS_ROOT = WORKSPACE_ROOT / "data" / "voice_clone" / "models"
REPOS_ROOT = WORKSPACE_ROOT / "data" / "voice_clone" / "repos"

FISH_DIR = Path(os.getenv("FISH_S1_MODEL_DIR", str(MODELS_ROOT / "openaudio-s1-mini")))
FISH_REPO = Path(os.getenv("FISH_SPEECH_REPO_DIR", str(REPOS_ROOT / "fish-speech")))
SBV2_ROOT = Path(os.getenv("SBV2_MODEL_DIR", str(MODELS_ROOT / "style-bert-vits2")))
SBV2_BERT_DIR = SBV2_ROOT / "bert" / "deberta-v2-large-japanese-char-wwm"
SBV2_VOICES_DIR = SBV2_ROOT / "voices"
S2PRO_DIR = Path(os.getenv("S2PRO_GGUF_DIR", str(MODELS_ROOT / "s2-pro-gguf")))
LLAMA_CPP_DIR = Path(os.getenv("LLAMA_CPP_DIR", str(WORKSPACE_ROOT / "data" / "voice_clone" / "llama-cpp")))
S2PRO_PORT = int(os.getenv("S2PRO_SERVER_PORT", "18767"))
_LOCAL_NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))

# Curated natural Japanese teacher & narrator voice packs (all 44.1 kHz JP-Extra):
# (voice_key, pack_folder, speaker_id, display_name, gender)
SBV2_CURATED_SPEAKERS = (
    ("jvnv_f1", "jvnv-F1-jp", 0, "JVNV 清澄女师 F1 (SBV2 · 标准东京播音)", "female"),
    ("jvnv_f2", "jvnv-F2-jp", 0, "JVNV 温润女师 F2 (SBV2 · 柔和知性教学)", "female"),
    ("rikka_cool", "rikka-cool", 0, "六花牡丹 Cool (SBV2 女 · 冷静克制讲课)", "female"),
    ("real_calm", "not-anime-jp", 1, "CalmCloud 真人女师 (SBV2 · 去二次元温和日常)", "female"),
    ("real_crystal", "not-anime-jp", 3, "FineCrystal 真人女师 (SBV2 · 清透自然口语)", "female"),
    ("real_cool", "not-anime-jp", 2, "CoolCute 真人女师 (SBV2 · 清爽利落口语)", "female"),
    ("real_good", "not-anime-jp", 0, "AmazinGood 真人女师 (SBV2 · 自然亲切口语)", "female"),
    ("lux", "lux", 0, "Lux 原创声线 (SBV2 · 细腻自然叙事)", "female"),
    ("jvnv_m1", "jvnv-M1-jp", 0, "JVNV 沉稳男师 M1 (SBV2 · 磁性东京男声)", "male"),
    ("jvnv_m2", "jvnv-M2-jp", 0, "JVNV 明朗男师 M2 (SBV2 · 清爽自然男声)", "male"),
    ("real_male", "not-anime-jp", 4, "LightFire 真人男师 (SBV2 · 去二次元日常男声)", "male"),
)


class HeavyGpuManager:
    """Guarantees at most one heavy TTS engine resides in GPU VRAM at a time."""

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
        # Reclaim auxiliary lightweight GPU models before loading heavy engines:
        #   - s2pro (GGUF + 2.05 GB mmproj + DAC): unconditionally reclaim F5-TTS & Kokoro-GPU so 8 GB cards never OOM
        #   - fish (~3.5 GiB): needs >= 4.4 GiB free VRAM (coexists with F5 on 8 GB GPUs)
        #   - sbv2 (~2.0 GiB): needs >= 2.6 GiB free VRAM (easily coexists with F5 + Kokoro on 8 GB GPUs)
        if self._reclaim_lightweight is not None:
            if name == "s2pro":
                self._reclaim_lightweight("reserving full 8 GB VRAM headroom for Fish S2-Pro llama-server")
            else:
                min_free_gib = 4.4 if name == "fish" else 2.6
                try:
                    import torch
                    if torch.cuda.is_available():
                        free_bytes, _ = torch.cuda.mem_get_info()
                        if free_bytes < int(min_free_gib * 1024**3):
                            self._reclaim_lightweight(
                                f"free VRAM {free_bytes / 1024**3:.2f} GiB < {min_free_gib:.1f} GiB before loading {name}"
                            )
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


class StyleBertVits2Engine:
    """Native Japanese 44.1 kHz Style-Bert-VITS2 (JP-Extra + Japanese DeBERTa + OpenJTalk pitch accent)."""

    def __init__(self, bert_dir: Path, voices_dir: Path, manager: HeavyGpuManager, pcm_wav_fn):
        self.bert_dir = bert_dir
        self.voices_dir = voices_dir
        self.manager = manager
        self._pcm16_wav = pcm_wav_fn
        self._bert_ready = False
        self._loaded_packs: dict[str, object] = {}
        self._device = "cpu"
        self._gpu_name = ""
        self._warmed = False

    def _pack_files(self, pack_folder: str) -> tuple[Path, Path, Path] | None:
        folder = self.voices_dir / pack_folder
        if not folder.is_dir():
            return None
        cfg = folder / "config.json"
        vec = folder / "style_vectors.npy"
        safes = sorted(folder.glob("*.safetensors"))
        if not (cfg.is_file() and vec.is_file() and safes):
            return None
        return safes[-1], cfg, vec

    def _discover_entries(self) -> list[dict]:
        if not ((self.bert_dir / "config.json").is_file() and self.voices_dir.is_dir()):
            return []
        entries: list[dict] = []
        claimed_folders: set[str] = set()
        for key, folder, spk_id, label, gender in SBV2_CURATED_SPEAKERS:
            files = self._pack_files(folder)
            if files is None:
                continue
            claimed_folders.add(folder)
            entries.append({
                "id": f"sbv2:{key}",
                "key": key,
                "folder": folder,
                "speaker_id": spk_id,
                "name": label,
                "gender": gender,
            })
        # Auto-discover any extra Style-Bert-VITS2 pack folders dropped into voices_dir by the user
        for sub in sorted(self.voices_dir.iterdir()):
            if not sub.is_dir() or sub.name in claimed_folders:
                continue
            files = self._pack_files(sub.name)
            if files is None:
                continue
            try:
                cfg_data = json.loads(files[1].read_text(encoding="utf-8"))
                spk2id = cfg_data.get("data", {}).get("spk2id") or {sub.name: 0}
            except Exception:
                spk2id = {sub.name: 0}
            for spk_name, spk_id in spk2id.items():
                key = f"{sub.name}_{spk_id}" if len(spk2id) > 1 else sub.name
                entries.append({
                    "id": f"sbv2:{key}",
                    "key": key,
                    "folder": sub.name,
                    "speaker_id": int(spk_id),
                    "name": f"{spk_name} (SBV2 · 自定义日语包)",
                    "gender": "female",
                })
        return entries

    def weights_available(self) -> bool:
        return bool(self._discover_entries())

    def list_voices(self) -> tuple[list[dict], list[dict]]:
        entries = self._discover_entries()
        ja_list = [
            {
                "id": e["id"],
                "name": e["name"],
                "engine": "sbv2",
                "gender": e["gender"],
                "blendable": False,
            }
            for e in entries
        ]
        return [], ja_list

    def unload(self):
        self._loaded_packs.clear()
        self._bert_ready = False
        self._warmed = False
        try:
            from style_bert_vits2.nlp import bert_models
            bert_models.unload_all_models()
            bert_models.unload_all_tokenizers()
        except Exception:
            pass

    def _ensure_pack_locked(self, pack_folder: str):
        self.manager.acquire("sbv2", self)
        import torch
        from style_bert_vits2.constants import Languages
        from style_bert_vits2.nlp import bert_models
        from style_bert_vits2.tts_model import TTSModel

        if torch.cuda.is_available():
            self._device = "cuda"
            self._gpu_name = torch.cuda.get_device_name(0)
        else:
            self._device = "cpu"
            self._gpu_name = "CPU"

        if not self._bert_ready:
            print(f"Loading Style-Bert-VITS2 Japanese DeBERTa on {self._device} ({self._gpu_name})...", flush=True)
            bert_models.load_model(Languages.JP, str(self.bert_dir))
            bert_models.load_tokenizer(Languages.JP, str(self.bert_dir))
            self._bert_ready = True

        cached = self._loaded_packs.get(pack_folder)
        if cached is not None:
            return cached

        files = self._pack_files(pack_folder)
        if files is None:
            raise RuntimeError(f"Style-Bert-VITS2 voice pack missing: {pack_folder}")
        # Keep at most 2 VITS generators (~251 MB each) cached alongside DeBERTa so VRAM stays ~2.0 GB
        if len(self._loaded_packs) >= 2:
            oldest = next(iter(self._loaded_packs))
            self._loaded_packs.pop(oldest, None)
        model_path, cfg_path, vec_path = files
        print(f"Loading Style-Bert-VITS2 voice pack '{pack_folder}' ({model_path.name})...", flush=True)
        tts_model = TTSModel(
            model_path=model_path,
            config_path=cfg_path,
            style_vec_path=vec_path,
            device=self._device,
        )
        tts_model.load()
        self._loaded_packs[pack_folder] = tts_model
        return tts_model

    def synthesize(self, text: str, voice_id: str = "sbv2:jvnv_f1", tone: str = "calm", speed: float = 1.0) -> bytes:
        entries = self._discover_entries()
        if not entries:
            raise ValueError("尚未安装 Style-Bert-VITS2 日语声线包。")
        req_id = (voice_id or "").strip().lower()
        selected = next((e for e in entries if e["id"].lower() == req_id), entries[0])
        spd = max(0.65, min(1.5, float(speed or 1.0)))
        calm = (tone or "calm").strip().lower() != "natural"

        from style_bert_vits2.constants import Languages

        with self.manager.lock:
            model = self._ensure_pack_locked(selected["folder"])
            style_name = "Neutral" if "Neutral" in model.style2id else next(iter(model.style2id.keys()))
            sr, audio_i16 = model.infer(
                text=text,
                language=Languages.JP,
                speaker_id=int(selected["speaker_id"]),
                sdp_ratio=0.15 if calm else 0.25,
                noise=0.52 if calm else 0.60,
                noise_w=0.72 if calm else 0.80,
                length=1.0 / spd,
                line_split=True,
                style=style_name,
                style_weight=0.85 if calm else 1.0,
            )
            self._warmed = True
        if audio_i16 is None or len(audio_i16) == 0:
            raise RuntimeError("Style-Bert-VITS2 returned empty audio")
        wav_float = np.asarray(audio_i16, dtype=np.float32) / 32768.0
        return self._pcm16_wav(wav_float, int(sr))

    def warm(self, voice_id: str = "sbv2:jvnv_f1"):
        if not self.weights_available():
            return
        try:
            if self._warmed and self._bert_ready and self._loaded_packs:
                return
            self.synthesize("こんにちは。", voice_id=voice_id, tone="calm", speed=1.0)
            print(f"Style-Bert-VITS2 loaded & warmed ({voice_id})", flush=True)
        except Exception as exc:
            print(f"Style-Bert-VITS2 warmup note: {exc}", file=sys.stderr, flush=True)


S2PRO_QUANT_SPECS = (
    ("q5_k_m", "Q5_K_M", "8G均衡甜点 · ~5.5G显存"),
    ("q4_k_m", "Q4_K_M", "8G省显存防爆 · ~5.1G显存"),
    ("q6_k", "Q6_K", "高显存满血 · ~6.1G显存"),
    ("q8_0", "Q8_0", "12G+无损级"),
    ("q4_k_s", "Q4_K_S", "轻量省显存"),
    ("q3_k_m", "Q3_K_M", "极限低显存"),
)


def parse_s2pro_voice_id(voice_id: str) -> tuple[str, str]:
    """Parse `s2pro:<quant>:<speaker>` or legacy `s2pro:<speaker>` into `(quant_key, speaker_short_id)`."""
    raw = (voice_id or "").strip()
    parts = raw.split(":")
    if len(parts) >= 3 and parts[0].lower() == "s2pro":
        return parts[1].strip().lower(), parts[2].strip() or "zh_female"
    if len(parts) == 2 and parts[0].lower() == "s2pro":
        return "", parts[1].strip() or "zh_female"
    return "", raw or "zh_female"


class FishS2ProEngine:
    """Fish Audio S2-Pro GGUF (Q4_K_M / Q5_K_M / Q6_K) via official llama-server `/tts` (44.1 kHz ZH/JA + cloning)."""

    def __init__(
        self,
        model_dir: Path,
        llama_dir: Path,
        port: int,
        manager: HeavyGpuManager,
        discover_refs_fn,
        load_audio_fn,
        pcm_wav_fn,
    ):
        self.model_dir = model_dir
        self.llama_dir = llama_dir
        self.port = port
        self.manager = manager
        self._discover_refs = discover_refs_fn
        self._load_audio = load_audio_fn
        self._pcm16_wav = pcm_wav_fn
        self._proc: subprocess.Popen | None = None
        self._active_model_path: Path | None = None
        self.active_quant: str = ""
        self._ref_b64_cache: dict[tuple[str, float], tuple[str, str]] = {}
        self._warmed = False
        atexit.register(self.unload)

    def _base_binaries(self) -> tuple[Path, Path] | None:
        exe_name = "llama-server.exe" if os.name == "nt" else "llama-server"
        server_exe = self.llama_dir / exe_name
        if not (server_exe.is_file() and self.model_dir.is_dir()):
            return None
        mmprojs = sorted(
            p for p in self.model_dir.glob("*mmproj*.gguf") if not p.name.endswith(".part")
        )
        if not mmprojs:
            return None
        return server_exe, mmprojs[0]

    def available_quants(self) -> list[tuple[str, str, str, Path]]:
        """Return installed GGUF quantizations ordered for 8 GB GPU usability: `(quant_key, label, vram_hint, path)`."""
        if self._base_binaries() is None:
            return []
        models = sorted(
            p for p in self.model_dir.glob("*.gguf")
            if "mmproj" not in p.name.lower() and not p.name.endswith(".part")
        )
        if not models:
            return []
        found: list[tuple[str, str, str, Path]] = []
        claimed: set[Path] = set()
        for q_key, q_label, vram_hint in S2PRO_QUANT_SPECS:
            hit = next((p for p in models if q_key in p.name.lower()), None)
            if hit is not None:
                found.append((q_key, q_label, vram_hint, hit))
                claimed.add(hit)
        for extra in models:
            if extra not in claimed:
                stem_key = extra.stem.lower().replace("fish-audio-s2-pro-", "").replace("s2-pro-", "")
                found.append((stem_key, extra.stem, "自定义量化", extra))
        return found

    def _resolve_quant_files(self, requested_quant: str = "") -> tuple[Path, Path, Path, str, str] | None:
        base = self._base_binaries()
        quants = self.available_quants()
        if base is None or not quants:
            return None
        server_exe, mmproj_file = base
        req = (requested_quant or "").strip().lower()
        picked = next((q for q in quants if q[0] == req), None) if req else None
        if picked is None:
            # Default to Q5_K_M (or Q4_K_M) when available so 8 GB GPUs don't OOM on legacy `s2pro:zh_female`
            picked = quants[0]
        q_key, q_label, _, model_path = picked
        return server_exe, model_path, mmproj_file, q_key, q_label

    def _find_files(self, requested_quant: str = "") -> tuple[Path, Path, Path] | None:
        resolved = self._resolve_quant_files(requested_quant)
        if resolved is None:
            return None
        return resolved[0], resolved[1], resolved[2]

    def weights_available(self) -> bool:
        return bool(self.available_quants())

    def is_voice_warmed(self, voice_hint: str = "") -> bool:
        if not (self._warmed and self._server_healthy()):
            return False
        req_quant, _ = parse_s2pro_voice_id(voice_hint)
        if req_quant and self.active_quant and req_quant != self.active_quant:
            return False
        return True

    def list_voices(self) -> tuple[list[dict], list[dict]]:
        quants = self.available_quants()
        if not quants:
            return [], []
        profiles = self._discover_refs()
        zh_list, ja_list = [], []
        for q_key, q_label, vram_hint, _ in quants:
            for pid, prof in profiles.items():
                short = pid.split(":", 1)[-1]
                sid = f"s2pro:{q_key}:{short}"
                base_name = (
                    prof["name"]
                    .replace("(F5-TTS · 标准普通话)", "")
                    .replace("· F5-TTS 极速中文", "")
                    .strip()
                )
                suffix = (
                    f"Fish S2-Pro {q_label} 克隆 · {vram_hint}"
                    if prof.get("custom")
                    else f"Fish S2-Pro {q_label} · {vram_hint}"
                )
                entry = {
                    "id": sid,
                    "name": f"{base_name} ({suffix})",
                    "engine": "fish-s2",
                    "quant": q_key,
                    "gender": prof["gender"],
                    "blendable": False,
                    "custom": bool(prof.get("custom")),
                }
                zh_list.append(entry)
                ja_list.append(entry)
        return zh_list, ja_list

    def unload(self):
        proc = self._proc
        self._proc = None
        self._active_model_path = None
        self.active_quant = ""
        self._warmed = False
        if proc is None:
            return
        if proc.poll() is None:
            try:
                if os.name == "nt":
                    subprocess.run(
                        ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                else:
                    proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def _server_healthy(self) -> bool:
        if self._proc is None or self._proc.poll() is not None:
            return False
        try:
            with _LOCAL_NO_PROXY.open(f"http://127.0.0.1:{self.port}/health", timeout=1.5) as resp:
                return resp.status == 200
        except Exception:
            return False

    def _ensure_server_locked(self, requested_quant: str = ""):
        self.manager.acquire("s2pro", self)
        resolved = self._resolve_quant_files(requested_quant)
        if resolved is None:
            raise RuntimeError(f"Fish Audio S2-Pro GGUF or llama-server missing under {self.model_dir}")
        server_exe, model_file, mmproj_file, q_key, q_label = resolved
        if self._server_healthy() and self._active_model_path == model_file:
            return
        if self._proc is not None:
            print(
                f"Switching Fish S2-Pro quantization: {self.active_quant or 'old'} -> {q_label} ({model_file.name})",
                flush=True,
            )
        self.unload()
        cmd = [
            str(server_exe),
            "-m", str(model_file),
            "-mm", str(mmproj_file),
            "--host", "127.0.0.1",
            "--port", str(self.port),
            "--fit", "on",
            "--fit-target", "512",
            "-c", "1024",
            "-fa", "on",
            "-ctk", "q8_0",
            "-ctv", "q8_0",
            "-b", "256",
            "-ub", "256",
            "-np", "1",
        ]
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        print(f"Starting Fish Audio S2-Pro {q_label} llama-server ({model_file.name}) on 127.0.0.1:{self.port}...", flush=True)
        self._proc = subprocess.Popen(
            cmd,
            cwd=str(self.llama_dir),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=creationflags,
        )
        deadline = time.monotonic() + 90.0
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                out = ""
                if self._proc.stdout:
                    try:
                        out = self._proc.stdout.read().decode("utf-8", "ignore")[-1200:]
                    except Exception:
                        pass
                self._proc = None
                raise RuntimeError(f"S2-Pro ({q_label}) llama-server exited early: {out}")
            if self._server_healthy():
                self._active_model_path = model_file
                self.active_quant = q_key
                # Drain stdout asynchronously so pipe buffer never blocks during long sessions
                proc_ref = self._proc
                def _drain():
                    if proc_ref and proc_ref.stdout:
                        try:
                            for _ in proc_ref.stdout:
                                pass
                        except Exception:
                            pass
                threading.Thread(target=_drain, daemon=True).start()
                print(f"Fish Audio S2-Pro {q_label} server ready on 127.0.0.1:{self.port}", flush=True)
                return
            time.sleep(0.4)
        self.unload()
        raise RuntimeError(f"S2-Pro ({q_label}) llama-server timed out waiting for /health")

    def _resolve_profile(self, profiles: dict[str, dict], voice_id: str) -> dict:
        _, short = parse_s2pro_voice_id(voice_id)
        return (
            profiles.get(f"fish:{short}")
            or profiles.get(f"f5:{short}")
            or profiles.get("fish:zh_female")
            or profiles.get("f5:zh_female")
            or next(iter(profiles.values()))
        )

    def _get_ref_b64(self, profile: dict) -> tuple[str, str]:
        key = (profile["id"], profile["mtime"])
        cached = self._ref_b64_cache.get(key)
        if cached is not None:
            return cached
        arr, sr = self._load_audio(profile["audio_path"])
        wav_bytes = self._pcm16_wav(arr, sr)
        b64 = base64.b64encode(wav_bytes).decode("ascii")
        ref_text = profile["ref_text"].strip()
        self._ref_b64_cache = {k: v for k, v in self._ref_b64_cache.items() if k[0] != profile["id"]}
        self._ref_b64_cache[key] = (b64, ref_text)
        return b64, ref_text

    def synthesize(self, text: str, language: str, voice_id: str, tone: str = "calm", speed: float = 1.0, *, profile=None) -> bytes:
        req_quant, _ = parse_s2pro_voice_id(voice_id)
        if profile is None:
            profiles = self._discover_refs()
            if not profiles:
                raise ValueError("尚未配置 Fish S2-Pro 参考音色。")
            profile = self._resolve_profile(profiles, voice_id)
        ref_b64, ref_text = self._get_ref_b64(profile)

        max_frames = max(90, min(520, len(text) * 12))
        body = json.dumps(
            {
                "input": text,
                "speaker_ref_b64": ref_b64,
                "speaker_ref_text": ref_text,
                "n_predict": max_frames,
            },
            ensure_ascii=False,
        ).encode("utf-8")

        with self.manager.lock:
            self._ensure_server_locked(req_quant)
            req = urllib.request.Request(
                f"http://127.0.0.1:{self.port}/tts",
                data=body,
                headers={"Content-Type": "application/json; charset=utf-8"},
                method="POST",
            )
            with _LOCAL_NO_PROXY.open(req, timeout=90) as resp:
                raw_wav = resp.read()
            self._warmed = True

        with wave.open(io.BytesIO(raw_wav), "rb") as w:
            sr = int(w.getframerate())
            channels = int(w.getnchannels())
            sampwidth = int(w.getsampwidth())
            raw_frames = w.readframes(w.getnframes())
        if not raw_frames or sr <= 0:
            raise RuntimeError("Fish S2-Pro returned empty WAV")
        if sampwidth == 2:
            samples = np.frombuffer(raw_frames, dtype="<i2").astype(np.float32) / 32768.0
        elif sampwidth == 4:
            samples = np.frombuffer(raw_frames, dtype="<f4").astype(np.float32)
        else:
            raise RuntimeError(f"Unsupported S2-Pro WAV sample width: {sampwidth}")
        if channels > 1:
            samples = samples.reshape(-1, channels).mean(axis=1)
        stretched = wsola_time_stretch(samples, sr, speed)
        return self._pcm16_wav(stretched, sr)

    def warm(self, voice_id: str = "s2pro:zh_female"):
        if not self.weights_available():
            return
        try:
            with self.manager.lock:
                if self.is_voice_warmed(voice_id):
                    return
            self.synthesize("こんにちは。", "ja", voice_id=voice_id, tone="calm", speed=1.0)
            print(f"Fish S2-Pro ({self.active_quant or 'default'}) loaded & warmed ({voice_id})", flush=True)
        except Exception as exc:
            print(f"Fish S2-Pro warmup note: {exc}", file=sys.stderr, flush=True)


class FishS1MiniEngine:
    """Fish Audio OpenAudio S1-mini (44.1 kHz expressive ZH/JA neural TTS + zero-shot cloning)."""

    def __init__(
        self,
        model_dir: Path,
        repo_dir: Path,
        manager: HeavyGpuManager,
        discover_refs_fn,
        load_audio_fn,
        pcm_wav_fn,
    ):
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
        self._gpu_name = ""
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
            base_name = (
                prof["name"]
                .replace("(F5-TTS · 标准普通话)", "")
                .replace("· F5-TTS 极速中文", "")
                .strip()
            )
            suffix = "Fish S1-mini 克隆 · 44kHz" if prof.get("custom") else "Fish S1-mini · 44kHz 拟人"
            entry = {
                "id": fid,
                "name": f"{base_name} ({suffix})",
                "engine": "fish-s1",
                "gender": prof["gender"],
                "blendable": False,
                "custom": bool(prof.get("custom")),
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

        if torch.cuda.is_available():
            self._device = "cuda"
            self._gpu_name = torch.cuda.get_device_name(0)
            precision = torch.bfloat16
        else:
            self._device = "cpu"
            self._gpu_name = "CPU"
            precision = torch.float32
        print(f"Loading Fish Audio OpenAudio S1-mini on {self._device} ({self._gpu_name})...", flush=True)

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

    def _resolve_profile(self, profiles: dict[str, dict], voice_id: str) -> dict:
        short = (voice_id or "").split(":", 1)[-1].strip() or "zh_female"
        return (
            profiles.get(f"fish:{short}")
            or profiles.get(f"f5:{short}")
            or profiles.get("fish:zh_female")
            or profiles.get("f5:zh_female")
            or next(iter(profiles.values()))
        )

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

    def synthesize(self, text: str, language: str, voice_id: str, tone: str = "calm", speed: float = 1.0, *, profile=None) -> bytes:
        if profile is None:
            profiles = self._discover_refs()
            if not profiles:
                raise ValueError("尚未配置 Fish S1-mini 参考音色。")
            profile = self._resolve_profile(profiles, voice_id)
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
        profile = self._resolve_profile(profiles, voice_id)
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
