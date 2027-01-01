import { auditChoices, type ModelWriter, questionInstructions } from './grammar-review';
import { z } from 'zod';
import {
  reserveForPaper,
  groupQuestions,
  lectureMaterial,
  lectureSources,
  sampler,
  verbForms,
  type LecturePaper,
  type LecturePosition,
  type LectureQuestion,
} from './lecture-exercises';
import type { WorkspaceUnitFile, WorkspaceUnitSummary } from './workspace-bridge';

export const lecturePrompt = `你为中文母语者的大班日语课编写一套新习题。课库只规定进度和考点。请独立设计不同的生活场景、例句、易错干扰项和中文讲解。全班同卷，不与学生对话。
每个任务写一个原创、自然、可独立理解的完整日语句子 ja。题号 n 原样返回。必须恰好一次逐字使用 target，不得变形或断开。严格按 meaning 指定的词义或语法功能使用，遵守给出的接续 structure。其余日语只能用给出的 words、forms 和 particles 里的原样片段，不额外加入姓名、数字、活用或句型。每句最多 maxWords 个片段。直接写完整日文，不挖空，不标注音。不要照搬大纲。
why 用简体中文解释接续、语境和判断依据，点出一个常见误区。中文字段全部只写中文，不夹日语、拼音或序号。
按 type 出题。meaning 考句意，zh 是自然完整的中文翻译，wrong 是三个不同的中文误译，分别只改变一个重要信息。scenario 考应用，由你写一个中文问题 question，考查行为主体、说话意图、因果或下一步动作，zh 为正确答案，wrong 为三个合理但错误的中文答案。参照 JLPT 四选一，选项简短、长度相近，必须只有一个正确选项。
grammar 专考句型。ja 写含 target 的自然日文完整句，zh 写明确场景和说话目的，wrong 数组写三个可替换 target 的日语形式，中文释义不得充当语法选项。其余题的 wrong 仍用中文。${questionInstructions}
gap 考填空，由系统移去 target，zh 是整句翻译，请让语境能够唯一确定答案。example 是不计分的精讲例句，zh 是译文，情境不能与习题重复。无法在范围内组句就跳过，禁止生造词。
只返回 JSON 对象 {"items":[{"n":1,"ja":"完整日文","zh":"中文翻译","why":"中文讲解","wrong":["误译一","误译二","误译三"]}]}。`;

// The introductory N5 classes have no lower level to draw from.
const beginners = 'これ それ あれ この その あの ここ 私 は の だ です';
const basics = `人 友達 先生 学生 子供 今日 毎日 今 明日 朝 夜 昨日 来週 時間 雨 天気 家 駅 学校 店 会社 車 電車 バス 道 本 水 お金 仕事 休み 町 名前 手紙 部屋 公園 映画 服 何 誰 どこ いつ そこ いつも ちょっと もう まだ よく とても どう すぐ
ある ない いる 行く 帰る 来る 見る 買う 食べる 飲む する 読む 言う 会う 聞く 書く 使う 着く 乗る 話す 分かる 待つ 遊ぶ 降る 休む 高い 大きい 安い 小さい 新しい 遠い 近い 便利 静か 忙しい 勉強
あります ありません います 行きます 行きました 帰ります 来ました 見ます 買います 食べます 飲みます します しました 読みます 使います 分かりません ください 行って 買って 見て 教えて 待って 行った 買った 着いた した`;

