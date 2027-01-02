import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditChoices } from '@/lib/japanese-classroom/grammar-review';
import {
  auditBidirectionalChoiceGroup,
  auditOnboardingFormLocks,
  japaneseLessonArtifactSchema,
  recomputeArtifactScorecard,
} from '@/lib/japanese-classroom/harness';
import { buildLectureCourse, buildLectureSlides } from '@/lib/japanese-classroom/lecture-course';
import { makeUnitLesson } from '@/lib/japanese-classroom/hour-lesson';
import {
  beginnerPeriods,
  periods,
  periodsForLevel,
  question,
} from '@/lib/japanese-classroom/lecture-practice';
import { hasLiveBudget, shouldConsult } from '@/lib/japanese-classroom/lecture-director';
import { answerCue, lecturePlayback, quizCues } from '@/lib/japanese-classroom/lecture-narration';
import { emptyLog, practiceStats, retryFor } from '@/lib/japanese-classroom/lecture-progress';
import { evaluateGrammarFillReadiness } from '@/lib/japanese-classroom/study';
import { referenceSentence } from '@/lib/japanese-classroom/answer-guide';
import { readUnitGuide } from '@/lib/japanese-classroom/workspace-bridge';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
} from '@/lib/japanese-classroom/workspace-bridge';

const root = resolve('..');
const readUnit = (rel: string) =>
  JSON.parse(readFileSync(join(root, 'curriculum', rel + '.json'), 'utf8')) as WorkspaceUnitFile;
const catalog = (
  JSON.parse(readFileSync(join(root, 'curriculum', 'index.json'), 'utf8')) as {
    units: WorkspaceUnitSummary[];
  }
).units.filter((u) => u.order > 0);

