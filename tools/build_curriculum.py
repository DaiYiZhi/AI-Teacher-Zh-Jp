#!/usr/bin/env python3
"""
Deterministic builder for the thematic JLPT N5-N1 sharded curriculum.

Reads immutable source bundles from `data/jlpt_bundle/` and generates:
  - curriculum/N5/N5-00.json          (Foundation: kana, phonology, verb conjugation rules)
  - curriculum/{N5..N1}/{LVL}-{NN}.json  (Themed units: ~25-30 vocab + ~3-6 grammar + matched kanji)
  - curriculum/index.json             (Master unit catalog)
  - curriculum/item_index.json        (Fast ID -> unit/metadata lookup for tools/srs.py)

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import json
import math
import pathlib
import re
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "jlpt_bundle"
CURR_DIR = ROOT / "curriculum"

GENERIC_TAGS = {"基础", "常用", "其他表达", "未分类", ""}

# Target vocab count per unit by level (yields ~24 N5, ~23 N4, ~55 N3, ~60 N2, ~100 N1 units)
UNIT_TARGET_VOCAB = {
    "N5": 28,
    "N4": 27,
    "N3": 30,
    "N2": 30,
    "N1": 31,
}

# Pinned Unit 01 configurations so N5-01 and N4-01 align 1:1 with the handcrafted Lesson 1 guides.
PINNED_UNITS = {
    "N5": {
        "theme": "判断与基础自我介绍",
        "title": "初次见面与自我介绍（判断句・否定・疑问・助词）",
        "lesson_guide": "curriculum/N5/lesson-01-self-introduction.md",
        "grammar_ids": [
            "gr-n5-1",   # だ・です
            "gr-n5-2",   # ではありません
            "gr-n5-3",   # じゃありません
            "gr-n5-4",   # か
            "gr-n5-68",  # は
            "gr-n5-79",  # も
        ],
        "vocab_words": [
            "私", "わたし", "学生", "先生", "会社", "会社員", "中国", "日本", "日本語",
            "学校", "名前", "人", "友達", "仕事", "大学", "留学", "留学生", "はい",
            "いいえ", "来る", "誰", "何", "どこ", "こちら", "どうぞ", "国", "外国人", "初めまして",
        ],
    },
    "N4": {
        "theme": "说明情况与礼貌求助",
        "title": "说明情况与礼貌求助（～んです・～たら・礼貌请求）",
        "lesson_guide": "curriculum/N4/lesson-01-explaining-and-asking-help.md",
        "grammar_ids": [
            "gr-n4-235",  # 〜んです
            "gr-n4-241",  # 〜てくれませんか / 〜ていただけませんか
            "gr-n4-107",  # たら
            "gr-n4-109",  # から
            "gr-n4-315",  # させてください/させていただけますか
        ],
        "vocab_words": [
            "切符", "機械", "動く", "道", "駅", "案内", "故障", "初めて", "聞く", "見る",
            "どちら", "ちょっと", "場所", "急ぐ", "分かる", "教える", "手伝う", "探す",
            "地図", "乗り換える", "電車", "出口", "入口", "窓口", "調べる", "困る", "助ける",
        ],
    },
}

# Keyword heuristics to classify grammar entries whose source tags are generic ("基础", "常用", "其他表达").
HEURISTIC_THEMES = [
    ("授受与请求", ["あげ", "くれ", "もら", "いただ", "ください", "させ", "请求", "为别人", "别人为"]),
    ("原因与理由", ["から", "ので", "ため", "せい", "おかげ", "んです", "のです", "そこで", "理由", "原因", "因此", "因为"]),
    ("条件与假设", ["たら", "なら", "ば", "と（条件", "もし", "假如", "如果", "只要", "一旦"]),
    ("让步与转折", ["のに", "ても", "けれど", "けど", "ながら", "尽管", "虽然", "但是", "即使", "无论", "不管"]),
    ("推测与传闻", ["らしい", "そうだ", "ようだ", "みたい", "だろう", "でしょう", "かも", "はず", "听说", "似乎", "好像", "大概", "一定"]),
    ("时间与顺序", ["まえ", "あと", "てから", "とき", "あいだ", "うち", "ところ", "ばかり", "ながら", "时候", "之前", "之后", "刚", "期间", "瞬间"]),
    ("目的与意图", ["ために", "ように", "つもり", "ようと思", "予定", "目的", "打算", "为了"]),
    ("许可与义务", ["てもいい", "てはいけない", "なければ", "なくては", "べき", "必要", "必须", "可以", "禁止", "不能", "不要"]),
    ("程度与比较", ["より", "ほど", "くらい", "ぐらい", "ばかり", "だけ", "しか", "すぎ", "一番", "最", "比较", "大约", "只有", "极其", "非常"]),
    ("动词变形与态", ["可能", "受身", "被动", "使役", "命令", "意向", "辞書形", "ない形", "て形", "た形", "ます", "ている", "てある", "ておく", "てみる", "てしまう", "始める", "終わる", "続ける"]),
    ("敬语与礼貌", ["敬语", "尊敬", "谦让", "お〜", "ご〜", "いらっしゃ", "ござい", "いたし", "礼貌"]),
    ("助词与格标记", ["助词", "は", "が", "を", "に", "で", "へ", "まで", "と", "や", "など", "も", "の（", "格"]),
    ("判断与说明", ["です", "だ", "じゃありません", "ではありません", "か", "ね", "よ", "こと", "もの", "判断", "说明", "强调"]),
    ("复句与连接", ["し、", "たり", "て（", "並", "列举", "而且", "不仅", "顺接", "连接"]),
]


def classify_grammar_theme(g: dict) -> str:
    tags = [t.strip() for t in (g.get("tags") or []) if t and t.strip()]
    specific = [t for t in tags if t not in GENERIC_TAGS]
    if specific:
        # Normalize minor synonyms
        primary = specific[0]
        synonyms = {
            "书面": "书面与高级表达",
            "书面语": "书面与高级表达",
            "让步": "让步与转折",
            "授受": "方向与授受",
            "为别人做": "方向与授受",
            "别人为我方做": "方向与授受",
            "请别人做": "方向与授受",
            "程度": "程度与比较",
            "非常": "程度与比较",
            "极其": "程度与比较",
            "否定": "否定与限定",
            "完全否定": "否定与限定",
            "不可能": "情感与可能",
            "可能性": "情感与可能",
            "不能": "情感与可能",
            "无论": "让步与转折",
            "即使": "让步与转折",
            "不顾": "让步与转折",
            "既然": "原因与理由",
            "依据": "依据与基准",
            "前提": "条件与假设",
            "瞬间": "时间与顺序",
            "完成": "动作与时态",
            "结果": "动作与时态",
            "补助动词": "动作与时态",
            "助词": "助词与格标记",
            "地点": "助词与格标记",
            "存在": "基础存在与描述",
        }
        return synonyms.get(primary, primary)

    blob = " ".join([
        g.get("title") or "",
        g.get("meaning_zh") or "",
        g.get("structure") or "",
        (g.get("explanation_zh") or "")[:60],
    ])
    for theme, keywords in HEURISTIC_THEMES:
        if any(kw in blob for kw in keywords):
            return theme
    return "综合实用表达"


def coarse_pos(pos_list: list[str] | None) -> str:
    if not pos_list:
        return "other"
    p = pos_list[0].lower()
    if p.startswith("v"):
        return "verb"
    if p.startswith("adj"):
        return "adj"
    if p in ("adv", "conj", "prt", "int", "exp", "pn", "pref", "suf"):
        return "func"
    if p in ("n", "num", "ctr"):
        return "noun"
    return "other"


def interleave_vocab_anti_clump(items: list[dict], num_units: int) -> list[list[dict]]:
    """
    Distribute vocab across `num_units` so every unit gets a balanced POS mix
    (nouns + verbs + adjectives + function words) and avoids adjacent kana clumping
    (e.g. あお/あおい/あか/あかい are spread across different units via strided deal).
    """
    buckets: dict[str, list[dict]] = defaultdict(list)
    for item in items:
        buckets[coarse_pos(item.get("pos"))].append(item)

    units: list[list[dict]] = [[] for _ in range(num_units)]
    # Deal each POS bucket round-robin with a coprime stride to break alphabetical runs
    pos_order = ["verb", "adj", "func", "noun", "other"]
    cursor = 0
    for pos_key in pos_order:
        group = buckets.get(pos_key, [])
        # Sort stably by reading so strided round-robin guarantees maximally separated kana
        group.sort(key=lambda x: (x.get("reading") or x.get("word") or "", x["id"]))
        for item in group:
            units[cursor % num_units].append(item)
            cursor += 1
    return units


def compact_vocab(v: dict) -> dict:
    examples = v.get("examples") or []
    best_ex = None
    if examples:
        ex0 = examples[0]
        best_ex = {
            "ja": ex0.get("ja", ""),
            "furigana": ex0.get("furigana", ""),
            "en": ex0.get("en", ""),
        }
    return {
        "id": v["id"],
        "word": v.get("word", ""),
        "reading": v.get("reading", ""),
        "pitch": v.get("pitch", ""),
        "pos": v.get("pos") or [],
        "meaning_zh": v.get("meaning_zh", ""),
        "meanings_en": (v.get("meanings_en") or [])[:3],
        **({"example": best_ex} if best_ex else {}),
    }


def compact_grammar(g: dict) -> dict:
    return {
        "id": g["id"],
        "title": g.get("title", ""),
        "theme": classify_grammar_theme(g),
        "structure": g.get("structure", ""),
        "meaning_zh": g.get("meaning_zh", ""),
        "explanation_zh": g.get("explanation_zh", ""),
        "usage_note_zh": g.get("usage_note_zh", ""),
        "example_jp": g.get("example_jp", ""),
        "example_zh": g.get("example_zh", ""),
        "common_mistake_zh": g.get("common_mistake_zh", ""),
        "memory_tip_zh": g.get("memory_tip_zh", ""),
    }


def compact_kanji(k: dict, level: str) -> dict:
    return {
        "id": f"kj-{level.lower()}-{k['character']}",
        "character": k["character"],
        "strokes": k.get("strokes"),
        "onyomi": k.get("onyomi") or [],
        "kunyomi": k.get("kunyomi") or [],
        "meanings": (k.get("meanings") or [])[:4],
        "words": (k.get("words") or [])[:5],
    }


def parse_conjugations_ts(ts_path: pathlib.Path) -> list[dict]:
    """Parse tugo/conjugations.ts into clean JSON dicts using stdlib regex."""
    raw = ts_path.read_text(encoding="utf-8")
    m = re.search(r"export\s+const\s+conjugations[^=]*=\s*(\[.*\]);?", raw, re.S)
    if not m:
        raise ValueError(f"Could not locate conjugations array in {ts_path}")
    arr_str = m.group(1)
    # Quote unquoted JS object keys (safe because none appear inside strings with trailing colons except keys)
    json_like = re.sub(r'([{\[,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)', r'\1"\2"\3', arr_str)
    # Remove any trailing commas
    json_like = re.sub(r",\s*([}\]])", r"\1", json_like)
    return json.loads(json_like)


def build_n5_foundation() -> dict:
    conj_path = DATA_DIR / "sources" / "conjugations.ts"
    verbs = parse_conjugations_ts(conj_path)
    return {
        "unit_id": "N5-00",
        "level": "N5",
        "order": 0,
        "theme": "语音基础与动词变形总览",
        "title": "前置基础块：五十音・特殊拍・音调认知・动词三类与核心变形",
        "role": "foundation_reference",
        "notes_for_agent": (
            "供零基础起跑或 N4+ 学员查漏补缺使用。遇到动词变形混淆或促音/拨音/长音发音错误时，按需引用本块，不必一次性通讲。"
        ),
        "phonology": {
            "rows_hiragana": [
                "あ い う え お", "か き く け こ", "さ し す せ そ", "た ち つ て と", "な に ぬ ね の",
                "は ひ ふ へ ほ", "ま み む め も", "や ゆ よ", "ら り る れ ろ", "わ を ん",
            ],
            "special_morae": [
                {"name": "浊音・半浊音", "examples": ["が/か", "ざ/さ", "だ/た", "ば/ぱ/は"], "zh_tip": "中文母语者注意区分清音不送气与日语真正声带振动的浊音（如 じ vs し、で vs て）。"},
                {"name": "拗音", "examples": ["きゃ/きゅ/きょ", "しゃ/しゅ/しょ", "ちゃ/ちゅ/ちょ", "りゅ"], "zh_tip": "合为一拍顺滑发出，不要拆成两个音节。"},
                {"name": "促音（っ）", "examples": ["きって", "がっこう", "ちょっと", "まよった"], "zh_tip": "在下一个辅音前屏气停顿完整一拍；本机 HuBERT 模型会直接检出漏拍（cl）。"},
                {"name": "拨音（ん）", "examples": ["にほんご", "かいしゃいん", "んです"], "zh_tip": "独占一拍，不要被前面的元音吞掉；本机 HuBERT 模型会直接检出（N）。"},
                {"name": "长音", "examples": ["ちゅうごく", "とうきょう", "どうぞ", "おかあさん"], "zh_tip": "拉满两拍长度，否则易与短音词混淆（如 おばさん vs おばあさん）。"},
            ],
            "pitch_accent_note": "词库中的 pitch 字段（如 ⓪①②）供理解东京式高低重音参考；本机语音评测引擎（OpenJTalk + HuBERT）只评音素准确度与完整度，不评音高重音。",
        },
        "verb_group_rules": [
            {"group": "一类动词（五段动词）", "rule": "词尾为 う段假名；若以 る 结尾，倒数第二个假名在 あ/う/お 段（含少量例外如 帰る、走る、知る、入る、切る）。", "te_form_pattern": "う・つ・る→って；む・ぶ・ぬ→んで；く→いて（行く→行って）；ぐ→いで；す→して"},
            {"group": "二类动词（一段动词）", "rule": "以 る 结尾，且倒数第二个假名在 い/え 段（如 食べる、見る、起きる、寝る）。", "te_form_pattern": "直接去 る + て / た / ない / ます"},
            {"group": "三类动词（不规则动词）", "rule": "只有 する（以及 动名词+する 如 勉強する）和 来る（くる）两个。", "te_form_pattern": "する→して/した/しない/します；来る→きて/きた/こない/きます"},
        ],
        "conjugation_examples": verbs,
        "counts": {"vocab": 0, "grammar": 0, "kanji": 0, "conjugations": len(verbs)},
    }


def build_level_units(level: str) -> tuple[list[dict], dict[str, dict]]:
    lvl = level.lower()
    raw_vocab = json.loads((DATA_DIR / "vocab" / f"vocab_{lvl}.json").read_text(encoding="utf-8"))
    raw_grammar = json.loads((DATA_DIR / "grammar" / f"grammar_{lvl}.json").read_text(encoding="utf-8"))
    raw_kanji = json.loads((DATA_DIR / "kanji" / f"kanji_{lvl}.json").read_text(encoding="utf-8"))

    target_v = UNIT_TARGET_VOCAB[level]
    total_units = max(1, round(len(raw_vocab) / target_v))

    pinned_cfg = PINNED_UNITS.get(level)
    used_g_ids: set[str] = set()
    used_v_ids: set[str] = set()

    grammar_by_id = {g["id"]: g for g in raw_grammar}
    vocab_by_word: dict[str, list[dict]] = defaultdict(list)
    for v in raw_vocab:
        if v.get("word"):
            vocab_by_word[v["word"]].append(v)
        if v.get("reading") and v.get("reading") != v.get("word"):
            vocab_by_word[v["reading"]].append(v)

    units_raw: list[dict] = []

    # 1. Build Pinned Unit 01 if configured (N5-01, N4-01)
    if pinned_cfg:
        u1_grammar = []
        for gid in pinned_cfg["grammar_ids"]:
            if gid in grammar_by_id and gid not in used_g_ids:
                u1_grammar.append(grammar_by_id[gid])
                used_g_ids.add(gid)

        u1_vocab = []
        for w in pinned_cfg["vocab_words"]:
            for cand in vocab_by_word.get(w, []):
                if cand["id"] not in used_v_ids:
                    u1_vocab.append(cand)
                    used_v_ids.add(cand["id"])
                    break

        units_raw.append({
            "theme": pinned_cfg["theme"],
            "title": pinned_cfg["title"],
            "lesson_guide": pinned_cfg.get("lesson_guide"),
            "grammar": u1_grammar,
            "vocab": u1_vocab,
        })

    # 2. Cluster remaining grammar by semantic theme
    rem_grammar = [g for g in raw_grammar if g["id"] not in used_g_ids]
    by_theme: dict[str, list[dict]] = defaultdict(list)
    for g in rem_grammar:
        by_theme[classify_grammar_theme(g)].append(g)

    # Order themes stably: larger pedagogical themes first, "综合实用表达" last
    ordered_themes = sorted(
        by_theme.keys(),
        key=lambda t: (t == "综合实用表达", -len(by_theme[t]), t),
    )

    rem_unit_count = total_units - len(units_raw)
    if rem_unit_count < 1:
        rem_unit_count = 1

    # Slice themes into grammar groups to match `rem_unit_count`
    grammar_chunks: list[tuple[str, list[dict]]] = []
    # Flatten ordered theme items while keeping theme boundaries visible
    avg_g = max(2, math.ceil(len(rem_grammar) / rem_unit_count))
    for theme in ordered_themes:
        items = by_theme[theme]
        for i in range(0, len(items), avg_g):
            chunk = items[i : i + avg_g]
            grammar_chunks.append((theme, chunk))

    # Merge tiny trailing chunks if we have more chunks than rem_unit_count
    while len(grammar_chunks) > rem_unit_count:
        # Find smallest chunk and merge with neighbor (prefer same theme)
        idx = min(range(len(grammar_chunks)), key=lambda i: len(grammar_chunks[i][1]))
        theme_i, items_i = grammar_chunks.pop(idx)
        target_idx = None
        for cand_idx in (idx - 1, idx):
            if 0 <= cand_idx < len(grammar_chunks) and grammar_chunks[cand_idx][0] == theme_i:
                target_idx = cand_idx
                break
        if target_idx is None:
            target_idx = max(0, min(idx - 1, len(grammar_chunks) - 1))
        t_dst, dst_items = grammar_chunks[target_idx]
        new_theme = t_dst if t_dst == theme_i else f"{t_dst}・{theme_i}" if "・" not in t_dst else t_dst
        grammar_chunks[target_idx] = (new_theme, dst_items + items_i)

    # Split largest chunks if we have fewer chunks than rem_unit_count
    while len(grammar_chunks) < rem_unit_count:
        idx = max(range(len(grammar_chunks)), key=lambda i: len(grammar_chunks[i][1]))
        t_src, src_items = grammar_chunks[idx]
        if len(src_items) >= 2:
            mid = len(src_items) // 2
            grammar_chunks[idx : idx + 1] = [(t_src, src_items[:mid]), (t_src, src_items[mid:])]
        else:
            grammar_chunks.append(("核心词汇专项拓展", []))

    # Number repeated themes cleanly: e.g. "原因与理由（一）", "原因与理由（二）"
    theme_totals: dict[str, int] = defaultdict(int)
    for t, _ in grammar_chunks:
        theme_totals[t] += 1
    theme_seen: dict[str, int] = defaultdict(int)

    for theme, g_list in grammar_chunks:
        theme_seen[theme] += 1
        if theme_totals[theme] > 1:
            title = f"{theme}（第 {theme_seen[theme]} 组）"
        else:
            title = theme
        units_raw.append({
            "theme": theme,
            "title": title,
            "lesson_guide": None,
            "grammar": g_list,
            "vocab": [],
        })

    # 3. Distribute remaining vocab evenly with anti-clumping POS stratification
    rem_vocab = [v for v in raw_vocab if v["id"] not in used_v_ids]
    # Top up pinned unit 01 to ~target_v if it has fewer than target_v words
    if pinned_cfg and len(units_raw[0]["vocab"]) < target_v:
        need = target_v - len(units_raw[0]["vocab"])
        # Prefer everyday words with Chinese glosses, strided across kana to avoid clumping
        zh_candidates = [i for i, v in enumerate(rem_vocab) if (v.get("meaning_zh") or "").strip()]
        pool = zh_candidates if len(zh_candidates) >= need else list(range(len(rem_vocab)))
        step = max(1, len(pool) // max(1, need))
        picked_indices = set()
        pos = step // 2
        while len(picked_indices) < need and len(picked_indices) < len(pool):
            idx = pool[pos % len(pool)]
            if idx not in picked_indices:
                picked_indices.add(idx)
            pos += step
            while pool[pos % len(pool)] in picked_indices and len(picked_indices) < len(pool):
                pos += 1
        for i in sorted(picked_indices):
            units_raw[0]["vocab"].append(rem_vocab[i])
        rem_vocab = [v for i, v in enumerate(rem_vocab) if i not in picked_indices]

    non_pinned_units = units_raw[1:] if pinned_cfg else units_raw
    vocab_slices = interleave_vocab_anti_clump(rem_vocab, len(non_pinned_units))
    for u, v_slice in zip(non_pinned_units, vocab_slices):
        u["vocab"] = v_slice

    # 4. Match kanji to units whose vocab contains that kanji character, balancing load
    max_kanji_per_unit = math.ceil(len(raw_kanji) / len(units_raw)) + 2
    unit_kanji_lists: list[list[dict]] = [[] for _ in range(len(units_raw))]
    unit_char_sets = [
        set("".join(v.get("word", "") for v in u["vocab"]))
        for u in units_raw
    ]
    unmatched_kanji: list[dict] = []
    for k in raw_kanji:
        ch = k["character"]
        candidates = [
            i for i, cset in enumerate(unit_char_sets)
            if ch in cset and len(unit_kanji_lists[i]) < max_kanji_per_unit
        ]
        if candidates:
            best_i = min(candidates, key=lambda i: len(unit_kanji_lists[i]))
            unit_kanji_lists[best_i].append(k)
        else:
            unmatched_kanji.append(k)

    for k in unmatched_kanji:
        best_i = min(range(len(units_raw)), key=lambda i: len(unit_kanji_lists[i]))
        unit_kanji_lists[best_i].append(k)

    # 5. Finalize unit JSON objects & build fast item_index
    finalized: list[dict] = []
    item_index: dict[str, dict] = {}

    for idx, (u, k_list) in enumerate(zip(units_raw, unit_kanji_lists), start=1):
        unit_id = f"{level}-{idx:02d}"
        c_grammar = [compact_grammar(g) for g in u["grammar"]]
        c_vocab = [compact_vocab(v) for v in u["vocab"]]
        c_kanji = [compact_kanji(k, level) for k in k_list]

        unit_obj = {
            "unit_id": unit_id,
            "level": level,
            "order": idx,
            "theme": u["theme"],
            "title": u["title"],
            **({"lesson_guide": u["lesson_guide"]} if u.get("lesson_guide") else {}),
            "counts": {
                "vocab": len(c_vocab),
                "grammar": len(c_grammar),
                "kanji": len(c_kanji),
            },
            "grammar": c_grammar,
            "vocab": c_vocab,
            "kanji": c_kanji,
        }
        finalized.append(unit_obj)

        for g in c_grammar:
            item_index[g["id"]] = {
                "unit": unit_id,
                "level": level,
                "kind": "grammar",
                "label": g["title"],
                "reading": g["structure"],
                "meaning_zh": g["meaning_zh"],
                "theme": u["theme"],
            }
        for v in c_vocab:
            item_index[v["id"]] = {
                "unit": unit_id,
                "level": level,
                "kind": "vocab",
                "label": v["word"] or v["reading"],
                "reading": v["reading"],
                "meaning_zh": v["meaning_zh"] or (v["meanings_en"][0] if v["meanings_en"] else ""),
                "theme": u["theme"],
            }
        for k in c_kanji:
            item_index[k["id"]] = {
                "unit": unit_id,
                "level": level,
                "kind": "kanji",
                "label": k["character"],
                "reading": " / ".join((k["onyomi"][:2] + k["kunyomi"][:2])),
                "meaning_zh": ", ".join(k["meanings"][:3]),
                "theme": u["theme"],
            }

    return finalized, item_index


def main() -> None:
    index_units: list[dict] = []
    full_item_index: dict[str, dict] = {}
    level_summaries: dict[str, dict] = {}

    # Write N5-00 foundation block
    n5_dir = CURR_DIR / "N5"
    n5_dir.mkdir(parents=True, exist_ok=True)
    foundation = build_n5_foundation()
    (n5_dir / "N5-00.json").write_text(
        json.dumps(foundation, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    index_units.append({
        "unit_id": "N5-00",
        "level": "N5",
        "order": 0,
        "theme": foundation["theme"],
        "title": foundation["title"],
        "file": "curriculum/N5/N5-00.json",
        "role": "foundation_reference",
        "counts": foundation["counts"],
    })

    for level in ["N5", "N4", "N3", "N2", "N1"]:
        lvl_dir = CURR_DIR / level
        lvl_dir.mkdir(parents=True, exist_ok=True)
        # Clean previously generated unit json files (keep handcrafted .md guides untouched!)
        for old in lvl_dir.glob(f"{level}-*.json"):
            if old.name == "N5-00.json":
                continue
            old.unlink()

        units, item_idx = build_level_units(level)
        full_item_index.update(item_idx)

        total_v = sum(u["counts"]["vocab"] for u in units)
        total_g = sum(u["counts"]["grammar"] for u in units)
        total_k = sum(u["counts"]["kanji"] for u in units)
        level_summaries[level] = {
            "units": len(units),
            "vocab": total_v,
            "grammar": total_g,
            "kanji": total_k,
        }

        for u in units:
            rel_file = f"curriculum/{level}/{u['unit_id']}.json"
            (ROOT / rel_file).write_text(
                json.dumps(u, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            entry = {
                "unit_id": u["unit_id"],
                "level": level,
                "order": u["order"],
                "theme": u["theme"],
                "title": u["title"],
                "file": rel_file,
                "counts": u["counts"],
            }
            if u.get("lesson_guide"):
                entry["lesson_guide"] = u["lesson_guide"]
            index_units.append(entry)

    index_payload = {
        "schema_version": 1,
        "generated_from": "data/jlpt_bundle/manifest.json",
        "summary": level_summaries,
        "total_units": len(index_units),
        "units": index_units,
    }
    (CURR_DIR / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (CURR_DIR / "item_index.json").write_text(
        json.dumps(full_item_index, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    print("Curriculum build complete:")
    for lvl, s in level_summaries.items():
        print(f"  {lvl}: {s['units']:3d} units | vocab={s['vocab']:4d} | grammar={s['grammar']:3d} | kanji={s['kanji']:4d}")
    print(f"  Total indexed items: {len(full_item_index)}")


if __name__ == "__main__":
    main()
