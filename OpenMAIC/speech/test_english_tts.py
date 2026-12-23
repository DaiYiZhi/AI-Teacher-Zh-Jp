import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

import numpy as np

import english_tts as en
import engine


class EnglishSpeechTests(unittest.TestCase):
    def test_auto_chooses_by_workload_and_installed_models(self):
        select = lambda purpose, words, available=en.ENGINES: en.choose_engine(
            "auto", purpose, "hello " * words, available)
        self.assertEqual(select("example", 3), "kokoro")
        self.assertEqual(select("conversation", 20), "f5")
        self.assertEqual(select("listening", 220), "s2pro")
        self.assertEqual(select("listening", 220, ["kokoro", "fish"]), "fish")
        self.assertEqual(select("listening", 620), "f5")
        self.assertEqual(select("listening", 620, ["kokoro"]), "kokoro")
        self.assertEqual(en.choose_engine("fish", "example", "Hi", en.ENGINES), "fish")
        with self.assertRaises(ValueError):
            en.choose_engine("fish", "example", "Hi", ["kokoro"])

    def test_numbers_and_complete_sentences(self):
        self.assertEqual(en.spoken_numbers("The 8:15 train leaves from 14, not 40. A ticket costs $13.50."),
                         "The eight fifteen train leaves from fourteen, not forty. A ticket costs thirteen dollars and fifty cents.")
        text = "Dr. Lee paid £1.20 for the ticket. " + "We are ready to leave for the station. " * 9
        groups = list(en.sentence_groups(text))
        self.assertGreater(len(groups), 1)
        self.assertEqual(" ".join(groups), text.strip())
        self.assertTrue(all(g.endswith(".") and not g.endswith("Dr.") for g in groups))
        long_sentence = "I am going " + "a long way " * 50 + "today."
        self.assertEqual(list(en.sentence_groups(long_sentence)), [long_sentence])

    def test_references_are_generated_once_and_do_not_read_personal_profiles(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(en, "PROMPT_DIR", Path(folder)), \
                patch.object(en, "USER_PROMPT_DIR", Path(folder) / "user"):
            create = Mock(return_value=b"fixture")
            ref = en.reference_profile("af_heart", create)
            self.assertEqual(ref["id"], "english:af_heart")
            self.assertEqual(en.reference_profile("af_heart", create), ref)
            create.assert_called_once()
            with self.assertRaises(ValueError):
                en.reference_profile("../friend", create)
            with self.assertRaises(ValueError):
                en.reference_profile("jf_alpha", create)

    def test_read_only_project_falls_back_once_and_gpu_can_read_the_same_reference(self):
        with tempfile.TemporaryDirectory() as folder:
            primary = Path(folder) / "readonly"
            fallback = Path(folder) / "user"
            primary.mkdir()
            attempts = []
            original = Path.open

            def guarded(path, mode="r", *args, **kwargs):
                if mode == "xb":
                    attempts.append(path.parent)
                    if path.parent == primary:
                        raise PermissionError("read-only project")
                return original(path, mode, *args, **kwargs)

            create = Mock(return_value=b"generated")
            with patch.object(en, "PROMPT_DIR", primary), patch.object(en, "USER_PROMPT_DIR", fallback), \
                    patch.object(Path, "open", guarded), self.assertLogs(en._LOG, "WARNING"):
                expected = en.reference_profile("bf_emma", create)
                self.assertEqual(expected["audio_path"].parent, fallback)
                self.assertEqual(en.reference_profile("bf_emma"), expected)
                self.assertEqual(en.reference_profile("bf_emma", create), expected)
                self.assertEqual(expected["audio_path"].read_bytes(), b"generated")
                self.assertEqual(attempts, [primary, fallback])
                create.assert_called_once()

    def test_unwritable_caches_do_not_block_the_next_request_or_leave_partial_files(self):
        with tempfile.TemporaryDirectory() as folder, \
                patch.object(en, "PROMPT_DIR", Path(folder) / "project"), \
                patch.object(en, "USER_PROMPT_DIR", Path(folder) / "user"):
            with patch.object(en.os, "replace", side_effect=PermissionError()) as publish, \
                    self.assertLogs(en._LOG, "WARNING"), self.assertRaises(en.PromptCacheError):
                en.reference_profile("am_michael", lambda *_: b"fixture")
            self.assertEqual(publish.call_count, 2)
            self.assertFalse(list(Path(folder).rglob("*.tmp")))
            self.assertFalse(en._PROMPT_LOCK.locked())
            result = en.reference_profile("am_michael", lambda *_: b"ok")
            self.assertEqual(result["audio_path"].read_bytes(), b"ok")

    def test_abandoned_requests_leave_the_queue_without_waiting_for_current_passage(self):
        with en._GPU_PASSAGE_LOCK:
            with self.assertRaises(ConnectionAbortedError):
                with en._passage_slot(time.monotonic() + 3, lambda: True):
                    self.fail("cancelled request entered GPU slot")
            with self.assertRaisesRegex(ValueError, "排队超时"):
                with en._passage_slot(time.monotonic() - 1, None):
                    self.fail("expired request entered GPU slot")

    def test_real_voice_routing_preserves_order_and_restarts_on_failure(self):
        kokoro = Mock()
        kokoro.get_voices.return_value = ["af_heart", "bm_george", "af_bella"]
        kokoro.create.return_value = (np.ones(24000, dtype=np.float32), 24000)
        script = "A: Ready for the tour?\nB: Yes, let's go.\nC: Please wait for me!\nA: Sure."
        args = (script, "af_heart", "bm_george", 1)
        with patch.object(engine, "kokoro_core", return_value=kokoro), \
                patch.object(engine, "_fetch_clone_voices", return_value={"englishEngines": ["s2pro"]}), \
                patch.object(en, "gpu_line", return_value=(np.ones(44100, dtype=np.float32), 44100)) as gpu:
            audio, sr, tag = en.render(*args, "auto", "listening")
            self.assertEqual((sr, tag), (44100, "s2pro"))
            self.assertEqual([c.args[2] for c in gpu.call_args_list],
                             ["af_heart", "bm_george", "af_bella", "af_heart"])
            self.assertEqual([c.args[1] for c in gpu.call_args_list],
                             ["Ready for the tour?", "Yes, let's go.", "Please wait for me!", "Sure."])
            self.assertAlmostEqual(len(audio) / sr, 5.05, places=2)
            gpu.side_effect = [(np.ones(44100, dtype=np.float32), 44100), TimeoutError(), TimeoutError()]
            _, sr, tag = en.render(*args, "auto", "listening")
            self.assertEqual((sr, tag), (24000, "kokoro-en"))
            self.assertEqual(kokoro.create.call_count, 4)
            self.assertEqual(kokoro.create.call_args_list[1].kwargs["lang"], "en-gb")
            with self.assertRaises(ValueError):
                en.render(*args, "s2pro", "listening")
            self.assertEqual(kokoro.create.call_count, 4)
