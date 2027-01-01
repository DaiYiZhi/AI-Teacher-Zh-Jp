#!/usr/bin/env python3
"""
Deterministic builder for the systematic modular JLPT N5-N1 curriculum.

Reads immutable source bundles from `data/jlpt_bundle/` and generates:
  - curriculum/N5/N5-00.json            (Foundation: kana, phonology, verb conjugation rules)
  - curriculum/{N5..N1}/{LVL}-{NN}.json (Modular units: chapter metadata, 4-POS connection matrix,
                                         grammar contrast board, semantically paired vocab with
                                         POS/transitivity badges, phonetic traps, particle-bound
                                         collocations, verified inflections, and matched kanji)
  - curriculum/index.json               (Master module + unit catalog)
  - curriculum/item_index.json          (Permanent ID -> unit/metadata lookup for tools/srs.py)

Zero external dependencies (Python 3 stdlib only).
"""

from __future__ import annotations

import json
import math
import pathlib
import re
from collections import defaultdict
from typing import Any

from n0_onboarding_data import build_n0_onboarding

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "jlpt_bundle"
CURR_DIR = ROOT / "curriculum"

# Target vocab count per unit by level (kept <= 32 so standard units stay at 2 parts)
UNIT_TARGET_VOCAB = {
    "N5": 28,
    "N4": 27,
    "N3": 30,
    "N2": 30,
    "N1": 31,
}

# Classic Godan (-iru/-eru) trap verbs that look like Ichidan to Mandarin learners
GODAN_IRU_ERU_TRAPS = {
    "帰る", "走る", "入る", "切る", "知る", "要る", "減る", "滑る", "限る", "焦る",
    "握る", "参る", "散る", "照る", "蹴る", "遮る", "罵る", "覆る", "蘇る",
}

