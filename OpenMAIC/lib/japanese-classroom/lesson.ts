import { z } from 'zod';
import { guidedGate } from './study';

export const MAX_OUTLINE = 60_000;
const text = (max: number) => z.string().trim().min(1).max(max);

export const pair = z.object({ ja: text(260), zh: text(600) });

const example = pair.extend({
  kana: text(360),
  speaker: z.string().trim().max(40).default(''),
  itemId: z.string().trim().max(80).optional(),
  cue: text(400).optional(),
});

export function isBeginnerGrammarLevel(level?: string): boolean {
  return /^N[045]$/i.test((level ?? '').trim());
}

const shortBlankSchema = z.object({
  promptJa: text(260),
  accept: z.array(text(260)).min(1).max(6),
  hintZh: z.string().trim().max(240).optional(),
});

const exercise = z.object({
  testsReading: z.boolean().optional(),
  japaneseChoices: z.boolean().optional(),
  drillStage: z
    .enum([
      'warmup_review',
      'vocab_recall',
      'full_choice',
      'mixed_choice',
      'progressive_fill',
      'error_repair',
      'independent_output',
    ])
    .optional(),
  fullSentenceChoice: z.boolean().optional(),
  contrastGroupId: z.string().trim().max(80).optional(),
  contrastDirection: z.enum(['target', 'counterpart']).optional(),
  decisiveClueZh: z.string().trim().max(240).optional(),
  shortBlank: shortBlankSchema.optional(),
  requiresReadAloud: z.boolean().optional(),
  crossLessonRetest: z.boolean().optional(),
  prompt: pair,
  choices: z.array(text(260)).min(2).max(5).optional(),
  choiceNotes: z.array(z.object({ choice: text(260), zh: text(260), ja: text(260) })).max(5).optional(),
  accept: z.array(text(260)).min(1).max(8),
  explanation: text(600),
  itemId: text(80).optional(),
}).refine(q => !q.choices || (new Set(q.choices).size === q.choices.length &&
  q.accept.length === 1 && q.choices.includes(q.accept[0])), 'Invalid answer options');

export type Exercise = z.infer<typeof exercise>;
export type Example = z.infer<typeof example>;
export const phases = ['warmup', 'vocab', 'grammar', 'drill', 'listen', 'roleplay', 'exit'] as const;
export type Phase = typeof phases[number];

const check = z
  .object({
    choices: z.array(text(180)).min(2).max(5),
    correct: z.number().int().nonnegative(),
    feedback: pair,
  })
  .refine(
    (value) => value.correct < value.choices.length,
    'correct must be a zero-based choice index',
  );

export const section = z.object({
  kind: z.enum(['intro', 'explain', 'model', 'practice', 'review']),
  phase: z.enum(phases).optional(),
  exercises: z.array(exercise).min(1).max(64).optional(),
  backupExercises: z.array(exercise).max(32).optional(),
  title: text(120),
  durationMinutes: z.number().int().min(1).max(45).optional(),
  goal: z.string().trim().max(260).optional(),
  gateMode: z.enum(['open', 'dialogue', 'pronunciation', 'quiz']).optional(),
  teacher: pair,
  examples: z.array(example).max(32).default([]),
  question: pair,
  check: check.nullish(),
});

export const dueReviewHint = z.object({
  id: z.string().trim().max(80),
  kind: z.enum(['vocab', 'grammar', 'kanji']).default('vocab'),
  unit: z.string().trim().max(40).default(''),
  label: z.string().trim().min(1).max(120),
  reading: z.string().trim().max(180).default(''),
  meaningZh: z.string().trim().max(240).default(''),
  weak: z.boolean().default(false),
  overdueDays: z.number().int().nonnegative().default(0),
  note: z.string().trim().max(240).default(''),
});

export const lesson = z
  .object({
    title: text(180),
    level: z.string().trim().max(20).optional(),
    unitId: z.string().trim().max(40).optional(),
    part: z.number().int().positive().optional(),
    partCount: z.number().int().positive().optional(),
    durationMinutes: z.number().int().min(5).max(120).optional(),
    passThreshold: z.number().int().min(50).max(100).optional(),
    goals: z.array(text(220)).min(1).max(6),
    guardrails: z.array(text(260)).max(6).optional(),
    dueReviews: z.array(dueReviewHint).max(12).optional(),
    sections: z.array(section).min(4).max(9),
  })
  .refine(
    (v) =>
      (!v.sections.some(s=>s.phase) || (v.sections.length===phases.length &&
        v.sections.every((s,i) => s.phase===phases[i] &&
          (s.phase==='warmup' || (s.phase==='exit'||s.phase==='drill' ? !!s.exercises?.length : !!s.examples.length))))) &&
      v.sections.some((s) => s.kind === 'explain') &&
      v.sections.some((s) => s.kind === 'model' && s.examples.length >= 2) &&
      v.sections.some((s) => s.kind === 'practice' && (s.exercises?.length || (s.check && s.examples.length))) &&
      v.sections.some((s) => s.kind === 'review'),
    'Include an explanation, a two-line demonstration, a practice example and check, and a review',
  );

