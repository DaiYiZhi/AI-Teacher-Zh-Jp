import { z } from 'zod';
import { multipleKey, type Exercise } from './ielts';
import {
  answerKey,
  course,
  dataTable,
  guideSchema,
  taskInstruction,
  levels,
  packSchema,
  tracks,
  type Lesson,
  type Track,
  type Item,
  type Pack,
} from './course';
import {
  auditGapQuality,
  auditMcqQuality,
  shouldRequireEnglishChoices,
} from './mcq-quality';

export const scopes = ['current', 'module', 'review', 'weak'] as const;
export type Scope = (typeof scopes)[number];

export const examBlueprints = [
  'default',
  'exam_mix',
  'long_reading',
  'long_listening',
  'use_of_english',
] as const;
export type ExamBlueprint = (typeof examBlueprints)[number];

export const examTargetCounts = [8, 16, 24] as const;
export type ExamTargetCount = (typeof examTargetCounts)[number];

export const missedPrompts = z.array(z.string().trim().min(1).max(650)).max(8);
export const progressSchema = z.object({
  done: z.boolean(),
  attempts: z.number().int().nonnegative(),
  misses: z.number().int().nonnegative(),
  review: z.boolean(),
  missed: missedPrompts.optional(),
});
export type Progress = Record<string, z.infer<typeof progressSchema>>;
export type SheetPart = { id: string; pack: Pack; ai: boolean };
export type Sheet = { track: Track; variant: number; parts: SheetPart[] };