# Pinned Unit 01 configurations so N5-01 and N4-01 align 1:1 with handcrafted Lesson 1 guides & tests.
PINNED_UNITS = {
    "N5": {
        "chapter_code": "CH01",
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
        "chapter_code": "CH01",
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

# 12 Pedagogical Chapter Blueprints in macro-to-micro textbook order.
CHAPTER_BLUEPRINTS: list[dict[str, Any]] = [
    {
        "code": "CH01",
        "name": "判断描摹与句法骨架",
        "theme": "判断与说明",
        "sub_prefixes": ["判断与句尾语气", "背景说明与概括", "本质定义与强调", "陈述与确认表达"],
        "prerequisites_zh": "基础词类（名词・い形容词・な形容词・动词）识别与礼貌体/普通体概念",
        "warmup_focus_zh": "唤醒名词・な形容词现在肯定（だ / な）与过去・否定普通形的切换，避免直接套进说明句。",
        "overview_zh": "围绕日语最核心的“A は B です/だ”判断骨架展开，厘清客观陈述、句尾语气确认与说明背景（～んです / わけだ / というものだ）的层次。",
        "key_distinctions_zh": "重点区分单纯陈述事实与带有解释背景、换言概括或主观强调语气的句末结构，死磕名词与な形容词接「な/だ/である」的接续红线。",
        "vocab_keywords": [
            "名前", "学生", "先生", "会社", "学校", "人", "国", "言葉", "意味", "理由", "事情",
            "事実", "本当", "確か", "普通", "特別", "同じ", "違う", "説明", "紹介", "質問", "答え",
        ],
    },
    {
        "code": "CH02",
        "name": "空间时间与格助词体系",
        "theme": "助词与格标记",
        "sub_prefixes": ["核心场所与方向助词", "对象工具与范围助词", "时间界限与关联助词", "复合格助词与基准"],
        "prerequisites_zh": "日语 SOV（宾语/状语在前、谓语动词置后）基本语序与自动词/他动词区分",
        "warmup_focus_zh": "唤醒“名词 + 格助词 + 动词”积木语序：先判动词是静态存在、动态活动还是移动，再填助词。",
        "overview_zh": "系统建立日语助词与复合助词的“空间・时间・逻辑角色”地图，打通存在点、动作舞台、移动方向、起止范围与话题对象。",
        "key_distinctions_zh": "重点区分静态落点（に）与动态舞台（で）、移动方向（へ/に）与穿过区域（を）、起止界限（から/まで）及高阶对象基准（に対して/について/にとって）。",
        "vocab_keywords": [
            "駅", "場所", "家", "部屋", "店", "道", "町", "都市", "上", "下", "中", "外", "前", "後",
            "右", "左", "隣", "近く", "東", "西", "南", "北", "時間", "朝", "昼", "夜", "今日", "明日",
            "昨日", "週", "月", "年", "電車", "バス", "車", "歩く", "行く", "来る", "帰る", "着く", "出る", "入る",
        ],
    },
    {
        "code": "CH03",
        "name": "动词活用与时态体貌",
        "theme": "动作与时态",
        "sub_prefixes": ["基础活用与进行持续", "准备存续与动作完结", "先后顺序与时间节点", "瞬间契机与阶段变化"],
        "prerequisites_zh": "三类动词（五段・一段・サ变/カ变）划分与 ます形・て形・た形・ない形变形（参考 N5-00）",
        "warmup_focus_zh": "先练熟本课五段动词音变（う・つ・る→って；む・ぶ・ぬ→んで；く→いて；ぐ→いで；す→して；行く→行って）再接补助动词。",
        "overview_zh": "沿着动作发生的时间轴，串联起未发生、刚开始、持续中、结果存续、提前准备、彻底完结以及两个动作间的先后衔接。",
        "key_distinctions_zh": "重点辨析自动词状态持续（ている）与他动词人为结果存续（てある）、提前准备（ておく）与完结/遗憾（てしまう）、客观先后（まえに/てから）与主观刚发生（たばかり/たとたん）。",
        "vocab_keywords": [
            "始める", "終わる", "続く", "開く", "閉まる", "開ける", "閉める", "つける", "消す", "準備",
            "予定", "約束", "忘れる", "残る", "変わる", "直す", "作る", "使う", "待つ", "急ぐ", "遅れる",
            "先", "後", "すぐ", "もう", "まだ", "いつも", "最近", "途中", "最初", "最後",
        ],
    },
    {
        "code": "CH04",
        "name": "愿望目的与可能能力",
        "theme": "目的与可能",
        "sub_prefixes": ["主观愿望与意志打算", "目的表达与目标达成", "可能能力与难易感受", "心理倾向与自发情感"],
        "prerequisites_zh": "动词ます形词干、意志形（五段お段+う / 一段よう）与可能形变形规则",
        "warmup_focus_zh": "唤醒ます形去ます词干（接たい / やすい / にくい）与辞书形/可能形（接ために / ように / ことができる）。",
        "overview_zh": "打通“我想做/打算做”的主观意愿、“为了达成某目标”的目的句式，以及“能够做/容易做/不由得感到”的能力与情感表达。",
        "key_distinctions_zh": "重点区分第一人称与第三人称愿望限制（たい vs たがる）、意志可控目的（ために）与非意志状态目标（ように）、能力可能与客观条件可能。",
        "vocab_keywords": [
            "夢", "目標", "計画", "将来", "希望", "気持ち", "安心", "心配", "嬉しい", "悲しい", "楽しい",
            "欲しい", "好き", "嫌い", "上手", "下手", "得意", "苦手", "簡単", "難しい", "練習", "勉強",
            "合格", "成功", "努力", "挑戦", "選ぶ", "決める", "考える", "思う",
        ],
    },
    {
        "code": "CH05",
        "name": "请求许可与规则义务",
        "theme": "许可与义务",
        "sub_prefixes": ["指示请求与温和建议", "许可禁止与社会规则", "必要义务与当然责任", "无奈迫使与底线判断"],
        "prerequisites_zh": "动词て形、ない形（注意五段う→わ！）与た形的零失误变形",
        "warmup_focus_zh": "重点热身五段与一段动词的「ない形」去ない（接なければ / なくても）及「て形」（接もいい / はいけない）。",
        "overview_zh": "覆盖日常与职场中的行动规范光谱：从温和提议、请求许可，到明确禁止、必须履行的义务与情非得已的选择。",
        "key_distinctions_zh": "重点区分建议（たほうがいい）与义务（なければならない/べきだ）、允许（てもいい）与免除义务（なくてもいい），以及高阶无奈表达（ざるを得ない/ほかない）。",
        "vocab_keywords": [
            "規則", "ルール", "法律", "禁止", "許可", "注意", "危険", "安全", "必要", "大切", "大事",
            "守る", "破る", "払う", "出す", "提出", "連絡", "確認", "相談", "予約", "受付", "病院",
            "薬", "健康", "休む", "無理", "自由", "責任", "義務",
        ],
    },
    {
        "code": "CH06",
        "name": "授受关系与敬语交际",
        "theme": "授受与敬语",
        "sub_prefixes": ["物品与动作授受方向", "礼貌求助与许可请求", "尊他语与敬称体系", "自谦语与正式寒暄"],
        "prerequisites_zh": "日语内外圈（ウチ・ソト）人际视角、动词て形与使役て形（～させて）变形",
        "warmup_focus_zh": "先画清动作执行者与受益者箭头，再核对动词「て形」与「使役て形（五段あ段+せて / 一段させて）」别混用。",
        "overview_zh": "用“谁给谁恩惠、视线朝向哪一方”的箭头模型统合三大授受动词体系，并自然进阶到职场/服务场景的尊他语与自谦语。",
        "key_distinctions_zh": "严防混淆「てあげる」（我为别人做，慎对上级直用）、「てくれる/てくださる」（别人为我方做）与「てもらう/ていただく」（我方请别人做），分清尊他（抬高对方）与自谦（压低自己）。",
        "vocab_keywords": [
            "家族", "父", "母", "兄", "姉", "弟", "妹", "社長", "部長", "課長", "先輩", "後輩", "お客様",
            "贈り物", "プレゼント", "お土産", "手紙", "メール", "電話", "案内", "手伝う", "教える",
            "貸す", "借りる", "送る", "届ける", "迎える", "伺う", "致す", "参る", "礼儀", "丁寧",
        ],
    },
    {
        "code": "CH07",
        "name": "程度比较与范围限定",
        "theme": "程度与比较",
        "sub_prefixes": ["二者比较与最高级", "范围限定与排他表达", "数量程度与比例递进", "全面否定与部分否定"],
        "prerequisites_zh": "い形容词（去い+くない/かった）・な形容词的肯否变形与数量助词顺序",
        "warmup_focus_zh": "热身い形容词与な形容词词干提取（接すぎる等）以及助词与限定词（だけ / しか / ばかり）的先后位置。",
        "overview_zh": "精准刻画事物的程度高低、对比落差、唯一限定（只/仅仅/净是）以及随条件推进的比例变化。",
        "key_distinctions_zh": "重点辨析客观限定（だけ+肯定）与主观嫌少排他（しか+否定）、偏向重复（ばかり）、肯定比较（より）与否定不及（ほど～ない）。",
        "vocab_keywords": [
            "多い", "少ない", "大きい", "小さい", "高い", "安い", "長い", "短い", "速い", "遅い", "強い",
            "弱い", "広い", "狭い", "重い", "軽い", "一番", "もっと", "ずっと", "少し", "ちょっと",
            "全部", "半分", "数", "量", "値段", "気温", "季節", "春", "夏", "秋", "冬",
        ],
    },
    {
        "code": "CH08",
        "name": "因果理由与客观归因",
        "theme": "原因与理由",
        "sub_prefixes": ["主观理由与柔和原因", "客观因果与正式书面理由", "正面归功与负面归咎", "复合背景与必然结果"],
        "prerequisites_zh": "四词类普通形（简体）接续与名词/な形容词接「な / の / である」规则",
        "warmup_focus_zh": "重点检查名词与な形容词在「ので（加な）」「ために/せいで/おかげで（名词加の、な形加な）」前的接续基本功。",
        "overview_zh": "横向拉通日语因果表达家族，理清“主观说明理由推导出请求/意志”与“客观陈述原因导致既成结果”的边界。",
        "key_distinctions_zh": "重点对比主观直接（から，后可接命令/推测）、客观委婉（ので，适合道歉请求）、客观书面（ために，后不接意志）、好结果归功（おかげで）与坏结果归咎（せいで/ばかりに）。",
        "vocab_keywords": [
            "原因", "結果", "理由", "影響", "事故", "故障", "遅刻", "渋滞", "雨", "雪", "台風", "天気",
            "病気", "風邪", "熱", "疲れる", "困る", "助かる", "増える", "減る", "起こる", "失敗", "解決",
        ],
    },
    {
        "code": "CH09",
        "name": "条件假设与联动结果",
        "theme": "条件与假设",
        "sub_prefixes": ["恒常法则与假定条件", "既定契机与话题建议", "唯一前提与反事实假设", "高阶条件与连锁反应"],
        "prerequisites_zh": "动词假定形（五段え段+ば / 一段れば）、形容词（ければ）与た形+ら变形",
        "warmup_focus_zh": "练熟假定形（行く→行けば、高い→高ければ、いい→よければ）与「た形+ら」两套变形基本功。",
        "overview_zh": "系统攻克中文都翻译成“如果/一……就……”的日语条件句体系，掌握前项假设性质与后项能否接主观意志句的铁律。",
        "key_distinctions_zh": "四大条件核心分工：「と」表自然恒常与紧接发现（后不接意志请求）；「ば」重一般条件满足；「たら」包揽单次假设与动作完成后（后项无限制）；「なら」接住对方话题提建议。",
        "vocab_keywords": [
            "条件", "場合", "もし", "万一", "機会", "チャンス", "ボタン", "押す", "曲がる", "渡る",
            "晴れる", "降る", "間に合う", "足りる", "続く", "進む", "止まる", "変える", "試す",
        ],
    },
    {
        "code": "CH10",
        "name": "逆接让步与并列复句",
        "theme": "让步与复句",
        "sub_prefixes": ["转折连接与事实逆接", "假定让步与无条件成立", "并列列举与累加递进", "对比兼顾与转折句群"],
        "prerequisites_zh": "普通形接续、名词/な形容词接「な / でも」与动词て形/た形（たり）",
        "warmup_focus_zh": "区分「のに」（名词/な形加な）与「ても」（动词て形+も、い形くて+も、名词/な形+でも）的接续基本功。",
        "overview_zh": "掌握长句拆解与逻辑转折利器：连接既成事实的反预期遗憾、未发生假设的退一步让步，以及多维度理由动作的并列累加。",
        "key_distinctions_zh": "核心区分既成事实逆接（のに / ものの / にもかかわらず，常带意外或埋怨，后不乱接命令意志）与假定让步（ても / たところで / であれ，退一步说即便如此）。",
        "vocab_keywords": [
            "しかし", "けれども", "それに", "しかも", "また", "一方", "逆", "反対", "予想", "期待",
            "残念", "不思議", "せっかく", "わざわざ", "やはり", "やっぱり", "実は", "値段", "味", "便利", "不便",
        ],
    },
    {
        "code": "CH11",
        "name": "样态传闻与推测判断",
        "theme": "推测与样态",
        "sub_prefixes": ["外观样态与传闻消息", "主观比况与客观推量", "逻辑确信与或然推测", "迹象征兆与委婉断定"],
        "prerequisites_zh": "严守接续分水岭：连用形（去ます/去い）接样态 vs 普通形接传闻与推量！",
        "warmup_focus_zh": "对比练习同一词的两种接法：様态「降りそうだ / 高そうだ / 良さそうだ」vs 传闻「降るそうだ / 高いそうだ」。",
        "overview_zh": "彻底理清证据来源不同的推测表达：亲眼所见的苗头、道听途说的消息、凭感官直觉的比况，以及按常理推算的把握。",
        "key_distinctions_zh": "同一「そうだ」去ます/去い表“眼看要/看起来”，接普通形表“听说”；「ようだ/みたいだ」重主观直觉比喻，「らしい」重客观传闻与典型特征，「はずだ」重逻辑必然。",
        "vocab_keywords": [
            "ニュース", "天気予報", "噂", "情報", "連絡", "様子", "雰囲気", "顔色", "声", "音", "匂い",
            "味", "美味しい", "元気", "忙しい", "暇", "きっと", "たぶん", "おそらく", "まさか", "確か",
        ],
    },
    {
        "code": "CH12",
        "name": "立场基准与综合语篇表达",
        "theme": "语篇与综合表达",
        "sub_prefixes": ["形式名词与句法包装", "话题视角与依据基准", "惯用呼应与语篇衔接", "书面论述与高阶修辞"],
        "prerequisites_zh": "连体修饰语（普通形修饰名词/形式名词）与书面/口语语体切换",
        "warmup_focus_zh": "热身连体修饰基本功：动词/い形直接修饰名词，な形容词加「な」，名词加「の / という / である」。",
        "overview_zh": "聚焦长句阅读与得体成段表达：用形式名词（こと/もの/ところ/わけ）包装从句，用基准句型界定讨论视角、依据与语篇逻辑。",
        "key_distinctions_zh": "注意连体修饰与形式名词结合时的固定语义，区分讨论主题（について）、评价立场（にとって）与作用对象（に対して）。",
        "vocab_keywords": [
            "社会", "文化", "経済", "政治", "教育", "環境", "技術", "研究", "調査", "意見", "立場",
            "関係", "問題", "方法", "経験", "習慣", "伝統", "現代", "国際", "文章", "表現", "話題",
        ],
    },
]

CHAPTER_BY_CODE = {c["code"]: c for c in CHAPTER_BLUEPRINTS}
CHAPTER_ORDER = {c["code"]: idx for idx, c in enumerate(CHAPTER_BLUEPRINTS, start=1)}

TAG_TO_CHAPTER: dict[str, str] = {
    "判断与说明": "CH01", "判断": "CH01", "强调判断": "CH01", "委婉判断": "CH01",
    "强调": "CH01", "感叹": "CH01", "是否": "CH01",
    "助词": "CH02", "助词与格标记": "CH02", "地点": "CH02", "基础存在与描述": "CH02",
    "存在": "CH02", "方向": "CH02", "起点": "CH02", "终点": "CH02", "范围": "CH02", "对象": "CH02",
    "动词变形与态": "CH03", "动作与时态": "CH03", "时间与顺序": "CH03", "完成": "CH03",
    "结果": "CH03", "瞬间": "CH03", "补助动词": "CH03", "刚...就": "CH03", "刚...的一瞬间": "CH03",
    "经过...之后": "CH03", "自从": "CH03", "自从...以后": "CH03", "正在...时": "CH03",
    "在...时候": "CH03", "在...之际": "CH03", "临近": "CH03", "不久": "CH03", "逐渐": "CH03",
    "反复": "CH03", "保持状态": "CH03",
    "目的与意图": "CH04", "强烈目的": "CH04", "强烈愿望": "CH04", "情感与可能": "CH04",
    "可能性": "CH04", "不可能": "CH04", "不能": "CH04", "强烈感情": "CH04", "不禁": "CH04", "感到": "CH04",
    "许可与义务": "CH05", "禁止": "CH05", "建议": "CH05", "规定": "CH05", "不得": "CH05",
    "不得不": "CH05", "只好": "CH05", "没办法": "CH05", "没必要": "CH05", "不必": "CH05",
    "不用": "CH05", "不应当": "CH05", "不可以": "CH05", "请做": "CH05",
    "方向与授受": "CH06", "授受": "CH06", "授受与请求": "CH06", "为别人做": "CH06",
    "别人为我方做": "CH06", "请别人做": "CH06", "请求": "CH06", "敬语与礼貌": "CH06", "敬语": "CH06",
    "程度与比较": "CH07", "程度": "CH07", "非常": "CH07", "极其": "CH07", "最高程度": "CH07",
    "最低程度": "CH07", "最低限": "CH07", "极端程度": "CH07", "极端例": "CH07", "范围极端": "CH07",
    "范围最高": "CH07", "极致": "CH07", "极限": "CH07", "数量强调": "CH07", "否定与限定": "CH07",
    "否定": "CH07", "完全否定": "CH07", "强否定": "CH07", "一点也不": "CH07", "连一个也不": "CH07",
    "连...都": "CH07", "连……都不": "CH07", "仅此而已": "CH07", "仅仅": "CH07", "只": "CH07",
    "只会": "CH07", "比...更": "CH07", "无法相比": "CH07",
    "原因与理由": "CH08", "理由": "CH08", "因为": "CH08", "由于": "CH08", "由于立场": "CH08",
    "强调原因": "CH08", "强调理由": "CH08", "部分原因": "CH08", "也许因为": "CH08",
    "既然": "CH08", "以...为契机": "CH08",
    "条件与假设": "CH09", "前提": "CH09", "以...为前提": "CH09", "必要条件": "CH09", "假定": "CH09",
    "如果": "CH09", "如果...的话": "CH09", "如果...就会": "CH09", "如果是": "CH09",
    "如果是为了": "CH09", "如果一直...就": "CH09", "只有...才": "CH09", "一旦...就完了": "CH09",
    "一...就": "CH09", "否则": "CH09", "取决于": "CH09", "依存关系": "CH09",
    "让步与转折": "CH10", "让步": "CH10", "强调让步": "CH10", "虽然": "CH10", "虽说": "CH10",
    "虽说如此": "CH10", "然而": "CH10", "即便如此": "CH10", "即使": "CH10", "即使...也": "CH10",
    "即使...也要": "CH10", "即使一点也": "CH10", "即使不": "CH10", "即使也没用": "CH10",
    "即便...也有": "CH10", "无论": "CH10", "不论": "CH10", "无论如何": "CH10", "无论程度": "CH10",
    "无论...还是": "CH10", "无论是否": "CH10", "不顾": "CH10", "反预期": "CH10", "结果竟然": "CH10",
    "竟然": "CH10", "身为...竟然": "CH10", "复句与连接": "CH10", "列举": "CH10", "不仅": "CH10",
    "而且": "CH10", "又...又": "CH10", "又是...又是": "CH10", "加上": "CH10", "以及": "CH10",
    "同时": "CH10", "一边": "CH10", "顺便": "CH10", "对比": "CH10",
    "推测与传闻": "CH11", "倾向与样态": "CH11", "正式推测": "CH11", "容易推测": "CH11",
    "恐怕": "CH11", "有可能": "CH11", "想必": "CH11", "大概": "CH11", "据说": "CH11",
    "被认为": "CH11", "样子": "CH11", "带有样子": "CH11", "带有性质": "CH11", "带有气息": "CH11",
    "像是": "CH11", "确实像": "CH11", "好像真的": "CH11", "仿佛在说": "CH11", "装作": "CH11",
    "倾向": "CH11", "比喻": "CH11", "预想": "CH11",
    "书面与高级表达": "CH12", "书面": "CH12", "书面语": "CH12", "依据与基准": "CH12",
    "依据": "CH12", "根据": "CH12", "以...为基础": "CH12", "从...来看": "CH12", "从某人看": "CH12",
    "关于": "CH12", "相关": "CH12", "形式名词": "CH12", "综合实用表达": "CH12",
}

CHAPTER_HEURISTICS: list[tuple[str, list[str]]] = [
    ("CH06", ["あげ", "くれ", "もら", "いただ", "くださ", "さしあげ", "敬语", "尊敬", "谦让", "自谦", "尊他", "お〜", "ご〜", "いらっしゃ", "ござい", "いたし", "参り", "伺", "申し", "礼貌请求", "为别人", "别人为"]),
    ("CH09", ["たら", "なら", "れば", "なければ", "と（条件", "と、", "もし", "万一", "さえ〜ば", "ないことには", "限り（条件", "假如", "如果", "假定", "只要", "一旦", "否则", "前提", "条件"]),
    ("CH08", ["から（理由", "ので", "ために（原因", "せいで", "せいか", "おかげで", "につき", "ゆえに", "ばかりに", "ことから", "ものだから", "原因", "理由", "因为", "由于", "归功", "归咎", "契机"]),
    ("CH10", ["のに", "ても", "でも", "けれど", "けど", "ものの", "にもかかわらず", "たところで", "であれ", "といえども", "ながら（逆接", "つつも", "し、", "たり", "だけでなく", "ばかりか", "はもちろん", "尽管", "虽然", "但是", "逆接", "让步", "即使", "无论", "不管", "不仅", "而且", "并列", "列举"]),
    ("CH11", ["らしい", "そうだ", "ようだ", "みたい", "だろう", "でしょう", "かもしれ", "はず", "にちがいない", "恐れがある", "かねない", "っぽい", "がち", "ぎみ", "めく", "ぶり", "げ", "听说", "传闻", "似乎", "好像", "大概", "推测", "样态", "迹象", "恐怕"]),
    ("CH05", ["てもいい", "てはいけない", "なければなら", "なくては", "べき", "ざるを得ない", "ほかない", "しかない", "わけにはいかない", "ことはない", "たほうがいい", "なさい", "ないでください", "てください", "必须", "义务", "禁止", "许可", "允许", "建议", "忠告", "不得不", "不必"]),
    ("CH04", ["たい", "たがる", "つもり", "ようと思", "ようとする", "ために（目的", "ように（目的", "べく", "んがため", "ことができる", "得る", "うる", "かねる", "やすい", "にくい", "ずにはいられない", "てたまらない", "てならない", "愿望", "打算", "目的", "为了", "可能", "能力", "不由得", "禁不住"]),
    ("CH03", ["ている", "てある", "ておく", "てしまう", "てくる", "ていく", "てみる", "始める", "終わる", "続ける", "出す", "まえに", "あとで", "てから", "たばかり", "ところだ", "たとたん", "か〜ないかのうちに", "次第", "うちに", "あいだ", "つつ", "かけ", "っぱなし", "变形", "进行", "持续", "存续", "完成", "之前", "之后", "瞬间", "刚"]),
    ("CH07", ["より", "ほど", "くらい", "ぐらい", "ばかり", "だけ", "しか", "すぎ", "一番", "もっとも", "に限る", "だらけ", "まみれ", "ずくめ", "きり", "比较", "最高", "程度", "大约", "只有", "仅仅", "全面否定", "部分否定", "连…也", "极其"]),
    ("CH02", ["助词", "格", "について", "にとって", "に対して", "によって", "において", "にわたって", "をめぐって", "を通じて", "を通して", "に沿って", "に際して", "にあたって", "をはじめ", "から〜にかけて", "存在", "场所", "地点", "方向"]),
    ("CH01", ["です", "だ", "である", "じゃありません", "ではありません", "んです", "のです", "わけだ", "というものだ", "ということだ", "にほかならない", "にすぎない", "判断", "说明", "疑问", "定义", "概括"]),
]


def classify_grammar_chapter(g: dict) -> str:
    for raw_t in g.get("tags") or []:
        t = raw_t.strip()
        if t in TAG_TO_CHAPTER:
            return TAG_TO_CHAPTER[t]

    title = (g.get("title") or "").strip()
    meaning = (g.get("meaning_zh") or "").strip()
    structure = (g.get("structure") or "").strip()
    explanation = (g.get("explanation_zh") or "")[:90]
    blob = f"{title} {meaning} {structure} {explanation}"

    if re.fullmatch(r"[ぁ-ゖ]{1,2}(（[^）]+）)?", title) and ("助词" in blob or "表示" in blob):
        if any(k in blob for k in ("疑问", "确认", "感叹", "判断")):
            return "CH01"
        return "CH02"

    for code, keywords in CHAPTER_HEURISTICS:
        if any(kw in blob for kw in keywords):
            return code
    return "CH12"


def has_literal_target(g: dict) -> bool:
    ex_jp = g.get("example_jp") or ""
    for s in re.split(r"[／/・]", g.get("title") or ""):
        s = re.sub(r"（[^）]*）", "", s)
        s = re.sub(r"^[〜～~]", "", s).strip()
        if re.fullmatch(r"[ぁ-ゖァ-ヶー\u4e00-\u9fff]+", s) and len(ex_jp.split(s)) == 2:
            return True
    return False


def clean_pattern_label(title: str) -> str:
    t = re.sub(r"（[^）]*）", "", title or "").strip()
    parts = [p.strip() for p in re.split(r"[／/]", t) if p.strip()]
    short = parts[0] if parts else t
    return short[:14]


def make_unit_title(chapter: dict[str, Any], sub_idx: int, total_in_chapter: int, grammar_list: list[dict]) -> str:
    prefixes = chapter["sub_prefixes"]
    if total_in_chapter == 1:
        base = chapter["name"]
    elif sub_idx < len(prefixes):
        base = prefixes[sub_idx]
    else:
        base = f"{chapter['theme']}・专题 {sub_idx + 1}"

    featured = []
    for g in grammar_list[:3]:
        lbl = clean_pattern_label(g.get("title", ""))
        if lbl and lbl not in featured:
            featured.append(lbl)
    if featured:
        return f"{base}（{'・'.join(featured)}）"
    return base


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


POS_CLUSTER_LABEL = {
    "verb": "动作与活用（动词）",
    "adj": "性质与状态（形容词）",
    "noun": "场景核心词（名词）",
    "func": "副词与接续（功能词）",
    "other": "寒暄与固定表达",
}


def build_pos_badge_zh(v: dict) -> str:
    """Explicit learner-facing grammatical identity badge (verb group + transitivity / adj type)."""
    word = (v.get("word") or "").strip()
    reading = (v.get("reading") or "").strip()
    pos_list = [p.lower() for p in (v.get("pos") or [])]
    trans = "·自动" if ("vi" in pos_list and "vt" not in pos_list) else (
        "·他动" if ("vt" in pos_list and "vi" not in pos_list) else (
            "·自他" if ("vi" in pos_list and "vt" in pos_list) else ""
        )
    )
    if any(p == "v1" or p.startswith("v1-") for p in pos_list):
        return f"二类动词（一段{trans}）"
    if any(p.startswith("v5") for p in pos_list):
        trap = "·五段特例" if word in GODAN_IRU_ERU_TRAPS else ""
        return f"一类动词（五段{trans}{trap}）"
    if any(p == "vk" for p in pos_list):
        return f"三类动词（カ变{trans}）"
    if any(p.startswith("vs") for p in pos_list):
        if "n" in pos_list and not word.endswith("する"):
            return f"名词 / サ变动词（{trans.lstrip('·') or '加する'}）"
        return f"三类动词（サ变{trans}）"
    if any(p in ("adj-i", "adj-ix") for p in pos_list):
        return "い形容词"
    if any(p == "adj-na" for p in pos_list):
        trap = "·注意接名词加な" if reading.endswith("い") else ""
        return f"な形容词{trap}"
    if any(p == "adj-no" for p in pos_list):
        return "名词（の修饰）"
    if any(p.startswith("adv") for p in pos_list):
        return "副词"
    if "conj" in pos_list:
        return "接续词"
    if "pn" in pos_list:
        return "代词"
    if "n" in pos_list or "num" in pos_list or "ctr" in pos_list:
        return "名词"
    return "常用表达"


def detect_phonetic_notes(v: dict) -> list[str]:
    """Detect Mandarin-speaker reading traps (sokuon っ, hatsuon ん, long vowels)."""
    reading = (v.get("reading") or "").strip()
    word = (v.get("word") or "").strip()
    pos_list = [p.lower() for p in (v.get("pos") or [])]
    notes: list[str] = []
    if "っ" in reading or "ッ" in reading:
        notes.append("促音（っ）屏气一拍")
    if "ん" in reading or "ン" in reading:
        notes.append("拨音（ん）占满一拍")
    # Check long vowels (katakana ー or hiragana long vowel pairs inside stems)
    stem_reading = reading[:-1] if (any(p.startswith("v5u") for p in pos_list) and reading.endswith("う")) else reading
    if "ー" in reading or any(pair in stem_reading for pair in ("おう", "うう", "えい", "いい", "ああ", "ゅう", "ょう")):
        notes.append("长音拉满两拍")
    if word in GODAN_IRU_ERU_TRAPS:
        notes.append("外形像一段，实为五段变形")
    if any(p == "adj-na" for p in pos_list) and reading.endswith("い"):
        notes.append("词尾是い，实为な形容词")
    return notes[:3]


GODAN_TABLE: dict[str, tuple[str, str, str, str, str]] = {
    # pos: (dict_suffix, masu_kana, te_suffix, ta_suffix, nai_kana)
    "v5u": ("う", "い", "って", "った", "わ"),
    "v5t": ("つ", "ち", "って", "った", "た"),
    "v5r": ("る", "り", "って", "った", "ら"),
    "v5m": ("む", "み", "んで", "んだ", "ま"),
    "v5b": ("ぶ", "び", "んで", "んだ", "ば"),
    "v5n": ("ぬ", "に", "んで", "んだ", "な"),
    "v5k": ("く", "き", "いて", "いた", "か"),
    "v5g": ("ぐ", "ぎ", "いで", "いだ", "が"),
    "v5s": ("す", "し", "して", "した", "さ"),
}


def compute_basic_forms(v: dict) -> dict[str, str] | None:
    """
    Deterministically compute verified Japanese basic inflections (polite/te/ta/nai)
    for verbs and adjectives to power fundamentals (基本功) conjugation drills.
    """
    word = (v.get("word") or "").strip()
    reading = (v.get("reading") or word).strip()
    pos_list = [p.lower() for p in (v.get("pos") or [])]
    if not word:
        return None

    # Special irregular verbs
    if word in ("行く", "いく") or "v5k-s" in pos_list and word.endswith("行く"):
        stem_w = word[:-1]
        return {"polite": f"{stem_w}きます", "te": f"{stem_w}って", "ta": f"{stem_w}った", "nai": f"{stem_w}かない"}
    if word == "ある" or ("v5r-i" in pos_list and word == "ある"):
        return {"polite": "あります", "te": "あって", "ta": "あった", "nai": "ない"}
    if word in ("来る", "くる") or "vk" in pos_list:
        if word == "来る":
            return {"polite": "来ます（きます）", "te": "来て（きて）", "ta": "来た（きた）", "nai": "来ない（こない）"}
        if word.endswith("来る"):
            pre = word[:-2]
            return {"polite": f"{pre}来ます", "te": f"{pre}来て", "ta": f"{pre}来た", "nai": f"{pre}来ない"}
    if word == "する" or ("vs-i" in pos_list and word.endswith("する")):
        pre = word[:-2]
        return {"polite": f"{pre}します", "te": f"{pre}して", "ta": f"{pre}した", "nai": f"{pre}しない"}
    if "vs" in pos_list and "n" in pos_list and not word.endswith("する"):
        return {"polite": f"{word}します", "te": f"{word}して", "ta": f"{word}した", "nai": f"{word}しない"}

    # Ichidan verbs
    if any(p == "v1" for p in pos_list) and word.endswith("る") and reading.endswith("る"):
        stem = word[:-1]
        return {"polite": f"{stem}ます", "te": f"{stem}て", "ta": f"{stem}た", "nai": f"{stem}ない"}

    # Regular Godan verbs
    for p in pos_list:
        if p in GODAN_TABLE:
            suf, masu_k, te_s, ta_s, nai_k = GODAN_TABLE[p]
            if word.endswith(suf) and reading.endswith(suf):
                stem = word[:-1]
                return {
                    "polite": f"{stem}{masu_k}ます",
                    "te": f"{stem}{te_s}",
                    "ta": f"{stem}{ta_s}",
                    "nai": f"{stem}{nai_k}ない",
                }

    # Adjectives
    if any(p == "adj-ix" for p in pos_list) or word in ("いい", "よい", "良い"):
        return {"polite": "いいです", "te": "よくて", "ta": "よかった", "nai": "よくない"}
    if any(p == "adj-i" for p in pos_list) and word.endswith("い") and not word.endswith("いい"):
        stem = word[:-1]
        return {"polite": f"{word}です", "te": f"{stem}くて", "ta": f"{stem}かった", "nai": f"{stem}くない"}
    if any(p == "adj-na" for p in pos_list):
        base = word[:-1] if word.endswith("だ") else word
        return {"polite": f"{base}です", "te": f"{base}で", "ta": f"{base}でした", "nai": f"{base}じゃない"}

    return None


def build_four_pos_connection(g: dict) -> list[dict[str, str]]:
    """
    Derive an explicit 4-POS connection guide (动词 / い形 / な形 / 名词) from `g["structure"]`
    so learners see concrete morphological attachment rules and red-line traps.
    """
    st = (g.get("structure") or "").strip()
    title = clean_pattern_label(g.get("title") or "")
    suf = re.sub(r"^[〜～~]", "", title)
    note = g.get("usage_note_zh") or ""

    if "普通形" in st or "简体" in st:
        na_rule = f"词干 + な + {suf}" if ("な" in st or "な" in note or suf.startswith(("ん", "の", "ので", "のに", "ため"))) else f"普通形（だ） / 按句型调换 + {suf}"
        n_rule = (
            f"名词 + な + {suf}（⚠️勿用だ）"
            if suf.startswith(("ん", "ので", "のに"))
            else f"名词 + の + {suf}"
            if suf.startswith(("ため", "せい", "おかげ", "よう", "はず", "つもり"))
            else f"名词（だ） + {suf}"
        )
        return [
            {"pos": "动词", "rule": f"动词普通形（る/た/ない） + {suf}"},
            {"pos": "い形容词", "rule": f"保留词尾「い」（～い/～くない） + {suf}"},
            {"pos": "な形容词", "rule": na_rule},
            {"pos": "名词", "rule": n_rule},
        ]
    if "て形" in st or "动词て" in st:
        return [
            {"pos": "动词（核心）", "rule": f"动词て形（～て / ～で） + {suf}"},
            {"pos": "否定接法", "rule": f"动词ないで / なくて（视句型） + {suf}"},
        ]
    if "た形" in st or "动词た" in st:
        return [
            {"pos": "动词（核心）", "rule": f"动词た形（～た / ～だ） + {suf}"},
            {"pos": "易错提醒", "rule": "五段音变与て形同源（いて→いた、んで→んだ、行く→行った）"},
        ]
    if "ない形" in st or "ない" in st and "动词" in st:
        return [
            {"pos": "动词（核心）", "rule": f"动词ない形（五段う→わ！）去ない + {suf}"},
            {"pos": "特殊注意", "rule": "ある → ない；する → しない；来る → こない"},
        ]
    if "ます形" in st or "连用形" in st:
        return [
            {"pos": "动词（核心）", "rule": f"动词ます形去掉「ます」 + {suf}"},
            {"pos": "易错提醒", "rule": "一段直接去る；五段词尾变い段（行く→行き、飲む→飲み）"},
        ]
    if "辞書形" in st or "辞书形" in st or "原形" in st:
        return [
            {"pos": "动词", "rule": f"动词辞书形（基本形） + {suf}"},
            {"pos": "名词（若可接）", "rule": f"名词 + の + {suf}" if "名词" in st else "本句型主要接动词原形"},
        ]
    return [
        {"pos": "标准接续", "rule": st or f"前项核心词 + {suf}"},
        {"pos": "避坑要点", "rule": note or g.get("common_mistake_zh") or "注意词类词尾变化后再接续"},
    ]


def clean_short_meaning(raw: str, fallback_en: list[str] | None = None) -> str:
    text = re.sub(r"【[^】]+】", "", raw or "")
    text = re.sub(
        r"^(名词?|动[123]|自动[123]?|他动[123]?|自他动[123]?|形容动词|形容词|形[12]|副词?|连[接]?词?|专有词|专|代词|接续词|惯用语|熟语|感叹词)\s*",
        "",
        text,
    )
    first = re.split(r"[;；।]", text)[0].strip()
    if first:
        return first[:26]
    if fallback_en:
        return fallback_en[0][:26]
    return ""


def build_safe_collocation(v: dict, level: str) -> dict[str, str]:
    """
    Build a strictly i+1-safe, particle-highlighted 2-3 word Japanese building block
    so learners memorize words together with their governing particles (が / を / な / の / する).
    """
    word = (v.get("word") or v.get("reading") or "").strip()
    reading = (v.get("reading") or word).strip()
    meaning = clean_short_meaning(v.get("meaning_zh", ""), v.get("meanings_en"))
    pos_list = [p.lower() for p in (v.get("pos") or [])]
    cpos = coarse_pos(pos_list)
    is_vi = "vi" in pos_list
    is_vt = "vt" in pos_list
    is_vs = "vs" in pos_list

    if cpos == "verb":
        if is_vs and not word.endswith("する"):
            return {"ja": f"{word}を する", "kana": f"{reading}を する", "zh": f"{meaning or word}（サ变）", "particle": "を"}
        if is_vt and not is_vi:
            return {"ja": f"それを {word}", "kana": f"それを {reading}", "zh": f"{meaning}某物（他动配を）", "particle": "を"}
        if is_vi and not is_vt:
            return {"ja": f"それが {word}", "kana": f"それが {reading}", "zh": f"某物{meaning}（自动配が）", "particle": "が"}
        return {"ja": f"よく {word}", "kana": f"よく {reading}", "zh": f"经常{meaning}" if meaning else word, "particle": ""}
    if cpos == "adj":
        is_na = any("adj-na" in p or p == "adj-no" for p in pos_list)
        if is_na:
            return {"ja": f"{word}な こと", "kana": f"{reading}な こと", "zh": f"{meaning}的事（加な修饰）", "particle": "な"}
        return {"ja": f"とても {word}", "kana": f"とても {reading}", "zh": f"很{meaning}（い形直修）", "particle": "い"}
    if cpos == "noun":
        if is_vs:
            return {"ja": f"{word}を する", "kana": f"{reading}を する", "zh": f"进行{meaning}（名+する）", "particle": "を"}
        return {"ja": f"この {word}", "kana": f"この {reading}", "zh": f"这个{meaning}（名词配格助词）", "particle": "の"}
    return {"ja": f"{word}" if cpos == "func" else f"{word}です", "kana": reading if cpos == "func" else f"{reading}です", "zh": meaning or word, "particle": ""}


def score_vocab_unit_affinity(v: dict, unit_profile: dict[str, Any]) -> int:
    word = v.get("word") or ""
    reading = v.get("reading") or ""
    meaning = v.get("meaning_zh") or ""
    score = 0

    if word and len(word) >= 2 and word in unit_profile["example_blob"]:
        score += 12
    for kw in unit_profile["keywords"]:
        if kw and (kw == word or kw in word or (len(kw) >= 2 and kw in meaning)):
            score += 6
            break
    kanji_chars = [ch for ch in word if "\u4e00" <= ch <= "\u9fff"]
    overlap = sum(1 for ch in kanji_chars if ch in unit_profile["kanji_set"])
    score += min(6, overlap * 3)
    cpos = coarse_pos(v.get("pos"))
    if unit_profile["code"] in ("CH03", "CH04", "CH05") and cpos == "verb":
        score += 2
    elif unit_profile["code"] == "CH07" and cpos in ("adj", "func"):
        score += 2
    elif unit_profile["code"] == "CH02" and cpos == "noun":
        score += 2
    elif reading and reading in unit_profile["example_blob"]:
        score += 2
    return score


def assign_vocab_semantically(rem_vocab: list[dict], units_raw: list[dict]) -> None:
    n_units = len(units_raw)
    if n_units == 0:
        return

    total_v = len(rem_vocab)
    base_cap = total_v // n_units
    extra = total_v % n_units
    capacities = [base_cap + (1 if i < extra else 0) for i in range(n_units)]

    profiles = []
    for u in units_raw:
        ch = CHAPTER_BY_CODE[u["chapter_code"]]
        ex_blob = " ".join(
            f"{g.get('example_jp', '')} {g.get('example_zh', '')} {g.get('meaning_zh', '')}"
            for g in u["grammar"]
        )
        kw_blob = "".join(ch["vocab_keywords"]) + ex_blob
        kanji_set = {c for c in kw_blob if "\u4e00" <= c <= "\u9fff"}
        profiles.append({
            "code": u["chapter_code"],
            "keywords": ch["vocab_keywords"],
            "example_blob": ex_blob,
            "kanji_set": kanji_set,
        })

    buckets: dict[str, list[dict]] = defaultdict(list)
    for item in rem_vocab:
        buckets[coarse_pos(item.get("pos"))].append(item)

    assigned: list[list[dict]] = [[] for _ in range(n_units)]
    used_readings: list[set[str]] = [set() for _ in range(n_units)]

    pos_order = ["verb", "adj", "func", "noun", "other"]
    for pos_key in pos_order:
        group = buckets.get(pos_key, [])
        if not group:
            continue
        group.sort(key=lambda x: (x.get("reading") or x.get("word") or "", x["id"]))
        b_len = len(group)
        pos_cap = [
            min(capacities[i] - len(assigned[i]), math.ceil(b_len / n_units) + 1)
            for i in range(n_units)
        ]

        scored_items = []
        for idx_in_group, item in enumerate(group):
            scores = [score_vocab_unit_affinity(item, profiles[u_i]) for u_i in range(n_units)]
            scored_items.append((max(scores), idx_in_group, item, scores))

        scored_items.sort(key=lambda t: (-t[0], t[1]))
        stride_cursor = 0
        for _, _, item, scores in scored_items:
            rd = item.get("reading") or item.get("word") or ""
            prefix2 = rd[:2]
            best_u = None
            best_tuple = None
            for offset in range(n_units):
                u_i = (stride_cursor + offset) % n_units
                if len(assigned[u_i]) >= capacities[u_i] or pos_cap[u_i] <= 0:
                    continue
                dup_pen = 8 if rd in used_readings[u_i] else (2 if prefix2 and prefix2 in used_readings[u_i] else 0)
                load_ratio = len(assigned[u_i]) / max(1, capacities[u_i])
                cand_tuple = (scores[u_i] - dup_pen, -load_ratio, -offset)
                if best_tuple is None or cand_tuple > best_tuple:
                    best_tuple = cand_tuple
                    best_u = u_i

            if best_u is None:
                best_u = min(
                    (i for i in range(n_units) if len(assigned[i]) < capacities[i]),
                    key=lambda i: len(assigned[i]),
                )
            assigned[best_u].append(item)
            pos_cap[best_u] -= 1
            if rd:
                used_readings[best_u].add(rd)
            if prefix2:
                used_readings[best_u].add(prefix2)
            stride_cursor = (best_u + 7) % n_units

    for u, v_list in zip(units_raw, assigned):
        pos_rank = {"verb": 0, "adj": 1, "noun": 2, "func": 3, "other": 4}
        v_list.sort(key=lambda x: (pos_rank[coarse_pos(x.get("pos"))], x["id"]))
        u["vocab"] = v_list


def ensure_part_grammar_invariants(grammar_list: list[dict], vocab_count: int) -> list[dict]:
    if len(grammar_list) <= 1:
        return grammar_list
    p_count = max(2, math.ceil(vocab_count / 16), math.ceil(len(grammar_list) / 5))
    items = list(grammar_list)

    def part_slice(arr: list[dict], part: int) -> list[dict]:
        start = math.ceil(((part - 1) * len(arr)) / p_count)
        end = math.ceil((part * len(arr)) / p_count)
        return arr[start:end]

    for part in range(1, p_count + 1):
        sl = part_slice(items, part)
        if len(sl) == 1 and not has_literal_target(sl[0]):
            bad_idx = math.ceil(((part - 1) * len(items)) / p_count)
            for cand_idx, cand in enumerate(items):
                if cand_idx != bad_idx and has_literal_target(cand):
                    items[bad_idx], items[cand_idx] = items[cand_idx], items[bad_idx]
                    break
    return items


def build_unit_contrasts(grammar_list: list[dict], chapter: dict[str, Any]) -> dict[str, Any]:
    rows = []
    for g in grammar_list:
        rows.append({
            "id": g["id"],
            "pattern": g["title"],
            "structure": g["structure"],
            "meaning_zh": g["meaning_zh"],
            "nuance_zh": g["usage_note_zh"] or g["explanation_zh"],
            "caution_zh": g["common_mistake_zh"],
            "example_jp": g["example_jp"],
            "example_zh": g["example_zh"],
        })
    return {
        "focus_zh": chapter["key_distinctions_zh"],
        "rows": rows,
    }


def compact_vocab(v: dict, level: str) -> dict:
    examples = v.get("examples") or []
    best_ex = None
    if examples:
        ex0 = examples[0]
        best_ex = {
            "ja": ex0.get("ja", ""),
            "furigana": ex0.get("furigana", ""),
            "en": ex0.get("en", ""),
        }
    cpos = coarse_pos(v.get("pos"))
    forms = compute_basic_forms(v)
    phonetic = detect_phonetic_notes(v)
    return {
        "id": v["id"],
        "word": v.get("word", ""),
        "reading": v.get("reading", ""),
        "pitch": v.get("pitch", ""),
        "pos": v.get("pos") or [],
        "pos_badge_zh": build_pos_badge_zh(v),
        "cluster": POS_CLUSTER_LABEL[cpos],
        "phonetic_notes": phonetic,
        "meaning_zh": v.get("meaning_zh", ""),
        "meanings_en": (v.get("meanings_en") or [])[:3],
        "clean_collocation": build_safe_collocation(v, level),
        **({"forms": forms} if forms else {}),
        **({"example": best_ex} if best_ex else {}),
    }


def compact_grammar(g: dict, chapter_theme: str) -> dict:
    return {
        "id": g["id"],
        "title": g.get("title", ""),
        "theme": chapter_theme,
        "structure": g.get("structure", ""),
        "connection_matrix": build_four_pos_connection(g),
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
    raw = ts_path.read_text(encoding="utf-8")
    m = re.search(r"export\s+const\s+conjugations[^=]*=\s*(\[.*\]);?", raw, re.S)
    if not m:
        raise ValueError(f"Could not locate conjugations array in {ts_path}")
    arr_str = m.group(1)
    json_like = re.sub(r'([{\[,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)', r'\1"\2"\3', arr_str)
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


def partition_chapters_into_units(
    by_chapter: dict[str, list[dict]],
    rem_unit_count: int,
) -> list[tuple[str, list[dict]]]:
    active_codes = [c["code"] for c in CHAPTER_BLUEPRINTS if by_chapter.get(c["code"])]
    for code in list(active_codes):
        items = by_chapter[code]
        if len(items) == 1 and len(active_codes) > 1:
            idx = active_codes.index(code)
            neighbor = active_codes[idx + 1] if idx + 1 < len(active_codes) else active_codes[idx - 1]
            by_chapter[neighbor] = items + by_chapter[neighbor]
            del by_chapter[code]
            active_codes.remove(code)

    max_units_per_ch = {c: max(1, len(by_chapter[c]) // 2) for c in active_codes}
    cap_sum = sum(max_units_per_ch.values())
    target_units = min(rem_unit_count, cap_sum)

    alloc = {c: 1 for c in active_codes}
    remaining = target_units - len(active_codes)
    while remaining > 0:
        candidates = [c for c in active_codes if alloc[c] < max_units_per_ch[c]]
        if not candidates:
            break
        best_c = max(candidates, key=lambda c: (len(by_chapter[c]) / alloc[c], -CHAPTER_ORDER[c]))
        alloc[best_c] += 1
        remaining -= 1

    chunks: list[tuple[str, list[dict]]] = []
    for code in active_codes:
        items = by_chapter[code]
        with_target = [g for g in items if has_literal_target(g)]
        no_target = [g for g in items if not has_literal_target(g)]
        with_target.sort(key=lambda g: (len(clean_pattern_label(g.get("title", ""))), g["id"]))
        no_target.sort(key=lambda g: (len(clean_pattern_label(g.get("title", ""))), g["id"]))

        k = alloc[code]
        ch_slices: list[list[dict]] = [[] for _ in range(k)]
        base_sz = len(items) // k
        rem_sz = len(items) % k
        slice_caps = [base_sz + (1 if i < rem_sz else 0) for i in range(k)]

        cap_order = sorted(range(k), key=lambda i: (-slice_caps[i], i))
        cursor = 0
        for g in no_target:
            placed = False
            for step in range(k):
                s_idx = cap_order[(cursor + step) % k]
                if len(ch_slices[s_idx]) < slice_caps[s_idx]:
                    ch_slices[s_idx].append(g)
                    cursor = (cursor + 1) % k
                    placed = True
                    break
            if not placed:
                ch_slices[0].append(g)

        for s_idx in range(k):
            while len(ch_slices[s_idx]) < slice_caps[s_idx] and with_target:
                ch_slices[s_idx].append(with_target.pop(0))
        while with_target:
            ch_slices[-1].append(with_target.pop(0))

        for sl in ch_slices:
            chunks.append((code, sl))

    return chunks


def build_level_units(level: str) -> tuple[list[dict], list[dict], dict[str, dict]]:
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
            "pinned": True,
            "chapter_code": pinned_cfg["chapter_code"],
            "theme": pinned_cfg["theme"],
            "title": pinned_cfg["title"],
            "lesson_guide": pinned_cfg.get("lesson_guide"),
            "grammar": u1_grammar,
            "vocab": u1_vocab,
        })

    rem_grammar = [g for g in raw_grammar if g["id"] not in used_g_ids]
    by_chapter: dict[str, list[dict]] = defaultdict(list)
    for g in rem_grammar:
        by_chapter[classify_grammar_chapter(g)].append(g)

    rem_unit_count = max(1, total_units - len(units_raw))
    chapter_chunks = partition_chapters_into_units(by_chapter, rem_unit_count)

    ch_totals: dict[str, int] = defaultdict(int)
    for code, _ in chapter_chunks:
        ch_totals[code] += 1
    if pinned_cfg:
        ch_totals[pinned_cfg["chapter_code"]] += 1

    ch_seen: dict[str, int] = defaultdict(int)
    if pinned_cfg:
        ch_seen[pinned_cfg["chapter_code"]] += 1

    for code, g_list in chapter_chunks:
        ch = CHAPTER_BY_CODE[code]
        sub_idx = ch_seen[code]
        ch_seen[code] += 1
        title = make_unit_title(ch, sub_idx, ch_totals[code], g_list)
        units_raw.append({
            "pinned": False,
            "chapter_code": code,
            "theme": ch["theme"],
            "title": title,
            "lesson_guide": None,
            "grammar": g_list,
            "vocab": [],
        })

    rem_vocab = [v for v in raw_vocab if v["id"] not in used_v_ids]
    if pinned_cfg and len(units_raw[0]["vocab"]) < target_v:
        need = target_v - len(units_raw[0]["vocab"])
        zh_candidates = [i for i, v in enumerate(rem_vocab) if (v.get("meaning_zh") or "").strip()]
        pool = zh_candidates if len(zh_candidates) >= need else list(range(len(rem_vocab)))
        step = max(1, len(pool) // max(1, need))
        picked_indices: set[int] = set()
        pos = step // 2
        while len(picked_indices) < need and len(picked_indices) < len(pool):
            idx = pool[pos % len(pool)]
            picked_indices.add(idx)
            pos += step
            while pool[pos % len(pool)] in picked_indices and len(picked_indices) < len(pool):
                pos += 1
        for i in sorted(picked_indices):
            units_raw[0]["vocab"].append(rem_vocab[i])
        rem_vocab = [v for i, v in enumerate(rem_vocab) if i not in picked_indices]

    non_pinned_units = units_raw[1:] if pinned_cfg else units_raw
    assign_vocab_semantically(rem_vocab, non_pinned_units)

    for u in non_pinned_units:
        u["grammar"] = ensure_part_grammar_invariants(u["grammar"], len(u["vocab"]))

    for i, u in enumerate(non_pinned_units):
        p_count = max(2, math.ceil(len(u["vocab"]) / 16), math.ceil(len(u["grammar"]) / 5))
        for part in range(1, p_count + 1):
            st = math.ceil(((part - 1) * len(u["grammar"])) / p_count)
            en = math.ceil((part * len(u["grammar"])) / p_count)
            sl = u["grammar"][st:en]
            if len(sl) == 1 and not has_literal_target(sl[0]):
                swapped = False
                for j, other in enumerate(non_pinned_units):
                    if i == j or len(other["grammar"]) < 3:
                        continue
                    for cand_idx in (0, 1):
                        if has_literal_target(other["grammar"][cand_idx]):
                            u["grammar"][st], other["grammar"][cand_idx] = (
                                other["grammar"][cand_idx],
                                u["grammar"][st],
                            )
                            swapped = True
                            break
                    if swapped:
                        break

    max_kanji_per_unit = math.ceil(len(raw_kanji) / len(units_raw)) + 2
    unit_kanji_lists: list[list[dict]] = [[] for _ in range(len(units_raw))]
    unit_char_sets = [
        set("".join(v.get("word", "") for v in u["vocab"]))
        for u in units_raw
    ]
    unmatched_kanji: list[dict] = []
    for k in raw_kanji:
        ch_char = k["character"]
        candidates = [
            i for i, cset in enumerate(unit_char_sets)
            if ch_char in cset and len(unit_kanji_lists[i]) < max_kanji_per_unit
        ]
        if candidates:
            best_i = min(candidates, key=lambda i: len(unit_kanji_lists[i]))
            unit_kanji_lists[best_i].append(k)
        else:
            unmatched_kanji.append(k)

    for k in unmatched_kanji:
        best_i = min(range(len(units_raw)), key=lambda i: len(unit_kanji_lists[i]))
        unit_kanji_lists[best_i].append(k)

    present_codes: list[str] = []
    for u in units_raw:
        if u["chapter_code"] not in present_codes:
            present_codes.append(u["chapter_code"])

    module_meta_by_code: dict[str, dict[str, Any]] = {}
    level_modules: list[dict[str, Any]] = []
    for m_idx, code in enumerate(present_codes, start=1):
        ch = CHAPTER_BY_CODE[code]
        mod_id = f"{level}-M{m_idx:02d}"
        mod_title = f"第 {m_idx} 章 · {ch['name']}"
        mod_entry = {
            "module_id": mod_id,
            "level": level,
            "order": m_idx,
            "code": code,
            "name": ch["name"],
            "title": mod_title,
            "theme": ch["theme"],
            "overview_zh": ch["overview_zh"],
            "prerequisites_zh": ch["prerequisites_zh"],
            "warmup_focus_zh": ch["warmup_focus_zh"],
            "key_distinctions_zh": ch["key_distinctions_zh"],
            "unit_ids": [],
        }
        module_meta_by_code[code] = mod_entry
        level_modules.append(mod_entry)

    finalized: list[dict] = []
    item_index: dict[str, dict] = {}

    for idx, (u, k_list) in enumerate(zip(units_raw, unit_kanji_lists), start=1):
        unit_id = f"{level}-{idx:02d}"
        ch = CHAPTER_BY_CODE[u["chapter_code"]]
        mod = module_meta_by_code[u["chapter_code"]]
        mod["unit_ids"].append(unit_id)

        g_theme = u["theme"] if u["pinned"] else ch["theme"]
        c_grammar = [compact_grammar(g, g_theme) for g in u["grammar"]]
        if u["pinned"]:
            for cg, raw_g in zip(c_grammar, u["grammar"]):
                cg["theme"] = CHAPTER_BY_CODE[classify_grammar_chapter(raw_g)]["theme"]

        c_vocab = [compact_vocab(v, level) for v in u["vocab"]]
        c_kanji = [compact_kanji(k, level) for k in k_list]
        featured_grammar = [clean_pattern_label(g["title"]) for g in c_grammar[:4]]

        unit_obj = {
            "unit_id": unit_id,
            "level": level,
            "order": idx,
            "module_id": mod["module_id"],
            "module_order": mod["order"],
            "module_title": mod["title"],
            "theme": u["theme"],
            "title": u["title"],
            "featured_grammar": featured_grammar,
            **({"lesson_guide": u["lesson_guide"]} if u.get("lesson_guide") else {}),
            "module": {
                "id": mod["module_id"],
                "order": mod["order"],
                "title": mod["title"],
                "overview_zh": mod["overview_zh"],
                "prerequisites_zh": mod["prerequisites_zh"],
                "warmup_focus_zh": mod["warmup_focus_zh"],
                "key_distinctions_zh": mod["key_distinctions_zh"],
            },
            "contrasts": build_unit_contrasts(c_grammar, ch),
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
                "module": mod["module_id"],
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
                "module": mod["module_id"],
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
                "module": mod["module_id"],
                "level": level,
                "kind": "kanji",
                "label": k["character"],
                "reading": " / ".join((k["onyomi"][:2] + k["kunyomi"][:2])),
                "meaning_zh": ", ".join(k["meanings"][:3]),
                "theme": u["theme"],
            }

    return finalized, level_modules, item_index


def main() -> None:
    index_units: list[dict] = []
    all_modules: dict[str, list[dict]] = {}
    full_item_index: dict[str, dict] = {}
    level_summaries: dict[str, dict] = {}

    n0_dir = CURR_DIR / "N0"
    n0_dir.mkdir(parents=True, exist_ok=True)
    for old in n0_dir.glob("N0-*.json"):
        old.unlink()
    n0_units, n0_mods, n0_item_idx, n0_readme = build_n0_onboarding()
    (n0_dir / "README.md").write_text(n0_readme, encoding="utf-8")
    all_modules["N0"] = n0_mods
    full_item_index.update(n0_item_idx)
    level_summaries["N0"] = {
        "modules": len(n0_mods),
        "units": len(n0_units),
        "vocab": sum(u["counts"]["vocab"] for u in n0_units),
        "grammar": sum(u["counts"]["grammar"] for u in n0_units),
        "kanji": sum(u["counts"]["kanji"] for u in n0_units),
    }
    for u in n0_units:
        rel_file = f"curriculum/N0/{u['unit_id']}.json"
        (ROOT / rel_file).write_text(
            json.dumps(u, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        index_units.append({
            "unit_id": u["unit_id"],
            "level": "N0",
            "order": u["order"],
            "module_id": u["module_id"],
            "module_order": u["module_order"],
            "module_title": u["module_title"],
            "theme": u["theme"],
            "title": u["title"],
            "featured_grammar": u["featured_grammar"],
            "file": rel_file,
            "counts": u["counts"],
        })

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
        for old in lvl_dir.glob(f"{level}-*.json"):
            if old.name == "N5-00.json":
                continue
            old.unlink()

        units, level_mods, item_idx = build_level_units(level)
        all_modules[level] = level_mods
        full_item_index.update(item_idx)

        total_v = sum(u["counts"]["vocab"] for u in units)
        total_g = sum(u["counts"]["grammar"] for u in units)
        total_k = sum(u["counts"]["kanji"] for u in units)
        level_summaries[level] = {
            "modules": len(level_mods),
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
                "module_id": u["module_id"],
                "module_order": u["module_order"],
                "module_title": u["module_title"],
                "theme": u["theme"],
                "title": u["title"],
                "featured_grammar": u["featured_grammar"],
                "file": rel_file,
                "counts": u["counts"],
            }
            if u.get("lesson_guide"):
                entry["lesson_guide"] = u["lesson_guide"]
            index_units.append(entry)

    index_payload = {
        "schema_version": 2,
        "generated_from": "data/jlpt_bundle/manifest.json",
        "summary": level_summaries,
        "modules": all_modules,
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

    print("Systematic modular curriculum build complete:")
    for lvl, s in level_summaries.items():
        print(
            f"  {lvl}: {s['modules']:2d} chapters | {s['units']:3d} units | "
            f"vocab={s['vocab']:4d} | grammar={s['grammar']:3d} | kanji={s['kanji']:4d}"
        )
    print(f"  Total indexed items: {len(full_item_index)}")


if __name__ == "__main__":
    main()
