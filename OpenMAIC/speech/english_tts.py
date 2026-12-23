"""English speech policy and generated reference voices shared by the two loopback processes."""
import io
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.request
import wave
from contextlib import contextmanager, suppress
from pathlib import Path

import numpy as np

ENGINES = ("auto", "kokoro", "f5", "fish", "s2pro")
PROMPT_DIR = Path(__file__).resolve().parents[1] / "data" / "japanese-speech" / "english-prompts"
USER_PROMPT_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".cache") / "OpenMAIC" / "english-prompts"
_LOG = logging.getLogger(__name__)
_PROMPT_LOCK = threading.Lock()
_GPU_PASSAGE_LOCK = threading.Lock()
_FEMALE = "It's a quiet morning here in the city. Before we begin, let's take a moment to look at the map together."
_MALE = "I was going to take the train home, but it was such a lovely afternoon that I decided to walk instead."


class PromptCacheError(ValueError):
    """Neither process-shared cache directory could store the reference."""


def _store_prompt(path, data):
    # On Windows tempfile may treat an ACL denial as a filename collision and
    # retry up to TMP_MAX times. Use one exclusive create per cache directory.
    path.parent.mkdir(parents=True, exist_ok=True)
    staging = path.with_name(f".{path.name}.{secrets.token_hex(12)}.tmp")
    stream = staging.open("xb")
    try:
        with stream:
            stream.write(data)
        os.replace(staging, path)
    except BaseException:
        with suppress(OSError):
            staging.unlink()
        raise


def _cached_prompt(paths):
    for path in paths:
        try:
            if path.is_file() and path.stat().st_size:
                with path.open("rb"):
                    return path
        except OSError:
            continue
    return None


def reference_profile(voice, create=None):
    """Never fall through to the user's Chinese/Japanese clone profiles."""
    if not re.fullmatch(r"[ab][fm]_[a-z]{1,32}", voice):
        raise ValueError("无效的英语音色。")
    paths = [root / ("v1-" + voice + ".wav") for root in (PROMPT_DIR, USER_PROMPT_DIR)]
    text = _FEMALE if voice[1] == "f" else _MALE
    path = _cached_prompt(paths)
    if create and path is None:
        with _PROMPT_LOCK:
            path = _cached_prompt(paths)
            if path is None:
                data = create(text, voice)
                for candidate in paths:
                    try:
                        _store_prompt(candidate, data)
                        path = candidate
                        break
                    except OSError as exc:
                        _LOG.warning("English voice cache unavailable: %s (%s)", candidate.parent, exc)
                else:
                    raise PromptCacheError("无法写入英语参考音缓存，请检查当前用户缓存目录的写入权限。")
    if path is None:
        raise ValueError("英语参考音尚未就绪。")
    return dict(id="english:" + voice, audio_path=path, ref_text=text, speed_scale=1.0,
                mtime=path.stat().st_mtime_ns)


def choose_engine(requested, purpose, text, available, active=""):
    if requested not in ENGINES or purpose not in ("example", "conversation", "listening", "preview"):
        raise ValueError("无效的英语合成选项。")
    if requested != "auto":
        if requested not in available:
            raise ValueError("所选英语引擎不可用。请检查本机 GPU 服务，或改用自动选择。")
        return requested
    words = len(re.findall(r"[\w'-]+", text))
    if words <= 4 or (purpose == "example" and words <= 14):
        return "kokoro"
    # Budget for cold load and the slower-than-real-time AR decoders on an 8 GB GPU.
    if purpose == "listening" and words <= 330:
        for name in ("s2pro", "fish"):
            if name in available:
                return name
    if "f5" in available and not (active == "s2pro" and purpose != "listening"):
        return "f5"
    return "kokoro"


_SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
_TENS = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split()