describe('N0-N4 Japanese grammar harness redesign acceptance suite', () => {
  it('uses unified 90m schedule for N0-N4 and keeps 60m for N3-N1', async () => {
    expect(beginnerPeriods.map(([, m]) => m)).toEqual([5, 10, 25, 30, 7, 8, 5]);
    expect(beginnerPeriods.reduce((s, [, m]) => s + m, 0)).toBe(90);
    expect(periods.reduce((s, [, m]) => s + m, 0)).toBe(60);
    expect(periodsForLevel('N0')).toBe(beginnerPeriods);
    expect(periodsForLevel('N5')).toBe(beginnerPeriods);
    expect(periodsForLevel('N4')).toBe(beginnerPeriods);
    expect(periodsForLevel('N3')).toBe(periods);

    const n401 = readUnit('N4/N4-01');
    const n501 = readUnit('N5/N5-01');
    const g4 = await readUnitGuide(root, n401);
    const g5 = await readUnitGuide(root, n501);
    expect(g4?.guide.parts).toHaveLength(2);
    expect(g5?.guide.parts).toHaveLength(2);
  });

  it('audits real cached N5-05 and N5-08 artifacts truthfully without hiding gaps in bonus or open fallbacks', () => {
    const n505Path = join(process.cwd(), 'data', 'japanese-lectures', 'harness', 'N5-05-part1', 'artifact.json');
    if (existsSync(n505Path)) {
      const parsed = japaneseLessonArtifactSchema.parse(JSON.parse(readFileSync(n505Path, 'utf8')));
      const sc = recomputeArtifactScorecard(parsed, root);
      expect(sc.allMaterialGrammarCovered).toBe(4);
      expect(sc.mandatoryGrammarCovered).toBe(2);
      expect(sc.missingMandatoryEncounters.join(' ')).toContain('など');
      expect(sc.missingMandatoryEncounters.join(' ')).toContain('しか');
    }

    const n508Path = join(process.cwd(), 'data', 'japanese-lectures', 'harness', 'N5-08-part1', 'artifact.json');
    if (existsSync(n508Path)) {
      const parsed = japaneseLessonArtifactSchema.parse(JSON.parse(readFileSync(n508Path, 'utf8')));
      const sc = recomputeArtifactScorecard(parsed, root);
      expect(sc.choiceFallbackGaps.join(' ')).toMatch(/たが/u);
    }
  });

  it('enforces N0-07 unlocked verb-form locks and starts with full-sentence bidirectional choices', () => {
    const n007 = readUnit('N0/N0-07');
    const course = buildLectureCourse(n007, 1, catalog);
    const slides = buildLectureSlides(course);
    const drills = slides.map(question).filter((d): d is NonNullable<typeof d> => Boolean(d));

    const guidedChoices = drills.filter((d) => d.round === 'guided' && d.fullSentenceChoice);
    expect(guidedChoices.length).toBeGreaterThanOrEqual(4);
    expect(auditBidirectionalChoiceGroup(guidedChoices, 'gr-n0-25')).toBe(true);
    expect(auditBidirectionalChoiceGroup(guidedChoices, 'gr-n0-26')).toBe(true);

    const allJa = guidedChoices.flatMap((d) => [...(d.choices ?? []), d.accept[0]]);
    expect(auditOnboardingFormLocks(allJa, n007.onboarding)).toEqual([]);

    // Injecting an un-unlocked te-form / nai-form / ta-form into N0-07 MUST trigger Gate lock
    expect(auditOnboardingFormLocks(['ここで待ってください。'], n007.onboarding).length).toBeGreaterThan(0);
    expect(auditOnboardingFormLocks(['本を読まないです。'], n007.onboarding).length).toBeGreaterThan(0);
    expect(auditOnboardingFormLocks(['昨日駅へ行ったんです。'], n007.onboarding).length).toBeGreaterThan(0);
  });

  it('delivers N5-05 bidirectional shika/mo full-sentence choices and rotated predicate-blank fills', () => {
    const n505 = readUnit('N5/N5-05');
    const course = buildLectureCourse(n505, 1, catalog);
    const drills = buildLectureSlides(course)
      .map(question)
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

    const shikaChoices = drills.filter((d) => d.itemId === 'gr-n5-80' && d.fullSentenceChoice);
    expect(shikaChoices.length).toBeGreaterThanOrEqual(3);
    expect(shikaChoices.some((d) => d.accept[0] === 'あと五分しかありません。')).toBe(true);
    expect(shikaChoices.some((d) => d.accept[0] === 'あと五分もあります。')).toBe(true);
    expect(auditBidirectionalChoiceGroup(shikaChoices, 'gr-n5-80')).toBe(true);

    const shikaFills = drills.filter(
      (d) => d.itemId === 'gr-n5-80' && d.drillStage === 'progressive_fill',
    );
    expect(shikaFills.some((d) => d.accept.includes('持っていません'))).toBe(true);
  });

  it('delivers N4-01 bidirectional contrasts, cross-lesson retest in part 2, and full-sentence blind audit support', async () => {
    const n401 = readUnit('N4/N4-01');
    const p1Lesson = makeUnitLesson(n401, 1, []);
    expect(p1Lesson.durationMinutes).toBe(90);
    expect(p1Lesson.sections[3].exercises![0].fullSentenceChoice).toBe(true);
    expect(p1Lesson.sections[3].exercises!.some((e) => e.accept[0] === '機械が動かないんです。')).toBe(true);
    expect(p1Lesson.sections[3].exercises!.some((e) => e.accept[0] === '機械が動かなかったんです。')).toBe(true);
    expect(p1Lesson.sections[3].exercises!.some((e) => e.accept[0] === '今日は休みだから、家にいます。')).toBe(true);
    expect(p1Lesson.sections[3].exercises!.some((e) => e.accept[0] === '今日は休みなんです。')).toBe(true);
    expect(p1Lesson.sections[3].backupExercises!.length).toBeGreaterThanOrEqual(2);

    const p2Course = buildLectureCourse(n401, 2, catalog);
    const p2Drills = buildLectureSlides(p2Course)
      .map(question)
      .filter((d): d is NonNullable<typeof d> => Boolean(d));
    expect(p2Drills.some((d) => d.crossLessonRetest && d.itemId === 'gr-n4-235')).toBe(true);

    const q = p2Drills.find((d) => d.fullSentenceChoice && d.choices && d.choices.length >= 2)!;
    expect(referenceSentence(q)).toBe(q.accept[0]);
    const reviews = await auditChoices(
      [{ n: 1, question: q }],
      async ({ input }) => {
        const sent = (input.questions as { options: { choice: string; sentence: string }[] }[])[0].options;
        expect(sent.every((o) => o.sentence === o.choice)).toBe(true);
        return [];
      },
      new AbortController().signal,
    );
    expect(typeof reviews.get(1)).toBe('string');
  });

  it('adds read-aloud pause on answerCue for correct Japanese sentence only, and separates self-report from mic score', () => {
    const n401 = readUnit('N4/N4-01');
    const course = buildLectureCourse(n401, 1, catalog);
    const slides = buildLectureSlides(course);
    const choice = slides.map(question).find((d) => d?.fullSentenceChoice)!;
    const cues = quizCues(choice, '練習', '整句选择');
    expect(cues).toHaveLength(2);
    const ans = answerCue(choice);
    expect(ans.revealAnswer).toBe(true);
    expect(ans.pauseKind).toBe('repeat');
    expect(ans.repeatTargetJa).toBe(choice.accept[0]);
    const spokenJa = lecturePlayback(ans, true).speech.map((l) => l.text).join('');
    expect(spokenJa).toContain(choice.accept[0]);
    for (const wrong of choice.choices!.filter((c) => c !== choice.accept[0])) {
      expect(spokenJa).not.toContain(wrong);
    }

    // Teacher playback / group confirm NEVER logs personal reading automatically
    const log = emptyLog();
    log.answers[choice.id] = { mark: 'group', answer: '' };
    expect(practiceStats(slides, log).evidenceSummary.micReadings).toBe(0);
    expect(practiceStats(slides, log).evidenceSummary.selfReportReadings).toBe(0);

    // Self-report tracked separately from mic score
    log.readings = { [choice.id]: { mode: 'self_report', attempts: 1 } };
    expect(practiceStats(slides, log).evidenceSummary.selfReportReadings).toBe(1);
    expect(practiceStats(slides, log).evidenceSummary.micReadings).toBe(0);
  });

  it('gates progressive fill per grammar item by 4/5 unhinted bidirectional choices + read-aloud', () => {
    // Only one direction correct -> NOT ready
    const oneDir = evaluateGrammarFillReadiness('gr-n4-235', [
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
    ]);
    expect(oneDir.ready).toBe(false);

    // Both directions + 4/5 + read-aloud -> READY
    const bothDirs = evaluateGrammarFillReadiness(
      'gr-n4-235',
      [
        { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
        { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'counterpart', readAloudCompleted: true },
        { itemId: 'gr-n4-235', firstTryCorrect: false, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
        { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
        { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'counterpart', readAloudCompleted: true },
      ],
      { requireReadAloud: true },
    );
    expect(bothDirs.ready).toBe(true);

    // Passing gr-n4-235 does NOT unlock gr-n4-109
    const otherGrammar = evaluateGrammarFillReadiness('gr-n4-109', [
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'target', readAloudCompleted: true },
      { itemId: 'gr-n4-235', firstTryCorrect: true, hinted: false, contrastDirection: 'counterpart', readAloudCompleted: true },
    ]);
    expect(otherGrammar.ready).toBe(false);
  });

  it('keeps N0-N4 live remediation active past 60m and 90m during P3/P4 without skipping required items', () => {
    const n401 = readUnit('N4/N4-01');
    const course = buildLectureCourse(n401, 1, catalog);
    const slides = buildLectureSlides(course);
    const p3Idx = slides.findIndex((s) => question(s)?.round === 'guided');

    const logAt60 = emptyLog();
    logAt60.seconds = [5 * 60, 10 * 60, 45 * 60, 0, 0, 0, 0]; // 60 minutes total
    expect(hasLiveBudget(logAt60, 2, 'N4')).toBe(true);
    expect(shouldConsult(slides, p3Idx, logAt60, { mark: 'wrong', answer: 'x' }, 'N4')).toBe(true);

    const logAt95 = emptyLog();
    logAt95.seconds = [5 * 60, 10 * 60, 45 * 60, 35 * 60, 0, 0, 0]; // 95 minutes total
    expect(hasLiveBudget(logAt95, 3, 'N4')).toBe(true);

    // retryFor draws a fresh beginner backup full-sentence choice when available
    const missed = question(slides[p3Idx])!;
    const ret = retryFor(course, missed);
    expect(ret.fullSentenceChoice).toBe(true);
    expect(ret.prompt.zh).not.toBe(missed.prompt.zh);
  });
});