export const lessonSlot = z.object({ title: text(180), focus: text(500), anchor: text(240) });
export const plan = z.object({ title: text(180), lessons: z.array(lessonSlot).min(1).max(64) });

const optText = (max: number) =>
  z.preprocess(
    (v) => (v == null ? undefined : typeof v === 'string' ? v.trim().slice(0, max) : v),
    z.string().max(max).optional(),
  );

const optNonEmptyEnum = <const T extends [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (v == null || v === '' ? undefined : v),
    z.enum(values).optional(),
  );

const optBool = () =>
  z.preprocess((v) => (v == null ? undefined : v), z.boolean().optional());

const optInt = (min: number, max: number) =>
  z.preprocess(
    (v) => (v == null || v === '' ? undefined : typeof v === 'number' ? Math.round(v) : v),
    z.number().int().min(min).max(max).optional(),
  );

export const srsSignal = z.object({
  id: optText(80),
  term: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 120) : v),
    z.string().min(1).max(120),
  ),
  reading: optText(160),
  meaningZh: optText(200),
  kind: z.preprocess((v) => (v == null || v === '' ? 'vocab' : v), z.enum(['vocab', 'grammar'])),
  rating: z.enum(['easy', 'good', 'hard', 'again']),
  note: optText(240),
  confusedWith: optText(120),
  lastMistake: optText(240),
});

export const focusCard = z.object({
  kind: z.enum(['warmup', 'vocab', 'board', 'shadow', 'quiz', 'roleplay']),
  title: optText(120),
  word: optText(80),
  ja: optText(240),
  kana: optText(320),
  zh: optText(320),
  collocationJa: optText(180),
  collocationKana: optText(240),
  collocationZh: optText(180),
  tip: optText(240),
  exampleIndex: optInt(0, 19),
});

export const sessionContext = z.object({
  pacing: z.object({
    elapsedSeconds: z.number().int().nonnegative(),
    phaseSeconds: z.number().int().nonnegative(),
    targetMinutes: z.number().int().positive(),
    phaseMinutes: z.number().int().positive(),
    completed: z.number().int().nonnegative(),
    item: z.number().int().nonnegative().optional(),
    nextItem: z.number().int().nonnegative().optional(),
    required: z.number().int().positive(),
    instruction: text(1200),
    next: text(1200).optional(),
    extension: z.boolean(),
  }).optional(),
  today: z.string().trim().max(20).optional(),
  timeOfDay: z.enum(['morning', 'noon', 'afternoon', 'evening', 'late_night']).optional(),
  isFirstClassToday: z.boolean().optional(),
  dailyWarmupDone: z.boolean().optional(),
  classesTodayCount: z.number().int().min(0).max(50).optional(),
  daysSinceLastClass: z.number().int().min(0).max(3650).nullable().optional(),
  lastClassNote: z.string().trim().max(240).optional(),
});

export const bilingualSegment = z.object({
  ja: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : v),
    z.string().min(1).max(200),
  ),
  zh: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 260) : v),
    z.string().min(1).max(260),
  ),
});

export const reply = z.object({
  ja: z.preprocess(
    (v) => (v == null ? '' : typeof v === 'string' ? v.trim().slice(0, 420) : v),
    z.string().max(420),
  ),
  zh: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 600) : v),
    z.string().min(1).max(600),
  ),
  segments: z.preprocess(
    (v) => {
      if (!Array.isArray(v)) return undefined;
      const cleaned = v
        .filter(
          (item): item is { ja: string; zh: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).ja === 'string' &&
            typeof (item as Record<string, unknown>).zh === 'string' &&
            Boolean(((item as Record<string, unknown>).ja as string).trim()) &&
            Boolean(((item as Record<string, unknown>).zh as string).trim()),
        )
        .slice(0, 8);
      return cleaned.length > 0 ? cleaned : undefined;
    },
    z.array(bilingualSegment).max(8).optional(),
  ),
  correction: z.preprocess(
    (v) => (v == null ? '' : typeof v === 'string' ? v.trim().slice(0, 420) : v),
    z.string().max(420).default(''),
  ),
  studentIntent: optNonEmptyEnum(['answer', 'question', 'roleplay', 'stuck', 'off_topic', 'smalltalk']),
  responseMode: optNonEmptyEnum(['shadow', 'chat']),
  masterySignal: optNonEmptyEnum(['not_yet', 'progressing', 'passed']),
  readyForNext: optBool(),
  readyReason: optText(260),
  hint: optText(260),
  srsSignals: z.preprocess(
    (v) => (v == null ? undefined : v),
    z.array(srsSignal).max(6).optional(),
  ),
  focusCard: z.preprocess(
    (v) =>
      v == null || (typeof v === 'object' && !('kind' in (v as Record<string, unknown>)))
        ? undefined
        : v,
    focusCard.optional(),
  ),
  advanceStep: optBool(),
  warmupComplete: optBool(),
  speakOrder: optNonEmptyEnum(['zh_first', 'ja_first']),
});

