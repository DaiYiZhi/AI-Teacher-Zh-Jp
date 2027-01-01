#!/usr/bin/env python3
"""
Zero-dependency Ebbinghaus SRS scheduler and ledger manager for the JP-ZH AI Teacher.

Single source of truth for:
  - Date math and stage progression (`[1, 2, 4, 7, 15, 30, 60, 120]` days)
  - Review budget capping (anti-avalanche: default 6 vocab + 2 grammar per lesson)
  - Automatic Leech (`weak: true`) promotion & multi-day clean recall graduation
  - Wild word / expression capture outside the canonical JLPT corpus
  - Deterministic syncing of `profile.md` unit heatmap and `weak_points.md` table
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile
from collections import defaultdict
from typing import Any

LADDER_DAYS = [1, 2, 4, 7, 15, 30, 60, 120]
VALID_RATINGS = ("easy", "good", "hard", "again")
DEFAULT_ROOT = pathlib.Path(__file__).resolve().parent.parent


def parse_date(value: str | None) -> dt.date:
    if not value:
        return dt.date.today()
    return dt.date.fromisoformat(value)


def atomic_write_text(path: pathlib.Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def load_json(path: pathlib.Path, default: Any) -> Any:
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def default_ledger() -> dict[str, Any]:
    return {
        "schema_version": 1,
        "updated_at": "",
        "config": {
            "starting_level": "N4",
            "current_unit": "N4-01",
            "current_part": 1,
            "gap_fill_levels": ["N5"],
            "ladder_days": LADDER_DAYS,
            "default_budget": {"vocab": 6, "grammar": 2, "kanji": 0},
            "leech_lapse_threshold": 2,
            "leech_hard_streak_threshold": 2,
            "leech_clear_clean_days": 2,
        },
        "stats": {
            "lessons_completed": 0,
            "total_reviews": 0,
        },
        "items": {},
    }


def load_ledger(root: pathlib.Path) -> dict[str, Any]:
    path = root / "state" / "ledger.json"
    data = load_json(path, None)
    if not isinstance(data, dict):
        return default_ledger()
    merged = default_ledger()
    merged.update(data)
    if not isinstance(merged.get("items"), dict):
        merged["items"] = {}
    return merged


def save_ledger(root: pathlib.Path, ledger: dict[str, Any], today: dt.date) -> None:
    ledger["updated_at"] = today.isoformat()
    path = root / "state" / "ledger.json"
    atomic_write_text(path, json.dumps(ledger, ensure_ascii=False, indent=2) + "\n")


def load_item_index(root: pathlib.Path) -> dict[str, dict[str, Any]]:
    return load_json(root / "curriculum" / "item_index.json", {})


def load_curriculum_index(root: pathlib.Path) -> dict[str, Any]:
    return load_json(root / "curriculum" / "index.json", {"units": [], "summary": {}})


def make_wild_id(label: str, kind: str) -> str:
    digest = hashlib.sha1(f"{kind}:{label.strip()}".encode("utf-8")).hexdigest()[:8]
    return f"wild-{kind[:2]}-{digest}"


def resolve_meta(
    item_id: str,
    item_index: dict[str, dict[str, Any]],
    fallback: dict[str, Any] | None = None,
) -> dict[str, Any]:
    meta = item_index.get(item_id)
    if meta:
        return dict(meta)
    fb = fallback or {}
    return {
        "unit": fb.get("unit") or "WILD",
        "level": fb.get("level") or "WILD",
        "kind": fb.get("kind") or "vocab",
        "label": fb.get("label") or fb.get("term") or item_id,
        "reading": fb.get("reading") or "",
        "meaning_zh": fb.get("meaning_zh") or "",
        "theme": fb.get("theme") or "课堂野生词",
    }


def lookup_items(
    root: pathlib.Path,
    query: str,
    level: str | None = None,
    kind: str | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    item_index = load_item_index(root)
    q = query.strip().lower()
    if not q:
        return []

    if query.strip() in item_index:
        exact = dict(item_index[query.strip()])
        exact["id"] = query.strip()
        return [exact]

    exact_matches: list[dict[str, Any]] = []
    partial_matches: list[dict[str, Any]] = []
    lvl_upper = level.upper() if level else None

    for item_id, meta in item_index.items():
        if lvl_upper and meta.get("level") != lvl_upper:
            continue
        if kind and meta.get("kind") != kind:
            continue
        label = (meta.get("label") or "").lower()
        reading = (meta.get("reading") or "").lower()
        meaning = (meta.get("meaning_zh") or "").lower()
        if q == label or q == reading:
            exact_matches.append({"id": item_id, **meta})
        elif q in label or q in reading or q in meaning:
            partial_matches.append({"id": item_id, **meta})

    return (exact_matches + partial_matches)[:limit]


def apply_rating(
    entry: dict[str, Any] | None,
    *,
    item_id: str,
    meta: dict[str, Any],
    rating: str,
    today: dt.date,
    note: str = "",
    mistake_sentence: str = "",
    confused_with: str = "",
    cfg: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Apply Ebbinghaus rating transition and Leech promotion/demotion rules."""
    rating = rating.lower().strip()
    if rating not in VALID_RATINGS:
        raise ValueError(f"Unsupported rating '{rating}'. Expected one of {VALID_RATINGS}.")

    today_str = today.isoformat()
    is_new = entry is None
    if entry is None:
        record: dict[str, Any] = {
            "id": item_id,
            "unit": meta.get("unit", "WILD"),
            "level": meta.get("level", "WILD"),
            "kind": meta.get("kind", "vocab"),
            "label": meta.get("label", item_id),
            "reading": meta.get("reading", ""),
            "meaning_zh": meta.get("meaning_zh", ""),
            "mastery": 0,
            "stage": 0,
            "interval_days": 1,
            "review_count": 0,
            "lapse_count": 0,
            "lapses_since_clear": 0,
            "consecutive_hard": 0,
            "consecutive_clean_days": 0,
            "weak": False,
            "last_seen": "",
            "last_rating": "",
            "next_review": today_str,
            "note": "",
            "confused_with": "",
            "last_mistake": "",
        }
    else:
        record = dict(entry)
        # Keep label/unit synchronized if meta is richer
        for field in ("unit", "level", "kind", "label", "reading", "meaning_zh"):
            if not record.get(field) and meta.get(field):
                record[field] = meta[field]

    prev_last_seen = record.get("last_seen", "")
    distinct_day = bool(prev_last_seen and prev_last_seen != today_str)
    prev_stage = int(record.get("stage", 0))
    prev_interval = max(1, int(record.get("interval_days", LADDER_DAYS[min(prev_stage, len(LADDER_DAYS) - 1)])))
    was_weak = bool(record.get("weak", False))

    if rating == "easy":
        record["mastery"] = min(5, int(record.get("mastery", 0)) + 1)
        next_stage = min(len(LADDER_DAYS) - 1, 2 if is_new else prev_stage + 2)
        next_interval = LADDER_DAYS[next_stage]
        record["consecutive_hard"] = 0
        if distinct_day or is_new:
            record["consecutive_clean_days"] = int(record.get("consecutive_clean_days", 0)) + 1
    elif rating == "good":
        record["mastery"] = min(5, int(record.get("mastery", 0)) + 1)
        next_stage = min(len(LADDER_DAYS) - 1, 0 if is_new else prev_stage + 1)
        next_interval = LADDER_DAYS[next_stage]
        record["consecutive_hard"] = 0
        if distinct_day or is_new:
            record["consecutive_clean_days"] = int(record.get("consecutive_clean_days", 0)) + 1
    elif rating == "hard":
        # Mastery stays unchanged; interval shrinks by 0.6x (min 1 day)
        next_stage = max(0, prev_stage)
        next_interval = max(1, round(prev_interval * 0.6))
        record["consecutive_hard"] = int(record.get("consecutive_hard", 0)) + 1
        record["consecutive_clean_days"] = 0
    else:  # again
        record["mastery"] = max(0, int(record.get("mastery", 0)) - 1)
        next_stage = 0
        next_interval = LADDER_DAYS[0]
        record["lapse_count"] = int(record.get("lapse_count", 0)) + 1
        record["lapses_since_clear"] = int(record.get("lapses_since_clear", record["lapse_count"] - 1)) + 1
        record["consecutive_hard"] = 0
        record["consecutive_clean_days"] = 0

    record["stage"] = next_stage
    record["interval_days"] = next_interval
    record["review_count"] = int(record.get("review_count", 0)) + 1
    record["last_seen"] = today_str
    record["last_rating"] = rating
    record["next_review"] = (today + dt.timedelta(days=next_interval)).isoformat()

    if note.strip():
        record["note"] = note.strip()
    if confused_with.strip():
        record["confused_with"] = confused_with.strip()
    if mistake_sentence.strip():
        record["last_mistake"] = mistake_sentence.strip()

    lapse_thresh = int(cfg.get("leech_lapse_threshold", 2))
    hard_thresh = int(cfg.get("leech_hard_streak_threshold", 2))
    clear_days = int(cfg.get("leech_clear_clean_days", 2))

    event = "updated"
    lapses_active = int(record.get("lapses_since_clear", record.get("lapse_count", 0)))
    if rating in ("hard", "again") and (lapses_active >= lapse_thresh or record["consecutive_hard"] >= hard_thresh):
        if not was_weak:
            event = "weak_added"
        record["weak"] = True
        record["consecutive_clean_days"] = 0
    elif was_weak and rating in ("good", "easy") and record["consecutive_clean_days"] >= clear_days:
        record["weak"] = False
        record["lapses_since_clear"] = 0
        event = "weak_cleared"

    return record, {"id": item_id, "event": event, "next_review": record["next_review"], "weak": record["weak"]}