def _number(n):
    if n < 20:
        return _SMALL[n]
    if n < 100:
        return _TENS[n // 10] + (" " + _SMALL[n % 10] if n % 10 else "")
    return _SMALL[n // 100] + " hundred" + (" " + _number(n % 100) if n % 100 else "")


def spoken_numbers(text):
    """Expand common listening-test traps only on the copy sent to the synthesizer."""
    def money(m):
        amount, cents = int(m[2]), int(m[3] or 0)
        unit = {"$": "dollar", "£": "pound", "€": "euro"}[m[1]]
        change = ("penny" if cents == 1 else "pence") if unit == "pound" else ("cent" if cents == 1 else "cents")
        return (_number(amount) + " " + unit + ("" if amount == 1 else "s")
                + (" and " + _number(cents) + " " + change if cents else ""))

    def clock(m):
        hour, minute = int(m[1]), int(m[2])
        return _number(hour) + (" o'clock" if not minute else (" oh " if minute < 10 else " ") + _number(minute))

    text = re.sub(r"([$£€])(\d{1,3})(?:\.(\d{2}))?(?!\d|[,.]\d)", money, text)
    text = re.sub(r"(?<![\w:])([01]?\d|2[0-3]):([0-5]\d)(?![\w:])", clock, text)
    return re.sub(r"(?<![\w.,:/+-])([1-9]\d?)(?!\w|[.,:/]\d)", lambda m: _number(int(m[1])), text)


def sentence_groups(line):
    """Bound GPU generation without cutting the middle of a sentence."""
    parts = []
    start = 0
    for match in re.finditer(r'[.!?]["”’\x27)]*(?=\s|$)', line):
        if re.search(r"\b(?:Mr|Mrs|Ms|Dr|Prof|St|No|etc|[a-z])\.$", line[start:match.end()], re.I):
            continue
        parts.append(line[start:match.end()].strip())
        start = match.end()
    if line[start:].strip():
        parts.append(line[start:].strip())
    group = ""
    for sentence in parts:
        candidate = (group + " " + sentence).strip()
        if group and (len(candidate) > 180 or len(candidate.split()) > 30):
            yield group
            group = sentence
        else:
            group = candidate
    if group:
        yield group


def gpu_line(engine, text, voice, speed, timeout):
    import engine as speech
    reference_profile(voice, lambda phrase, name: speech.reference_wav(phrase, "en", voice=name))
    body = json.dumps(dict(engine=engine, voice=voice, text=text, speed=speed)).encode()
    request = urllib.request.Request(speech.VOICE_CLONE_URL + "/v1/english", data=body,
                                     headers={"Content-Type": "application/json"})
    with speech._LOCAL_OPENER.open(request, timeout=timeout) as response:
        data = response.read()
    with wave.open(io.BytesIO(data), "rb") as wav:
        if wav.getsampwidth() != 2 or wav.getnchannels() != 1:
            raise ValueError("英语音频格式无效。")
        samples = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32)
        rate = wav.getframerate()
    # A decoder hitting its token ceiling can return a valid but cut-off WAV.
    if not rate or len(samples) < rate * max(.12, len(text.split()) / 9 / speed):
        raise ValueError("英语音频过短，可能有漏读。")
    if engine in ("fish", "s2pro") and len(samples) / rate * speed >= (24.5 if engine == "s2pro" else 30):
        raise ValueError("英语录音可能达到模型输出上限。")
    return samples, rate


@contextmanager
def _passage_slot(deadline, cancelled):
    while True:
        if cancelled and cancelled():
            raise ConnectionAbortedError()
        left = deadline - time.monotonic()
        if left <= 0:
            raise ValueError("英语合成排队超时，请稍后重试。")
        if _GPU_PASSAGE_LOCK.acquire(timeout=min(left, .25)):
            break
    try:
        yield
    finally:
        _GPU_PASSAGE_LOCK.release()


def render(text, voice, partner, speed, requested, purpose, cancelled=None):
    import engine as speech
    speed = max(.5, min(2., speed))
    if requested == "kokoro" or (requested == "auto" and
            choose_engine(requested, purpose, text, ENGINES) == "kokoro"):
        return speech._english_reading(text, speed, voice, partner)
    ready = speech._fetch_clone_voices()
    selected = choose_engine(requested, purpose, text, ["kokoro", *ready.get("englishEngines", [])],
                             ready.get("activeHeavyEngine", ""))
    if selected == "kokoro":
        return speech._english_reading(text, speed, voice, partner)
    turns = speech.english_turns(text, voice, partner)
    deadline = time.monotonic() + 545
    samples = []
    rate = 0
    try:
        # Serialize English passages so they don't evict each other's models.
        with _passage_slot(deadline, cancelled):
            for speaker, line in turns:
                for i, group in enumerate(sentence_groups(spoken_numbers(line))):
                    if cancelled and cancelled():
                        raise ConnectionAbortedError()
                    remaining = deadline - time.monotonic()
                    if remaining <= 0 or len(group) > 380 or len(group.split()) > 50:
                        raise ValueError("语句过长，请改用 Kokoro。")
                    pcm, hz = gpu_line(selected, group, speaker, speed, min(remaining, 180))
                    if rate and hz != rate:
                        raise ValueError("音频采样率不一致。")
                    rate = hz
                    if samples:
                        samples.append(np.zeros(round(rate * (.12 if i else .35)), dtype=np.float32))
                    samples.append(speech._normalize_pcm_rms(pcm))
        return np.concatenate(samples), rate, selected
    except Exception as exc:
        if cancelled and cancelled():
            raise ConnectionAbortedError() from exc
        _LOG.warning("English synthesis failed (%s, %s): %s", selected, purpose, type(exc).__name__)
        if requested != "auto":
            if isinstance(exc, ValueError):
                raise
            raise ValueError("指定引擎未能完整合成，请检查模型或改用自动选择。") from exc
        # Restart the whole script, so the same person never changes voice mid-recording.
        return speech._english_reading(text, speed, voice, partner)
