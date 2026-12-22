import { describe, expect, it } from 'vitest';
import { course, tracks, guideSchema, packSchema, answerKey } from '@/lib/english-classroom/course';
import { check } from '@/lib/english-classroom/practice';
import {
  buildTutorial,
  removeTerm,
  exampleParts,
  summarise,
  reviewSteps,
  type Mark,
} from '@/lib/english-classroom/tutorial';

describe('extended English tutorials', () => {
  it('builds vocabulary, complementary input, oral practice, transfer tasks and an exit check for both full routes', () => {
    for (const track of tracks) {
      const totals = new Set<number>();
      const dictionary = new Set<string>();
      for (const unit of course(track)) {
        const plan = buildTutorial(unit, track);
        const phases = Array.from({ length: 7 }, (_, i) => plan.steps.filter((t) => t.phase === i));
        totals.add(plan.steps.length);
        expect(
          plan.times.reduce((a, b) => a + b, 0),
          unit.id,
        ).toBe(90);
        expect(phases.every((p) => p.length)).toBe(true);
        expect(phases[1].length).toBe(plan.lines.length);
        expect(plan.lines.length).toBeGreaterThanOrEqual(8);
        expect(new Set(plan.lines.map((l) => answerKey(l[1]))).size).toBe(plan.lines.length);
        expect(phases[3].filter((t) => t.mode === 'listen')).toHaveLength(3);
        expect(phases[3].filter((t) => t.mode === 'read')).toHaveLength(3);
        expect(phases[3].at(-1)?.mode).toBe('speak');
        expect(phases[4].map((t) => t.round)).toEqual([0, 1, 2, 3, 4]);
        expect(phases[6].map((t) => t.pack.items[t.index].kind)).toEqual([
          'choice',
          'gap',
          'gap',
          'gap',
          'choice',
          'open',
        ]);
        if (unit.minWords) {
          expect(phases[0][0].mode).toBe('write');
          expect(phases[5].filter((t) => t.mode === 'core')).toHaveLength(1);
          expect(plan.times[5]).toBeGreaterThanOrEqual(unit.minWords === 250 ? 40 : 20);
        } else {
          expect(phases[0][0].pack).not.toEqual(phases[5][0].pack);
        }
        for (const line of plan.lines) {
          dictionary.add(answerKey(line[1]));
          if (
            exampleParts(line).join('') !== line[0] ||
            removeTerm(line).replace('___', line[1]).toLowerCase() !== line[0].toLowerCase()
          )
            throw new Error('Invalid vocabulary example in ' + unit.id + ': ' + line[0]);
        }
        for (const { pack, index } of plan.steps) {
          const q = pack.items[index];
          if (
            !packSchema.safeParse(pack).success ||
            check(q, q.answer) !== (q.kind === 'open' ? null : true)
          )
            throw new Error('Malformed or ungradeable exercise in ' + unit.id + ' ' + q.prompt);
          if (q.kind === 'choice' && !q.choices?.includes('NOT GIVEN')) {
            expect(q.choices).toHaveLength(4);
          }
        }
      }
      expect(Math.min(...totals)).toBeGreaterThanOrEqual(29);
      expect(Math.max(...totals)).toBeLessThanOrEqual(40);
      expect(dictionary.size).toBeGreaterThan(1000);
    }
  }, 30000);
  it('queues one repair per missed task and keeps the first-attempt and the final outcomes separate', () => {
    const plan = buildTutorial(course('Academic')[0], 'Academic');
    const marks: Mark[] = plan.steps.map((step) =>
      step.pack.items[step.index].kind === 'open' ? 'self' : 'correct',
    );
    const wrong = plan.steps.findIndex((step) => step.phase === 1);
    marks[wrong] = 'missed';
    marks[0] = 'review';
    const { retry, correct, objective } = summarise(plan, marks);
    expect(correct).toBe(objective - 1);
    expect(retry.map((q) => q.retryOf)).toEqual([0, wrong]);
    expect(retry[1].pack.items[0].kind).toBe('gap');
    expect(retry[1].pack.items[0].answer).toBe(plan.steps[wrong].word![1]);
    const final: Mark[] = [...marks, 'self', 'missed'];
    expect(reviewSteps(plan, final)).toHaveLength(2);
    expect(summarise(plan, final).recovered).toBe(1);
    expect(summarise(plan, final).missed[0].retryOf).toBe(wrong);
    expect(summarise(plan, [...marks, 'self', 'correct']).missed).toEqual([]);
  });
  it('mixes an AI lesson with local practice and a distinct second scenario, with optional controlled five-turn tasks', () => {
    const unit = course('Academic')[0];
    const scenario = '新学期的第一天，你要介绍自己并记住同桌的名字。';
    const rehearsal = [
      '先用一句话向新同桌打招呼。',
      '请向对方说出自己的名字。',
      '换一个句式把自己的名字再说一次。',
      '问他叫什么名字并等候回应。',
      '把开场和回应连成一段完整对话。',
    ];
    const guide = guideSchema.parse({ ...unit, scenario, rehearsal });
    const plan = buildTutorial(unit, 'Academic', 0, unit.packs[1], guide);
    expect(plan.steps[0].pack).toEqual(unit.packs[1]);
    expect(plan.steps.find((t) => t.phase === 5)?.pack).not.toEqual(unit.packs[1]);
    expect(plan.steps.filter((t) => t.phase === 4).map((t) => t.pack.items[0].prompt)).toEqual(
      rehearsal,
    );
    expect(guideSchema.safeParse({ ...guide, rehearsal: rehearsal.slice(1) }).success).toBe(false);
    expect(
      guideSchema.safeParse({ ...guide, rehearsal: Array(5).fill(rehearsal[0]) }).success,
    ).toBe(false);
    expect(buildTutorial(unit, 'Academic', 0, unit.packs[1], guide)).toEqual(plan);
  });
  it('uses different language practice for parallel academic and general training writing', () => {
    const a = course('Academic').find((l) => l.id === 'transport-message')!;
    const b = course('General Training').find((l) => l.id === a.id)!;
    expect(buildTutorial(a, 'Academic').lines.map((l) => l[1])).toContain('whereas');
    expect(buildTutorial(b, 'General Training').lines.map((l) => l[1])).toContain('request');
  });
});
