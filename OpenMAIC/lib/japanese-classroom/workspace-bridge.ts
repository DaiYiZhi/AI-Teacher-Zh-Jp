import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DueReviewHint, Lesson, SrsSignal } from './lesson';

const execFileAsync = promisify(execFile);

export interface WorkspaceUnitSummary {
  unit_id: string;
  level: string;
  order: number;
  theme: string;
  title: string;
  file: string;
  role?: string;
  lesson_guide?: string;
  counts: { vocab: number; grammar: number; kanji: number; conjugations?: number };
}

export interface WorkspaceGrammarItem {
  id: string;
  title: string;
  theme: string;
  structure: string;
  meaning_zh: string;
  explanation_zh: string;
  usage_note_zh: string;
  example_jp: string;
  example_zh: string;
  common_mistake_zh: string;
  memory_tip_zh: string;
}

export interface WorkspaceVocabItem {
  id: string;
  word: string;
  reading: string;
  pitch: string;
  pos: string[];
  meaning_zh: string;
  meanings_en: string[];
  example?: { ja: string; furigana?: string; en?: string };
}

export interface WorkspaceUnitFile {
  unit_id: string;
  level: string;
  order: number;
  theme: string;
  title: string;
  lesson_guide?: string;
  counts: { vocab: number; grammar: number; kanji: number };
  grammar: WorkspaceGrammarItem[];
  vocab: WorkspaceVocabItem[];
  kanji: { id: string; character: string; onyomi: string[]; kunyomi: string[]; meanings: string[]; words: string[] }[];
}

export function resolveCurriculumWorkspaceRoot(): string | null {
  const candidates = [
    process.env.JP_CURRICULUM_ROOT,
    path.resolve(process.cwd(), '..'),
    process.cwd(),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'curriculum', 'index.json'))) {
      return dir;
    }
  }
  return null;
}

