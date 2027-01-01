#!/usr/bin/env python3
"""Unit tests for the systematic modular curriculum builder and mistake-only SRS sync."""

from __future__ import annotations

import contextlib
import io
import json
import pathlib
import tempfile
import unittest

import build_curriculum as bc
import srs

ROOT = pathlib.Path(__file__).resolve().parent.parent


class ModularCurriculumTests(unittest.TestCase):
    def test_index_has_sequential_modules_and_balanced_units(self) -> None:
        index = json.loads((ROOT / "curriculum" / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(index["schema_version"], 2)
        self.assertIn("modules", index)

        regular_units = [u for u in index["units"] if u.get("order", 0) > 0]
        self.assertEqual(len(regular_units), 270)

        for level in ("N0", "N5", "N4", "N3", "N2", "N1"):
            mods = index["modules"][level]
            min_mods = 4 if level == "N0" else 10
            self.assertGreaterEqual(len(mods), min_mods)
            self.assertEqual([m["order"] for m in mods], list(range(1, len(mods) + 1)))
            covered = [uid for m in mods for uid in m["unit_ids"]]
            lvl_units = [u["unit_id"] for u in regular_units if u["level"] == level]
            self.assertEqual(covered, lvl_units)

        for u in regular_units:
            self.assertGreaterEqual(u["counts"]["grammar"], 2, u["unit_id"])
            self.assertLessEqual(u["counts"]["grammar"], 10, u["unit_id"])
            self.assertLessEqual(u["counts"]["vocab"], 32, u["unit_id"])
            self.assertNotIn("第 1 组", u["title"])

    def test_fundamentals_morphology_and_four_pos_matrix(self) -> None:
        kau = {"word": "買う", "reading": "かう", "pos": ["v5u", "vt"], "meaning_zh": "买"}
        self.assertEqual(
            bc.compute_basic_forms(kau),
            {"polite": "買います", "te": "買って", "ta": "買った", "nai": "買わない"},
        )
        iku = {"word": "行く", "reading": "いく", "pos": ["v5k-s", "vi"], "meaning_zh": "去"}
        self.assertEqual(
            bc.compute_basic_forms(iku),
            {"polite": "行きます", "te": "行って", "ta": "行った", "nai": "行かない"},
        )
        kaeru = {"word": "帰る", "reading": "かえる", "pos": ["v5r", "vi"], "meaning_zh": "回去"}
        self.assertIn("五段特例", bc.build_pos_badge_zh(kaeru))

        n4_01 = json.loads((ROOT / "curriculum" / "N4" / "N4-01.json").read_text(encoding="utf-8"))
        self.assertTrue(all(g.get("connection_matrix") for g in n4_01["grammar"]))
        self.assertTrue(all(v.get("pos_badge_zh") and v.get("clean_collocation") for v in n4_01["vocab"]))

    def test_n0_onboarding_progression(self) -> None:
        import re

        index = json.loads((ROOT / "curriculum" / "index.json").read_text(encoding="utf-8"))
        n0_units = [u for u in index["units"] if u["level"] == "N0"]
        self.assertEqual([u["unit_id"] for u in n0_units], [f"N0-{i:02d}" for i in range(1, 11)])
        self.assertEqual(len(index["modules"]["N0"]), 4)
        self.assertTrue((ROOT / "curriculum" / "N0" / "README.md").is_file())

        leak_re = re.compile(r"[词动义语译讲题课这们吗呢宾场]")
        prev_forms: set[str] = set()
        for idx in range(1, 11):
            uid = f"N0-{idx:02d}"
            data = json.loads((ROOT / "curriculum" / "N0" / f"{uid}.json").read_text(encoding="utf-8"))
            ob = data.get("onboarding")
            self.assertIsInstance(ob, dict, uid)
            self.assertEqual(ob["stage_index"], idx, uid)
            for key in ("why_learn_zh", "mental_model_zh", "unlocked_scope_zh", "pronunciation_focus_zh"):
                self.assertTrue(ob.get(key), f"{uid} missing {key}")
            self.assertTrue(ob.get("forbidden_patterns_zh"), f"{uid} missing forbidden_patterns_zh")
            self.assertGreaterEqual(len(ob.get("warmup_examples", [])), 2, uid)
            for ex in ob["warmup_examples"]:
                self.assertIsNone(leak_re.search(ex["ja"]), f"{uid} warmup_examples leak: {ex['ja']}")
            self.assertEqual(data["counts"]["vocab"], 16, uid)
            self.assertEqual(data["counts"]["grammar"], 4, uid)
            self.assertIn("1", data.get("sample_dialogues", {}), uid)
            self.assertIn("2", data.get("sample_dialogues", {}), uid)

            forms = set(ob["unlocked_forms"])
            self.assertTrue(prev_forms.issubset(forms), f"{uid} forms not monotonic: {prev_forms} -> {forms}")
            prev_forms = forms
            if idx < 10:
                self.assertFalse(ob.get("show_full_inflection_board"), uid)
                self.assertNotIn("ta", forms, uid)
            else:
                self.assertTrue(ob.get("show_full_inflection_board"), uid)
                self.assertIn("ta", forms, uid)
                self.assertIn("te", forms, uid)
                self.assertIn("nai", forms, uid)
                self.assertIn("dictionary", forms, uid)

    def test_mistake_only_sync_preserves_tutor_progress(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "curriculum").mkdir()
            (root / "state").mkdir()
            (root / "curriculum" / "index.json").write_text(
                json.dumps({
                    "units": [
                        {"unit_id": "N4-01", "level": "N4", "order": 1, "theme": "说明情况", "title": "第一课", "counts": {"vocab": 10, "grammar": 4, "kanji": 0}},
                        {"unit_id": "N4-05", "level": "N4", "order": 5, "theme": "动作时态", "title": "第五课", "counts": {"vocab": 10, "grammar": 4, "kanji": 0}},
                    ],
                    "summary": {},
                }, ensure_ascii=False),
                encoding="utf-8",
            )
            (root / "curriculum" / "item_index.json").write_text(
                json.dumps({
                    "gr-n4-999": {"unit": "N4-05", "level": "N4", "kind": "grammar", "label": "〜ている", "reading": "て形+いる", "meaning_zh": "正在", "theme": "动作时态"},
                }, ensure_ascii=False),
                encoding="utf-8",
            )
            (root / "profile.md").write_text("# Profile\n<!-- SRS-AUTO-START -->\n<!-- SRS-AUTO-END -->\n", encoding="utf-8")
            (root / "weak_points.md").write_text("# Weak\n<!-- WEAK-AUTO-START -->\n<!-- WEAK-AUTO-END -->\n", encoding="utf-8")

            # Sync a mistake from N4-05 in Lecture Mode without --complete-lesson or --set-current-unit
            items_payload = json.dumps([{"id": "gr-n4-999", "rating": "again", "note": "大课错题"}])
            args = srs.build_parser().parse_args([
                "--root", str(root), "record", "--today", "2026-12-25", "--sync-docs", "--items-json", items_payload,
            ])
            with contextlib.redirect_stdout(io.StringIO()):
                srs.cmd_record(args)

            prog = srs.compute_progress(root)
            self.assertEqual(prog["current_unit"], "N4-01")
            self.assertEqual(prog["current_part"], 1)
            self.assertEqual(prog["lessons_completed"], 0)
            self.assertEqual(prog["total_tracked_items"], 1)


if __name__ == "__main__":
    unittest.main()
