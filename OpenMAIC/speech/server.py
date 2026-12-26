"""Loopback API for OpenMAIC's existing FunASR adapter and Japanese practice pages."""
import json
import re
import select
import socket
import threading
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from english_tts import PromptCacheError

from engine import (
    ClassroomSpeech,
    DATA,
    ja_asr_backend,
    ja_kanji_to_kana,
    ja_reading_tokens,
    ja_tts_backend,
    list_local_voices,
    pcm_audio,
    reference_wav_with_meta,
    synthesize_bilingual_wav,
    warm_local_voice,
    warm_voices,
    zhja_asr_backend,
)

HOST, PORT = "127.0.0.1", 18765
MAX_BYTES = 6 * 1024 * 1024
MAX_ENGLISH_PASSAGE = 9000


class SpeechHandler(BaseHTTPRequestHandler):
    def disconnected(self):
        # Only check after the complete request body has been read.
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable) and not self.connection.recv(1, socket.MSG_PEEK)
        except OSError:
            return True

    def setup(self):
        super().setup()
        self.connection.settimeout(90)

    def reply(self, status, payload, content_type="application/json", extra_headers=None):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            for key, value in (extra_headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            # The browser can cancel speech when a student interrupts or changes lessons.
            self.close_connection = True

    def do_GET(self):
        if self.path == "/health":
            models_dir = getattr(getattr(self.server, "engine", None), "models", None)
            self.reply(
                200,
                {
                    "ready": True,
                    "service": "openmaic-japanese-speech",
                    "jaTts": ja_tts_backend(),
                    "jaAsr": ja_asr_backend(models_dir),
                    "zhjaAsr": zhja_asr_backend(models_dir),
                },
            )
        elif self.path == "/v1/voices":
            self.reply(200, list_local_voices())
        else:
            self.reply(404, {"error": "Unknown path"})

    def do_POST(self):
        if self.path not in ("/v1/audio/transcriptions", "/v1/audio/speech", "/v1/assess", "/v1/reference", "/v1/ja-kana", "/v1/warm"):
            return self.reply(404, {"error": "Unknown path"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            max_limit = (
                65536 if self.path in ("/v1/audio/speech", "/v1/ja-kana")
                else 40 * 1024 if self.path == "/v1/reference"
                else 8192 if self.path == "/v1/warm"
                else MAX_BYTES
            )
            if self.path == "/v1/warm":
                payload = {}
                if 0 < size <= max_limit:
                    raw = json.loads(self.rfile.read(size).decode("utf-8"))
                    if isinstance(raw, dict):
                        payload = raw
                elif size > max_limit:
                    return self.reply(413, {"error": "Payload exceeds limit"})
                warm_kwargs = {"release_heavy": True} if payload.get("releaseHeavy") else {}
                result = warm_local_voice(
                    voice=payload.get("voice", ""),
                    zh_voice=payload.get("zhVoice", ""),
                    ja_voice=payload.get("jaVoice", ""),
                    engine_name=payload.get("engine", ""),
                    **warm_kwargs,
                )
                status = 202 if result.get("status") == "warming" else 200
                return self.reply(status, result)
            if not 0 < size <= max_limit:
                return self.reply(413, {"error": "Recording or reference exceeds the limit"})
            content_type = self.headers.get("Content-Type", "")
            if self.path == "/v1/ja-kana":
                if not content_type.startswith("application/json"):
                    return self.reply(415, {"error": "Expected application/json"})
                payload = json.loads(self.rfile.read(size).decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("Invalid JSON body")
                text = str(payload.get("text") or "")
                if len(text) > 2000:
                    raise ValueError("文本长度不能超过 2000 字符。")
                if payload.get("tokens") is True:
                    return self.reply(200, {"tokens": ja_reading_tokens(text) if text.strip() else []})
                return self.reply(200, {"kana": ja_kanji_to_kana(text.strip())})
            if self.path == "/v1/audio/speech":
                if not content_type.startswith("application/json"):
                    return self.reply(415, {"error": "Expected application/json"})
                payload = json.loads(self.rfile.read(size).decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("Invalid JSON body for speech synthesis")
                text = str(payload.get("input") or "").strip()
                voice = str(payload.get("voice") or "")
                english_voice = re.fullmatch(r"[ab][fm]_[a-z]+", voice.strip().lower())
                max_len = MAX_ENGLISH_PASSAGE if english_voice else 4000
                if not 0 < len(text) <= max_len:
                    raise ValueError(f"朗读文本需在 1 至 {max_len} 字之间。")
                speed = float(payload.get("speed") or 1.0)
                return self.reply(200, synthesize_bilingual_wav(text, voice=voice, speed=speed), "audio/wav")
            if not content_type.startswith("multipart/form-data;"):
                return self.reply(415, {"error": "Expected multipart/form-data"})
            data = self.rfile.read(size)
            form = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + content_type.encode("ascii") + b"\r\n\r\n" + data)
            fields = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True)
                      for p in form.iter_parts()}
            if self.path == "/v1/audio/transcriptions":
                model = fields.get("model", b"sensevoice").decode("utf-8", "ignore").strip().lower()
                if model and not (model == "sensevoice" or model.startswith(("whisper", "parakeet", "funasr"))):
                    raise ValueError("This service provides sensevoice, funasr-nano, parakeet-ja, and whisper-compatible local ASR")
                lang = fields.get("language", b"auto").decode().lower().split("-")[0]
                if lang not in ("auto", "zh", "ja", "zhja", "ja_zh", "en", "ko", "yue"):
                    lang = "auto"
                if model.startswith("parakeet") and lang == "auto":
                    lang = "ja"
                elif model.startswith("funasr") and lang == "auto":
                    lang = "zhja"
                audio = pcm_audio(fields.get("file", b""))
                return self.reply(200, {"text": self.server.engine.transcribe(audio, lang)})
            text = fields.get("referenceText", b"").decode().strip()
            language = fields.get("language", b"ja").decode().lower().split("-")[0]
            max_len = (MAX_ENGLISH_PASSAGE if language == "en" else 240) if self.path == "/v1/reference" else 180
            if not 0 < len(text) <= max_len:
                raise ValueError(f"请使用 1 至 {max_len} 个字符的朗读文本。")
            if self.path == "/v1/reference":
                voice = fields.get("voice", b"").decode("utf-8", "ignore").strip()
                blend_voice = fields.get("blendVoice", b"").decode("utf-8", "ignore").strip()
                tone = fields.get("tone", b"calm").decode("utf-8", "ignore").strip().lower() or "calm"
                k2k_raw = fields.get("kanjiToKana", b"1").decode("utf-8", "ignore").strip().lower()
                kanji_to_kana = k2k_raw not in ("0", "false", "no", "off")
                try:
                    speed = float(fields.get("speed", b"1.0").decode("utf-8", "ignore").strip() or "1.0")
                except ValueError:
                    speed = 1.0
                try:
                    blend_ratio = float(fields.get("blendRatio", b"0.0").decode("utf-8", "ignore").strip() or "0.0")
                except ValueError:
                    blend_ratio = 0.0
                wav_bytes, actual_engine = reference_wav_with_meta(
                    text,
                    language,
                    voice=voice,
                    speed=speed,
                    blend_voice=blend_voice,
                    blend_ratio=blend_ratio,
                    tone=tone,
                    kanji_to_kana=kanji_to_kana,
                    english_engine=fields.get("englishEngine", b"").decode().strip(),
                    partner=fields.get("partnerVoice", b"").decode().strip(),
                    purpose=fields.get("purpose", b"example").decode().strip(),
                    cancelled=self.disconnected,
                )
                return self.reply(
                    200,
                    wav_bytes,
                    "audio/wav",
                    extra_headers={"X-Voice-Actual": actual_engine},
                )
            audio = pcm_audio(fields.get("audio", b""), max_seconds=25)
            self.reply(200, self.server.engine.assess(text, audio))
        except PromptCacheError as exc:
            return self.reply(503, {"error": str(exc), "errorCode": "ENGLISH_PROMPT_CACHE"})
        except (ValueError, UnicodeError) as exc:
            self.reply(422, {"error": str(exc)})
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError, TimeoutError):
            return
        except Exception:
            self.log_error("Speech inference failed")
            self.reply(500, {"error": "本地语音推理失败。请运行 python speech/manage.py check。"})


if __name__ == "__main__":
    engine = ClassroomSpeech(DATA / "models")
    # Pre-warm Mandarin MeloTTS and Japanese Kokoro-82M safely behind locks.
    threading.Thread(target=warm_voices, daemon=True).start()
    with ThreadingHTTPServer((HOST, PORT), SpeechHandler) as server:
        server.daemon_threads = True
        server.engine = engine
        print(f"Japanese speech ready on http://{HOST}:{PORT}", flush=True)
        server.serve_forever()