const formsById: Record<string, string[]> = {
  // These outline labels describe a conjugation rather than its written form.
  'gr-n5-207': ['静かです'],
  'gr-n5-221': ['が一番'],
  'gr-n5-8': ['歩きます'],
  'gr-n5-15': ['見た'],
  'gr-n5-16': ['食べない'],
  'gr-n5-17': ['読む'],
  'gr-n5-197': ['甘い'],
  'gr-n4-242': ['使えます'],
  'gr-n4-244': ['入るな'],
  'gr-n4-309': ['早く'],
  'gr-n4-243': ['逃げろ'],
  'gr-n4-247': ['呼ばれました'],
  'gr-n4-248': ['食べさせました'],
  'gr-n4-249': ['練習させられました'],
  'gr-n4-245': ['あれば'],
  'gr-n4-246': ['休もう'],
  'gr-n3-1286': ['三冊は'],
  'gr-n2-1420': ['より'],
  'gr-n4-235': ['んです', 'なんです', 'んですが'],
  'gr-n4-107': ['たら', 'したら'],
  'gr-n4-241': ['ていただけませんか', 'てくれませんか'],
  'gr-n4-315': ['させてください', 'させていただけますか'],
  'gr-n0-1': ['すみません'],
  'gr-n0-2': ['をおねがいします'],
  'gr-n0-3': ['をください'],
  'gr-n0-4': ['もういちど'],
  'gr-n0-5': ['です'],
  'gr-n0-6': ['じゃありません'],
  'gr-n0-7': ['ですか'],
  'gr-n0-8': ['これ', 'それ', 'あれ'],
  'gr-n0-9': ['くないです'],
  'gr-n0-10': ['しずかな', 'きれいな'],
  'gr-n0-11': ['この', 'その', 'あの'],
  'gr-n0-12': ['とても', 'あまり'],
  'gr-n0-13': ['があります'],
  'gr-n0-14': ['がいます'],
  'gr-n0-15': ['にあります', 'にいます'],
  'gr-n0-16': ['のうえ', 'のした', 'のなか'],
  'gr-n0-17': ['をたべます', 'をのみます'],
  'gr-n0-18': ['へいきます', 'にきます'],
  'gr-n0-19': ['でべんきょうします'],
  'gr-n0-20': ['でいきます'],
  'gr-n0-21': ['ます', 'ません'],
  'gr-n0-22': ['ました', 'ませんでした'],
  'gr-n0-23': ['に'],
  'gr-n0-24': ['ませんか', 'ましょう'],
  'gr-n0-25': ['たいです'],
  'gr-n0-26': ['のむ', 'たべる'],
  'gr-n0-27': ['ことができます'],
  'gr-n0-28': ['ことです'],
  'gr-n0-29': ['かわない', 'こない'],
  'gr-n0-30': ['ないでください'],
  'gr-n0-31': ['なくてもいいです'],
  'gr-n0-32': ['ない'],
  'gr-n0-33': ['って', 'んで'],
  'gr-n0-34': ['てください'],
  'gr-n0-35': ['ています'],
  'gr-n0-36': ['て'],
  'gr-n0-37': ['った', 'んだ'],
  'gr-n0-38': ['たことがあります'],
  'gr-n0-39': ['あとで'],
  'gr-n0-40': ['ほうがいいです'],
};

function patternParts(id: string, title: string) {
  if (formsById[id]) return formsById[id];
  return title
    .replace(/（[^）]*）/gu, '')
    .split(/[・／/]/u)
    .map(
      (s) =>
        s
          .trim()
          .split(/[〜～~]/u)
          .filter(Boolean)
          .at(-1)
          ?.trim() ?? '',
    )
    .filter((s) => /^[ぁ-ゖァ-ヶー\p{Script=Han}]+$/u.test(s) && !s.endsWith('形'));
}

type Target = { itemId: string; target: string; meaning: string };
type Task = Target &
  LecturePosition & {
    n: number;
    type: 'grammar' | 'gap' | 'meaning' | 'scenario' | 'example';
  };

function objectives(unit: WorkspaceUnitFile, part: number) {
  const { words, grammar, vocab } = lectureMaterial(unit, part);
  const targets: Target[] = words.map((w) => ({
    itemId: w.id,
    target: w.word,
    meaning: w.meaning,
  }));
  const patterns = grammar.flatMap((g) =>
    patternParts(g.id, g.title).map((target) => ({
      itemId: g.id,
      target,
      meaning: g.meaning_zh,
      structure: g.structure,
    })),
  );
  const forms =
    unit.level === 'N0'
      ? vocab.flatMap((v) => verbForms(v, unit.onboarding?.unlocked_forms ?? []).map((q) => q.accept[0]))
      : unit.level === 'N5'
        ? []
        : vocab.flatMap((v) => verbForms(v).map((q) => q.accept[0]));
  return { targets, patterns, forms };
}

