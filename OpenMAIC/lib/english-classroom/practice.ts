import { z } from 'zod';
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

export const scopes = ['current', 'module', 'review', 'weak'] as const;
export type Scope = (typeof scopes)[number];
export const missedPrompts = z.array(z.string().trim().min(1).max(650)).max(5);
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
    .max(4),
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
export function check(item: Item, raw: string): boolean | null {
  if (item.kind === 'open') return null;
  const key = answerKey(raw);
  return !!key && key === answerKey(item.answer);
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
export function selectLessons(track: Track, id: string, scope: Scope, progress: Progress) {
  const all = course(track);
  const i = all.findIndex((l) => l.id === id);
  if (i < 0) throw new RangeError('课程不存在');
  const focus = all[i];
  if (scope === 'current') return [focus];
  const previous = all.slice(0, i + 1).filter((l) => progress[l.id]?.attempts);
  let selected: Lesson[];
  if (scope === 'module') {
    // Use only skills already practised in the same unit, plus the current lesson.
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
  // Keep the questions for one continuous recording together on screen and in print.
  return selected.sort((a, b) => Number(b.skill === 'listening') - Number(a.skill === 'listening'));
}

export function localPart(unit: Lesson, variant: number): SheetPart {
  const original = unit.packs[variant % unit.packs.length];
  let seed = Math.imul(variant + 1, 0x9e3779b1);
  if (unit.moduleNumber > 1) {
    for (const char of unit.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  }
  const items = original.items.map((q) => {
    if (!q.choices || (['TRUE', 'YES'].includes(q.choices[0]) && q.choices.includes('NOT GIVEN')))
      return q;
    if (q.choices.every((v) => /^[A-D]$/.test(v))) return { ...q, choices: [...q.choices].sort() };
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

export function localSheet(track: Track, units: Lesson[], variant: number): Sheet {
  return { track, variant, parts: units.map((unit) => localPart(unit, variant)) };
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
      followUp: result ? '' : '可以修改答案再试一次，或继续下一题。',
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

// Keep the beginner syllabus small. New sentences can recombine English from
// the lesson and earlier units. Do not turn a later level into a vocabulary bank.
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

export function authoringPlan(
  track: Track,
  unit: Lesson,
  variant: number,
  review: boolean,
  missed: string[] = [],
  practiced: string[] = [],
) {
  const reference = unit.packs[0];
  const sourceParagraphs = reference.source.split(/\n\s*\n/).length;
  const rank = levels.indexOf(unit.level);
  const maxWords = [32, 55, 90, 135, 210, 290, 360][rank];
  return {
    track: unit.exam ? track : undefined,
    level: unit.level,
    skill: unit.skill,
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
    minWords: unit.minWords,
    variant,
    review,
    missed: review ? missed : [],
    reference,
    sourceParagraphs,
    gapParagraph: sourceParagraphs === 2 && unit.id.endsWith('-scope') ? 2 : undefined,
    maxWords,
    allowed: rank <= 2 ? lexicon(track, unit, practiced) : undefined,
  };
}
const spokenNumbers =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' ',
  );
function gapInSource(source: string, answer: string) {
  const evidence = ' ' + words(source).join(' ').toLowerCase() + ' ';
  const text = words(answer).join(' ').toLowerCase();
  if (!text) return false;
  if (evidence.includes(' ' + text + ' ')) return true;
  const spoken = /^\d+$/.test(text) ? spokenNumbers[Number(text)] : undefined;
  return !!spoken && evidence.includes(' ' + spoken + ' ');
}
export function generatedPack(plan: ReturnType<typeof authoringPlan>) {
  return packSchema.refine((p) => {
    const { reference, skill, allowed, maxWords } = plan;
    const paragraphs = p.source.split(/\n\s*\n/);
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
