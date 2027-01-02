import { z } from 'zod';
import { japaneseNote } from './answer-guide';
import type { LectureDrill, LectureSlide } from './lecture-course';
import { answerCue, cue, ja, zh } from './lecture-narration';
import { period, periodsForLevel, question } from './lecture-practice';
import { isBeginnerGrammarLevel } from './lesson';
import type { Attempt, PracticeLog } from './lecture-progress';
import type { TeachingMode } from './voice';

const utterance = z.object({
  ja: japaneseNote.refine((s) => s.length <= 140 && !/[\n#*]/u.test(s)),
  zh: z.string().trim().min(2).max(180),
});
const addition = z.object({
  action: z.enum(['repair', 'extend', 'dialogue', 'retest']),
  board: z.array(utterance).max(3),
  question: utterance,
  example: utterance,
  reason: utterance,
});
export const directorDecision = z
  .discriminatedUnion('action', [z.object({ action: z.literal('continue') }), addition])
  .refine((d) => {
    if (d.action === 'continue') return true;
    if (d.action === 'repair' && d.board.length < 2) return false;
    if (d.action === 'retest' && d.board.length) return false;
    const lines = [...d.board, d.question, d.example].map((l) =>
      l.ja.replace(/[\s。、！？?!]/gu, ''),
    );
    return lines.every(Boolean) && new Set(lines).size === lines.length;
  });
type Addition = z.infer<typeof addition>;
export interface LiveInsertion {
  after: string;
  source: string;
  content: Addition;
}

const observation = z.object({
  term: z.string().max(150),
  task: z.string().max(600),
  answer: z.string().max(450),
  mark: z.enum(['wrong', 'correct', 'again', 'self', 'submitted']),
  hint: z.boolean(),
});
export const directorInput = z.object({
  unitId: z.string().regex(/^N[0-5]-\d{2}$/),
  part: z.number().int().min(1).max(30),
  teachingMode: z.enum(['bilingual', 'ja_only']),
  stage: z.number().int().min(0).max(5),
  remainingSeconds: z.number().int().min(0).max(7200),
  recent: z.array(observation).max(5),
  current: observation.extend({
    reference: z.string().max(300),
    rationale: z.string().max(450),
    choices: z.array(z.string().max(260)).max(5).optional(),
  }),
  upcoming: z.array(z.string().max(180)).max(4),
  previousQuestions: z.array(z.string().max(140)).max(4),
});

export type Observation = Attempt | { mark: 'submitted'; answer: string; hint: boolean };

function observe(d: LectureDrill, a: Observation) {
  return {
    term: d.term.slice(0, 150),
    task: [d.partner?.ja, d.wordClue?.ja, d.prompt.ja, d.prompt.zh]
      .filter(Boolean)
      .join(' ')
      .slice(0, 600),
    answer: a.answer.slice(0, 450),
    mark: a.mark,
    hint: !!a.hint,
  };
}

// No profile, audio, exit questions or future solutions leave the browser.
export function directorContext(
  course: { unitId: string; part: number },
  teachingMode: TeachingMode,
  slides: LectureSlide[],
  index: number,
  log: PracticeLog,
  attempt: Observation,
) {
  const slide = slides[index];
  const current = question(slide)!;
  const stage = period(slide);
  const recent = (log.recent ?? []).flatMap((id) => {
    const source = slides.find((s) => question(s)?.id === id);
    const a = log.answers[id];
    return source && period(source) < 6 && a && id !== current.id
      ? [observe(question(source)!, a)]
      : [];
  });
  const level = course.unitId.split('-')[0];
  const activePeriods = periodsForLevel(level);
  return directorInput.parse({
    unitId: course.unitId,
    part: course.part,
    teachingMode,
    stage,
    remainingSeconds: Math.max(0, activePeriods[stage][1] * 60 - log.seconds[stage]),
    recent,
    current: {
      ...observe(current, attempt),
      reference: current.accept[0].slice(0, 300),
      rationale: current.explanation.slice(0, 450),
      choices: current.choices,
    },
    upcoming: slides
      .slice(index + 1, index + 5)
      .filter((s) => period(s) === stage)
      .map((s) => [s.title, question(s)?.prompt.ja].join(' ').slice(0, 180)),
    previousQuestions: (log.live ?? []).slice(-4).map((i) => i.content.question.ja),
  });
}

export function hasLiveBudget(log: PracticeLog, stage: number, level?: string) {
  if (stage >= 6) return false;
  const maxLive = isBeginnerGrammarLevel(level) ? 12 : 8;
  if ((log.live?.length ?? 0) >= maxLive) return false;
  // For N0-N4 P3/P4 grammar discrimination, never cut off live remediation solely because the clock expired.
  if (isBeginnerGrammarLevel(level) && (stage === 2 || stage === 3)) {
    return true;
  }
  const activePeriods = periodsForLevel(level);
  const totalLimit = isBeginnerGrammarLevel(level) ? 85 * 60 : 55 * 60;
  return (
    log.seconds[stage] + 40 <= activePeriods[stage][1] * 60 &&
    log.seconds.reduce((a, b) => a + b, 0) + 40 <= totalLimit
  );
}

// Reserve calls for later speaking tasks, even if early grammar work is difficult.
const callsPerStage = [1, 3, 5, 3, 2, 4];
const beginnerCallsPerStage = [1, 3, 8, 8, 2, 4];
const pagesPerStage = [1, 1, 2, 1, 1, 2];
const beginnerPagesPerStage = [1, 1, 4, 4, 1, 2];
export function shouldConsult(
  slides: LectureSlide[],
  index: number,
  log: PracticeLog,
  a: Observation,
  level?: string,
) {
  const stage = period(slides[index]);
  const d = question(slides[index]);
  const decisions = log.decisions?.[stage] ?? [];
  const isBeginner = isBeginnerGrammarLevel(level);
  const maxCalls = (isBeginner ? beginnerCallsPerStage : callsPerStage)[stage];
  const maxPages = (isBeginner ? beginnerPagesPerStage : pagesPerStage)[stage];
  if (
    !d ||
    d.bonus ||
    d.round === 'exit' ||
    a.mark === 'group' ||
    a.mark === 'shown' ||
    !hasLiveBudget(log, stage, level) ||
    decisions.length >= maxCalls ||
    decisions.includes(d.id) ||
    (a.mark === 'self' && !a.answer)
  )
    return false;
  const prior = log.answers[d.id];
  if (prior && prior.mark !== 'shown' && prior.mark !== 'group') return false;
  const done = slides.filter((s) => period(s) === stage && question(s)?.live);
  if (done.length >= maxPages) return false;
  // Spot-check fluency after three independent successes, even without mistakes.
  if (a.mark !== 'correct' || a.hint) return true;
  const recent = log.recent?.slice(-2) ?? [];
  return (
    recent.length === 2 &&
    recent.every(
      (id) =>
        log.answers[id]?.mark === 'correct' && !log.answers[id].hint && !decisions.includes(id),
    )
  );
}

const titles = {
  repair: '对比补讲',
  extend: '换个场景',
  dialogue: '接着对话',
  retest: '独立再试',
};
export function livePage(
  source: LectureDrill,
  anchor: LectureSlide,
  content: Addition,
): LectureSlide {
  const { action, board, question: task, example, reason } = content;
  const stage = period(anchor);
  const drill: LectureDrill = {
    id: 'live-' + source.id,
    itemId: source.itemId,
    itemKind: source.itemKind,
    term: source.term,
    category: 'connection',
    bonus: true,
    ai: true,
    open: true,
    expectedSeconds: 35,
    round: stage === 5 ? 'speaking' : 'guided',
    prompt: task,
    instructionJa: task.ja,
    accept: [example.ja],
    explanation: reason.zh,
    reasonJa: reason.ja,
    live: { board, translation: example.zh },
  };
  const ask = ja(task.ja, task.zh);
  return {
    id: 'work-' + drill.id,
    kind: 'quiz_board',
    step: anchor.step,
    drill,
    phaseLabel: '实时教学',
    badgeLabel: titles[action],
    title: action === 'retest' ? titles[action] : titles[action] + ' · ' + source.term,
    cues: [
      ...board.map((l, i) => {
        const line = ja(l.ja, l.zh);
        return cue([line], i === 0 ? [zh(l.zh)] : [line], { focusIndex: i });
      }),
      cue([ask], [ask], { pauseKind: 'think', voiceRole: action === 'dialogue' ? 'B' : undefined }),
      answerCue(drill),
    ],
  };
}

// Committed pages are anchored to prepared IDs, never to mutable page indices.
export function withLivePages(slides: LectureSlide[], entries?: LiveInsertion[]) {
  if (!entries?.length) return slides;
  return slides.flatMap((anchor) => {
    const entry = entries.find((i) => i.after === anchor.id);
    if (!entry || period(anchor) === 6) return [anchor];
    const source = slides.find((s) => question(s)?.id === entry.source);
    const result = directorDecision.safeParse(entry.content);
    if (
      !source ||
      period(source) !== period(anchor) ||
      !result.success ||
      result.data.action === 'continue'
    )
      return [anchor];
    return [anchor, livePage(question(source)!, anchor, result.data)];
  });
}

export function placement(
  slides: LectureSlide[],
  index: number,
  log: PracticeLog,
  source: string,
  content: Addition,
  level?: string,
) {
  const origin = slides.findIndex((s) => question(s)?.id === source);
  const anchor = slides[index];
  if (
    origin < 0 ||
    !anchor ||
    index < origin ||
    index - origin > 4 ||
    period(slides[origin]) !== period(anchor) ||
    !hasLiveBudget(log, period(anchor), level) ||
    question(anchor)?.bonus ||
    log.live?.some((i) => i.after === anchor.id || i.source === source)
  )
    return 'discard';
  if (content.action === 'dialogue' && origin !== index) return 'discard';
  if (content.action === 'retest' && index - origin < 2) return 'later';
  return 'insert';
}