export function sheetId(sheet: Sheet) {
  let hash = 2166136261;
  // Schema order keeps IDs stable after a persisted sheet is parsed again.
  for (const char of JSON.stringify(storedSheet.parse(sheet)))
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

export const lessonIds = course('Academic').map((l) => l.id);
const validIds = new Set(lessonIds);
export const lessonId = z.string().refine((id) => validIds.has(id));
export const requestConfig = z.object({
  track: z.enum(tracks),
  id: lessonId,
  variant: z.number().int().min(1).max(9999),
});
export const storedSheet = z.object({
  track: z.enum(tracks),
  variant: requestConfig.shape.variant,
  parts: z
    .array(z.object({ id: lessonId, pack: packSchema, ai: z.boolean() }))
    .min(1)
    .max(8),
});
export const progressMap = z.record(lessonId, progressSchema);
export const progressBook = z.object({
  foundation: progressMap,
  Academic: progressMap,
  'General Training': progressMap,
});
export type ProgressBook = z.infer<typeof progressBook>;

export function readProgress(book: ProgressBook, track: Track): Progress {
  return { ...book.foundation, ...book[track] };
}
export function writeProgress(book: ProgressBook, track: Track, progress: Progress): ProgressBook {
  const foundation: Progress = {};
  const exam: Progress = {};
  for (const l of course(track)) {
    if (progress[l.id]) (l.exam ? exam : foundation)[l.id] = progress[l.id];
  }
  return { ...book, foundation, [track]: exam };
}

export function words(text: string) {
  return text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
}

const CONTRACTION_PAIRS: [RegExp, string][] = [
  [/\bi'm\b/g, 'i am'],
  [/\byou're\b/g, 'you are'],
  [/\bwe're\b/g, 'we are'],
  [/\bthey're\b/g, 'they are'],
  [/\bhe's\b/g, 'he is'],
  [/\bshe's\b/g, 'she is'],
  [/\bit's\b/g, 'it is'],
  [/\bthat's\b/g, 'that is'],
  [/\bthere's\b/g, 'there is'],
  [/\bwhat's\b/g, 'what is'],
  [/\blet's\b/g, 'let us'],
  [/\bdon't\b/g, 'do not'],
  [/\bdoesn't\b/g, 'does not'],
  [/\bdidn't\b/g, 'did not'],
  [/\bcan't\b/g, 'cannot'],
  [/\bwon't\b/g, 'will not'],
  [/\bisn't\b/g, 'is not'],
  [/\baren't\b/g, 'are not'],
  [/\bwasn't\b/g, 'was not'],
  [/\bweren't\b/g, 'were not'],
  [/\bhaven't\b/g, 'have not'],
  [/\bhasn't\b/g, 'has not'],
  [/\bhadn't\b/g, 'had not'],
  [/\bwouldn't\b/g, 'would not'],
  [/\bcouldn't\b/g, 'could not'],
  [/\bshouldn't\b/g, 'should not'],
];

const UK_US_SPELLING: [RegExp, string][] = [
  [/\bstandardised\b/g, 'standardized'],
  [/\borganise(d|s|r|rs)?\b/g, 'organize$1'],
  [/\brealise(d|s)?\b/g, 'realize$1'],
  [/\brecognise(d|s)?\b/g, 'recognize$1'],
  [/\bsummarise(d|s)?\b/g, 'summarize$1'],
  [/\bprioritise(d|s)?\b/g, 'prioritize$1'],
  [/\bfavour(ed|s|ite|ites|able)?\b/g, 'favor$1'],
  [/\bcolour(ed|s|ful)?\b/g, 'color$1'],
  [/\bbehaviour(s|al)?\b/g, 'behavior$1'],
  [/\bneighbour(s|ing|hood|hoods)?\b/g, 'neighbor$1'],
  [/\bcentre(s|d)?\b/g, 'center$1'],
  [/\btheatre(s)?\b/g, 'theater$1'],
  [/\btravell(ed|ing|er|ers)\b/g, 'travel$1'],
  [/\bcancell(ed|ing)\b/g, 'cancel$1'],
  [/\bprogramme(s)?\b/g, 'program$1'],
  [/\bdefence(s)?\b/g, 'defense$1'],
  [/\bgrey\b/g, 'gray'],
];

function canonicalEnglishKey(s: string): string {
  let out = answerKey(s);
  for (const [re, rep] of CONTRACTION_PAIRS) out = out.replace(re, rep);
  for (const [re, rep] of UK_US_SPELLING) out = out.replace(re, rep);
  return out.replace(/\s+/g, ' ').trim();
}

export function check(item: Item, raw: string): boolean | null {
  if (item.kind === 'open') return null;
  if (item.kind === 'multi')
    return !!multipleKey(raw) && multipleKey(raw) === multipleKey(item.answer);
  const key = answerKey(raw);
  if (!key) return false;
  const accepted = [item.answer, ...(item.accept ?? [])];
  if (accepted.some((a) => answerKey(a) === key)) return true;
  if (item.kind === 'gap') {
    const canonical = canonicalEnglishKey(raw);
    return accepted.some((a) => canonicalEnglishKey(a) === canonical);
  }
  return false;
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0]!;
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i]!;
      dp[i] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[i]!, dp[i - 1]!);
      prev = temp;
    }
  }
  return dp[a.length]!;
}

function stemWord(w: string): string {
  return w
    .toLowerCase()
    .replace(/(ingly|edly|ment|ness|tion|sion)$/, '')
    .replace(/(ies)$/, 'y')
    .replace(/(ing|ed|es|ly|er|s)$/, '');
}

export interface AttemptDiagnosis {
  correct: boolean | null;
  nearMiss: boolean;
  socraticHint: string;
}

/**
 * Provides non-spoiling Socratic diagnosis on a first wrong objective attempt
 * (identifying the exact distractor trap or inflection/spelling near-miss without revealing the answer).
 */
export function diagnoseObjectiveAttempt(item: Item, raw: string): AttemptDiagnosis {
  const verdict = check(item, raw);
  if (verdict === null || verdict === true) {
    return { correct: verdict, nearMiss: false, socraticHint: '' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      correct: false,
      nearMiss: false,
      socraticHint: '请先尝试选择一个选项或填写关键词，我们再一起核对。',
    };
  }

  if (item.kind === 'multi') {
    return {
      correct: false,
      nearMiss: false,
      socraticHint: '选出两项。分别核对每个选项的主体、范围和时间，两项都正确才得分。',
    };
  }
  if (item.kind === 'choice') {
    const matchedNote =
      item.distractorNotes?.[trimmed] ??
      Object.entries(item.distractorNotes ?? {}).find(
        ([k]) => answerKey(k) === answerKey(trimmed),
      )?.[1];
    if (matchedNote) {
      return {
        correct: false,
        nearMiss: false,
        socraticHint: `先别急着看答案——你选的「${trimmed}」正好踩中了一个高频干扰点：${matchedNote} 再排查看看？`,
      };
    }
    if (['TRUE', 'FALSE', 'NOT GIVEN', 'YES', 'NO'].includes(trimmed.toUpperCase())) {
      return {
        correct: false,
        nearMiss: false,
        socraticHint:
          trimmed.toUpperCase() === 'FALSE' || trimmed.toUpperCase() === 'NO'
            ? '再核对一下原文：文中真的出现了“明确相反的反证”吗？如果只是没有提及该细节，应该选哪一项？'
            : trimmed.toUpperCase() === 'NOT GIVEN'
              ? '再仔细回原文找找同义改写词（注意数量、时间或否定限定词），文中其实给出了可核对的线索！'
              : '留意原文中的范围限定词（如 only / some / unless / formerly），核对题干是否偷偷扩大了范围或颠倒了条件。',
      };
    }
    return {
      correct: false,
      nearMiss: false,
      socraticHint: `你选的「${trimmed}」与原文证据或当前语法要求有出入（留意是否有改口信号、绝对化措辞或词性/搭配不合）。换个角度再选一次！`,
    };
  }

  // Gap / Chunk Assembly diagnosis
  const target = answerKey(item.answer);
  const attempt = answerKey(trimmed);

  if (item.tiles?.length) {
    const targetWords = words(target);
    const attemptWords = words(attempt);
    const extraWord = attemptWords.find(
      (w) => !targetWords.map((t) => t.toLowerCase()).includes(w.toLowerCase()),
    );
    if (extraWord) {
      return {
        correct: false,
        nearMiss: true,
        socraticHint: `句中混入了冗余干扰词块（检查一下「${extraWord}」是否多余，如 although 不与 but 连用、情态动词后不加 to），去掉干扰块再调整语序试试！`,
      };
    }
    return {
      correct: false,
      nearMiss: true,
      socraticHint: '选入的词块基本对了，但英语语序或修饰位置还需微调（先确立“主语 + 核心谓语”，再放状语或从句），再试一次！',
    };
  }

  if (stemWord(target) && stemWord(target) === stemWord(attempt) && target !== attempt) {
    return {
      correct: false,
      nearMiss: true,
      socraticHint: `非常接近！核心词根找对了，但词形变化有误——请检查空格处的单复数（-s）、时态/分词词尾（-ed/-ing）或词性后缀（如副词 -ly），修改后再交一次。`,
    };
  }

  if (target.length >= 5 && editDistance(target, attempt) <= 1) {
    return {
      correct: false,
      nearMiss: true,
      socraticHint: `几乎全对了！只是拼写差了 1 个字母（总共 ${item.answer.length} 个字符，首字母为 ${item.answer[0]}），仔细检查拼写再试一次。`,
    };
  }

  return {
    correct: false,
    nearMiss: false,
    socraticHint: `这个空填「${trimmed}」不太吻合。提示：目标答案共 ${words(item.answer).length} 个词，首字母是「${item.answer[0]}」，结合空格前后的搭配与录音/原文定位句再试一次！`,
  };
}

export function record(
  progress: Progress,
  id: string,
  needsWork: boolean,
  completed = false,
  missed: string[] = [],
): Progress {
  const current = progress[id];
  return {
    ...progress,
    [id]: {
      done: completed || !!current?.done,
      attempts: (current?.attempts ?? 0) + 1,
      misses: (current?.misses ?? 0) + Number(needsWork),
      review: needsWork,
      ...(needsWork && missed.length ? { missed: missed.slice(-5) } : {}),
    },
  };
}

export function selectLessons(
  track: Track,
  id: string,
  scope: Scope,
  progress: Progress,
  blueprint: ExamBlueprint = 'default',
  targetCount?: ExamTargetCount,
) {
  const all = course(track);
  const i = all.findIndex((l) => l.id === id);
  if (i < 0) throw new RangeError('课程不存在');
  const focus = all[i];

  // Legacy / default 1-4 part selection when no specialized exam blueprint is active
  if (blueprint === 'default' && !targetCount) {
    if (scope === 'current') return [focus];
    const previous = all.slice(0, i + 1).filter((l) => progress[l.id]?.attempts);
    let selected: Lesson[];
    if (scope === 'module') {
      const group = new Map<Lesson['skill'], Lesson>();
      for (const lesson of [...previous, focus])
        if (lesson.level === focus.level && lesson.moduleNumber === focus.moduleNumber)
          group.set(lesson.skill, lesson);
      selected = [...group.values()];
    } else if (scope === 'weak') {
      const needs = previous
        .filter((l) => progress[l.id].review)
        .sort((a, b) => progress[b.id].misses - progress[a.id].misses);
      selected = needs.length ? needs.slice(0, 3) : [focus];
    } else {
      selected = [...previous.filter((l) => l.id !== id).slice(-3), focus];
    }
    return selected.sort(
      (a, b) => Number(b.skill === 'listening') - Number(a.skill === 'listening'),
    );
  }

  // Specialized Exam Blueprint & Scaled Volume Selection
  const desiredParts =
    targetCount === 24
      ? 5
      : targetCount === 16
        ? 3
        : blueprint === 'exam_mix'
          ? 2
          : scope === 'current'
            ? 1
            : 2;
  const sameModule = all.filter(
    (l) => l.level === focus.level && l.moduleNumber === focus.moduleNumber,
  );
  const sameLevel = all.filter((l) => l.level === focus.level && all.indexOf(l) <= i + 11);
  const pool = [...new Set([focus, ...sameModule, ...sameLevel])];

  const skillFilter = (l: Lesson) => {
    if (blueprint === 'long_reading') return l.skill === 'reading';
    if (blueprint === 'long_listening') return l.skill === 'listening';
    if (blueprint === 'use_of_english') return l.skill === 'writing' && !l.minWords;
    return true;
  };

  let candidates = pool.filter(skillFilter);
  if (!candidates.length) candidates = [focus];

  if (blueprint === 'exam_mix' || blueprint === 'default') {
    // Build balanced exam paper: distinct listening + distinct reading + grammar/use-of-english + writing/speaking
    const picked: Lesson[] = [];
    const pushUnique = (l?: Lesson) => {
      if (l && !picked.some((p) => p.id === l.id)) picked.push(l);
    };
    if (blueprint === 'exam_mix') {
      for (const skill of ['listening', 'reading'] as const)
        pushUnique(candidates.find((lesson) => lesson.skill === skill));
    }
    if (picked.length < desiredParts) pushUnique(focus);
    for (const sk of ['listening', 'reading', 'writing', 'speaking'] as const) {
      if (picked.length >= desiredParts) break;
      pushUnique(sameModule.find((l) => l.skill === sk && !picked.some((p) => p.id === l.id)));
    }
    for (const l of candidates) {
      if (picked.length >= desiredParts) break;
      pushUnique(l);
    }
    return picked
      .slice(0, desiredParts)
      .sort((a, b) => Number(b.skill === 'listening') - Number(a.skill === 'listening'));
  }

  return candidates
    .slice(0, desiredParts)
    .sort((a, b) => Number(b.skill === 'listening') - Number(a.skill === 'listening'));
}

export function localPart(unit: Lesson, variant: number): SheetPart {
  const original = unit.packs[variant % unit.packs.length];
  let seed = Math.imul(variant + 1, 0x9e3779b1);
  if (unit.moduleNumber > 1) {
    for (const char of unit.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  }
  const items = original.items.map((q) => {
    if (
      !q.choices ||
      q.kind === 'multi' ||
      q.bank ||
      (['TRUE', 'YES'].includes(q.choices[0]) && q.choices.includes('NOT GIVEN'))
    )
      return q;
    if (q.choices.every((v) => /^[A-F]$/.test(v))) return { ...q, choices: [...q.choices].sort() };
    const choices = [...q.choices];
    for (let i = choices.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = Math.floor(((i + 1) * seed) / 2 ** 32);
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    return { ...q, choices };
  });
  return { id: unit.id, pack: { ...original, items }, ai: false };
}

/**
 * Builds a multi-part local sheet while guaranteeing that no two listening sections
 * share an identical audio transcript (shifting variant automatically if needed).
 */
export function localSheet(track: Track, units: Lesson[], variant: number): Sheet {
  const usedListeningAudio = new Set<string>();
  const parts = units.map((unit, idx) => {
    let part = localPart(unit, variant);
    if (unit.skill === 'listening' && part.pack.source) {
      let shift = 1;
      while (usedListeningAudio.has(answerKey(part.pack.source)) && shift <= unit.packs.length) {
        part = localPart(unit, variant + idx + shift);
        shift++;
      }
      usedListeningAudio.add(answerKey(part.pack.source));
    }
    return part;
  });
  return { track, variant, parts };
}

export type Advice = { tip: string; example: string; followUp: string; review: boolean };
export type Turn = { student: string; advice: Advice; ask: boolean; ai: boolean };

export function offlineAdvice(unit: Lesson, item: Item, input: string, ask = false): Advice {
  const count = words(input).length;
  const result = check(item, input);
  if (ask)
    return {
      tip: unit.method,
      example: unit.demo,
      followUp: '试着用上面的方法再答一次。自由问答需要连接对话模型。',
      review: false,
    };
  if (result !== null)
    return {
      tip: item.why,
      example: item.answer,
      followUp: result ? '' : '可以结合提示修改答案再试一次，或进入下一题。',
      review: !result,
    };
  const notes: string[] = [];
  if (!/[a-z]/i.test(input)) notes.push('先写出几个英语关键词，再连成句子。');
  else if (unit.minWords && count < unit.minWords)
    notes.push(`目前 ${count} 词，距离任务要求还差 ${unit.minWords - count} 词。`);
  else if (unit.skill === 'writing' && /^[a-z]/.test(input.trim()))
    notes.push('句首的第一个字母需要大写。');
  else if (unit.id === 'first-hello' && !/\bi(?: am|['’]m)\b|\bmy name is\b/i.test(input))
    notes.push('试着用 I am 开头，把自己的名字接在后面。');
  else if (unit.id === 'first-hello' && /\bi am is\b/i.test(input))
    notes.push('am 和 is 只用一个。I 后面用 am。');
  else if (
    unit.id !== 'activity' &&
    ['A2', 'B1', 'B2', 'C1', 'C2'].includes(unit.level) &&
    count < 10
  )
    notes.push('试着补充一个具体细节，说明原因或结果。');
  else if (unit.skill === 'writing' && unit.minWords && input.trim().split(/\n+/).length === 1)
    notes.push('试着把概述和支撑细节分段。');
  return {
    tip: notes.join('') + item.why,
    example: item.answer,
    followUp:
      unit.id === 'activity'
        ? '用上面的标准检查自己的表达。需要时可以改写一次，再进入下一项。'
        : unit.level === 'Pre-A1'
          ? '换一个名字或物品，试着再说一遍。'
          : '对照示例，把其中一个细节换成自己的表达。',
    review: !!notes.length,
  };
}

// Keep the beginner syllabus small for strict template tests while allowing free exam authoring
// to draw on authentic CEFR-graded distractors when freeExam is enabled.
export function lexicon(track: Track, unit: Lesson, practiced: string[] = []) {
  const all = course(track);
  const known = new Set<string>();
  const seen = new Set(practiced);
  const add = (s: string) => words(s).forEach((w) => known.add(w.toLowerCase().replace(/’/g, "'")));
  for (const l of all.slice(0, all.findIndex((l) => l.id === unit.id) + 1)) {
    if (l.id !== unit.id && !seen.has(l.id)) continue;
    add(l.demo);
    add(l.contrast);
    l.words.forEach(add);
    for (const p of l.packs) {
      add(p.source);
      for (const q of p.items) {
        add(q.prompt);
        add(q.answer);
        q.choices?.forEach(add);
      }
    }
  }
  return [...known];
}

export interface AuthoringOptions {
  exercise?: Exercise;
  freeExam?: boolean;
  itemCount?: number;
  blueprint?: ExamBlueprint;
  avoidSources?: string[];
}

export function authoringPlan(
  track: Track,
  unit: Lesson,
  variant: number,
  review: boolean,
  missed: string[] = [],
  practiced: string[] = [],
  options?: AuthoringOptions,
) {
  const reference = unit.packs[0];
  const rank = levels.indexOf(unit.level);
  const freeExam = Boolean(
    options?.freeExam || options?.itemCount || (options?.blueprint && options.blueprint !== 'default'),
  );
  const effectiveSkill =
    options?.blueprint === 'long_reading'
      ? 'reading'
      : options?.blueprint === 'long_listening'
        ? 'listening'
        : options?.blueprint === 'use_of_english'
          ? 'writing'
          : unit.skill;
  const sourceParagraphs =
    options?.blueprint === 'long_reading'
      ? Math.max(3, reference.source.split(/\n\s*\n/).length)
      : reference.source.split(/\n\s*\n/).length;
  const maxWords = freeExam
    ? [180, 260, 360, 540, 700, 860, 1050][rank]!
    : [95, 130, 180, 240, 340, 440, 540][rank]!;
  const targetItemCount = options?.itemCount
    ? Math.max(2, Math.min(12, options.itemCount))
    : freeExam
      ? effectiveSkill === 'reading' || effectiveSkill === 'listening'
        ? 6
        : unit.minWords
          ? 1
          : 5
      : undefined;

  return {
    track: unit.exam ? track : undefined,
    level: unit.level,
    skill: effectiveSkill,
    module: unit.module,
    focus: unit.focus,
    topic: unit.title,
    task: reference.task ?? unit.task,
    instruction: taskInstruction(unit),
    example: unit.demo,
    explanation: unit.meaning,
    contrast: unit.contrast,
    checkpoint: unit.note,
    method: unit.method,
    phrases: unit.words,
    exam: unit.exam,
    minWords: effectiveSkill === unit.skill ? unit.minWords : undefined,
    variant,
    review,
    missed: review ? missed : [],
    reference,
    sourceParagraphs,
    gapParagraph: !freeExam && sourceParagraphs === 2 && unit.id.endsWith('-scope') ? 2 : undefined,
    maxWords,
    allowed: !freeExam && rank <= 2 ? lexicon(track, unit, practiced) : undefined,
    freeExam: freeExam || undefined,
    blueprint: options?.blueprint,
    targetItemCount,
    avoidSources: options?.avoidSources?.slice(-4),
  };
}

const spokenNumbers: Record<number, string> = {
  ...'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  ),
  30: 'thirty',
  40: 'forty',
  50: 'fifty',
  60: 'sixty',
  70: 'seventy',
  80: 'eighty',
  90: 'ninety',
  100: 'hundred',
};

export function gapInSource(source: string, answer: string) {
  const evidence = ' ' + words(source).join(' ').toLowerCase() + ' ';
  const text = words(answer).join(' ').toLowerCase();
  if (!text) return false;
  if (evidence.includes(' ' + text + ' ')) return true;
  const spoken = /^\d+$/.test(text) ? spokenNumbers[Number(text)] : undefined;
  return !!spoken && evidence.includes(' ' + spoken + ' ');
}

export function generatedPack(plan: ReturnType<typeof authoringPlan>) {
  return packSchema.refine((p) => {
    const { reference, skill, allowed, maxWords, freeExam, targetItemCount } = plan;
    const paragraphs = p.source.split(/\n\s*\n/).filter((s) => s.trim());

    if (freeExam) {
      // High-freedom exam validation: ensures authentic multi-question structure, 4-option high-confusion MCQs,
      // non-reused passages, and verbatim evidence for listening/reading gaps without rigid template handcuffing.
      const minExpected = targetItemCount ? Math.max(1, targetItemCount - 1) : 1;
      const maxExpected = targetItemCount ? Math.min(20, targetItemCount + 2) : 20;
      if (p.items.length < minExpected || p.items.length > maxExpected) return false;
      if (words(p.source).length > maxWords) return false;
      if (
        ['listening', 'reading'].includes(skill) &&
        (!/[A-Za-z]/.test(p.source) || /\p{Script=Han}/u.test(p.source) || words(p.source).length < 25)
      )
        return false;
      if (skill === 'reading' && plan.blueprint === 'long_reading' && paragraphs.length < 2)
        return false;
      if (
        plan.avoidSources?.some((prev) => prev && answerKey(prev) === answerKey(p.source))
      )
        return false;
      if (plan.exam === 'Writing Task 1' && plan.track === 'Academic' && plan.minWords && !dataTable(p.source))
        return false;
      if (new Set(p.items.map((q) => answerKey(q.prompt))).size !== p.items.length) return false;

      for (const q of p.items) {
        if (q.kind === 'choice') {
          const isJudgement =
            q.choices?.includes('NOT GIVEN') &&
            (q.choices.includes('TRUE') || q.choices.includes('YES'));
          if (isJudgement) {
            if (q.choices!.length !== 3) return false;
            if (
              ['listening', 'reading'].includes(skill) &&
              !auditMcqQuality(p.source, q, {
                checkParaphrase: skill === 'reading',
                level: plan.level,
              }).ok
            ) {
              return false;
            }
          } else {
            if (!q.choices || q.choices.length < 4) {
              // Regular exam MCQs must have at least 4 distinct options (no 2-choice / 3-choice shortcuts!)
              return false;
            }
            if (
              ['listening', 'reading'].includes(skill) &&
              !auditMcqQuality(p.source, q, {
                checkParaphrase: skill === 'reading',
                level: plan.level,
              }).ok
            ) {
              return false;
            }
          }
        }
        if (q.kind === 'gap' && (!words(q.answer).length || /[|／/]/u.test(q.answer))) return false;
        if (
          q.kind === 'gap' &&
          ['listening', 'reading'].includes(skill) &&
          p.source &&
          (!gapInSource(p.source, q.answer) ||
            !auditGapQuality(p.source, q, {
              level: plan.level,
              mode: skill as 'reading' | 'listening',
            }).ok)
        )
          return false;
      }
      return true;
    }

    // Strict template-governed validation
    if (plan.sourceParagraphs > 1 && paragraphs.length < plan.sourceParagraphs) return false;
    if (p.items.length !== reference.items.length || words(p.source).length > maxWords)
      return false;
    if (
      ['listening', 'reading'].includes(skill) &&
      (!/[A-Za-z]/.test(p.source) || /\p{Script=Han}/u.test(p.source))
    )
      return false;
    if (
      skill === 'listening' &&
      ['Listening Part 1', 'Listening Part 3'].includes(plan.exam ?? '') &&
      (!/^A:/m.test(p.source) || !/^B:/m.test(p.source))
    )
      return false;
    if (plan.exam === 'Writing Task 1' && plan.track === 'Academic' && !dataTable(p.source))
      return false;
    if (plan.track === 'General Training' && plan.exam === 'Writing Task 1' && dataTable(p.source))
      return false;
    if (p.source && answerKey(p.source) === answerKey(reference.source)) return false;
    if (!p.source && answerKey(p.items[0].prompt) === answerKey(reference.items[0].prompt))
      return false;
    if (new Set(p.items.map((q) => answerKey(q.prompt))).size !== p.items.length) return false;
    const checked = [p.source];
    for (const [i, q] of p.items.entries()) {
      const template = reference.items[i];
      checked.push(q.prompt, q.answer, ...(q.choices ?? []));
      if (q.kind !== template.kind || q.choices?.length !== template.choices?.length) return false;
      if (template.choices?.includes('NOT GIVEN') && q.choices?.join() !== template.choices.join())
        return false;
      if (q.kind === 'gap' && (!words(q.answer).length || /[|／/]/u.test(q.answer))) return false;
      if (q.kind === 'gap' && p.source && !gapInSource(p.source, q.answer)) return false;
      if (
        q.kind === 'gap' &&
        plan.gapParagraph &&
        (!gapInSource(paragraphs[plan.gapParagraph - 1], q.answer) || words(q.answer).length !== 1)
      )
        return false;
      if (q.kind === 'gap' && plan.exam?.startsWith('Listening') && words(q.answer).length !== 1)
        return false;
    }
    if (allowed) {
      const bank = new Set(allowed);
      if (
        checked.some(
          (s) =>
            words(s).length > maxWords ||
            words(s).some((w) => !bank.has(w.toLowerCase().replace(/’/g, "'"))),
        )
      )
        return false;
    }
    return true;
  }, '题型、材料或词汇超出本节范围');
}

export const generalizedSetSchema = z.object({
  topicTitle: z.string().trim().min(2).max(120),
  genreLabel: z.string().trim().min(2).max(60),
  difficultyNote: z.string().trim().min(4).max(220),
  pack: packSchema,
});
export type GeneralizedSet = z.infer<typeof generalizedSetSchema>;

export function validateGeneralizedSet(
  level: (typeof levels)[number],
  mode: 'listening' | 'reading',
  itemCount: number,
  avoidTopics: string[] = [],
) {
  const rank = levels.indexOf(level);
  const minWords = [35, 60, 90, 130, 170, 210, 240][rank]!;
  const maxWords = [220, 320, 440, 620, 800, 980, 1150][rank]!;
  const avoided = new Set(avoidTopics.map((t) => answerKey(t)).filter(Boolean));

  return generalizedSetSchema.refine((data) => {
    const { pack, topicTitle } = data;
    if (avoided.has(answerKey(topicTitle))) return false;
    const wc = words(pack.source).length;
    if (wc < minWords || wc > maxWords) return false;
    if (!/[A-Za-z]/.test(pack.source) || /\p{Script=Han}/u.test(pack.source)) return false;

    const paragraphs = pack.source.split(/\n\s*\n/).filter((s) => s.trim());
    if (mode === 'reading' && rank >= 2 && paragraphs.length < 2) return false;

    const minItems = Math.max(4, itemCount - 1);
    const maxItems = Math.min(12, itemCount + 2);
    if (pack.items.length < minItems || pack.items.length > maxItems) return false;
    if (new Set(pack.items.map((q) => answerKey(q.prompt))).size !== pack.items.length) return false;

    const requireEnglishChoices = shouldRequireEnglishChoices(level);
    for (const q of pack.items) {
      if (q.kind === 'choice') {
        const isJudgement =
          q.choices?.includes('NOT GIVEN') &&
          (q.choices.includes('TRUE') || q.choices.includes('YES'));
        if (isJudgement) {
          if (q.choices!.length !== 3) return false;
          if (
            !auditMcqQuality(pack.source, q, {
              requireEnglishChoices,
              checkParaphrase: mode === 'reading',
              level,
            }).ok
          ) {
            return false;
          }
        } else {
          if (!q.choices || q.choices.length < 4) return false;
          if (
            !auditMcqQuality(pack.source, q, {
              requireEnglishChoices,
              checkParaphrase: mode === 'reading',
              level,
            }).ok
          ) {
            return false;
          }
        }
      }
      if (q.kind === 'gap') {
        if (!words(q.answer).length || /[|／/]/u.test(q.answer)) return false;
        if (!gapInSource(pack.source, q.answer)) return false;
        if (!auditGapQuality(pack.source, q, { level, mode }).ok) return false;
      }
    }
    return true;
  }, '泛化生成的语篇长度、段落结构、英文四选一、反直查同义替换或填空改写质量未达标');
}

export function inferProgressLevel(
  track: Track,
  progress: Progress,
  fallbackLevel: (typeof levels)[number],
): {
  level: (typeof levels)[number];
  completedCount: number;
  weakPrompts: string[];
  recentTopics: string[];
} {
  const all = course(track);
  const doneLessons = all.filter((l) => progress[l.id]?.done);
  const attempted = all.filter((l) => progress[l.id]?.attempts);
  const highestDone = doneLessons.at(-1);
  const weakPrompts = attempted
    .filter((l) => progress[l.id]?.review && progress[l.id]?.missed?.length)
    .flatMap((l) => progress[l.id]!.missed!)
    .slice(-5);
  const recentTopics = doneLessons.slice(-4).map((l) => l.module);
  return {
    level: highestDone?.level ?? fallbackLevel,
    completedCount: doneLessons.length,
    weakPrompts,
    recentTopics,
  };
}

export function generatedLesson(plan: ReturnType<typeof authoringPlan>) {
  return z.object({ guide: guideSchema, pack: generatedPack(plan) }).refine(({ guide, pack }) => {
    if (!pack.task || !/\p{Script=Han}/u.test(pack.task)) return false;
    if (!!guide.scenario !== !!guide.rehearsal) return false;
    const allowed = plan.allowed && new Set(plan.allowed);
    return [guide.demo, guide.contrast].every(
      (s) =>
        words(s).length <= plan.maxWords &&
        (!allowed || words(s).every((w) => allowed.has(w.toLowerCase().replace(/’/g, "'")))) &&
        !pack.items.some((q) => q.kind === 'gap' && answerKey(s) === answerKey(q.answer)),
    );
  }, '请补全中文作答说明，按本课词表提供两个不同的英文示范，避免直接给出填空答案。');
}