function resolvePythonExecutable(workspaceRoot: string): string {
  const candidates = [
    path.join(workspaceRoot, 'runtime', 'python', 'python.exe'),
    path.join(workspaceRoot, 'OpenMAIC', 'data', 'japanese-speech', 'venv', 'Scripts', 'python.exe'),
    path.join(workspaceRoot, 'OpenMAIC', 'data', 'japanese-speech', 'venv', 'bin', 'python'),
    path.join(process.cwd(), 'data', 'japanese-speech', 'venv', 'Scripts', 'python.exe'),
    path.join(process.cwd(), 'runtime', 'python', 'python.exe'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export async function runSrsScript<T>(workspaceRoot: string, args: string[]): Promise<T | null> {
  const script = path.join(workspaceRoot, 'tools', 'srs.py');
  if (!existsSync(script)) return null;
  const python = resolvePythonExecutable(workspaceRoot);
  try {
    const { stdout } = await execFileAsync(python, [script, '--root', workspaceRoot, ...args], {
      timeout: 15_000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return JSON.parse(stdout) as T;
  } catch {
    return null;
  }
}

export async function loadWorkspaceCatalog() {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    return { available: false as const };
  }
  const indexRaw = JSON.parse(
    await readFile(path.join(root, 'curriculum', 'index.json'), 'utf-8'),
  ) as {
    summary: Record<string, { units: number; vocab: number; grammar: number; kanji: number }>;
    total_units: number;
    units: WorkspaceUnitSummary[];
  };

  const today = new Date().toISOString().slice(0, 10);
  const progress = await runSrsScript<{
    current_unit: string;
    lessons_completed: number;
    total_tracked_items: number;
    active_weak_count: number;
    levels: Record<string, { started_units: number; units: number; seen: number; core_total: number; mastered: number; mastery_pct: number; weak: number }>;
  }>(root, ['progress']);

  const currentUnit = progress?.current_unit || 'N4-01';
  const due = await runSrsScript<{
    today: string;
    current_unit: string;
    current_theme: string;
    total_overdue_in_ledger: number;
    deferred_count: number;
    selected: { grammar: Record<string, unknown>[]; vocab: Record<string, unknown>[]; kanji: Record<string, unknown>[] };
    counts: { grammar: number; vocab: number; kanji: number; weak_included: number };
  }>(root, ['due', '--today', today, '--unit', currentUnit, '--max-vocab', '6', '--max-grammar', '2', '--json']);

  const weak = await runSrsScript<{
    count: number;
    weak_items: Record<string, unknown>[];
  }>(root, ['weak']);

  return {
    available: true as const,
    root,
    today,
    currentUnit,
    summary: indexRaw.summary,
    totalUnits: indexRaw.total_units,
    units: indexRaw.units,
    progress,
    due: due ? mapDueHints(due.selected) : [],
    dueMeta: due
      ? {
          totalOverdue: due.total_overdue_in_ledger,
          deferred: due.deferred_count,
          weakIncluded: due.counts.weak_included,
        }
      : { totalOverdue: 0, deferred: 0, weakIncluded: 0 },
    weakCount: weak?.count ?? 0,
    weakPreview: (weak?.weak_items ?? []).slice(0, 8).map((w) => ({
      id: String(w.id ?? ''),
      unit: String(w.unit ?? ''),
      label: String(w.label ?? ''),
      reading: String(w.reading ?? ''),
      note: String(w.note ?? ''),
      confusedWith: String(w.confused_with ?? ''),
      lastMistake: String(w.last_mistake ?? ''),
    })),
  };
}

function mapDueHints(selected: {
  grammar: Record<string, unknown>[];
  vocab: Record<string, unknown>[];
  kanji: Record<string, unknown>[];
}): DueReviewHint[] {
  const all = [...selected.grammar, ...selected.vocab, ...selected.kanji];
  return all.slice(0, 10).map((item) => ({
    id: String(item.id ?? ''),
    kind: (item.kind === 'grammar' || item.kind === 'kanji' ? item.kind : 'vocab') as
      | 'vocab'
      | 'grammar'
      | 'kanji',
    unit: String(item.unit ?? ''),
    label: String(item.label ?? ''),
    reading: String(item.reading ?? ''),
    meaningZh: String(item.meaning_zh ?? ''),
    weak: Boolean(item.weak),
    overdueDays: Number(item.overdue_days ?? 0),
    note: String(item.note ?? ''),
  }));
}

const VALID_UNIT_ID = /^N[1-5]-\d{2}$/;

function cleanVocabMeaningZh(raw: string | undefined, fallbackEn?: string): string {
  const cleaned = (raw || '')
    .replace(/【[^】]{1,12}】/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned) {
    // Keep the first 1-2 core meanings so beginners are not overwhelmed by rare dictionary senses.
    const senses = cleaned.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
    return senses.slice(0, 2).join('；');
  }
  return (fallbackEn || '').trim();
}

/**
 * Build an instant, high-quality interactive Lesson directly from a sharded JLPT unit JSON
 * (+ optional handcrafted N5-01 / N4-01 guide) so learners can start in 1 click without waiting
 * or even offline, while still supporting full live AI dialogue & SRS gating.
 */
export function buildInstantUnitLesson(
  unit: WorkspaceUnitFile,
  dueReviews: DueReviewHint[] = [],
): Lesson {
  const passThreshold = unit.level === 'N5' ? 75 : 80;

  // Handcrafted flagship N4-01 interactive lesson aligned 1:1 with curriculum/N4/lesson-01-explaining-and-asking-help.md
  if (unit.unit_id === 'N4-01') {
    return {
      title: 'N4 第 1 课：说明情况与礼貌求助（～んです／～たらいいですか）',
      level: 'N4',
      unitId: 'N4-01',
      durationMinutes: 40,
      passThreshold: 80,
      goals: [
        '用「普通形＋んです / なんです」自然交代背景或原因（不混接 ます/です）',
        '用「～んですが、どうしたらいいですか / ～ていただけませんか」礼貌征求建议或求助',
        '完成 6 句车站求助跟读（过关线 80%，重点留足促音っ与拨音ん）与 4 轮案内所实战',
      ],
      guardrails: [
        '紧扣本课 4 个核心句型，不提前展开全套敬语体系或可能形变形',
        '每轮最多纠正 1–2 处核心错误；允许替换成药妆店/医院等真实生活求助场景',
        '接受等价自然表达（如 ～ばいいですか / ～てもらえますか），卡壳可随时中文求助',
      ],
      dueReviews,
      sections: [
        {
          kind: 'intro',
          title: '核心词汇精讲（先认准 4 个高频词）',
          durationMinutes: 6,
          goal: '先逐个听准、读顺本课 4 个核心词，用最简短语开口，再进入语法',
          gateMode: 'open',
          teacher: {
            ja: 'まず今日の大切な言葉を四つ、一つずつ声に出して覚えましょう。',
            zh: '在学句型之前，我们先一个一个认识本课最常用的 4 个词：初めて、切符、動く、道に迷う。先把词读顺、搭配用熟，后面造句就非常轻松。',
          },
          examples: [
            {
              speaker: '核心词',
              ja: '初めて',
              kana: 'はじめて',
              zh: '第一次（搭配：東京は初めて · 第一次来东京）',
              itemId: 'gr-n4-235',
            },
            {
              speaker: '核心词',
              ja: '切符',
              kana: 'きっぷ',
              zh: '车票、门票（搭配：切符を買う · 买车票，注意促音 っ）',
              itemId: 'gr-n4-107',
            },
            {
              speaker: '核心词',
              ja: '動く',
              kana: 'うごく',
              zh: '动、运转（搭配：機械が動かない · 机器不动了）',
              itemId: 'e54d4fef93',
            },
            {
              speaker: '核心词',
              ja: '道に迷う',
              kana: 'みちに まよう',
              zh: '迷路（搭配：駅で道に迷った · 在车站迷路了）',
              itemId: 'gr-n4-241',
            },
          ],
          question: {
            ja: 'まず「初めて（はじめて）」から一緒に読んでみましょう。',
            zh: '我们先从第一个词「初めて（はじめて）」开始，你按住空格跟我读一遍，或者告诉我这四个词里哪几个你已经认识。',
          },
          check: null,
        },
        {
          kind: 'explain',
          title: '核心铁律：普通形接「んです」与三步公式',
          durationMinutes: 9,
          goal: '掌握动词简体 + んです、名词/な形容词 + なんです，消灭 ます+んです 与漏 な',
          gateMode: 'dialogue',
          teacher: {
            ja: '「んです」の前は普通形を使います。名詞とな形容詞は「なんです」になります。',
            zh: '记住两条铁律：第一，「んです」前面必须接普通形（简体），绝不能说「動きませんんです」或「買いたいですんですが」；第二，名词和な形容词后面一定要加「な」，比如「初めてなんです」「故障なんです」。套进三步公式：「すみませんが」（开场），接「～んですが」（交代背景），最后用「どうしたらいいですか」或「～ていただけませんか」（礼貌求助）。',
          },
          examples: [
            {
              ja: '機械が動かないんです。',
              kana: 'きかいが うごかないんです。',
              zh: '这台机器没反应（用不了）。',
              speaker: '',
              itemId: 'e54d4fef93',
            },
            {
              ja: '切符を買いたいんですが、どうしたらいいですか。',
              kana: 'きっぷを かいたいんですが、どうしたら いいですか。',
              zh: '我想买车票，该怎么操作才好呢？',
              speaker: '',
              itemId: 'gr-n4-107',
            },
            {
              ja: 'すみませんが、ちょっと見ていただけませんか。',
              kana: 'すみませんが、ちょっと みて いただけませんか。',
              zh: '不好意思，能麻烦您帮我看一下吗？',
              speaker: '',
              itemId: 'gr-n4-241',
            },
          ],
          question: {
            ja: '「東京は初めてです」と「機械が動きません」を「～んです」の形に変えてみてください。',
            zh: '来考考你：把「東京は初めてです」和「機械が動きません」分别改成「～んです」的形式，在右侧发给我！',
          },
          check: null,
        },
        {
          kind: 'model',
          title: '示范对话：东京车站案内所求助',
          durationMinutes: 8,
          goal: '理解完整 4 轮车站求助对话，并能代入自己想去的地点改写一句',
          gateMode: 'dialogue',
          teacher: {
            ja: '駅員さんとの会話を聞きましょう。「～んですが」で事情を伝えてからお願いするのがポイントです。',
            zh: '听一遍东京车站案内所的完整示范对话。注意留学生先铺垫“第一次来东京 + 想买票但机器不动”，最后才用「ちょっと見ていただけませんか」请站员帮忙，整段听起来非常客气自然。',
          },
          examples: [
            {
              speaker: '留学生',
              ja: 'すみません、ちょっと聞きたいんですが。',
              kana: 'すみません、ちょっと ききたいんですが。',
              zh: '不好意思，我想稍微打听一下。',
            },
            {
              speaker: '駅員',
              ja: 'はい、どうなさいましたか。',
              kana: 'はい、どう なさいましたか。',
              zh: '您好，请问有什么可以帮您？',
            },
            {
              speaker: '留学生',
              ja: '東京は初めてなんです。切符を買いたいんですが、機械が動かないんです。ちょっと見ていただけませんか。',
              kana: 'とうきょうは はじめてなんです。きっぷを かいたいんですが、きかいが うごかないんです。ちょっと みて いただけませんか。',
              zh: '我是第一次来东京。我想买车票，但这台机器没反应。能麻烦您帮我看一下吗？',
            },
            {
              speaker: '駅員',
              ja: 'かしこまりました。すぐ参りますね。',
              kana: 'かしこまりました。すぐ まいりますね。',
              zh: '好的，我马上过去看一下。',
            },
          ],
          question: {
            ja: 'もし駅員に「道に迷った」と伝えるなら、どう言いますか。',
            zh: '现在换你当对话里的留学生：假设你迷路了、想问车站在哪边，试着用「～んですが」说给我听！',
          },
          check: null,
        },
        {
          kind: 'practice',
          title: '阶梯跟读闯关与随堂检验（放行核心）',
          durationMinutes: 11,
          goal: '通过核心接续检验，并跟读打磨促音っ（きっぷ/まよった/ちょっと）与拨音ん',
          gateMode: 'quiz',
          teacher: {
            ja: '声に出して練習しましょう。促音「っ」と撥音「ん」を一拍しっかり残すのがコツです。',
            zh: '先听示范再逐句点击「跟读」测一下音素匹配度（N4 过关线 80%），重点留足「きっぷ」「まよった」「ちょっと」里的促音停顿和「んです」里的拨音。然后在右侧和老师确认 1 轮或直接完成下方随堂检验！',
          },
          examples: [
            {
              speaker: '',
              ja: '切符を買いたいんですが、どうしたらいいですか。',
              kana: 'きっぷを かいたいんですが、どうしたら いいですか。',
              zh: '我想买车票，该怎么操作才好呢？',
            },
            {
              speaker: '',
              ja: '機械が動かないんです。',
              kana: 'きかいが うごかないんです。',
              zh: '这台机器没反应（用不了）。',
            },
            {
              speaker: '',
              ja: '道に迷ったんですが、駅はどちらですか。',
              kana: 'みちに まよったんですが、えきは どちらですか。',
              zh: '我迷路了，请问车站在哪边？',
            },
            {
              speaker: '',
              ja: 'すみませんが、ちょっと見ていただけませんか。',
              kana: 'すみませんが、ちょっと みて いただけませんか。',
              zh: '不好意思，能麻烦您帮我看一下吗？',
            },
          ],
          question: {
            ja: '「東京は初めて（　）ですが、新宿までどう行ったらいいですか。」括弧に何を入れますか。',
            zh: '「我是第一次来东京，去新宿该怎么走才好呢？」括号里应该填什么？先跟老师说说理由，再在下方选出答案。',
          },
          check: {
            choices: ['なん', 'ん', 'ですん', 'のん'],
            correct: 0,
            feedback: {
              ja: '「初めて」は名詞扱いなので、「なんです」にします。',
              zh: '「初めて」在这里按名词/な形容词处理，接「んです」必须加「な」变成「初めてなんですが」。如果接动词简体（如 迷った、動かない）则直接加「ん」。',
            },
          },
        },
        {
          kind: 'review',
          title: '车站案内所实战角色扮演与放行判定',
          durationMinutes: 8,
          goal: '脱离模板完成 2–4 轮真实求助对话，达成 3 维度及格判定并归档至艾宾浩斯账本',
          gateMode: 'dialogue',
          teacher: {
            ja: 'いらっしゃいませ！東京駅の案内所です。何かお困りですか。自由な場面で話しかけてください。',
            zh: '进入最终实战啦！现在我是东京车站案内所的工作人员（如果你想换成餐厅/药妆店也欢迎直接说）。请用今天的三步公式向我求助，聊完 2–4 轮就可以点击「完成本课」查看及格放行报告并同步进艾宾浩斯复习账本！',
          },
          examples: [
            {
              speaker: '万能模板',
              ja: 'すみませんが、［状況］んですが、［お願い・質問］。',
              kana: 'すみませんが、［じょうきょう］んですが、［おねがい・しつもん］。',
              zh: '不好意思，［交代背景］，［征求建议 / 礼貌请求］。',
            },
          ],
          question: {
            ja: 'いらっしゃいませ。どうなさいましたか。',
            zh: '您好，请问遇到什么麻烦了吗？（请直接用日语开启求助对话，卡住随时用中文问我）',
          },
          check: null,
        },
      ],
    };
  }

  // Handcrafted flagship N5-01 interactive lesson aligned 1:1 with curriculum/N5/lesson-01-self-introduction.md
  if (unit.unit_id === 'N5-01') {
    return {
      title: 'N5 第 1 课：初次见面与自我介绍（はじめまして）',
      level: 'N5',
      unitId: 'N5-01',
      durationMinutes: 35,
      passThreshold: 75,
      goals: [
        '用「～は～です / ～じゃありません / ～の～」完成 3–4 句连贯自我介绍',
        '避开中文母语者常见坑：助词「は」读 wa、不给自己加「さん」、不用「ないです」否定名词',
        '完成 6 句自我介绍跟读（过关线 75%）并与日本同学「田中」完成 3 轮互动',
      ],
      guardrails: [
        '仅限基础名词判断句、否定、疑问与「の」，不提前讲动词活用与敬语',
        '允许用学生真实姓名、城市和职业替换例句，每轮最多纠 1–2 处核心错误',
      ],
      dueReviews,
      sections: [
        {
          kind: 'intro',
          title: '新生欢迎会的第一次打招呼',
          durationMinutes: 4,
          goal: '熟悉自我介绍 4 步结构，并告诉老师你想用的称呼',
          gateMode: 'dialogue',
          teacher: {
            ja: 'はじめまして！今日は日本語学校の歓迎会で自己紹介を練習しましょう。',
            zh: '欢迎来到 N5 第一课！今天只要 35 分钟，你就能用自然的日语完成「打招呼 → 姓名 → 来自哪里 → 身份 → 请多关照」一整套自我介绍。先听两句最常用的开场吧。',
          },
          examples: [
            { ja: 'はじめまして。', kana: 'はじめまして。', zh: '初次见面。', speaker: 'リン' },
            { ja: 'わたしはリンです。', kana: 'わたしは りんです。', zh: '我叫林。', speaker: 'リン' },
          ],
          question: {
            ja: 'お名前は何ですか。あなたの名前で「わたしは〜です」と言ってみましょう。',
            zh: '你希望在自我介绍里用什么名字？试着套用「わたしは〇〇です」发给老师！',
          },
          check: null,
        },
        {
          kind: 'explain',
          title: '核心句型与 4 个中文母语者避坑点',
          durationMinutes: 8,
          goal: '分清肯定「です」与否定「じゃありません」，牢记不给自己加「さん」',
          gateMode: 'dialogue',
          teacher: {
            ja: '「AはBです」で紹介します。否定は「じゃありません」、つなぐときは「の」を使います。',
            zh: '四个必须记住的避坑点：① 主题助词「は」要读作 wa；② 名词否定用「じゃありません」，不要直译成「会社員ないです」；③ 两个名词相连加「の」（如 日本語学校の学生）；④ 绝不能给自己加「さん」，也尽量别直呼陌生人「あなた」。',
          },
          examples: [
            { ja: '日本語学校の学生です。', kana: 'にほんごがっこうの がくせいです。', zh: '我是日语学校的学生。', speaker: '' },
            { ja: '会社員じゃありません。', kana: 'かいしゃいんじゃ ありません。', zh: '我不是公司职员。', speaker: '' },
          ],
          question: {
            ja: '「あなたは会社員ですか。」と聞かれて違うとき、どう答えますか。',
            zh: '如果对方问你「你是公司职员吗？」，你想回答“不是，我是学生”，用日语怎么说？',
          },
          check: null,
        },
        {
          kind: 'model',
          title: '示范对话：佐藤老师与新生林同学',
          durationMinutes: 7,
          goal: '听懂并能模仿 4 轮完整自我介绍对话',
          gateMode: 'dialogue',
          teacher: {
            ja: '佐藤先生とリンさんの会話を聞きましょう。自然な流れに注目してください。',
            zh: '听一遍新生欢迎会的完整 4 轮对话。注意第二句以后不用每句都重复「わたしは」，听起来会地道很多。',
          },
          examples: [
            { speaker: '佐藤先生', ja: 'はじめまして。わたしは佐藤です。日本語学校の先生です。', kana: 'はじめまして。わたしは さとうです。にほんごがっこうの せんせいです。', zh: '初次见面。我是佐藤，是日语学校的老师。' },
            { speaker: 'リン', ja: 'はじめまして。わたしはリンです。中国から来ました。', kana: 'はじめまして。わたしは りんです。ちゅうごくから きました。', zh: '初次见面。我叫林，来自中国。' },
            { speaker: '佐藤先生', ja: 'リンさんは会社員ですか。', kana: 'りんさんは かいしゃいんですか。', zh: '林同学是公司职员吗？' },
            { speaker: 'リン', ja: 'いいえ、会社員じゃありません。学生です。どうぞよろしくお願いします。', kana: 'いいえ、かいしゃいんじゃ ありません。がくせいです。どうぞ よろしく おねがいします。', zh: '不，我不是公司职员。我是学生。今后请多多关照。' },
          ],
          question: {
            ja: 'どちらから来ましたか。あなたの出身を教えてください。',
            zh: '换你来回答：你来自哪里？试着用「〇〇から来ました」回复老师！',
          },
          check: null,
        },
        {
          kind: 'practice',
          title: '6 句开口跟读与助词检验',
          durationMinutes: 10,
          goal: '完成核心句跟读（过关线 75%，重点练清浊音、ん、っ）并通过礼貌挑错题',
          gateMode: 'quiz',
          teacher: {
            ja: 'はっきり声に出して読みましょう。「にほんごがっこう」の「ん」と「っ」に気をつけてください。',
            zh: '先听示范再点击「跟读」测试音素匹配度（N5 过关线 75%），特别留意「にほんごがっこう」里的拨音「ん」和促音「っ」。再完成下方随堂挑错题！',
          },
          examples: [
            { speaker: '', ja: '中国から来ました。', kana: 'ちゅうごくから きました。', zh: '我来自中国。' },
            { speaker: '', ja: '日本語学校の学生です。', kana: 'にほんごがっこうの がくせいです。', zh: '我是日语学校的学生。' },
            { speaker: '', ja: '会社員じゃありません。', kana: 'かいしゃいんじゃ ありません。', zh: '我不是公司职员。' },
            { speaker: '', ja: 'どうぞよろしくお願いします。', kana: 'どうぞ よろしく おねがいします。', zh: '今后请多多关照。' },
          ],
          question: {
            ja: '自己紹介として正しくない文はどれですか。',
            zh: '下面哪一句自我介绍有礼貌或语法错误？',
          },
          check: {
            choices: [
              'はじめまして、わたしはリンです。',
              'はじめまして、わたしはリンさんです。',
              '会社員じゃありません。学生です。',
            ],
            correct: 1,
            feedback: {
              ja: '自分の名前に「さん」はつけません。「わたしはリンです」が自然です。',
              zh: '日语里绝不能给自己加「さん」，「さん」只能用来尊称别人。自我介绍直接说「わたしはリンです」。',
            },
          },
        },
        {
          kind: 'review',
          title: '角色扮演：和日本同学田中聊一聊',
          durationMinutes: 6,
          goal: '完成 3 轮真实自我介绍互动，解锁课后练习与 SRS 归档',
          gateMode: 'dialogue',
          teacher: {
            ja: 'はじめまして！クラスメートの田中です。あなたのことを教えてください。',
            zh: '最后实战环节！我现在扮演你的日本同班同学「田中」，请用你自己的真实信息和我打招呼、聊 3 轮，完成后点击「完成本课」查看及格放行报告！',
          },
          examples: [
            { speaker: '田中', ja: 'はじめまして！田中です。お名前は何ですか。', kana: 'はじめまして！たなかです。おなまえは なんですか。', zh: '初次见面！我是田中，请问你叫什么名字？' },
          ],
          question: {
            ja: 'はじめまして、田中です。お名前は？どちらから来ましたか。',
            zh: '初次见面，我是田中！请问怎么称呼、你来自哪里呢？',
          },
          check: null,
        },
      ],
    };
  }

  // Generic deterministic builder for ANY of the 260 JLPT N5-N1 units!
  // Never dump scraped corpus sentences (which often contain N3-N1 words/idioms) into vocab intro;
  // instead present clean target words first so the live AI teacher teaches each word with i+1 collocations.
  const grammars = unit.grammar.slice(0, 4);
  const vocabs = unit.vocab.slice(0, 6);
  const g0 = grammars[0];
  const g1 = grammars[1] || g0;

  const introExamples = vocabs.slice(0, 4).map((v) => ({
    speaker: '核心词',
    ja: (v.word || v.reading).slice(0, 80),
    kana: (v.reading || v.word).slice(0, 120),
    zh: cleanVocabMeaningZh(v.meaning_zh, v.meanings_en[0]).slice(0, 140),
    itemId: v.id,
  }));

  const explainExamples = grammars.slice(0, 3).map((g) => ({
    speaker: g.title.slice(0, 30),
    ja: (g.example_jp || `${g.title}の例文です。`).slice(0, 240),
    kana: (g.structure || g.title).slice(0, 300),
    zh: `${g.meaning_zh}${g.example_zh ? `｜${g.example_zh}` : ''}`.slice(0, 400),
    itemId: g.id,
  }));

  const modelExamples = [
    {
      speaker: 'A',
      ja: (g0?.example_jp || `${introExamples[0]?.ja || 'こんにちは'}。`).slice(0, 240),
      kana: (g0?.structure || g0?.title || introExamples[0]?.kana || 'こんにちは。').slice(0, 300),
      zh: (g0?.example_zh || g0?.meaning_zh || introExamples[0]?.zh || '核心示范句 1').slice(0, 400),
    },
    {
      speaker: 'B',
      ja: (g1?.example_jp || `${introExamples[1]?.ja || '分かりました'}。`).slice(0, 240),
      kana: (g1?.structure || g1?.title || introExamples[1]?.kana || 'わかりました。').slice(0, 300),
      zh: (g1?.example_zh || g1?.meaning_zh || introExamples[1]?.zh || '核心示范句 2').slice(0, 400),
    },
  ];

  const practiceExamples = (explainExamples.length > 0 ? explainExamples : introExamples).slice(0, 4);
  const distractors = grammars
    .slice(1, 3)
    .map((g) => `${g.title}（${g.meaning_zh}）`.slice(0, 120));
  const choices = [
    `${g0 ? `${g0.title}（${g0.meaning_zh}）` : '本单元核心表达'}`.slice(0, 140),
    distractors[0] || '仅用于书面正式敬语，不可用于日常说明',
    distractors[1] || '只能接在动词ます形后面使用',
  ];

  const reviewNote = dueReviews.length
    ? `本课同步夹带 ${dueReviews.length} 项艾宾浩斯到期复习：${dueReviews.map((d) => d.label).join('、')}。`
    : '本课完成后可直接归档到艾宾浩斯账本，系统将自动安排后续复习日期。';

  return {
    title: `${unit.unit_id} ${unit.title}`,
    level: unit.level,
    unitId: unit.unit_id,
    durationMinutes: unit.level === 'N5' ? 35 : 40,
    passThreshold,
    goals: [
      `掌握主题「${unit.theme}」核心语法：${grammars.map((g) => g.title).join('、') || unit.theme}`.slice(0, 200),
      `熟悉并开口运用本单元高频词（${vocabs.slice(0, 4).map((v) => v.word || v.reading).join('、')} 等）`.slice(0, 200),
      `完成跟读音素过关（>= ${passThreshold}%）与师生互动核验后放行练习`,
    ],
    guardrails: [
      `紧扣 ${unit.level}「${unit.theme}」范围，不发散到无关高阶语法`,
      '每轮最多纠正 1–2 处核心错误；卡壳时可直接用中文向老师求助',
    ],
    dueReviews,
    sections: [
      {
        kind: 'intro',
        title: `核心词汇精讲：${unit.theme}`,
        durationMinutes: 7,
        goal: '逐个听准、读顺本单元 4 个核心词并学会用最简搭配开口',
        gateMode: 'open',
        teacher: {
          ja: `まず${unit.level}の大切な言葉を一つずつ一緒に覚えましょう。`,
          zh: `我们先不急着看长句，先把今天最核心的 ${introExamples.length} 个词一个个读顺、弄懂意思。${reviewNote}`,
        },
        examples: introExamples,
        question: {
          ja: `まず「${introExamples[0]?.ja || unit.theme}」から一緒に読んでみましょう。`,
          zh: `先看第一个词「${introExamples[0]?.ja || unit.theme}」（${introExamples[0]?.zh || ''}），按住空格跟我读一遍，或者说说你对这个词有没有印象。`,
        },
        check: null,
      },
      {
        kind: 'explain',
        title: `核心语法拆解：${grammars.slice(0, 2).map((g) => g.title).join(' / ') || unit.theme}`.slice(0, 110),
        durationMinutes: 10,
        goal: '理解本单元核心接续规则与中文母语者常见误区',
        gateMode: 'dialogue',
        teacher: {
          ja: `${g0?.title || unit.theme}の使い方を整理しましょう。接続とニュアンスに注目してください。`.slice(0, 240),
          zh: (
            g0
              ? `重点拆解「${g0.title}」（接续：${g0.structure}，意为：${g0.meaning_zh}）。${g0.explanation_zh} ${g0.common_mistake_zh ? `避坑提醒：${g0.common_mistake_zh}` : ''}`
              : `本环节围绕「${unit.theme}」拆解接续与语境用法。`
          ).slice(0, 580),
        },
        examples: explainExamples.length ? explainExamples : introExamples,
        question: {
          ja: `「${g0?.title || unit.theme}」を使って、短い文を一つ作ってみませんか。`.slice(0, 240),
          zh: `试着用「${g0?.title || unit.theme}」造一个短句发给老师，或者直接追问你觉得容易混淆的地方！`.slice(0, 560),
        },
        check: null,
      },
      {
        kind: 'model',
        title: `对比示范：${unit.theme}实战例句`,
        durationMinutes: 8,
        goal: '对比核心例句的语境差异并能仿说一句',
        gateMode: 'dialogue',
        teacher: {
          ja: '実際の会話でどう使うか、二つの例を聞き比べてみましょう。',
          zh: `把本单元的相近表达放在一起对比，最容易建立语感。${g0?.memory_tip_zh ? `记忆诀窍：${g0.memory_tip_zh}` : '请留意每句的接续变化与礼貌程度。'}`.slice(0, 560),
        },
        examples: modelExamples,
        question: {
          ja: '二つの文の違いが分かりましたか。自分の場面に言い換えてみましょう。',
          zh: '看懂示范句的用法了吗？试着把其中一个词换成你自己的日常场景说一遍！',
        },
        check: null,
      },
      {
        kind: 'practice',
        title: '跟读过关与随堂理解检验',
        durationMinutes: 10,
        goal: `完成核心句跟读（过关线 ${passThreshold}%）并通过随堂概念题`,
        gateMode: 'quiz',
        teacher: {
          ja: '声に出して発音を確認してから、下の問題に答えてください。',
          zh: `点击下方「跟读」测试本机音素匹配度（过关线 ${passThreshold}%），再完成随堂检验题。若想先问清楚再选，随时在右侧向老师提问！`,
        },
        examples: practiceExamples,
        question: {
          ja: `「${g0?.example_jp || modelExamples[0].ja}」で使われている表現の意味に最も近いものはどれですか。`.slice(0, 240),
          zh: `结合例句「${g0?.example_jp || modelExamples[0].ja}」，下面哪一项准确说明了核心表达的意思？`.slice(0, 560),
        },
        check: {
          choices,
          correct: 0,
          feedback: {
            ja: `正解は「${g0?.title || unit.theme}」です。${g0?.example_jp || ''}`.slice(0, 240),
            zh: (
              g0
                ? `正确！「${g0.title}」表示“${g0.meaning_zh}”。${g0.usage_note_zh || g0.explanation_zh}`
                : '回答正确！请结合例句再朗读一遍加深记忆。'
            ).slice(0, 560),
          },
        },
      },
      {
        kind: 'review',
        title: '情景收尾与艾宾浩斯归档放行',
        durationMinutes: 7,
        goal: '脱离提示完成 2 轮自由输出，确认放行并写入艾宾浩斯账本',
        gateMode: 'dialogue',
        teacher: {
          ja: 'お疲れさまでした！最後に今日の表現を使って、自由に二往復話してみましょう。',
          zh: `最后一步综合实战！请尽量用上今天学的「${grammars.slice(0, 2).map((g) => g.title).join(' / ') || unit.theme}」在右侧和老师聊 2 轮，完成后点「完成本课」即可查看 3 维度及格放行报告并同步进艾宾浩斯账本。`.slice(0, 560),
        },
        examples: modelExamples.slice(0, 1),
        question: {
          ja: '今日覚えた表現で、先生に一言伝えてみてください。',
          zh: '用今天刚学到的表达，对老师说一句你自己的真实想法吧！',
        },
        check: null,
      },
    ],
  };
}

export async function loadWorkspaceUnit(unitId: string) {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) return null;
  if (!VALID_UNIT_ID.test(unitId)) return null;

  const level = unitId.split('-')[0];
  const unitPath = path.join(root, 'curriculum', level, `${unitId}.json`);
  if (!existsSync(unitPath)) return null;

  const unit = JSON.parse(await readFile(unitPath, 'utf-8')) as WorkspaceUnitFile;
  let guideMarkdown = '';
  if (unit.lesson_guide) {
    const guidePath = path.join(root, unit.lesson_guide);
    if (existsSync(guidePath)) {
      guideMarkdown = await readFile(guidePath, 'utf-8');
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const due = await runSrsScript<{
    selected: { grammar: Record<string, unknown>[]; vocab: Record<string, unknown>[]; kanji: Record<string, unknown>[] };
  }>(root, ['due', '--today', today, '--unit', unitId, '--max-vocab', '6', '--max-grammar', '2', '--json']);

  const dueHints = due ? mapDueHints(due.selected) : [];
  const instantLesson = buildInstantUnitLesson(unit, dueHints);

  // Build compact outline markdown for LLM `turn` & optional `lesson` re-generation
  const outlineText =
    guideMarkdown ||
    [
      `# ${unit.unit_id} ${unit.title}`,
      `级别：${unit.level}｜主题：${unit.theme}`,
      `教学约束：严格遵守 ${unit.level} 词汇范围（i+1），例句除目标新词外只用 ${unit.level} 及以下最基础日常词，先逐个精讲 3–4 个核心词与 2–3 词极简搭配，再进语法与对话。`,
      '',
      '## 核心语法',
      ...unit.grammar.map(
        (g) =>
          `- **${g.title}**（${g.structure}）：${g.meaning_zh}。例：${g.example_jp}（${g.example_zh}）${g.common_mistake_zh ? `｜易错：${g.common_mistake_zh}` : ''}`,
      ),
      '',
      '## 本单元核心词汇（精选，不含超纲例句）',
      ...unit.vocab
        .slice(0, 12)
        .map(
          (v) =>
            `- ${v.word}${v.reading && v.reading !== v.word ? `（${v.reading}）` : ''}：${cleanVocabMeaningZh(v.meaning_zh, v.meanings_en[0])}`,
        ),
    ].join('\n');

  return {
    unit,
    dueReviews: dueHints,
    outlineText,
    instantLesson,
  };
}

export async function archiveLessonToWorkspace(input: {
  unitId?: string;
  lessonTitle: string;
  decision: string;
  weakPoints: string[];
  signals: SrsSignal[];
  advanceUnit?: string;
  summaryLine?: string;
}) {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    return { ok: false as const, error: '当前运行目录未检测到工作区 curriculum/ 与 tools/srs.py。' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const itemsPayload = input.signals.map((s) => ({
    ...(s.id ? { id: s.id } : {}),
    label: s.term,
    reading: s.reading || '',
    meaning_zh: s.meaningZh || '',
    kind: s.kind || 'vocab',
    unit: input.unitId || '',
    rating: s.rating,
    note: s.note || '',
    confused_with: s.confusedWith || '',
    last_mistake: s.lastMistake || '',
  }));

  const args = ['record', '--today', today, '--complete-lesson', '--sync-docs', '--items-json', JSON.stringify(itemsPayload)];
  if (input.advanceUnit && VALID_UNIT_ID.test(input.advanceUnit)) {
    args.push('--set-current-unit', input.advanceUnit);
  }

  const srsResult = await runSrsScript<{
    ok: boolean;
    today: string;
    recorded: number;
    events: { id: string; event: string; next_review: string; weak: boolean }[];
  }>(root, args);

  if (!srsResult?.ok) {
    return { ok: false as const, error: '调用 tools/srs.py 写入艾宾浩斯账本失败。' };
  }

  // Append compact <=10-line log to state/lessons/YYYY-MM-DD.md
  const lessonsDir = path.join(root, 'state', 'lessons');
  await mkdir(lessonsDir, { recursive: true });
  const logFile = path.join(lessonsDir, `${today}.md`);
  const logEntry = [
    '',
    `## ${today} · ${input.unitId ? `${input.unitId} ` : ''}${input.lessonTitle}`,
    `- **放行判定**：\`${input.decision}\` · 入账复习条目 ${srsResult.recorded} 项`,
    `- **课堂摘要**：${input.summaryLine || '已完成互动与随堂检验'}`,
    `- **薄弱记录**：${input.weakPoints.length ? input.weakPoints.slice(0, 3).join('；') : '无显著薄弱点'}`,
    `- **新增薄弱/摘帽**：${
      srsResult.events
        .filter((e) => e.event === 'weak_added' || e.event === 'weak_cleared')
        .map((e) => `${e.id}(${e.event})`)
        .join('、') || '无状态变更'
    }`,
    '',
  ].join('\n');
  await appendFile(logFile, logEntry, 'utf-8');

  return {
    ok: true as const,
    today,
    recorded: srsResult.recorded,
    events: srsResult.events,
    logPath: `state/lessons/${today}.md`,
  };
}