export const outline = text(MAX_OUTLINE);

export const classTurn = z.object({
  sectionTitle: text(120),
  student: text(1000),
  teacher: reply,
});

export type Lesson = z.infer<typeof lesson>;
export type Section = z.infer<typeof section>;
export type Pair = z.infer<typeof pair>;
export type Plan = z.infer<typeof plan>;
export type ClassTurn = z.infer<typeof classTurn>;
export type RecordedTurn = ClassTurn & {
  step: number;
  event?: string;
  task?: number;
  selfStudy?: boolean;
};
export type FocusCard = z.infer<typeof focusCard>;
export type SessionContext = z.infer<typeof sessionContext>;
export type BilingualSegment = z.infer<typeof bilingualSegment>;
export type Reply = z.infer<typeof reply>;
export type SrsSignal = z.infer<typeof srsSignal>;
export type DueReviewHint = z.infer<typeof dueReviewHint>;

export const kinds: Record<Section['kind'], string> = {
  intro: '导入',
  explain: '讲解',
  model: '示范',
  practice: '练习',
  review: '小结',
};

function normalizeAnchorText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[#*_`~>|[\]()（）「」『』【】：:：—–\-·.,，。！？!?]/gu, '')
    .replace(/\s+/gu, '')
    .toLowerCase();
}

export function anchorsMatch(source: string, value: Plan) {
  const original = normalizeAnchorText(source);
  return value.lessons.every((item) => {
    const candidate = normalizeAnchorText(item.anchor);
    return candidate.length > 0 && original.includes(candidate);
  });
}

export interface PronunciationRecord {
  value: number;
  completeness?: number;
  recognizedText?: string;
  hint: string;
  edits?: { at: number; expected: string; heard: string }[];
  attempts?: number;
}

export type GateStatus = 'PASS' | 'CONDITIONAL_PASS' | 'HOLD';
export type DimensionStatus = 'pass' | 'borderline' | 'fail';

export interface LessonGateEvaluation {
  decision: GateStatus;
  unlockExercises: boolean;
  recommendedTier: 'standard_and_extension' | 'foundation_only' | 'remediation_first';
  passThreshold: number;
  dimensions: {
    comprehension: DimensionStatus;
    pronunciation: DimensionStatus;
    communication: DimensionStatus;
  };
  metrics: {
    quizRight: number;
    quizTotal: number;
    pronPassed: number;
    pronAttempted: number;
    pronTotal: number;
    turnsCount: number;
    teacherPassedSteps: number;
  };
  weakPoints: string[];
  summary: string;
}

/**
 * Deterministic 3-dimension gate evaluation aligned with curriculum/shared/teaching-protocol.md.
 */
