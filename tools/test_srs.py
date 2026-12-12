#!/usr/bin/env python3
"""Unit tests for tools/srs.py (runs in isolated temp workspace without mutating real state)."""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import json
import pathlib
import tempfile
import unittest

import srs


class SrsSchedulerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        (self.root / "curriculum").mkdir(parents=True)
        (self.root / "state").mkdir(parents=True)

        # Minimal realistic curriculum index & item index
        index = {
            "units": [
                {"unit_id": "N5-01", "level": "N5", "order": 1, "theme": "判断与基础自我介绍", "title": "自我介绍", "counts": {"vocab": 2, "grammar": 1, "kanji": 0}},
                {"unit_id": "N4-01", "level": "N4", "order": 1, "theme": "说明情况与礼貌求助", "title": "说明情况与礼貌求助", "counts": {"vocab": 8, "grammar": 3, "kanji": 0}},
            ],
            "summary": {},
        }
        items = {
            "gr-n4-235": {"unit": "N4-01", "level": "N4", "kind": "grammar", "label": "〜んです", "reading": "普通形+んです", "meaning_zh": "说明；解释原因", "theme": "说明情况与礼貌求助"},
            "gr-n4-241": {"unit": "N4-01", "level": "N4", "kind": "grammar", "label": "〜ていただけませんか", "reading": "て形+いただけませんか", "meaning_zh": "能不能请您……", "theme": "说明情况与礼貌求助"},
            "gr-n4-107": {"unit": "N4-01", "level": "N4", "kind": "grammar", "label": "たら", "reading": "た形+ら", "meaning_zh": "如果……就……", "theme": "说明情况与礼貌求助"},
            "gr-n5-3": {"unit": "N5-01", "level": "N5", "kind": "grammar", "label": "じゃありません", "reading": "名词+じゃありません", "meaning_zh": "不是", "theme": "判断与基础自我介绍"},
        }
        for i in range(1, 9):
            items[f"v-n4-{i}"] = {
                "unit": "N4-01", "level": "N4", "kind": "vocab",
                "label": f"詞{i}", "reading": f"ことば{i}", "meaning_zh": f"词{i}",
                "theme": "说明情况与礼貌求助",
            }
        (self.root / "curriculum" / "index.json").write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")
        (self.root / "curriculum" / "item_index.json").write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
        (self.root / "profile.md").write_text("# Profile\n<!-- SRS-AUTO-START -->\n<!-- SRS-AUTO-END -->\n", encoding="utf-8")
        (self.root / "weak_points.md").write_text("# Weak\n<!-- WEAK-AUTO-START -->\n<!-- WEAK-AUTO-END -->\n", encoding="utf-8")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_progress_can_continue_within_unit(self) -> None:
        def record(*flags: str) -> None:
            args = srs.build_parser().parse_args([
                "--root", str(self.root), "record", "--today", "2026-12-12",
                "--items-json", "[]", "--sync-docs", "--complete-lesson", *flags,
            ])
            with contextlib.redirect_stdout(io.StringIO()):
                srs.cmd_record(args)

        record("--set-current-unit", "N4-01", "--set-current-part", "2")
        progress = srs.compute_progress(self.root)
        self.assertEqual((progress["current_unit"], progress["current_part"]), ("N4-01", 2))
        due = srs.select_due_items(self.root, today=dt.date(2026, 12, 12))
        self.assertEqual((due["current_part"], due["part_count"]), (2, 2))
        record("--set-current-unit", "N4-02")
        self.assertEqual(srs.compute_progress(self.root)["current_part"], 1)

    def test_ebbinghaus_stage_progression(self) -> None:
        ledger = srs.default_ledger()
        cfg = ledger["config"]
        meta = srs.load_item_index(self.root)["gr-n4-235"]

        # First good -> stage 0 (1 day)
        rec, _ = srs.apply_rating(None, item_id="gr-n4-235", meta=meta, rating="good", today=dt.date(2026, 12, 10), cfg=cfg)
        self.assertEqual(rec["interval_days"], 1)
        self.assertEqual(rec["next_review"], "2026-12-11")
        self.assertEqual(rec["mastery"], 1)

        # Easy next day -> jumps 2 stages (0 -> 2 => 4 days)
        rec, _ = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="easy", today=dt.date(2026, 12, 11), cfg=cfg)
        self.assertEqual(rec["stage"], 2)
        self.assertEqual(rec["interval_days"], 4)
        self.assertEqual(rec["next_review"], "2026-12-15")

        # Hard -> 0.6x discount (round(4 * 0.6) = 2 days), mastery unchanged
        rec, _ = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="hard", today=dt.date(2026, 12, 15), cfg=cfg)
        self.assertEqual(rec["interval_days"], 2)
        self.assertEqual(rec["mastery"], 2)
        self.assertEqual(rec["next_review"], "2026-12-17")

    def test_leech_promotion_and_multiday_clear(self) -> None:
        ledger = srs.default_ledger()
        cfg = ledger["config"]
        meta = srs.load_item_index(self.root)["gr-n4-235"]

        # Two lapses trigger weak=True
        rec, ev1 = srs.apply_rating(None, item_id="gr-n4-235", meta=meta, rating="again", today=dt.date(2026, 12, 10), note="忘加な", cfg=cfg)
        self.assertFalse(rec["weak"])
        rec, ev2 = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="again", today=dt.date(2026, 12, 11), mistake_sentence="初めてんです", cfg=cfg)
        self.assertTrue(rec["weak"])
        self.assertEqual(ev2["event"], "weak_added")

        # Same-day repeated good must NOT clear weak!
        rec, _ = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="good", today=dt.date(2026, 12, 11), cfg=cfg)
        self.assertTrue(rec["weak"])
        self.assertEqual(rec["consecutive_clean_days"], 0)

        # Day 1 distinct clean recall -> 1/2 (still weak)
        rec, _ = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="good", today=dt.date(2026, 12, 12), cfg=cfg)
        self.assertTrue(rec["weak"])
        self.assertEqual(rec["consecutive_clean_days"], 1)

        # Day 2 distinct clean recall -> 2/2 -> graduated!
        rec, ev_clear = srs.apply_rating(rec, item_id="gr-n4-235", meta=meta, rating="good", today=dt.date(2026, 12, 14), cfg=cfg)
        self.assertFalse(rec["weak"])
        self.assertEqual(ev_clear["event"], "weak_cleared")

    def test_review_budget_cap_and_weak_priority(self) -> None:
        ledger = srs.default_ledger()
        idx = srs.load_item_index(self.root)
        cfg = ledger["config"]
        # Seed 8 due vocab + 3 due grammar, mark v-n4-8 as weak
        for i in range(1, 9):
            vid = f"v-n4-{i}"
            rec, _ = srs.apply_rating(None, item_id=vid, meta=idx[vid], rating="good", today=dt.date(2026, 12, 1), cfg=cfg)
            if i == 8:
                rec["weak"] = True
                rec["lapse_count"] = 3
            ledger["items"][vid] = rec
        for gid in ("gr-n4-235", "gr-n4-241", "gr-n4-107"):
            rec, _ = srs.apply_rating(None, item_id=gid, meta=idx[gid], rating="good", today=dt.date(2026, 12, 1), cfg=cfg)
            ledger["items"][gid] = rec
        srs.save_ledger(self.root, ledger, dt.date(2026, 12, 1))

        due = srs.select_due_items(self.root, today=dt.date(2026, 12, 10), current_unit="N4-01", max_vocab=6, max_grammar=2)
        self.assertEqual(len(due["selected"]["vocab"]), 6)
        self.assertEqual(len(due["selected"]["grammar"]), 2)
        self.assertEqual(due["selected"]["vocab"][0]["id"], "v-n4-8")  # weak item ranked #1
        self.assertEqual(due["deferred_count"], 3)  # 11 due - 8 selected = 3 deferred

        # Sync docs writes auto-managed tables cleanly
        srs.sync_markdown_docs(self.root, dt.date(2026, 12, 10))
        self.assertIn("v-n4-8", (self.root / "weak_points.md").read_text(encoding="utf-8"))
        self.assertIn("N4-01", (self.root / "profile.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