export function planLectureAI(
  paper: LecturePaper,
  index: WorkspaceUnitSummary[],
  units: Map<string, WorkspaceUnitFile>,
) {
  const { config, questions } = paper;
  const sources = lectureSources(config, index).map((ref) => ({
    ...ref,
    ...objectives(units.get(ref.unitId)!, ref.part),
  }));
  const current = sources[0];
  const level = config.unitId.slice(0, 2);
  const shuffle = sampler(config.variant);
  const tasks: Task[] = [];
  const words = new Set<string>();
  const forms = new Set<string>();

  // Keep objective selection local. Never send learner history, due reviews, or the private tests.
  for (let i = 0; i < config.count; i++) {
    const q = questions[i];
    if (q?.kind === 'reading') continue;
    const scope = sources.find((s) => s.unitId === q?.unitId && s.part === q.part) ?? current;
    const { unitId, part, targets, patterns } = scope;
    const word = targets.find((w) => w.itemId === q?.itemId);
    const relevant = patterns.filter((p) => p.itemId === q?.itemId);
    const grammar = shuffle(relevant.length ? relevant : patterns)[0];
    const verb = q?.kind === 'verb' && word;
    const goal = verb
      ? { ...word, target: q.accept[0] }
      : !word || (grammar && (i % 3 === 0 || words.size >= 10))
        ? grammar
        : word;
    if (!goal) continue;
    if (word && goal.itemId === word.itemId) words.add(word.target);
    const type = goal.itemId.startsWith('gr-')
      ? 'grammar'
      : verb || i % 2 === 1
        ? 'gap'
        : i % 4 === 0
          ? 'meaning'
          : 'scenario';
    tasks.push({ ...goal, unitId, part, type, n: i + 1 });
  }
  paper.examples.forEach((example, i) => {
    const goal = current.patterns.find((p) => p.itemId === example.itemId);
    if (goal)
      tasks.push({
        ...goal,
        unitId: config.unitId,
        part: config.part,
        type: 'example',
        n: config.count + i + 1,
      });
  });
  for (const source of sources) {
    source.patterns.forEach((p) => forms.add(p.target));
    if (source === current) {
      for (const w of source.targets) {
        if (words.size >= 10) break;
        words.add(w.target);
      }
      source.forms.forEach((v) => forms.add(v));
    }
  }
  const particles = beginners.split(' ');
  if (level !== 'N5' || config.unitId !== 'N5-01') {
    particles.push(...'か も に で が を と へ よ ね'.split(' '));
  }
  // Supporting language can come from completed parts. It never becomes a new target.
  if (config.part > 1) {
    const prior = objectives(units.get(config.unitId)!, config.part - 1);
    prior.targets.slice(0, 10).forEach((w) => words.add(w.target));
    prior.patterns.forEach((p) => forms.add(p.target));
  }
  if (level === 'N5' && config.unitId !== 'N5-01') {
    '学校 会社 先生 学生 友達 人 名前 仕事 いいえ はい ではありません じゃありません'
      .split(' ')
      .forEach((s) => words.add(s));
  }
  if (level !== 'N5') {
    particles.push(...'な から まで でした ではありません じゃありません かった ですか'.split(' '));
    basics.split(/\s+/u).forEach((w) => words.add(w));
  }
  if (config.unitId === 'N4-01') {
    for (const w of '初めて 切符 機械 道に迷う 案内所'.split(' ')) words.add(w);
    forms.add('動かない');
    if (config.part > 1) {
      for (const w of '行っ 帰っ 買っ 着い 言っ 見 教え 待っ 使わ 待た 食べ いいですか'.split(' '))
        forms.add(w);
    }
  }
  return {
    level,
    theme: paper.theme,
    variant: config.variant,
    reviewVersion: 2,
    maxWords: level === 'N5' ? 8 : level === 'N4' ? 10 : 14,
    words: [...words],
    forms: [...forms],
    particles,
    tasks,
  };
}

const chinese = z
  .string()
  .trim()
  .min(2)
  .max(180)
  .regex(/^[\p{Script=Han}，。！？、；：“”‘’（）…\s]+$/u)
  .regex(/\p{Script=Han}/u);
const authoredItem = z.object({
  n: z.number().int().positive(),
  ja: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[ぁ-ゖァ-ヶー々\p{Script=Han}、。！？]+$/u),
  zh: chinese,
  why: chinese.min(6),
  question: chinese.nullish(),
  wrong: z.array(z.string().trim().min(1).max(55)).max(3).nullish(),
});

// Check the actual surface text, including kana, independently of the model's claimed topic.
// Dynamic programming handles overlapping words and counts the shortest valid segmentation.
function wordCount(text: string, bank: Set<string>) {
  const costs = Array<number>(text.length + 1).fill(Infinity);
  costs[0] = 0;
  for (let i = 0; i < text.length; i++) {
    if (!Number.isFinite(costs[i])) continue;
    if (/[、。！？]/u.test(text[i])) {
      costs[i + 1] = costs[i];
      continue;
    }
    for (let j = i + 1; j <= text.length; j++) {
      if (bank.has(text.slice(i, j))) costs[j] = Math.min(costs[j], costs[i] + 1);
    }
  }
  return costs[text.length];
}