export function evaluateLessonGate(input: {
  material: Lesson;
  answers: Record<string, number>;
  scores: Record<string, PronunciationRecord>;
  turns: RecordedTurn[];
  remediationRounds?: number;
}): LessonGateEvaluation {
  const { material, answers, scores, turns, remediationRounds = 0 } = input;
  if (material.sections[0]?.phase === 'warmup') return guidedGate(material, input, remediationRounds);
  const passThreshold = material.passThreshold ?? (material.level === 'N5' ? 75 : 80);

  const quizSections = material.sections
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => Boolean(s.check));
  const quizTotal = quizSections.length;
  const quizRight = quizSections.filter(
    ({ s, idx }) => s.check && answers[String(idx)] === s.check.correct,
  ).length;

  const teacherPassedSteps = new Set(
    turns
      .filter((t) => t.teacher.masterySignal === 'passed' || t.teacher.readyForNext === true)
      .map((t) => t.step),
  ).size;

  const weakPoints: string[] = [];

  // Dimension 1: Comprehension & Quiz
  let comprehension: DimensionStatus = 'fail';
  if (quizTotal === 0) {
    comprehension = teacherPassedSteps >= 1 || turns.length >= 2 ? 'pass' : 'borderline';
  } else if (quizRight === quizTotal) {
    comprehension = 'pass';
  } else if (quizRight > 0 || teacherPassedSteps >= 1) {
    comprehension = 'borderline';
    for (const { s, idx } of quizSections) {
      if (s.check && answers[String(idx)] !== s.check.correct) {
        weakPoints.push(`随堂检验「${s.title}」尚未答对`);
      }
    }
  } else {
    weakPoints.push('随堂检验尚未作答或尚未答对核心题');
  }

  // Dimension 2: Pronunciation readiness
  const allPronTargets: { key: string; ja: string }[] = [];
  material.sections.forEach((s, sIdx) => {
    if (s.kind === 'practice' || s.kind === 'model') {
      s.examples.forEach((ex, eIdx) => {
        allPronTargets.push({ key: `${sIdx}/${eIdx}`, ja: ex.ja });
      });
    }
  });
  const scoreEntries = Object.entries(scores);
  const pronAttempted = scoreEntries.length;
  const pronPassed = scoreEntries.filter(([, sc]) => sc.value >= passThreshold).length;
  const targetGoal = Math.min(2, Math.max(1, allPronTargets.length));

  let pronunciation: DimensionStatus = 'borderline';
  if (pronPassed >= targetGoal) {
    pronunciation = 'pass';
  } else if (pronAttempted > 0) {
    pronunciation = pronPassed >= 1 ? 'borderline' : 'fail';
  } else {
    // Offline / no-mic learners should not be hard-blocked forever; mark borderline.
    pronunciation = 'borderline';
  }

  for (const [key, sc] of scoreEntries) {
    if (sc.value < passThreshold) {
      const [sIdxStr, eIdxStr] = key.split('/');
      const line = material.sections[Number(sIdxStr)]?.examples[Number(eIdxStr)];
      weakPoints.push(
        `跟读「${line?.ja ?? key}」(${sc.value}% < ${passThreshold}%)：${sc.hint}`,
      );
    }
  }

  // Dimension 3: Communicative output
  const turnsCount = turns.length;
  let communication: DimensionStatus = 'fail';
  if (turnsCount >= 3 || teacherPassedSteps >= 2) {
    communication = 'pass';
  } else if (turnsCount >= 1) {
    communication = 'borderline';
  } else {
    weakPoints.push('尚未在右侧「师生对话」中完成至少 1 轮主动表达');
  }

  for (const t of turns) {
    if (t.teacher.correction) {
      weakPoints.push(`表达纠偏：${t.teacher.correction}`);
    }
  }

  const dedupWeak = Array.from(new Set(weakPoints)).slice(0, 6);
  const fails = [comprehension, pronunciation, communication].filter((d) => d === 'fail').length;

  let decision: GateStatus;
  let unlockExercises: boolean;
  let recommendedTier: LessonGateEvaluation['recommendedTier'];
  let summary: string;

  if (
    comprehension === 'pass' &&
    pronunciation !== 'fail' &&
    communication !== 'fail' &&
    !(pronunciation === 'borderline' && communication === 'borderline')
  ) {
    decision = 'PASS';
    unlockExercises = true;
    recommendedTier = 'standard_and_extension';
    summary = '三项核心维度均达标，已正式放行全部巩固与拓展练习，并可归档进入艾宾浩斯复习计划。';
  } else if (remediationRounds >= 2 || (comprehension !== 'fail' && fails === 0)) {
    decision = 'CONDITIONAL_PASS';
    unlockExercises = true;
    recommendedTier = 'foundation_only';
    summary =
      '核心结构已基本过关，按防卡死原则软放行基础巩固练习；已将薄弱项标出，下节课将自动夹带复测。';
  } else {
    decision = 'HOLD';
    unlockExercises = false;
    recommendedTier = 'remediation_first';
    summary =
      '还差临门一脚即可放行：请先完成随堂检验或在右侧与老师再互动 1–2 轮确认核心句型。';
  }

  return {
    decision,
    unlockExercises,
    recommendedTier,
    passThreshold,
    dimensions: { comprehension, pronunciation, communication },
    metrics: {
      quizRight,
      quizTotal,
      pronPassed,
      pronAttempted,
      pronTotal: allPronTargets.length,
      turnsCount,
      teacherPassedSteps,
    },
    weakPoints: dedupWeak,
    summary,
  };
}
