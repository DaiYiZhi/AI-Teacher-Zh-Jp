import { describe, expect, it } from 'vitest';
import type { LectureDrill, LectureSlide } from '@/lib/japanese-classroom/lecture-course';
import {
  directorContext,
  directorDecision,
  placement,
  shouldConsult,
  withLivePages,
  type LiveInsertion,
} from '@/lib/japanese-classroom/lecture-director';
import { lecturePlayback } from '@/lib/japanese-classroom/lecture-narration';
import { practicePage, question } from '@/lib/japanese-classroom/lecture-practice';
import { emptyLog, practiceStats } from '@/lib/japanese-classroom/lecture-progress';

const sample: LectureDrill = {
  id: 'one',
  term: 'に／で',
  itemKind: 'grammar',
  itemId: 'particles',
  category: 'connection',
  prompt: { ja: '駅（　）待ちます。', zh: '填入助词。' },
  accept: ['で'],
  explanation: '等人是动作。',
};
const slides: LectureSlide[] = ['one', 'two', 'three', 'four', 'five', 'six'].map((id) =>
  practicePage({ ...sample, id }, 'grammar', 'guided', id),
);
slides.push(
  practicePage(
    { ...sample, id: 'exam', prompt: { ja: 'SECRET', zh: '测验' } },
    'summary',
    'exit',
    'SECRET',
  ),
);
const repair: LiveInsertion['content'] = {
  action: 'repair',
  board: [
    { ja: '最後の言葉を見てください。', zh: '看看句末。' },
    { ja: '駅にいます。', zh: '在车站。' },
    { ja: '駅で待ちます。', zh: '在车站等。' },
  ],
  question: { ja: 'どこで本を読みますか。', zh: '你在哪里看书？' },
  example: { ja: '家で読みます。', zh: '在家看书。' },
  reason: { ja: '読む場所には「で」を使います。', zh: '读书的地点用「で」。' },
};
const missed = { answer: 'に', mark: 'wrong' } as const;
const correct = { answer: 'で', mark: 'correct' } as const;

describe('live lesson decisions', () => {
  it('keeps required work and score unchanged and pauses before a narrated answer', () => {
    const log = emptyLog();
    const planned = withLivePages(slides, [
      { source: 'one', after: slides[1].id, content: repair },
    ]);
    const extra = planned[2];
    expect(planned.filter((s) => s !== extra)).toEqual(slides);
    expect(question(extra)).toMatchObject({ open: true, bonus: true, accept: ['家で読みます。'] });
    expect(shouldConsult(planned, 2, log, missed)).toBe(false);
    log.answers['live-one'] = { mark: 'again', answer: '' };
    expect(practiceStats(planned, log)).toEqual({
      ...practiceStats(slides, log),
      bonusCount: 1,
      bonusDone: 1,
    });
    expect(extra.cues.at(-2)?.pauseKind).toBe('think');
    expect(extra.cues.at(-1)?.revealAnswer).toBe(true);
    const jp = extra.cues.flatMap((c) => lecturePlayback(c, true).speech);
    expect(jp.every((s) => s.lang === 'ja')).toBe(true);
    expect(jp.map((s) => s.text)).toEqual(
      [...repair.board, repair.question, repair.example, repair.reason].map((l) => l.ja),
    );
    expect(lecturePlayback(extra.cues.at(-1)!, true).captions[0].zh).toBe(repair.example.zh);
    expect(lecturePlayback(extra.cues[0], false).speech[0].lang).toBe('zh');
  });
  it('defers a retest, expires outdated replies and refuses to intrude into the exam', () => {
    const log = emptyLog();
    const later = { ...repair, action: 'retest' as const, board: [] };
    expect(placement(slides, 0, log, 'one', later)).toBe('later');
    expect(placement(slides, 2, log, 'one', later)).toBe('insert');
    expect(placement(slides, 1, log, 'one', { ...repair, action: 'dialogue' })).toBe('discard');
    expect(placement(slides, 5, log, 'one', repair)).toBe('discard');
    expect(placement(slides, 6, log, 'six', repair)).toBe('discard');
    log.seconds[2] = 750;
    expect(placement(slides, 1, log, 'one', repair)).toBe('discard');
  });
  it('looks for mistakes, hints and runs of correct answers without disclosing exam data', () => {
    const log = emptyLog();
    expect(shouldConsult(slides, 0, log, correct)).toBe(false);
    expect(shouldConsult(slides, 0, log, missed)).toBe(true);
    expect(shouldConsult(slides, 0, log, { ...correct, hint: true })).toBe(true);
    for (const mark of ['group', 'shown'] as const)
      expect(shouldConsult(slides, 0, log, { ...correct, mark })).toBe(false);
    expect(shouldConsult(slides, 6, log, missed)).toBe(false);
    log.recent = ['one', 'two'];
    log.answers = { one: correct, two: correct };
    expect(shouldConsult(slides, 2, log, correct)).toBe(true);
    log.recent.unshift('exam');
    log.answers.exam = { answer: 'SECRET', mark: 'correct' };
    const ctx = directorContext({ unitId: 'N4-01', part: 1 }, 'ja_only', slides, 3, log, missed);
    expect(ctx.recent.length).toBe(2);
    expect(JSON.stringify(ctx)).not.toContain('SECRET');
  });
  it('consults during comparison only once and reserves later phases for speaking', () => {
    const log = emptyLog();
    const pending = { mark: 'submitted', answer: '駅で待ちます。', hint: false } as const;
    expect(shouldConsult(slides, 0, log, pending)).toBe(true);
    log.decisions = { 2: ['one'] };
    expect(shouldConsult(slides, 0, log, { ...pending, mark: 'again' })).toBe(false);
    log.decisions[2] = ['one', 'two', 'three', 'four', 'five'];
    expect(shouldConsult(slides, 5, log, missed)).toBe(false);
    const speaking = practicePage({ ...sample, open: true }, 'dialogue', 'speaking', '対話');
    expect(shouldConsult([speaking], 0, log, pending)).toBe(true);
  });
  it('fails closed on malformed or repeated model output', () => {
    expect(directorDecision.safeParse(repair).success).toBe(true);
    for (const bad of [
      { ...repair, action: 'skip' },
      { ...repair, board: [] },
      { ...repair, question: repair.example },
      { ...repair, reason: { ja: '请看这里。', zh: '请看这里。' } },
      { ...repair, action: 'retest' },
    ])
      expect(directorDecision.safeParse(bad).success).toBe(false);
  });
});
