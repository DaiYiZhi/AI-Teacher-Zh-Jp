"""Trim and normalize a reference audio clip (M4A/MP3/WAV/OGG/WEBM) into 24 kHz mono WAV + JSON profile."""
import argparse
import json
import wave
from pathlib import Path

import numpy as np


def decode_to_24k_mono(src: Path) -> tuple[np.ndarray, int]:
    try:
        import av
        with av.open(str(src)) as container:
            stream = next(s for s in container.streams if s.type == "audio")
            resampler = av.audio.resampler.AudioResampler(format="flt", layout="mono", rate=24000)
            chunks = []
            for frame in container.decode(stream):
                for out_frame in resampler.resample(frame):
                    chunks.append(out_frame.to_ndarray().reshape(-1))
            if not chunks:
                raise ValueError("Decoded audio is empty")
            return np.concatenate(chunks).astype(np.float32), 24000
    except ImportError:
        import soundfile as sf
        from scipy.signal import resample_poly
        import math

        data, sr = sf.read(str(src), dtype="float32", always_2d=False)
        if data.ndim > 1:
            data = data.mean(axis=1)
        if sr != 24000:
            g = math.gcd(int(sr), 24000)
            data = resample_poly(data, 24000 // g, int(sr) // g).astype(np.float32)
        return np.asarray(data, dtype=np.float32), 24000


def trim_and_save(
    src: Path,
    out_dir: Path,
    profile_id: str,
    display_name: str,
    ref_text: str,
    start_sec: float = 0.0,
    end_sec: float | None = None,
    gender: str = "male",
) -> Path:
    samples, sr = decode_to_24k_mono(src)
    s_idx = max(0, int(round(start_sec * sr)))
    e_idx = len(samples) if end_sec is None else min(len(samples), int(round(end_sec * sr)))
    clip = samples[s_idx:e_idx].copy()
    if clip.size < sr // 2:
        raise ValueError(f"Trimmed audio too short ({clip.size / sr:.2f}s)")

    # Remove DC offset, apply gentle 25 ms fade-in/out, peak normalize to -1.5 dBFS (~0.84)
    clip -= float(np.mean(clip))
    fade = min(int(sr * 0.025), clip.size // 6)
    if fade > 0:
        clip[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)
        clip[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
    peak = float(np.max(np.abs(clip)))
    if peak > 1e-5:
        clip = clip * (0.84 / peak)

    out_dir.mkdir(parents=True, exist_ok=True)
    wav_name = f"{profile_id}.wav"
    wav_path = out_dir / wav_name
    pcm = np.clip(clip * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(str(wav_path), "wb") as wav:
        wav.setparams((1, 2, sr, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())

    meta = {
        "name": display_name,
        "audio": wav_name,
        "ref_text": ref_text,
        "gender": gender,
        "duration_sec": round(clip.size / sr, 2),
    }
    meta_path = out_dir / f"{profile_id}.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {wav_path} ({meta['duration_sec']}s) + {meta_path}", flush=True)
    return wav_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--id", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--ref-text", required=True)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--end", type=float, default=None)
    parser.add_argument("--gender", default="male")
    args = parser.parse_args()
    trim_and_save(
        args.src,
        args.out_dir,
        args.id,
        args.name,
        args.ref_text,
        start_sec=args.start,
        end_sec=args.end,
        gender=args.gender,
    )