export function lectureResponse(paper: LecturePaper, plan: ReturnType<typeof planLectureAI>) {
  const bank = new Set([...plan.particles, ...plan.forms, ...plan.words]);
  return z.object({ items: z.array(z.unknown()).max(40) }).transform(({ items }) => {
    const questions = [...paper.questions];
    const examples = [...paper.examples];
    const used = new Set<number>();
    const sentences = new Set([...examples.map((e) => e.ja), ...questions.map((q) => q.prompt.ja)]);
    const shuffle = sampler(paper.config.variant);
    for (const item of items) {
      const parsed = authoredItem.safeParse(item);
      if (!parsed.success) continue;
      const { n, ja, zh, why, wrong, question } = parsed.data;
      const task = plan.tasks.find((t) => t.n === n);
      if (!task || used.has(n) || sentences.has(ja)) continue;
      const { target, type, unitId, part, itemId } = task;
      const pieces = ja.split(target);
      if (pieces.length !== 2) continue;
      const count = 1 + wordCount(pieces[0], bank) + wordCount(pieces[1], bank);
      if (count < 2 || count > plan.maxWords) continue;

      if (type === 'example') {
        const i = n - paper.config.count - 1;
        examples[i] = { ...examples[i], ja, zh, explanation: why };
      } else {
        const grammar = type === 'grammar';
        if (
          grammar &&
          (wrong?.length !== 3 || wrong.some((w) => !/^[ぁ-ゖァ-ヶー々\p{Script=Han}]+$/u.test(w)))
        )
          continue;
        if (!grammar && wrong?.some((w) => !chinese.max(55).safeParse(w).success)) continue;
        const gap = type === 'gap' || grammar;
        const choices = grammar
          ? shuffle([target, ...(wrong ?? [])])
          : gap
            ? undefined
            : shuffle([zh, ...(wrong ?? [])]);
        if (type === 'scenario' && (!question || question.includes(zh))) continue;
        if (
          choices &&
          (zh.length > 55 ||
            new Set(choices.map((s) => s.replace(/[，。！？\s]/gu, ''))).size !== 4)
        )
          continue;
        const original = paper.questions[n - 1];
        const verb = gap && original?.kind === 'verb' && original.itemId === itemId;
        const q: LectureQuestion = {
          unitId,
          part,
          itemId,
          ai: true,
          kind: verb
            ? 'verb'
            : gap
              ? itemId.startsWith('gr-')
                ? 'grammar'
                : 'vocabulary'
              : 'context',
          prompt: gap
            ? {
                ja: pieces.join('（　）'),
                zh: grammar
                  ? zh
                  : verb
                    ? `${zh} 填入「${original.prompt.ja}」的${target.endsWith('て') || target.endsWith('で') ? 'て' : 'た'}形。`
                    : `${zh} 填入${itemId.startsWith('gr-') ? '句型' : '单词'}（${target.length} 个字${target.length > 1 ? `，首字「${target[0]}」` : ''}）。`,
              }
            : { ja, zh: type === 'scenario' ? question! : '选出最符合语境的中文。' },
          choices,
          ...(grammar ? { japaneseChoices: true } : {}),
          accept: verb ? original.accept : [gap ? target : zh],
          explanation: `${ja} ${why}`,
        };
        questions[n - 1] = q;
      }
      used.add(n);
      sentences.add(ja);
    }
    const result = groupQuestions(questions.filter(Boolean), paper.config.variant);
    return { ...paper, questions: result, examples, aiCount: result.filter((q) => q.ai).length };
  });
}

// Reject a bad question as a whole. Removing the choices alone would leave
// an ambiguous prompt with a single, unjustified answer key.
export async function reviewPaper(
  draft: LecturePaper,
  original: LecturePaper,
  units: Map<string, WorkspaceUnitFile>,
  write: ModelWriter,
  signal: AbortSignal,
) {
  const candidates = draft.questions.flatMap((q, i) =>
    q.ai && q.kind === 'grammar' && q.choices ? [{ n: i + 1, question: q }] : [],
  );
  const verdicts = await auditChoices(candidates, write, signal);
  const approved = draft.questions.filter((q, i) => {
    if (!q.itemId.startsWith('gr-') || !q.choices) return true;
    const notes = verdicts.get(i + 1);
    if (!notes || typeof notes === 'string') return false;
    q.choiceNotes = notes;
    return true;
  });
  const rejected = draft.questions.length - approved.length;
  const used = new Set(approved.map((q) => JSON.stringify(q.prompt)));
  const pool = [...original.questions, ...reserveForPaper(original, units)];
  for (const removed of draft.questions.filter((q) => !approved.includes(q))) {
    const replacement = pool.find(
      (q) =>
        q.unitId === removed.unitId &&
        q.part === removed.part &&
        !used.has(JSON.stringify(q.prompt)) &&
        (!q.itemId.startsWith('gr-') || !q.choices),
    );
    if (replacement) {
      used.add(JSON.stringify(replacement.prompt));
      approved.push(replacement);
    }
  }
  const questions = groupQuestions(approved, draft.config.variant);
  return {
    paper: {
      ...draft,
      questions,
      reviewCount: questions.filter(
        (q) => q.unitId !== draft.config.unitId || q.part !== draft.config.part,
      ).length,
      aiCount: questions.filter((q) => q.ai).length,
    },
    rejected,
  };
}