def select_due_items(
    root: pathlib.Path,
    *,
    today: dt.date,
    current_unit: str | None = None,
    max_vocab: int = 6,
    max_grammar: int = 2,
    max_kanji: int = 0,
    include_upcoming_weak: bool = False,
) -> dict[str, Any]:
    ledger = load_ledger(root)
    item_index = load_item_index(root)
    curr_index = load_curriculum_index(root)

    active_unit = current_unit or ledger.get("config", {}).get("current_unit", "N4-01")
    gap_levels = set(ledger.get("config", {}).get("gap_fill_levels", ["N5"]))

    unit_theme = ""
    parts = 1
    for u in curr_index.get("units", []):
        if u.get("unit_id") == active_unit:
            unit_theme = u.get("theme", "")
            counts = u.get("counts", {})
            if active_unit != "N5-00":
                parts = max(2, (counts.get("vocab", 0) + 15) // 16, (counts.get("grammar", 0) + 4) // 5)
            break

    candidates: dict[str, list[dict[str, Any]]] = {"vocab": [], "grammar": [], "kanji": []}
    total_overdue = 0

    for item_id, entry in ledger.get("items", {}).items():
        next_review_str = entry.get("next_review") or today.isoformat()
        next_review = dt.date.fromisoformat(next_review_str)
        is_due = next_review <= today
        is_weak = bool(entry.get("weak", False))

        if not is_due and not (include_upcoming_weak and is_weak):
            continue
        if is_due:
            total_overdue += 1

        meta = resolve_meta(item_id, item_index, entry)
        last_seen_str = entry.get("last_seen") or today.isoformat()
        last_seen = dt.date.fromisoformat(last_seen_str)
        interval = max(1, int(entry.get("interval_days", 1)))
        elapsed = max(0, (today - last_seen).days)
        overdue_ratio = round(elapsed / interval, 2)
        same_theme = bool(unit_theme and meta.get("theme") and (unit_theme in meta["theme"] or meta["theme"] in unit_theme))
        is_gap_fill = meta.get("level") in gap_levels

        # Priority: weak > overdue_ratio > same_theme > gap_fill
        priority = (
            (1000.0 if is_weak else 0.0)
            + (100.0 if is_due else 0.0)
            + min(50.0, overdue_ratio * 10.0)
            + (5.0 if same_theme else 0.0)
            + (1.5 if is_gap_fill else 0.0)
        )

        kind = meta.get("kind", "vocab")
        if kind not in candidates:
            kind = "vocab"

        candidates[kind].append({
            "id": item_id,
            "kind": kind,
            "unit": meta.get("unit", "WILD"),
            "level": meta.get("level", "WILD"),
            "theme": meta.get("theme", ""),
            "label": meta.get("label", item_id),
            "reading": meta.get("reading", ""),
            "meaning_zh": meta.get("meaning_zh", ""),
            "mastery": entry.get("mastery", 0),
            "stage": entry.get("stage", 0),
            "lapse_count": entry.get("lapse_count", 0),
            "weak": is_weak,
            "last_seen": last_seen_str,
            "next_review": next_review_str,
            "overdue_days": max(0, (today - next_review).days),
            "overdue_ratio": overdue_ratio,
            "same_theme": same_theme,
            "note": entry.get("note", ""),
            "confused_with": entry.get("confused_with", ""),
            "last_mistake": entry.get("last_mistake", ""),
            "priority": round(priority, 2),
        })

    for kind in candidates:
        candidates[kind].sort(key=lambda x: (-x["priority"], x["next_review"], x["id"]))

    selected_vocab = candidates["vocab"][: max(0, max_vocab)]
    selected_grammar = candidates["grammar"][: max(0, max_grammar)]
    selected_kanji = candidates["kanji"][: max(0, max_kanji)]

    return {
        "today": today.isoformat(),
        "current_unit": active_unit,
        "current_part": ledger.get("config", {}).get("current_part", 1) if active_unit == ledger.get("config", {}).get("current_unit") else 1,
        "part_count": parts,
        "current_theme": unit_theme,
        "budget": {"vocab": max_vocab, "grammar": max_grammar, "kanji": max_kanji},
        "total_overdue_in_ledger": total_overdue,
        "deferred_count": max(
            0,
            total_overdue - (len(selected_vocab) + len(selected_grammar) + len(selected_kanji)),
        ),
        "selected": {
            "grammar": selected_grammar,
            "vocab": selected_vocab,
            "kanji": selected_kanji,
        },
        "counts": {
            "grammar": len(selected_grammar),
            "vocab": len(selected_vocab),
            "kanji": len(selected_kanji),
            "weak_included": sum(
                1 for x in (selected_grammar + selected_vocab + selected_kanji) if x["weak"]
            ),
        },
    }


def compute_progress(root: pathlib.Path, level_filter: str | None = None) -> dict[str, Any]:
    ledger = load_ledger(root)
    curr_index = load_curriculum_index(root)
    items = ledger.get("items", {})

    by_unit: dict[str, list[dict[str, Any]]] = defaultdict(list)
    wild_count = 0
    for entry in items.values():
        u = entry.get("unit") or "WILD"
        if u == "WILD":
            wild_count += 1
        else:
            by_unit[u].append(entry)

    level_stats: dict[str, dict[str, Any]] = {}
    unit_rows: list[dict[str, Any]] = []

    for u in curr_index.get("units", []):
        lvl = u.get("level", "")
        if level_filter and lvl != level_filter.upper():
            continue
        uid = u["unit_id"]
        counts = u.get("counts", {})
        core_total = int(counts.get("vocab", 0)) + int(counts.get("grammar", 0))
        entries = by_unit.get(uid, [])
        seen = len(entries)
        mastered = sum(1 for e in entries if int(e.get("mastery", 0)) >= 3 and not e.get("weak"))
        weak_cnt = sum(1 for e in entries if e.get("weak"))
        pct = round((mastered / core_total) * 100) if core_total > 0 else 0
        seen_pct = round((seen / core_total) * 100) if core_total > 0 else 0

        row = {
            "unit_id": uid,
            "level": lvl,
            "title": u.get("title", ""),
            "theme": u.get("theme", ""),
            "core_total": core_total,
            "seen": seen,
            "mastered": mastered,
            "weak": weak_cnt,
            "mastery_pct": pct,
            "seen_pct": seen_pct,
        }
        unit_rows.append(row)

        ls = level_stats.setdefault(lvl, {"units": 0, "started_units": 0, "core_total": 0, "seen": 0, "mastered": 0, "weak": 0})
        if uid != "N5-00":
            ls["units"] += 1
        if seen > 0:
            ls["started_units"] += 1
        ls["core_total"] += core_total
        ls["seen"] += seen
        ls["mastered"] += mastered
        ls["weak"] += weak_cnt

    for lvl, ls in level_stats.items():
        ls["mastery_pct"] = round((ls["mastered"] / ls["core_total"]) * 100, 1) if ls["core_total"] else 0.0

    return {
        "current_unit": ledger.get("config", {}).get("current_unit", "N4-01"),
        "current_part": ledger.get("config", {}).get("current_part", 1),
        "lessons_completed": ledger.get("stats", {}).get("lessons_completed", 0),
        "total_tracked_items": len(items),
        "wild_items": wild_count,
        "active_weak_count": sum(1 for e in items.values() if e.get("weak")),
        "levels": level_stats,
        "active_units": [r for r in unit_rows if r["seen"] > 0 or r["unit_id"] == ledger.get("config", {}).get("current_unit")],
    }


def render_progress_bar(pct: float, width: int = 10) -> str:
    filled = max(0, min(width, round((pct / 100.0) * width)))
    return "█" * filled + "░" * (width - filled)


def sync_markdown_docs(root: pathlib.Path, today: dt.date) -> dict[str, str]:
    """Deterministically refresh auto-managed blocks in profile.md and weak_points.md."""
    ledger = load_ledger(root)
    item_index = load_item_index(root)
    prog = compute_progress(root)

    # 1. Sync profile.md auto block
    profile_path = root / "profile.md"
    if profile_path.is_file():
        lines = [
            f"<!-- SRS-AUTO-START updated={today.isoformat()} -->",
            f"- **主线课次**：`{prog['current_unit']}` 第 {prog['current_part']} 课",
            f"- **已追踪条目**：`{prog['total_tracked_items']}`（含野生词 `{prog['wild_items']}`）· **活跃薄弱点**：`{prog['active_weak_count']}` · **累计完课**：`{prog['lessons_completed']}` 节",
            "",
            "| 级别 | 单元数 | 已触达 / 总核词与语法 | 熟练度进度 | 活跃薄弱点 |",
            "| :--- | :---: | :---: | :--- | :---: |",
        ]
        starting_level = str(ledger.get("config", {}).get("starting_level", "N4")).upper()
        for lvl in ("N0", "N5", "N4", "N3", "N2", "N1"):
            ls = prog["levels"].get(lvl)
            if not ls:
                continue
            tag = (
                "（当前主线）"
                if lvl == starting_level
                else ("（入门先导）" if lvl == "N0" else ("（查漏池）" if lvl == "N5" else ""))
            )
            bar = render_progress_bar(ls["mastery_pct"])
            lines.append(
                f"| **{lvl}** {tag} | {ls['started_units']}/{ls['units']} | {ls['seen']} / {ls['core_total']} | `{bar}` {ls['mastery_pct']}% | {ls['weak']} |"
            )
        if prog["active_units"]:
            lines.append("")
            lines.append("**近期活跃单元**：")
            for u in prog["active_units"][:8]:
                lines.append(
                    f"- `{u['unit_id']}` {u['title']}：已触达 {u['seen']}/{u['core_total']} · 熟练 {u['mastery_pct']}% · 薄弱 {u['weak']}"
                )
        lines.append("<!-- SRS-AUTO-END -->")
        block = "\n".join(lines)
        old = profile_path.read_text(encoding="utf-8")
        if "<!-- SRS-AUTO-START" in old and "<!-- SRS-AUTO-END -->" in old:
            new_text = re.sub(
                r"<!-- SRS-AUTO-START.*?<!-- SRS-AUTO-END -->",
                block,
                old,
                flags=re.S,
            )
            atomic_write_text(profile_path, new_text)

    # 2. Sync weak_points.md auto block
    weak_path = root / "weak_points.md"
    if weak_path.is_file():
        weak_entries = []
        for item_id, e in ledger.get("items", {}).items():
            if not e.get("weak"):
                continue
            meta = resolve_meta(item_id, item_index, e)
            weak_entries.append((item_id, e, meta))
        weak_entries.sort(key=lambda x: (-int(x[1].get("lapse_count", 0)), x[1].get("next_review", ""), x[0]))

        w_lines = [f"<!-- WEAK-AUTO-START updated={today.isoformat()} count={len(weak_entries)} -->"]
        if not weak_entries:
            w_lines.append("_当前暂无活跃薄弱点（当某词/语法 `lapse_count >= 2` 或连续两次 `Hard` 时自动上榜）。_")
        else:
            w_lines.append("| ID | 单元 | 卡壳项（读音） | 易混对象 | 上次错句 / 错因备注 | 摘帽进度 |")
            w_lines.append("| :--- | :--- | :--- | :--- | :--- | :---: |")
            clear_days = int(ledger.get("config", {}).get("leech_clear_clean_days", 2))
            for item_id, e, meta in weak_entries[:40]:
                label = meta.get("label", item_id)
                reading = meta.get("reading", "")
                disp = f"**{label}**" + (f"（{reading}）" if reading and reading != label else "")
                confused = (e.get("confused_with") or "—").replace("|", "/")
                reason_parts = [p for p in (e.get("last_mistake"), e.get("note")) if p]
                reason = ("；".join(reason_parts) or "需对比强化").replace("|", "/")
                clean = int(e.get("consecutive_clean_days", 0))
                w_lines.append(
                    f"| `{item_id}` | `{meta.get('unit', 'WILD')}` | {disp} | {confused} | {reason} | {clean}/{clear_days} 天 |"
                )
        w_lines.append("<!-- WEAK-AUTO-END -->")
        w_block = "\n".join(w_lines)
        old_w = weak_path.read_text(encoding="utf-8")
        if "<!-- WEAK-AUTO-START" in old_w and "<!-- WEAK-AUTO-END -->" in old_w:
            new_w = re.sub(
                r"<!-- WEAK-AUTO-START.*?<!-- WEAK-AUTO-END -->",
                w_block,
                old_w,
                flags=re.S,
            )
            atomic_write_text(weak_path, new_w)

    return {"profile": str(profile_path), "weak_points": str(weak_path)}


def cmd_due(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    today = parse_date(args.today)
    result = select_due_items(
        root,
        today=today,
        current_unit=args.unit,
        max_vocab=args.max_vocab,
        max_grammar=args.max_grammar,
        max_kanji=args.max_kanji,
        include_upcoming_weak=args.include_upcoming_weak,
    )
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    print(f"=== SRS 待复习简报 ({result['today']} | 当前单元: {result['current_unit']} {result['current_theme']}) ===")
    print(f"总到期: {result['total_overdue_in_ledger']} | 本节限流选取: 语法 {result['counts']['grammar']} + 词汇 {result['counts']['vocab']} + 汉字 {result['counts']['kanji']}（含薄弱点 {result['counts']['weak_included']}，延后 {result['deferred_count']}）")
    for section, title in (("grammar", "待复习语法"), ("vocab", "待复习词汇"), ("kanji", "待复习汉字")):
        items = result["selected"][section]
        if not items:
            continue
        print(f"\n[{title}]")
        for x in items:
            flag = " [薄弱]" if x["weak"] else ""
            note = f" | 备注: {x['note']}" if x["note"] else ""
            print(f"  - ({x['id']} · {x['unit']}) {x['label']} ({x['reading']}) = {x['meaning_zh']}{flag} | 逾期 {x['overdue_days']}d{note}")


def cmd_record(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    today = parse_date(args.today)
    ledger = load_ledger(root)
    item_index = load_item_index(root)
    cfg = ledger.get("config", {})

    if args.stdin:
        payload = json.loads(sys.stdin.read())
    elif args.items_json:
        payload = json.loads(args.items_json)
    elif args.id or args.label:
        payload = [{
            "id": args.id or "",
            "label": args.label or "",
            "reading": args.reading or "",
            "meaning_zh": args.meaning_zh or "",
            "kind": args.kind or "vocab",
            "unit": args.unit or "",
            "rating": args.rating,
            "note": args.note or "",
            "confused_with": args.confused_with or "",
            "last_mistake": args.last_mistake or "",
        }]
    else:
        raise SystemExit("Provide --items-json, --stdin, or --id/--label with --rating.")

    if isinstance(payload, dict):
        payload = payload.get("items", [payload])

    events = []
    for raw in payload:
        rating = raw.get("rating", "")
        item_id = (raw.get("id") or "").strip()
        label = (raw.get("label") or raw.get("term") or "").strip()
        kind = (raw.get("kind") or "vocab").strip()

        # Auto-resolve canonical ID if only label/term was provided
        if not item_id and label:
            matches = lookup_items(root, label, kind=kind, limit=1)
            if matches:
                item_id = matches[0]["id"]
            else:
                item_id = make_wild_id(label, kind)

        if not item_id:
            raise SystemExit("Each record item requires an 'id' or 'label'.")

        meta = resolve_meta(item_id, item_index, raw)
        existing = ledger["items"].get(item_id)
        updated, ev = apply_rating(
            existing,
            item_id=item_id,
            meta=meta,
            rating=rating,
            today=today,
            note=raw.get("note", ""),
            mistake_sentence=raw.get("last_mistake", raw.get("mistake_sentence", "")),
            confused_with=raw.get("confused_with", ""),
            cfg=cfg,
        )
        ledger["items"][item_id] = updated
        ledger["stats"]["total_reviews"] = int(ledger["stats"].get("total_reviews", 0)) + 1
        events.append(ev)

    if args.complete_lesson:
        ledger["stats"]["lessons_completed"] = int(ledger["stats"].get("lessons_completed", 0)) + 1
    if args.set_current_unit:
        ledger["config"]["current_unit"] = args.set_current_unit
        ledger["config"]["current_part"] = 1
    if args.set_current_part:
        ledger["config"]["current_part"] = args.set_current_part

    save_ledger(root, ledger, today)
    if args.sync_docs:
        sync_markdown_docs(root, today)

    print(json.dumps({"ok": True, "today": today.isoformat(), "recorded": len(events), "events": events}, ensure_ascii=False, indent=2))


def cmd_lookup(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    matches = lookup_items(root, args.query, level=args.level, kind=args.kind, limit=args.limit)
    print(json.dumps({"query": args.query, "matches": matches}, ensure_ascii=False, indent=2))


def cmd_weak(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    ledger = load_ledger(root)
    item_index = load_item_index(root)
    rows = []
    for item_id, e in ledger.get("items", {}).items():
        if e.get("weak"):
            meta = resolve_meta(item_id, item_index, e)
            rows.append({**meta, **e, "id": item_id})
    rows.sort(key=lambda x: (-int(x.get("lapse_count", 0)), x.get("next_review", ""), x["id"]))
    print(json.dumps({"count": len(rows), "weak_items": rows}, ensure_ascii=False, indent=2))


def cmd_progress(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    prog = compute_progress(root, level_filter=args.level)
    print(json.dumps(prog, ensure_ascii=False, indent=2))


def cmd_sync_docs(args: argparse.Namespace) -> None:
    root = pathlib.Path(args.root).resolve()
    today = parse_date(args.today)
    out = sync_markdown_docs(root, today)
    print(json.dumps({"ok": True, "synced": out}, ensure_ascii=False, indent=2))


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Ebbinghaus SRS scheduler for AI Japanese Teacher.")
    p.add_argument("--root", default=str(DEFAULT_ROOT), help="Workspace root containing curriculum/ and state/")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_due = sub.add_parser("due", help="Query budgeted due items for today's lesson")
    p_due.add_argument("--today", help="ISO date YYYY-MM-DD (default: today)")
    p_due.add_argument("--unit", help="Current lesson unit ID (e.g. N4-01) for topic affinity")
    p_due.add_argument("--max-vocab", type=int, default=6)
    p_due.add_argument("--max-grammar", type=int, default=2)
    p_due.add_argument("--max-kanji", type=int, default=0)
    p_due.add_argument("--include-upcoming-weak", action="store_true")
    p_due.add_argument("--json", action="store_true")
    p_due.set_defaults(func=cmd_due)

    p_rec = sub.add_parser("record", help="Record one or more review results into state/ledger.json")
    p_rec.add_argument("--today", help="ISO date YYYY-MM-DD")
    p_rec.add_argument("--items-json", help="JSON array of {id|label, kind, rating, note, confused_with, last_mistake}")
    p_rec.add_argument("--stdin", action="store_true", help="Read items JSON from stdin")
    p_rec.add_argument("--id")
    p_rec.add_argument("--label")
    p_rec.add_argument("--reading")
    p_rec.add_argument("--meaning-zh")
    p_rec.add_argument("--kind", default="vocab")
    p_rec.add_argument("--unit")
    p_rec.add_argument("--rating", choices=VALID_RATINGS)
    p_rec.add_argument("--note")
    p_rec.add_argument("--confused-with")
    p_rec.add_argument("--last-mistake")
    p_rec.add_argument("--set-current-part", type=int, choices=range(1, 101), metavar="PART", help="Next 60-minute part within a unit")
    p_rec.add_argument("--complete-lesson", action="store_true")
    p_rec.add_argument("--set-current-unit", help="Advance config.current_unit (e.g. N4-02)")
    p_rec.add_argument("--sync-docs", action="store_true", help="Also refresh profile.md & weak_points.md")
    p_rec.set_defaults(func=cmd_record)

    p_lk = sub.add_parser("lookup", help="Resolve a word/grammar/ID against curriculum/item_index.json")
    p_lk.add_argument("--query", required=True)
    p_lk.add_argument("--level")
    p_lk.add_argument("--kind")
    p_lk.add_argument("--limit", type=int, default=10)
    p_lk.set_defaults(func=cmd_lookup)

    p_wk = sub.add_parser("weak", help="List all active Leech (weak: true) items")
    p_wk.set_defaults(func=cmd_weak)

    p_pr = sub.add_parser("progress", help="Compute level and unit mastery progress")
    p_pr.add_argument("--level")
    p_pr.set_defaults(func=cmd_progress)

    p_sd = sub.add_parser("sync-docs", help="Refresh auto-managed blocks in profile.md & weak_points.md")
    p_sd.add_argument("--today", help="ISO date YYYY-MM-DD")
    p_sd.set_defaults(func=cmd_sync_docs)

    return p


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
