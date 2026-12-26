import { z } from 'zod';

export const listeningMaterials = [
  'announcement',
  'discussion',
  'lecture',
  'conversation',
  'tour',
  'interview',
] as const;
export const readingMaterials = [
  'article',
  'opinion',
  'process',
  'paired',
  'report',
  'notices',
] as const;
export const listeningQuestions = [
  'notes',
  'matching',
  'multiple',
  'form',
  'single',
  'short',
  'sentence',
  'mixed',
] as const;
export const readingQuestions = [
  'headings',
  'views',
  'summary',
  'locate',
  'facts',
  'matching',
  'multiple',
  'sentence',
  'short',
  'single',
  'mixed',
] as const;

export const materialNames = {
  announcement: '公共广播 · 独白',
  tour: '参观导览 · 独白',
  lecture: '学术讲座 · 独白',
  conversation: '生活办事 · 双人',
  interview: '人物访谈 · 双人',
  discussion: '校园讨论 · 三人',
  article: '科普长文',
  opinion: '观点评论',
  process: '流程说明',
  paired: '双篇对照',
  report: '调查报告',
  notices: '实用短文集',
};
export const questionNames = {
  notes: '笔记填空',
  form: '表单填空',
  matching: '信息配对',
  multiple: '多选 · 五选二',
  single: '单项选择',
  short: '简答题',
  sentence: '句子填空',
  mixed: '混合题型',
  headings: '段落标题匹配',
  locate: '段落信息定位',
  facts: '事实判断 · T / F / NG',
  views: '观点判断 · Y / N / NG',
  summary: '摘要填空',
};

export type Comprehension = 'listening' | 'reading';
export const exerciseSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('listening'),
    material: z.enum(listeningMaterials),
    question: z.enum(listeningQuestions),
  }),
  z.object({
    mode: z.literal('reading'),
    material: z.enum(readingMaterials),
    question: z.enum(readingQuestions),
  }),
]);
export type Exercise = z.infer<typeof exerciseSchema>;
export const preferencesSchema = z.object({
  listening: z.object({
    material: z.enum(['auto', ...listeningMaterials]),
    question: z.enum(['auto', ...listeningQuestions]),
  }),
  reading: z.object({
    material: z.enum(['auto', ...readingMaterials]),
    question: z.enum(['auto', ...readingQuestions]),
  }),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export const automatic: Preferences = {
  listening: { material: 'auto', question: 'auto' },
  reading: { material: 'auto', question: 'auto' },
};

export function nextExercise(mode: Comprehension, prefs: Preferences, round: number): Exercise {
  const rotation = Math.max(0, round);
  if (mode === 'listening') {
    const { material, question } = prefs.listening;
    return {
      mode,
      material:
        material === 'auto' ? listeningMaterials[rotation % listeningMaterials.length] : material,
      question:
        question === 'auto' ? listeningQuestions[rotation % listeningQuestions.length] : question,
    };
  }
  const { material, question } = prefs.reading;
  return {
    mode,
    material: material === 'auto' ? readingMaterials[rotation % readingMaterials.length] : material,
    question: question === 'auto' ? readingQuestions[rotation % readingQuestions.length] : question,
  };
}

export function exerciseLabel(exercise: Exercise) {
  return materialNames[exercise.material] + ' · ' + questionNames[exercise.question];
}

export const letters = 'ABCDEFGHIJKLMN';

export function selectedLetters(raw: string) {
  return raw
    .toUpperCase()
    .trim()
    .split(/[\s,，、]+/)
    .filter(Boolean);
}

export function multipleKey(raw: string) {
  const picks = selectedLetters(raw);
  return picks.length === 2 && picks[0] !== picks[1] && picks.every((s) => /^[A-E]$/.test(s))
    ? picks.sort().join(', ')
    : '';
}
