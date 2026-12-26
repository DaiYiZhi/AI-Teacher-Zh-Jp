import io
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from http.client import HTTPConnection
from http.server import HTTPServer
import threading
import unittest
import wave
from unittest.mock import Mock, patch

import numpy as np

import engine
from engine import (
    RATE,
    _normalize_ja_tts,
    _resolve_ja_voice,
    _split_bilingual_segments,
    _trim_silence_edges,
    compare_phones,
    pcm_audio,
    reference_wav,
    reference_wav_with_meta,
    speech_phones,
)
from server import SpeechHandler


def wave_bytes(silent=False):
    samples = np.zeros(8000) if silent else np.sin(np.arange(8000) / 12) * 5000
    output = io.BytesIO()
    with wave.open(output, "wb") as stream:
        stream.setparams((1, 2, 8000, 0, "NONE", ""))
        stream.writeframes(samples.astype("<i2").tobytes())
    return output.getvalue()


class SpeechTests(unittest.TestCase):
    def test_annotated_japanese_preserves_the_leading_phrase_and_particles(self):
        for source, surface, kana in (
            ("私は学生（がくせい）です。", "私は学生です。", "わたしはがくせいです。"),
            ("わたしは東京（とうきょう）に行（い）きます。", "わたしは東京に行きます。", "わたしはとうきょうにいきます。"),
            ("私（わたし）は{学生|がくせい}です。", "私は学生です。", "わたしはがくせいです。"),
            ("切符を買う（かう）。", "切符を買う。", "きっぷをかう。"),
        ):
            with self.subTest(source=source):
                self.assertEqual(_normalize_ja_tts(source, False), surface)
                self.assertEqual(_normalize_ja_tts(source, True), kana)
        self.assertEqual(_normalize_ja_tts("私は（　）です。", True), "わたしは、です。")
        self.assertEqual(_normalize_ja_tts("「切符です。」と言ってください。"), "切符ですと言ってください。")
        self.assertEqual(_normalize_ja_tts("「っ」"), "ちいさいつ")

    def test_isolated_sounds_do_not_start_a_generative_voice(self):
        samples = np.ones(7200, dtype=np.float32) * 500
        with patch.object(engine, "_synth_kokoro", return_value=(samples, 24000)) as kokoro, \
             patch.object(engine, "_synth_fish") as fish, \
             patch.object(engine, "_synth_s2pro") as s2pro:
            for text, lang, voice, expected in (
                ("で", "ja", "fish:zh_female", "jf_alpha"),
                ("を。", "ja", "s2pro:zh_female", "jf_alpha"),
                ("が", "ja", "fish:friend_zh", "jf_alpha"),
                ("和", "zh", "s2pro:zh_female", "zf_xiaoxiao"),
            ):
                with self.subTest(text=text):
                    _, tag = reference_wav_with_meta(text, lang, voice=voice)
                    self.assertEqual(tag, f"kokoro-{lang}:{expected}")
                    self.assertEqual(kokoro.call_args.kwargs['voice'], expected)
            fish.assert_not_called()
            s2pro.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "Windows eSpeak path handling")
    def test_espeak_uses_ascii_relative_bundled_dictionary_under_unicode_root(self):
        root = Path("D:/学习/语言课堂")
        data = root / "runtime" / "espeak-ng-data"
        class FakeAPI:
            @staticmethod
            def _data_path_argument(path, version, tmp):
                return str(path).encode()

        modules = {
            "espeakng_loader": SimpleNamespace(get_data_path=lambda: str(data)),
            "phonemizer.backend.espeak.api": SimpleNamespace(EspeakAPI=FakeAPI),
        }
        with patch.dict(sys.modules, modules), patch.object(Path, "cwd", return_value=root):
            engine._configure_espeak_paths()
            self.assertEqual(FakeAPI._data_path_argument(data, (1, 51)), b"runtime\\espeak-ng-data")
            self.assertEqual(FakeAPI._data_path_argument("D:/other", (1, 51)), b"D:/other")

    def test_whole_english_passage_on_both_speech_endpoints(self):
        text = ("Our library opens at nine. " * 334)[:9000].strip()
        self.assertEqual(len(text), 9000)
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server, \
                patch("server.synthesize_bilingual_wav", return_value=b"wav") as speech, \
                patch("server.reference_wav_with_meta", return_value=(b"wav", "kokoro-en")) as reference:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                conn = HTTPConnection(*server.server_address, timeout=5)
                conn.request("POST", "/v1/audio/speech", json.dumps({"input": text, "voice": "af_heart"}),
                             {"Content-Type": "application/json"})
                self.assertEqual(conn.getresponse().read(), b"wav")
                self.assertEqual(speech.call_args.args[0], text)
                body = ('--X\r\nContent-Disposition: form-data; name="language"\r\n\r\nen\r\n'
                        '--X\r\nContent-Disposition: form-data; name="referenceText"\r\n\r\n'
                        + text + '\r\n--X--\r\n').encode()
                conn.request("POST", "/v1/reference", body, {"Content-Type": "multipart/form-data; boundary=X"})
                self.assertEqual(conn.getresponse().read(), b"wav")
                self.assertEqual(reference.call_args.args[0], text)
                conn.request("POST", "/v1/audio/speech", json.dumps({"input": text + "!", "voice": "af_heart"}),
                             {"Content-Type": "application/json"})
                self.assertEqual(conn.getresponse().status, 422)
                speech.assert_called_once()
                conn.close()
            finally:
                server.shutdown()
                thread.join()

    def test_english_listening_uses_two_voices_and_omits_role_labels(self):
        kokoro = Mock()
        kokoro.create.return_value = (np.ones(12000, dtype=np.float32) * 0.2, 24000)
        with patch.object(engine, "kokoro_core", return_value=kokoro):
            wav, tag = reference_wav_with_meta("A: Hello!\nB: Hi, Sam.\nA: Good morning.", "en", speed=0.86)
            self.assertEqual(tag, "kokoro-en")
            self.assertGreater(len(pcm_audio(wav)), RATE)
            calls = kokoro.create.call_args_list
            self.assertEqual([c.args[0] for c in calls], ["Hello!", "Hi, Sam.", "Good morning."])
            self.assertEqual([c.kwargs["voice"] for c in calls], ["bf_emma", "bm_george", "bf_emma"])
            self.assertTrue(all(c.kwargs["lang"] == "en-gb" and c.kwargs["speed"] == 0.86 for c in calls))
        with patch.object(engine, "kokoro_core", return_value=None):
            with self.assertRaises(ValueError):
                reference_wav("Good morning.", "en")

    def test_three_english_speakers_keep_their_voices_and_only_speak_their_lines(self):
        kokoro = Mock()
        kokoro.get_voices.return_value = ["af_heart", "am_michael", "af_bella", "bf_emma"]
        kokoro.create.return_value = (np.ones(12000, dtype=np.float32) * 0.2, 24000)
        script = "A: Can we meet at 9:30?\nB: Yes, Mark.\nC: Me too!\nA: Great."
        with patch.object(engine, "kokoro_core", return_value=kokoro):
            engine.synthesize_bilingual_wav(script, voice="af_heart")
        calls = kokoro.create.call_args_list
        self.assertEqual([c.args[0] for c in calls], ["Can we meet at 9:30?", "Yes, Mark.", "Me too!", "Great."])
        self.assertEqual([c.kwargs["voice"] for c in calls], ["af_heart", "am_michael", "af_bella", "af_heart"])

    def test_lemonade_uses_english_voice_and_accent_without_rerouting_japanese(self):
        kokoro = Mock()
        kokoro.get_voices.return_value = ["af_heart", "am_michael", "bm_george", "bf_emma"]
        kokoro.create.return_value = (np.ones(12000, dtype=np.float32) * 0.2, 24000)
        with patch.object(engine, "kokoro_core", return_value=kokoro):
            wav = engine.synthesize_bilingual_wav("A: Welcome.\nB: Thanks.", voice="af_heart", speed=1.15)
            self.assertEqual(wav[:4], b"RIFF")
            self.assertEqual([c.kwargs["voice"] for c in kokoro.create.call_args_list], ["af_heart", "am_michael"])
            self.assertTrue(all(c.kwargs["lang"] == "en-us" and c.kwargs["speed"] == 1.15
                                for c in kokoro.create.call_args_list))
            engine.synthesize_bilingual_wav("Hello.", voice="bm_george")
            kokoro.create.assert_called_with("Hello.", voice="bm_george", speed=1.0, lang="en-gb")
            with self.assertRaises(ValueError):
                engine.synthesize_bilingual_wav("Hello.", voice="af_unknown")
            with patch.object(engine, "_synth_segment_pcm", return_value=(None, 0)) as segment:
                engine.synthesize_bilingual_wav("東京へ行きます。", voice="af_heart")
                languages = [call.args[1] for call in segment.call_args_list]
                self.assertIn("ja", languages)
                self.assertNotIn("en", languages)

    def test_cancelled_browser_request_closes_without_a_second_response(self):
        handler = Mock()
        handler.end_headers.side_effect = ConnectionAbortedError()
        SpeechHandler.reply(handler, 200, {"ready": True})
        handler.send_response.assert_called_once_with(200)
        handler.wfile.write.assert_not_called()
        self.assertTrue(handler.close_connection)

    def test_health_probe_does_not_load_a_cold_model(self):
        with patch.object(engine, "kokoro_ja") as loader:
            loader.cache_info.return_value.currsize = 0
            self.assertIn("warming", engine.ja_tts_backend())
            loader.assert_not_called()
            loader.cache_info.return_value.currsize = 1
            loader.return_value = None
            self.assertEqual(engine.ja_tts_backend(), "openjtalk")

    def test_display_tokens_preserve_original_text_and_particle_context(self):
        text = "私は学校へ行きます。 駅まで100円（　）です。"
        words = engine.ja_reading_tokens(text)
        self.assertEqual("".join(w["text"] for w in words), text)
        self.assertEqual([w["text"] for w in words if w.get("particle")][:2], ["は", "へ"])
        self.assertIn({"text": "学校", "kana": "がっこう"}, words)
        self.assertIn({"text": "行き", "kana": "いき"}, words)
        self.assertIn({"text": "ます", "suffix": True}, words)

    def test_token_endpoint_is_opt_in_and_leaves_a_quiz_blank_intact(self):
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=10)
            try:
                text = "東京は初めて（　）です。"
                body = json.dumps({"text": text, "tokens": True}).encode("utf-8")
                conn.request("POST", "/v1/ja-kana", body, {"Content-Type": "application/json"})
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                tokens = json.load(response)["tokens"]
                self.assertEqual("".join(t["text"] for t in tokens), text)
                self.assertIn({"text": "初めて", "kana": "はじめて"}, tokens)
            finally:
                conn.close()
                thread.join(5)

    def test_symbol_only_reference_wav_returns_valid_silent_wav(self):
        for lang, text in (("zh", "→"), ("zh", "「」"), ("ja", "（　）")):
            wav = reference_wav(text, lang)
            with wave.open(io.BytesIO(wav), "rb") as stream:
                self.assertGreater(stream.getframerate(), 0)
                self.assertGreater(stream.getnframes(), 0)

    def test_japanese_tts_normalization_and_voice_resolution(self):
        self.assertEqual(_normalize_ja_tts("大丈夫（だいじょうぶ）です。"), "大丈夫です。")
        self.assertEqual(_normalize_ja_tts("切手(きって)を二枚ください。"), "切手を二枚ください。")
        self.assertEqual(engine.ja_kanji_to_kana("東京は初めてなんです。"), "とうきょうははじめてなんです。")
        self.assertEqual(engine.ja_kanji_to_kana("大丈夫（だいじょうぶ）です。"), "だいじょうぶです。")
        self.assertEqual(engine.ja_kanji_to_kana("切手を二枚ください。"), "きってをにまいください。")
        self.assertEqual(engine.ja_kanji_to_kana("コーヒーを飲みます。"), "コーヒーをのみます。")
        self.assertEqual(_resolve_ja_voice("jm_kumo"), "jm_kumo")
        self.assertEqual(_resolve_ja_voice("JF_GONGITSUNE"), "jf_gongitsune")
        self.assertEqual(_resolve_ja_voice("zf_xiaoxiao"), "jf_alpha")

    def test_bilingual_segment_splitting_breaks_long_sentences_cleanly(self):
        long_text = (
            "记住两条铁律：第一，前面必须接普通形，绝不能直接接礼貌形，否则听起来很不自然；"
            "第二，名词后面一定要加上连接音，比如「初めてなんです」，先铺垫背景再求助。"
        )
        chunks = _split_bilingual_segments(long_text)
        self.assertGreaterEqual(len(chunks), 4)
        self.assertTrue(any(lang == "ja" and "初めてなんです" in txt for lang, txt in chunks))
        self.assertTrue(all(len(txt) <= 58 for _, txt in chunks))

    def test_trim_silence_edges_removes_dead_padding(self):
        rate = 24000
        lead = np.zeros(int(rate * 0.4), dtype=np.float32)
        body = np.sin(np.arange(int(rate * 0.5), dtype=np.float32) / 10.0) * 6000.0
        trail = np.zeros(int(rate * 0.6), dtype=np.float32)
        raw = np.concatenate([lead, body, trail])
        trimmed = _trim_silence_edges(raw, rate, lead_ms=18, trail_ms=30)
        # Should drop ~950ms of dead silence while keeping the 500ms voice + ~48ms cushions
        self.assertLess(len(trimmed), int(rate * 0.6))
        self.assertGreater(len(trimmed), int(rate * 0.5))

    def test_voices_catalog_endpoint_and_blended_reference_fields(self):
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            thread = threading.Thread(target=lambda: (server.handle_request(), server.handle_request()), daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=20)
            try:
                conn.request("GET", "/v1/voices")
                resp1 = conn.getresponse()
                self.assertEqual(resp1.status, 200)
                catalog = json.load(resp1)
                self.assertIn("zhVoices", catalog)
                self.assertIn("jaVoices", catalog)
                self.assertTrue(any(v["id"] == "melo_zh" for v in catalog["zhVoices"]))

                body = (
                    b'--X\r\nContent-Disposition: form-data; name="referenceText"\r\n\r\n\xe2\x86\x92'
                    b'\r\n--X\r\nContent-Disposition: form-data; name="language"\r\n\r\nzh'
                    b'\r\n--X\r\nContent-Disposition: form-data; name="voice"\r\n\r\nzf_xiaoxiao'
                    b'\r\n--X\r\nContent-Disposition: form-data; name="blendVoice"\r\n\r\njf_alpha'
                    b'\r\n--X\r\nContent-Disposition: form-data; name="blendRatio"\r\n\r\n0.35'
                    b'\r\n--X\r\nContent-Disposition: form-data; name="speed"\r\n\r\n1.05\r\n--X--\r\n'
                )
                conn.request("POST", "/v1/reference", body, {"Content-Type": "multipart/form-data; boundary=X"})
                resp2 = conn.getresponse()
                wav_data = resp2.read()
                self.assertEqual(resp2.status, 200)
                with wave.open(io.BytesIO(wav_data), "rb") as w:
                    self.assertGreater(w.getnframes(), 0)
            finally:
                conn.close()
                thread.join(10)

    def test_format_and_silence(self):
        self.assertEqual(len(pcm_audio(wave_bytes())), RATE)
        for invalid in (wave_bytes(True), b"not audio", wave_bytes()[:-40]):
            with self.assertRaises(ValueError):
                pcm_audio(invalid)

    def test_phone_alignment_tracks_missing_sokuon_and_extra_sound(self):
        expected = speech_phones(["sil", "k", "I", "cl", "t", "e", "pau"])
        scores, comparison = compare_phones(expected, ["k", "i", "t", "e", "N"])
        self.assertEqual(comparison["edits"], [
            {"at": 2, "expected": "cl", "heard": ""}, {"at": 5, "expected": "", "heard": "N"}])
        self.assertEqual(scores, {"pronScore": 60, "accuracyScore": 60, "completenessScore": 80})
        self.assertEqual(compare_phones(expected, expected)[0]["pronScore"], 100)
        with self.assertRaises(ValueError):
            compare_phones(expected, [])

    def test_local_transcription_accepts_openmaic_multipart(self):
        # Real transport, deterministic substitute for the separately downloaded model.
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            server.engine.transcribe.return_value = "切手をください。"
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            body = (b'--X\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                    b'Content-Type: audio/wav\r\n\r\n' + wave_bytes()
                    + b'\r\n--X\r\nContent-Disposition: form-data; name="language"\r\n\r\nja\r\n--X--\r\n')
            conn = HTTPConnection(*server.server_address, timeout=5)
            try:
                conn.request("POST", "/v1/audio/transcriptions", body,
                             {"Content-Type": "multipart/form-data; boundary=X"})
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.load(response), {"text": "切手をください。"})
                audio, lang = server.engine.transcribe.call_args.args
                self.assertEqual((len(audio), lang), (RATE, "ja"))
            finally:
                conn.close()
                thread.join(5)

    def test_lemonade_compatible_speech_and_whisper_alias(self):
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            server.engine.transcribe.return_value = "こんにちは"
            thread = threading.Thread(target=lambda: (server.handle_request(), server.handle_request()), daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=15)
            try:
                # 1. OpenAI/Lemonade /v1/audio/speech JSON endpoint
                speech_body = json.dumps({
                    "model": "kokoro-v1",
                    "input": "→",
                    "voice": "zf_xiaoxiao",
                    "speed": 1.0,
                    "response_format": "wav",
                }).encode("utf-8")
                conn.request("POST", "/v1/audio/speech", speech_body, {"Content-Type": "application/json"})
                resp1 = conn.getresponse()
                wav_data = resp1.read()
                self.assertEqual(resp1.status, 200)
                self.assertEqual(resp1.getheader("Content-Type"), "audio/wav")
                with wave.open(io.BytesIO(wav_data), "rb") as w:
                    self.assertGreater(w.getnframes(), 0)

                # 2. Lemonade ASR Whisper-* model alias on /v1/audio/transcriptions
                body = (b'--X\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                        b'Content-Type: audio/wav\r\n\r\n' + wave_bytes()
                        + b'\r\n--X\r\nContent-Disposition: form-data; name="model"\r\n\r\nWhisper-Base'
                        + b'\r\n--X\r\nContent-Disposition: form-data; name="language"\r\n\r\nja\r\n--X--\r\n')
                conn.request("POST", "/v1/audio/transcriptions", body,
                             {"Content-Type": "multipart/form-data; boundary=X"})
                resp2 = conn.getresponse()
                self.assertEqual(resp2.status, 200)
                self.assertEqual(json.load(resp2), {"text": "こんにちは"})
            finally:
                conn.close()
                thread.join(10)

    def test_flagship_gpu_voice_routing_and_catalog_priority(self):
        fake_pcm = np.sin(np.arange(4800, dtype=np.float32) / 10.0) * 6000.0
        with patch.object(engine, "_synth_f5_zh", return_value=(fake_pcm, 24000)) as m_f5, \
             patch.object(engine, "_synth_sbv2", return_value=(fake_pcm, 44100)) as m_sbv2, \
             patch.object(engine, "_synth_s2pro", return_value=(fake_pcm, 44100)) as m_s2pro, \
             patch.object(engine, "_synth_fish", return_value=(fake_pcm, 44100)) as m_fish:
            wav1, tag1 = reference_wav_with_meta("你好，欢迎来到课堂。", "zh", voice="f5:zh_female", speed=1.15)
            self.assertEqual(tag1, "f5-tts:f5:zh_female")
            m_f5.assert_called_once_with("你好，欢迎来到课堂", "f5:zh_female", speed=1.15)
            with wave.open(io.BytesIO(wav1), "rb") as w:
                self.assertEqual(w.getframerate(), 24000)

            # Style-Bert-VITS2 preserves Japanese Kanji (strips inline furigana only) for DeBERTa pitch-accent accuracy!
            wav_sbv2, tag_sbv2 = reference_wav_with_meta("東京（とうきょう）は初めてなんです。", "ja", voice="sbv2:jvnv_f1", speed=0.95)
            self.assertEqual(tag_sbv2, "sbv2:sbv2:jvnv_f1")
            m_sbv2.assert_called_once_with("東京は初めてなんです。", "sbv2:jvnv_f1", tone="calm", speed=0.95)
            with wave.open(io.BytesIO(wav_sbv2), "rb") as w:
                self.assertEqual(w.getframerate(), 44100)

            # Multilingual Fish S2-Pro converts Japanese Kanji to Hiragana so Kanji is never read as Chinese
            wav_s2, tag_s2 = reference_wav_with_meta("東京は初めてなんです。", "ja", voice="s2pro:zh_female", speed=1.0)
            self.assertEqual(tag_s2, "fish-s2:s2pro:zh_female")
            m_s2pro.assert_called_once_with("とうきょうははじめてなんです。", "ja", "s2pro:zh_female", tone="calm", speed=1.0)
            with wave.open(io.BytesIO(wav_s2), "rb") as w:
                self.assertEqual(w.getframerate(), 44100)

            wav3, tag3 = reference_wav_with_meta("東京は初めてなんです。", "ja", voice="fish:zh_female", speed=0.9)
            self.assertEqual(tag3, "fish-s1:fish:zh_female")
            m_fish.assert_called_with("とうきょうははじめてなんです。", "ja", "fish:zh_female", tone="calm", speed=0.9)
            with wave.open(io.BytesIO(wav3), "rb") as w:
                self.assertEqual(w.getframerate(), 44100)

        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=10)
            try:
                body = json.dumps({"text": "東京は初めてなんです。"}, ensure_ascii=False).encode("utf-8")
                conn.request("POST", "/v1/ja-kana", body, {"Content-Type": "application/json"})
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertEqual(json.load(resp), {"kana": "とうきょうははじめてなんです。"})
            finally:
                conn.close()
                thread.join(5)

        fake_sidecar = {
            "ready": True,
            "gpu": "RTX 5060",
            "activeHeavyEngine": "sbv2",
            "kokoroGpu": True,
            "sbv2Ready": True,
            "sbv2JaVoices": [{"id": "sbv2:jvnv_f1", "name": "JVNV F1", "engine": "sbv2", "gender": "female", "blendable": False}],
            "s2proReady": True,
            "s2proZhVoices": [{"id": "s2pro:zh_female", "name": "S2Pro", "engine": "fish-s2", "gender": "female", "blendable": False}],
            "s2proJaVoices": [{"id": "s2pro:zh_female", "name": "S2Pro", "engine": "fish-s2", "gender": "female", "blendable": False}],
            "fishReady": True,
            "fishZhVoices": [{"id": "fish:zh_female", "name": "Fish", "engine": "fish-s1", "gender": "female", "blendable": False}],
            "fishJaVoices": [{"id": "fish:zh_female", "name": "Fish", "engine": "fish-s1", "gender": "female", "blendable": False}],
            "f5Ready": True,
            "f5Voices": [{"id": "f5:zh_female", "name": "F5", "engine": "f5-tts", "gender": "female", "blendable": False}],
        }
        with patch.object(engine, "_fetch_clone_voices", return_value=fake_sidecar):
            cat = engine.list_local_voices()
            self.assertEqual(cat["defaultZhVoice"], "f5:zh_female")
            self.assertEqual(cat["defaultJaVoice"], "sbv2:jvnv_f1")
            self.assertTrue(cat["sbv2Ready"])
            self.assertTrue(cat["s2proReady"])
            self.assertTrue(cat["fishReady"])

    def test_zhja_bilingual_asr_blocks_english_hallucination_and_pads_audio(self):
        cs = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        seen_calls = []

        def fake_decode(padded_audio, language):
            seen_calls.append((language, len(padded_audio)))
            if language == "auto":
                return ("hello", "<|en|>")
            if language == "ja":
                return ("あらう", "<|ja|>")
            return ("你好", "<|zh|>")

        cs._decode_sensevoice = fake_decode
        short_audio = np.zeros(8000, dtype=np.float32)
        out = cs.transcribe(short_audio, "zhja")
        self.assertEqual(out, "あらう")
        # 8000 samples + 2400 lead + 2400 tail silence padding = 12800 samples
        self.assertEqual(seen_calls, [("auto", 12800), ("ja", 12800)])

        # Cantonese misclassification routes back to Mandarin
        seen_calls.clear()
        def fake_yue(padded_audio, language):
            seen_calls.append(language)
            if language == "auto":
                return ("唔识", "<|yue|>")
            return ("不会", "<|zh|>")

        cs._decode_sensevoice = fake_yue
        self.assertEqual(cs.transcribe(short_audio, "zhja"), "不会")
        self.assertEqual(seen_calls, ["auto", "zh"])

    def test_warm_endpoint_and_warm_target_resolution(self):
        import clone_server

        # Conflicting heavy engines (e.g. Fish S1 + S2-Pro) only warm the primary heavy slot
        self.assertEqual(
            clone_server._resolve_warm_targets(zh_voice="fish:zh_female", ja_voice="s2pro:zh_female"),
            ["fish"],
        )
        # Lightweight F5-TTS (~750 MB) coexists cleanly alongside Style-Bert-VITS2 (~2.0 GB)
        self.assertEqual(
            clone_server._resolve_warm_targets(zh_voice="f5:zh_female", ja_voice="sbv2:jvnv_f1"),
            ["sbv2", "f5"],
        )
        # Lightweight Kokoro coexists with Fish S1-mini
        self.assertEqual(
            clone_server._resolve_warm_targets(zh_voice="fish:zh_female", ja_voice="jf_alpha"),
            ["fish", "kokoro"],
        )

        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=10)
            try:
                fake_warm = {
                    "ok": True,
                    "status": "warming",
                    "targets": ["fish"],
                    "activeHeavyEngine": "",
                    "warmingEngine": "fish",
                }
                with patch("server.warm_local_voice", return_value=fake_warm) as m_warm:
                    body = json.dumps({"zhVoice": "fish:zh_female", "jaVoice": "fish:zh_female"}).encode("utf-8")
                    conn.request("POST", "/v1/warm", body, {"Content-Type": "application/json"})
                    resp = conn.getresponse()
                    self.assertEqual(resp.status, 202)
                    self.assertEqual(json.load(resp), fake_warm)
                    m_warm.assert_called_once_with(
                        voice="",
                        zh_voice="fish:zh_female",
                        ja_voice="fish:zh_female",
                        engine_name="",
                    )
                    conn.close()
                    thread.join(5)
                    m_warm.reset_mock()
                    thread2 = threading.Thread(target=server.handle_request, daemon=True)
                    thread2.start()
                    conn2 = HTTPConnection(*server.server_address, timeout=10)
                    try:
                        release_body = json.dumps(
                            {"zhVoice": "f5:zh_female", "jaVoice": "jf_alpha", "releaseHeavy": True}
                        ).encode("utf-8")
                        conn2.request("POST", "/v1/warm", release_body, {"Content-Type": "application/json"})
                        resp2 = conn2.getresponse()
                        self.assertEqual(resp2.status, 202)
                        _ = resp2.read()
                        m_warm.assert_called_once_with(
                            voice="",
                            zh_voice="f5:zh_female",
                            ja_voice="jf_alpha",
                            engine_name="",
                            release_heavy=True,
                        )
                    finally:
                        conn2.close()
                        thread2.join(5)
            finally:
                conn.close()
                thread.join(5)

    def test_assess_and_ja_asr_block_english_you_and_accept_spoken_iu_variant(self):
        # 1. phones_to_hiragana renders full Japanese mora sequences cleanly
        self.assertEqual(engine.phones_to_hiragana(["i", "u"]), "いう")
        self.assertEqual(engine.phones_to_hiragana(["y", "u", "u"]), "ゆう")
        self.assertEqual(engine.phones_to_hiragana(["k", "i", "cl", "t", "e"]), "きって")
        self.assertEqual(engine.phones_to_hiragana(["t", "o", "o", "ky", "o", "o"]), "とおきょお")
        self.assertEqual(engine.phones_to_hiragana(["a", "r", "a", "u"]), "あらう")

        # 2. assess() accepts standard Tokyo spoken pronunciation [ju:] for 言う / と言う
        #    and replaces SenseVoice English hallucinations ("you" / "You。") with Japanese Hiragana!
        cs = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        cs.phone_model = object()
        cs._extract_ja_phones = lambda _audio: ["y", "u", "u"]
        cs._decode_sensevoice = lambda _padded, _lang: ("You。", "<|en|>")
        short_audio = np.zeros(8000, dtype=np.float32)

        res = cs.assess("言う", short_audio)
        self.assertEqual(res["scores"]["pronScore"], 100)
        self.assertEqual(res["recognizedText"], "ゆう")

        # 3. transcribe(audio, "ja") & transcribe(audio, "zhja") never leak "you" / "You。"
        self.assertEqual(cs.transcribe(short_audio, "ja"), "ゆう")
        self.assertEqual(cs.transcribe(short_audio, "zhja"), "ゆう")

        # 4. Orthographic ['i', 'u'] for 言う also scores 100%
        cs._extract_ja_phones = lambda _audio: ["i", "u"]
        res2 = cs.assess("言う", short_audio)
        self.assertEqual(res2["scores"]["pronScore"], 100)
        self.assertEqual(res2["recognizedText"], "いう")

    def test_parakeet_ja_primary_routing_and_zhja_code_switch_guard(self):
        self.assertEqual(engine._clean_parakeet_ja_text("切手 を 二枚 ください 。"), "切手を二枚ください。")
        self.assertEqual(engine._clean_parakeet_ja_text("AI の 授業 です"), "AI の授業です")

        cs = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        cs.phone_model = None
        sense_calls = []

        def fake_sensevoice(padded_audio, language):
            sense_calls.append(language)
            if language == "auto":
                return ("切手を二枚", "ja")
            return ("フォールバック", language)

        cs._decode_sensevoice = fake_sensevoice
        cs._decode_parakeet_ja = lambda _padded: "切手を二枚ください"
        active_audio = np.ones(8000, dtype=np.float32) * 0.05

        # Pure JA uses Parakeet-JA directly without calling SenseVoice
        self.assertEqual(cs.transcribe(active_audio, "ja"), "切手を二枚ください")
        self.assertEqual(sense_calls, [])

        # Bilingual zhja upgrades detected Japanese speech via Parakeet-JA
        self.assertEqual(cs.transcribe(active_audio, "zhja"), "切手を二枚ください")
        self.assertEqual(sense_calls, ["auto"])

        # Mixed ZH+JA sentence with Mandarin hints preserves SenseVoice's mixed text
        sense_calls.clear()
        cs._decode_sensevoice = lambda _padded, _lang: ("老师，すみません是什么意思？", "ja")
        self.assertEqual(cs.transcribe(active_audio, "zhja"), "老师，すみません是什么意思？")

        # Quiet/silent audio guard on _decode_parakeet_ja prevents TV broadcast hallucinations
        cs_quiet = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        fake_rec = Mock()
        cs_quiet.parakeet_ja_recognizer = lambda: fake_rec
        self.assertEqual(cs_quiet._decode_parakeet_ja(np.zeros(8000, dtype=np.float32)), "")
        fake_rec.create_stream.assert_not_called()

        # /v1/audio/transcriptions accepts model=parakeet-ja and defaults auto language to ja
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            server.engine.models = None
            server.engine.transcribe.return_value = "切手を二枚ください"
            thread = threading.Thread(target=lambda: (server.handle_request(), server.handle_request()), daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=10)
            try:
                conn.request("GET", "/health")
                health_resp = conn.getresponse()
                self.assertEqual(health_resp.status, 200)
                health_json = json.load(health_resp)
                self.assertIn("jaAsr", health_json)

                body = (
                    b'--X\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                    b'Content-Type: audio/wav\r\n\r\n' + wave_bytes()
                    + b'\r\n--X\r\nContent-Disposition: form-data; name="model"\r\n\r\nparakeet-ja\r\n--X--\r\n'
                )
                conn.request("POST", "/v1/audio/transcriptions", body, {"Content-Type": "multipart/form-data; boundary=X"})
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertEqual(json.load(resp), {"text": "切手を二枚ください"})
                self.assertEqual(server.engine.transcribe.call_args.args[1], "ja")
            finally:
                conn.close()
                thread.join(5)

    def test_funasr_nano_zhja_primary_and_fallback(self):
        self.assertEqual(
            engine._clean_funasr_nano_text("语音转写: 请问，すみません 和 ごめんなさい 有什么区别？"),
            "请问，すみません和ごめんなさい有什么区别？",
        )
        cs = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        cs.phone_model = None
        sense_called = []
        cs._decode_sensevoice = lambda _p, lang: (sense_called.append(lang) or ("回退文本", "zh"))
        cs._decode_funasr_nano = lambda _p: "请问，すみません和ごめんなさい有什么区别？"
        active_audio = np.ones(8000, dtype=np.float32) * 0.05

        # zhja uses Fun-ASR-Nano directly without invoking SenseVoice
        self.assertEqual(cs.transcribe(active_audio, "zhja"), "请问，すみません和ごめんなさい有什么区别？")
        self.assertEqual(sense_called, [])

        # Silence guard prevents Qwen3 decoder hallucinations on quiet clips
        cs_quiet = engine.ClassroomSpeech.__new__(engine.ClassroomSpeech)
        fake_rec = Mock()
        cs_quiet.funasr_nano_recognizer = lambda: fake_rec
        self.assertEqual(cs_quiet._decode_funasr_nano(np.zeros(8000, dtype=np.float32)), "")
        fake_rec.create_stream.assert_not_called()

        # /v1/audio/transcriptions accepts model=funasr-nano and defaults auto language to zhja
        with HTTPServer(("127.0.0.1", 0), SpeechHandler) as server:
            server.engine = Mock()
            server.engine.models = None
            server.engine.transcribe.return_value = "我想问一下，東京は初めてなんです。"
            thread = threading.Thread(target=lambda: (server.handle_request(), server.handle_request()), daemon=True)
            thread.start()
            conn = HTTPConnection(*server.server_address, timeout=10)
            try:
                conn.request("GET", "/health")
                h = json.load(conn.getresponse())
                self.assertIn("zhjaAsr", h)

                body = (
                    b'--X\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n'
                    b'Content-Type: audio/wav\r\n\r\n' + wave_bytes()
                    + b'\r\n--X\r\nContent-Disposition: form-data; name="model"\r\n\r\nfunasr-nano\r\n--X--\r\n'
                )
                conn.request("POST", "/v1/audio/transcriptions", body, {"Content-Type": "multipart/form-data; boundary=X"})
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertEqual(json.load(resp), {"text": "我想问一下，東京は初めてなんです。"})
                self.assertEqual(server.engine.transcribe.call_args.args[1], "zhja")
            finally:
                conn.close()
                thread.join(5)

    def test_s2pro_multi_quant_discovery_and_hot_swap_checks(self):
        import tempfile
        from gpu_engines import FishS2ProEngine, HeavyGpuManager, parse_s2pro_voice_id

        self.assertEqual(parse_s2pro_voice_id("s2pro:q4_k_m:zh_female"), ("q4_k_m", "zh_female"))
        self.assertEqual(parse_s2pro_voice_id("s2pro:q5_k_m:zh_male"), ("q5_k_m", "zh_male"))
        self.assertEqual(parse_s2pro_voice_id("s2pro:zh_female"), ("", "zh_female"))

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model_dir = root / "s2-pro-gguf"
            llama_dir = root / "llama-cpp"
            model_dir.mkdir()
            llama_dir.mkdir()
            exe_name = "llama-server.exe" if os.name == "nt" else "llama-server"
            (llama_dir / exe_name).write_bytes(b"exe")
            (model_dir / "mmproj-fish-audio-s2-pro-BF16.gguf").write_bytes(b"mm")
            (model_dir / "fish-audio-s2-pro-Q6_K.gguf").write_bytes(b"q6")
            (model_dir / "fish-audio-s2-pro-Q5_K_M.gguf").write_bytes(b"q5")
            (model_dir / "fish-audio-s2-pro-Q4_K_M.gguf").write_bytes(b"q4")

            mgr = HeavyGpuManager(threading.Lock())
            s2 = FishS2ProEngine(
                model_dir,
                llama_dir,
                18767,
                mgr,
                lambda: {"fish:zh_female": {"id": "fish:zh_female", "name": "清亮女师", "gender": "female", "custom": False}},
                lambda _p: (np.zeros(100, dtype=np.float32), 24000),
                lambda _a, _sr: b"wav",
            )
            quants = [q[0] for q in s2.available_quants()]
            # Ordered for 8 GB VRAM safety: Q5_K_M first, then Q4_K_M, then Q6_K
            self.assertEqual(quants, ["q5_k_m", "q4_k_m", "q6_k"])
            # Legacy `s2pro:zh_female` defaults to Q5_K_M so 8 GB GPUs don't OOM
            self.assertIn("Q5_K_M", s2._find_files("")[1].name)
            self.assertIn("Q4_K_M", s2._find_files("q4_k_m")[1].name)
            self.assertIn("Q6_K", s2._find_files("q6_k")[1].name)

            zh_list, ja_list = s2.list_voices()
            self.assertEqual(
                [v["id"] for v in zh_list],
                ["s2pro:q5_k_m:zh_female", "s2pro:q4_k_m:zh_female", "s2pro:q6_k:zh_female"],
            )
            self.assertEqual([v["id"] for v in ja_list], [v["id"] for v in zh_list])

            s2._warmed = True
            s2.active_quant = "q6_k"
            s2._server_healthy = lambda: True
            self.assertTrue(s2.is_voice_warmed("s2pro:q6_k:zh_female"))
            self.assertFalse(s2.is_voice_warmed("s2pro:q4_k_m:zh_female"))
            self.assertFalse(s2.is_voice_warmed("s2pro:q5_k_m:zh_female"))


if __name__ == "__main__":
    unittest.main()
