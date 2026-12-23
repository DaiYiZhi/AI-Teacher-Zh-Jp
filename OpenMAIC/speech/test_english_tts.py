import tempfile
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
        with tempfile.TemporaryDirectory() as folder, patch.object(en, "PROMPT_DIR", Path(folder)):
            create = Mock(return_value=b"fixture")
            ref = en.reference_profile("af_heart", create)
            self.assertEqual(ref["id"], "english:af_heart")
            self.assertEqual(en.reference_profile("af_heart", create), ref)
            create.assert_called_once()
            with self.assertRaises(ValueError):
                en.reference_profile("../friend", create)
            with self.assertRaises(ValueError):
                en.reference_profile("jf_alpha", create)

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
