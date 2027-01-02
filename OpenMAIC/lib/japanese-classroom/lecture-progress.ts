import type { LectureCourse, LectureDrill, LectureSlide } from './lecture-course';
import type { LiveInsertion } from './lecture-director';
import {
  productionInstead,
  enrichment,
  periods,
  periodsForLevel,
  period,
  practicePage,
  question,
  ruleDrill,
} from './lecture-practice';
import { isBeginnerGrammarLevel } from './lesson';
import { evaluateGrammarFillReadiness, type ChoiceEvidenceItem } from './study';
import { buildBeginnerGrammarPack } from './beginner-grammar-drills';

export type Mark = 'correct' | 'wrong' | 'self' | 'again' | 'group' | 'shown';
export interface Attempt {
  mark: Mark;
  answer: string;
  hint?: boolean;
  elapsedSeconds?: number;
  confusedWith?: string;
  errorCategory?: 'direction_reversal' | 'connection_inflection' | 'other';
  skillDimension?:
    | 'recognition'
    | 'sentence_comprehension'
    | 'discrimination'
    | 'live_listening_reading'
    | 'active_production'
    | 'cold_transfer';
  retestType?: 'same_item_correction' | 'in_class_retest' | 'cross_lesson_retest';
}
export interface ReadingLogEntry {
  mode: 'mic' | 'self_report';
  score?: number;
  recognizedText?: string;
  attempts: number;
}
export interface PracticeLog {
  answers: Record<string, Attempt>;
  seen: Record<string, true>;
  seconds: number[];
  position?: string;
  extras?: Record<number, number>;
  hints?: Record<string, true>;
  live?: LiveInsertion[];
  recent?: string[];
  decisions?: Record<number, string[]>;
  directorEnabled?: boolean;
  readings?: Record<string, ReadingLogEntry>;
  phaseBreakdown?: {
    teacherModelSeconds: number;
    studentAnswerSeconds: number;
    readAloudSeconds: number;
    feedbackRetrySeconds: number;
  };
  resumeState?: {
    grammarId?: string;
    drillStage?: string;
    confusedChoices?: Record<string, string[]>;
    pendingRetestIds?: string[];
  };
}
export function emptyLog(): PracticeLog {
  return { answers: {}, seen: {}, seconds: Array(7).fill(0) };
}
export function lessonVersion(c: LectureCourse) {
  const source = JSON.stringify([
    c.program,
    c.grammar.points.map((g) =>
      g.comparisons?.length ? [g.id, g.examples, g.comparisons] : [g.id, g.examples],
    ),
    c.dialogue.lines.map((l) => l.ja),
    c.vocab.clusters.map((g) => g.items.map((w) => w.word)),
  ]);
  let h = 1;
  for (const ch of source) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return [c.unitId, c.part, c.aiEnhanced ? 'ai' : 'local', h].join('-');
}
export function needsReview(a?: Attempt) {
  return a?.mark === 'wrong' || a?.mark === 'again' || !!a?.hint;
}
export function retryFor(
  c: LectureCourse,
  d: LectureDrill,
  usedIds?: Set<string>,
): LectureDrill {
  const pool = c.program?.retryPools?.[d.itemId] ?? [];
  const unusedPoolItem = pool.find((cand) => !usedIds?.has(cand.id) && cand.id !== d.id);
  if (
    unusedPoolItem &&
    (!unusedPoolItem.choices || unusedPoolItem.choiceNotes?.length || unusedPoolItem.fullSentenceChoice) &&
    !d.listening
  ) {
    return {
      ...unusedPoolItem,
      id: 'retry-' + d.id,
      round: 'retry',
    };
  }
  const authored = c.program?.retries[d.itemId];
  if (
    authored &&
    !usedIds?.has(authored.id) &&
    (!authored.choices || authored.choiceNotes) &&
    !d.open &&
    !d.listening
  )
    return { ...authored, id: 'retry-' + d.id, round: 'retry' };
  if (isBeginnerGrammarLevel(c.level) && !d.listening && d.itemKind === 'grammar') {
    const bp = buildBeginnerGrammarPack(
      {
        unit_id: c.unitId,
        level: c.level,
        order: 1,
        theme: c.theme,
        title: c.unitTitle,
        counts: { vocab: 0, grammar: c.grammar.points.length, kanji: 0 },
        grammar: [],
        vocab: [],
        kanji: [],
      },
      c.part,
      c.grammar.points,
    );
    const localBackup = (bp.backupByItem[d.itemId] ?? []).find(
      (cand) => !usedIds?.has(cand.id) && cand.prompt.zh !== d.prompt.zh,
    );
    if (localBackup) {
      return { ...localBackup, id: 'retry-' + d.id, round: 'retry' };
    }
  }
  const g = c.grammar.points.find((p) => p.id === d.itemId);
  const card = c.vocab.clusters.flatMap((a) => a.items).find((a) => a.id === d.itemId);
  let next: LectureDrill;
  if (d.listening) {
    const line = c.dialogue.lines[d.focusLine ?? 0];
    next = {
      ...d,
      partner: undefined,
      audioOnly: line.ja,
      listening: false,
      open: true,
      prompt: { ja: '', zh: '再听原声。用自己的日语复述刚才那个人的意思。' },
      accept: [line.ja],
      choices: undefined,
      explanation: line.zh + ' ' + line.grammarNote,
    };
  } else if (g && !d.open) {
    const kinds = ['structure', 'meaning', 'identify'] as const;
    next = ruleDrill(g, c.grammar.points, kinds.find((k) => !d.id.startsWith(k))!, c.neighbors);
    const sentence = g.examples.at(-1)!;
    next = { ...next, prompt: { ja: sentence.ja, zh: '根据这句话，' + next.prompt.zh } };
    if (c.aiEnhanced) next = productionInstead(g, { ...next, round: 'retry' });
  } else if (card && !d.open) {
    next = {
      ...d,
      category: 'kana',
      wordClue: undefined,
      instructionJa: undefined,
      reasonJa: undefined,
      prompt: { ja: card.word, zh: '换个方向。写出这个词的假名，再说出搭配。' },
      choices: undefined,
      testsReading: true,
      accept: [card.reading],
      explanation: card.collocation.ja + ' · ' + card.meaningZh,
    };
    if (d.testsReading && d.prompt.ja)
      next = {
        ...next,
        testsReading: false,
        category: 'connection',
        prompt: { ja: '', zh: '看意思写回本课词语，可用假名。' + card.meaningZh },
        accept: [card.word, card.reading],
      };
  } else {
    next = {
      ...d,
      partner: undefined,
      open: true,
      prompt: {
        ja: '',
        zh: '换一个人物或时间，重新说出「' + d.term + '」的用法。对照前一次，检查是否解决了困难。',
      },
      choices: undefined,
    };
  }
  return { ...next, id: 'retry-' + d.id, round: 'retry', hintZh: undefined };
}
// Add one spaced follow-up per missed item. A second miss stays on the report.
export function withRetries(
  c: LectureCourse,
  base: LectureSlide[],
  answers: PracticeLog['answers'],
) {
  const schedule = new Map<number, LectureDrill[]>();
  const queued = new Set<string>();
  base.forEach((s, i) => {
    const d = question(s);
    if (!d || d.bonus || !needsReview(answers[d.id])) return;
    const slot = d.round === 'exit' ? 'exit:' + d.itemId : d.itemId;
    if (queued.has(slot)) return;
    queued.add(slot);
    let after = 0,
      j = i + 1;
    for (; j < base.length - 1 && after < 3; j++) if (question(base[j])) after++;
    const index = Math.min(j, base.length - 1);
    const follow = { ...retryFor(c, d), retryPeriod: period(base[index]) };
    schedule.set(index, [...(schedule.get(index) ?? []), follow]);
  });
  return base.flatMap((s, i) => [
    ...(schedule.get(i) ?? []).map((d) => practicePage(d, s.step, 'retry', '隔题回练 · 再试一次')),
    s,
  ]);
}
export function addEnrichment(
  c: LectureCourse,
  base: LectureSlide[],
  counts: PracticeLog['extras'],
) {
  if (!counts) return base;
  return base.flatMap((s, i) => {
    const p = period(s),
      n = counts[p];
    return n && base[i + 1] && period(base[i + 1]) !== p
      ? [s, ...enrichment(c, p).slice(0, n)]
      : [s];
  });
}
export function extraCount(
  slides: LectureSlide[],
  index: number,
  log: PracticeLog,
  timed: boolean,
  level?: string,
) {
  const activePeriods = level ? periodsForLevel(level) : periods;
  const maxTotal = isBeginnerGrammarLevel(level) ? 85 * 60 : 55 * 60;
  const stage = period(slides[index]);
  if (
    !slides[index + 1] ||
    period(slides[index + 1]) === stage ||
    stage === 0 ||
    stage === 6 ||
    log.extras?.[stage] !== undefined
  )
    return 0;
  const reached = slides.filter((s) => period(s) === stage && question(s));
  if (
    !reached.length ||
    !reached.every((s) => (timed ? log.seen[s.id] : log.answers[question(s)!.id]))
  )
    return 0;
  const elapsed = log.seconds.reduce((a, b) => a + b, 0);
  const budget = activePeriods.slice(0, stage + 1).reduce((n, [, m]) => n + m * 60, 0);
  const spare = Math.min(
    activePeriods[stage][1] * 60 - log.seconds[stage],
    budget - elapsed,
    maxTotal - elapsed,
  );
  const perTask = stage === 5 ? 95 : stage === 1 ? 55 : 70;
  return Math.max(0, Math.min(3, Math.floor(spare / perTask)));
}

