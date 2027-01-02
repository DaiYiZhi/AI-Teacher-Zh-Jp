import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  anchorsMatch,
  evaluateLessonGate,
  isBeginnerGrammarLevel,
  lesson,
  type RecordedTurn,
} from '@/lib/japanese-classroom/lesson';
import {
  makeUnitLesson,
  partCount,
  splitUnit,
  pacePreparedLesson,
} from '@/lib/japanese-classroom/hour-lesson';
import { demoLessons } from '@/lib/japanese-classroom/demo';
import {
  checkAnswer,
  earnsTask,
  nextQuestion,
  required,
  studyState,
  taskCount,
} from '@/lib/japanese-classroom/study';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
} from '@/lib/japanese-classroom/workspace-bridge';
import { loadWorkspaceUnit } from '@/lib/japanese-classroom/workspace-bridge';

function read(path: string) {
  return JSON.parse(readFileSync('../' + path, 'utf8'));
}
const unit: WorkspaceUnitFile = read('curriculum/N4/N4-01.json');
const material = makeUnitLesson(unit, 1, []);
const teacher = { ja: 'はい。', zh: '继续。', correction: '', masterySignal: 'passed' as const };
const record = (turns: RecordedTurn[] = []) => ({
  turns,
  scores: {},
  answers: {} as Record<string, number>,
});
function turn(step: number, task: number): RecordedTurn {
  return {
    step,
    task,
    sectionTitle: material.sections[step].title,
    teacher,
    event: 'student_speech',
    student: '機械が動かないんです。' + task,
  };
}

describe('one-hour lesson scheduling', () => {
  it('keeps unit coverage while bounding load across the whole catalog', () => {
    const index = read('curriculum/index.json');
    for (const meta of index.units as WorkspaceUnitSummary[]) {
      if (!meta.order) continue;
      const u: WorkspaceUnitFile = read(meta.file);
      const count = partCount(u.counts);
      const words = new Set<string>(),
        grammar = new Set<string>();
      for (let part = 1; part <= count; part++) {
        const scope = splitUnit(u, part);
        scope.grammar.forEach((g) => grammar.add(g.id));
        scope.vocab.forEach((v) => words.add(v.id));
        expect(scope.grammar.length).toBeLessThanOrEqual(5);
        expect(scope.vocab.length).toBeLessThanOrEqual(16);
        const m = lesson.parse(makeUnitLesson(u, part, []));
        expect(m.sections.reduce((sum, s) => sum + s.durationMinutes!, 0)).toBe(
          isBeginnerGrammarLevel(u.level) ? 90 : 60,
        );
        expect(m.sections[3].exercises!.length).toBeGreaterThanOrEqual(8);
        expect(m.sections[6].exercises!.length).toBeGreaterThanOrEqual(4);
        expect(m.sections[4].examples.length).toBe(6);
      }
      expect(words.size).toBe(u.vocab.length);
      expect(grammar.size).toBe(u.grammar.length);
    }
  }, 15000);

  it('has separate aims and inputs for both station classes and valid AI rewrite anchors', async () => {
    const second = await loadWorkspaceUnit('N4-01', 2);
    expect(second?.instantLesson.part).toBe(2);
    expect(second?.instantLesson.sections[2].examples).not.toEqual(material.sections[2].examples);
    expect(
      anchorsMatch(second!.outlineText, {
        title: unit.title,
        lessons: [{ title: unit.title, anchor: 'N4-01', focus: unit.theme }],
      }),
    ).toBe(true);
    expect(await loadWorkspaceUnit('N4-01', 3)).toBeNull();
    const rewritten = lesson.parse(pacePreparedLesson(demoLessons[0], second!.instantLesson));
    expect(rewritten.part).toBe(2);
    expect(rewritten.sections[6].exercises).toEqual(second!.instantLesson.sections[6].exercises);
    for (const demo of demoLessons)
      expect(lesson.parse(pacePreparedLesson(demo)).durationMinutes).toBe(60);
  });

  it('adapts inside a phase, revisits errors and gives the final five minutes priority', () => {
    const fast = record([turn(2, 0), turn(2, 1)]);
    expect(studyState(material, fast, 2, { 2: 40 }).mode).toBe('transfer');
    expect(studyState(material, fast, 3, { 2: 40 }).mode).toBe('normal');
    const slow = record(fast.turns.map((t) => ({ ...t, event: 'hint_request', task: undefined })));
    expect(studyState(material, slow, 2, {}).mode).toBe('support');
    const work = record(Array.from({ length: 6 }, (_, i) => turn(5, i)));
    expect(studyState(material, work, 5, { 3: 1000 }).extension).toBe(true);
    expect(studyState(material, work, 5, { 3: 5100 }).extension).toBe(false);
    expect(studyState(material, work, 5, { 3: 5200 }).mode).toBe('compact');
    const struggled = { ...record(), errors: { '3/0': 2, '3/3': 1 } };
    expect(studyState(material, struggled, 5, {}).pacing.instruction).toContain('動かない');
  });

  it('separates choice, free fill, retry and independent speech', () => {
    const drill = material.sections[3];
    const fillIdx = drill.exercises!.findIndex((e) => !e.choices && e.prompt.zh.includes('動きません'));
    expect(fillIdx).toBeGreaterThanOrEqual(0);
    expect(checkAnswer(drill.exercises![fillIdx], 'ウゴカナイ。')).toBe(true);
    expect(checkAnswer(drill.exercises![fillIdx], '動きません')).toBe(false);
    const answers: Record<string, number> = { '3/0': 0 };
    expect(nextQuestion(drill, 3, answers, 0)).toBe(1);
    drill.exercises!.forEach((_, i) => {
      if (i) answers['3/' + i] = 1;
    });
    expect(nextQuestion(drill, 3, answers)).toBe(0);
    expect(taskCount(drill, 3, { ...record(), answers }, 80)).toBe(drill.exercises!.length - 1);
    for (const event of [
      'hint_request',
      'pronunciation_result',
      'quiz_answer',
      'explain_unknown_words',
    ])
      expect(earnsTask(material.sections[5], event, '初めてなんです', teacher, [], 5)).toBe(false);
    expect(
      earnsTask(material.sections[5], 'student_speech', 'わかりました。', teacher, [], 5),
    ).toBe(false);
    expect(
      earnsTask(
        material.sections[5],
        'student_speech',
        turn(5, 0).student,
        teacher,
        [turn(5, 0)],
        5,
      ),
    ).toBe(false);
  });

  it('a skip or two remediations cannot replace speech, even after solving all quizzes', () => {
    const state = record();
    material.sections.forEach((s, step) => {
      s.exercises?.forEach((_, i) => {
        state.answers[step + '/' + i] = 1;
      });
      if ([1, 2, 4].includes(step))
        for (let i = 0; i < required(s); i++) state.turns.push(turn(step, i));
    });
    const result = () => evaluateLessonGate({ ...state, material, remediationRounds: 2 });
    expect(result().decision).toBe('HOLD');
    for (let i = 0; i < 6; i++) state.turns.push(turn(5, i));
    expect(result().decision).toBe('PASS');
    expect(result().dimensions.pronunciation).toBe('borderline');
    expect(result().metrics.turnsCount).toBe(6);
    expect(evaluateLessonGate({ ...record(), material, remediationRounds: 2 }).decision).toBe(
      'HOLD',
    );
  });
});