export function buildChoiceHistory(slides: LectureSlide[], log: PracticeLog): ChoiceEvidenceItem[] {
  const out: ChoiceEvidenceItem[] = [];
  for (const s of slides) {
    const q = question(s);
    if (!q || !q.choices?.length || q.listening || q.category === 'scramble') continue;
    const a = log.answers[q.id];
    if (!a || a.mark === 'group' || a.mark === 'shown') continue;
    out.push({
      itemId: q.itemId,
      firstTryCorrect: a.mark === 'correct',
      hinted: Boolean(a.hint),
      contrastDirection: q.contrastDirection,
      readAloudCompleted: Boolean(log.readings?.[q.id]),
    });
  }
  return out;
}

export function checkSlideFillReadiness(
  slides: LectureSlide[],
  log: PracticeLog,
  drill: LectureDrill,
) {
  if (drill.drillStage !== 'progressive_fill') return null;
  const history = buildChoiceHistory(slides, log);
  if (!history.some((h) => h.itemId === drill.itemId)) return null;
  return evaluateGrammarFillReadiness(drill.itemId, history);
}

export function practiceStats(slides: LectureSlide[], log: PracticeLog) {
  const drills = slides.flatMap((s) => {
    const q = question(s);
    return q ? [q] : [];
  });
  const entries = drills.map((q) => ({ q, a: log.answers[q.id] }));
  const personal = ({ a }: { a?: Attempt }) => !!a && a.mark !== 'group' && a.mark !== 'shown';
  const required = entries.filter((e) => !e.q.bonus);
  const extras = entries.filter((e) => e.q.bonus);
  const solved = required.filter(personal);
  const scored = solved.filter((x) => !x.q.open);
  const exit = entries.filter((x) => x.q.round === 'exit' && !x.q.open);
  const correct = ({ a }: { a?: Attempt }) => a?.mark === 'correct' && !a.hint;
  const passed = exit.filter(correct).length;
  const recovered = exit.filter(
    ({ q, a }) => !correct({ a }) && correct({ a: log.answers['retry-' + q.id] }),
  ).length;
  const weak = new Map<string, string>();
  for (const { q, a } of entries) {
    if (!q.bonus && needsReview(a)) weak.set(q.itemId, q.term);
    if (
      (q.round === 'retry' || q.round === 'exit') &&
      (correct({ a }) || (q.round === 'retry' && a?.mark === 'self' && !a.hint))
    )
      weak.delete(q.itemId);
  }
  const practiced = entries.length > 0 && entries.every((e) => e.q.bonus || personal(e));
  const mastered =
    practiced && exit.length >= 4 && passed + recovered === exit.length && !weak.size;
  const watched =
    slides.every((s) => s.kind === 'summary_board' || question(s)?.bonus || log.seen[s.id]) &&
    slides.some((s) => s.kind === 'summary_board' && log.seen[s.id]);

  // Step 3 cross-lesson & 6-dimension evidence summary (keeps group/shown/self/reading strictly separated)
  const readingEntries = Object.values(log.readings ?? {});
  const micReadings = readingEntries.filter((r) => r.mode === 'mic').length;
  const selfReportReadings = readingEntries.filter((r) => r.mode === 'self_report').length;
  const confusionMap = new Map<string, number>();
  for (const { q, a } of entries) {
    if (a?.mark === 'wrong' && a.confusedWith) {
      const k = `${q.term} → ${a.confusedWith}`;
      confusionMap.set(k, (confusionMap.get(k) ?? 0) + 1);
    }
  }
  const inClassRetests = entries.filter((e) => e.q.round === 'retry' && !e.q.crossLessonRetest && personal(e));
  const crossLessonRetests = entries.filter((e) => e.q.crossLessonRetest && personal(e));
  const pendingCrossLesson = entries.filter((e) => e.q.crossLessonRetest && !personal(e));
  const shownCount = required.filter((e) => e.a?.mark === 'shown').length;
  const mixedChoices = entries.filter((e) => e.q.drillStage === 'mixed_choice' && personal(e));
  const firstFills = entries.filter((e) => e.q.drillStage === 'progressive_fill' && personal(e));

  const evidenceSummary = {
    shownCount,
    micReadings,
    selfReportReadings,
    mixedChoiceCorrect: mixedChoices.filter(correct).length,
    mixedChoiceTotal: mixedChoices.length,
    firstFillCorrect: firstFills.filter(correct).length,
    firstFillTotal: firstFills.length,
    inClassRetestPassed: inClassRetests.filter(correct).length,
    inClassRetestTotal: inClassRetests.length,
    crossLessonRetestPassed: crossLessonRetests.filter(correct).length,
    crossLessonRetestTotal: crossLessonRetests.length,
    untestedCrossLessonCount: pendingCrossLesson.length,
    frequentConfusions: [...confusionMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([pair, count]) => ({ pair, count })),
  };

  return {
    count: required.length,
    bonusCount: extras.length,
    bonusDone: extras.filter(personal).length,
    answered: solved.length,
    scored: scored.length,
    correct: scored.filter(correct).length,
    spoken: solved.filter((x) => x.q.open).length,
    group: required.filter((e) => e.a?.mark === 'group').length,
    watched,
    practiced,
    mastered,
    passed,
    recovered,
    exit: exit.length,
    weak: [...weak.values()],
    pending: entries.find((e) => !e.q.bonus && !personal(e))?.q.id,
    evidenceSummary,
  };
}
