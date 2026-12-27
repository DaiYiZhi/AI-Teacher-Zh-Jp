import { describe, it, expect } from 'vitest';
import {
  auditChoices,
  evaluateReview,
  orderedReasons,
  parseContrasts,
} from '@/lib/japanese-classroom/grammar-review';
import { quizCues, lecturePlayback } from '@/lib/japanese-classroom/lecture-narration';
import { groupQuestions, type LectureQuestion } from '@/lib/japanese-classroom/lecture-exercises';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';

const q: LectureDrill = {
  id: 'case',
  round: 'guided',
  itemId: 'gr-n4-235',
  itemKind: 'grammar',
  term: 'んです',
  category: 'connection',
  prompt: { ja: '明日は休み（　）。', zh: '礼貌地说明为什么不必去公司，并明确表达解释语气。' },
  accept: ['なんです'],
  choices: ['です', 'なんです', 'なんだ'],
  explanation: '不要把答案发回审题提示词。',
  japaneseChoices: true,
};
const review = {
  n: 17,
  fair: true,
  options: [
    {
      choice: 'なんだ',
      fits: false,
      plausible: true,
      zh: '表达解释，但结尾为简体，适合朋友交谈。',
      ja: '説明ですが、普通体です。',
    },
    {
      choice: 'です',
      fits: false,
      plausible: true,
      zh: '礼貌地陈述事实，没有标明解释语气。',
      ja: '丁寧に事実を言う形です。',
    },
    {
      choice: 'なんです',
      fits: true,
      plausible: true,
      zh: '休み是名词，先加な再接说明形式，礼貌地补充缘由。',
      ja: '名詞に「な」を付け、理由を丁寧に説明します。',
    },
  ],
};
const pair = {
  left: { ja: '明日は休みです。', zh: '陈述明天放假。', focus: 'です' },
  right: { ja: '明日は休みなんです。', zh: '用明天放假解释原因。', focus: 'なんです' },
  differenceZh: '事实相同，后者多了说明背景的语气。',
  differenceJa: '二つ目は事情を説明しています。',
};
describe('independent review of grammar contrasts', () => {
  it('requires the same sentence skeleton and an actual change to the target', () => {
    const rows = [
      pair,
      pair,
      { ...pair, left: { ...pair.left, ja: '昨日は仕事です。' } },
      { ...pair, left: { ...pair.left, focus: 'ます' } },
    ];
    expect(parseContrasts(rows, '〜んです')).toEqual([pair]);
    expect(parseContrasts(rows, 'から')).toEqual([]);
  });
  it('gives the reviewer only the question, shuffles independently from explanations, and presents one spoken explanation after submission', async () => {
    const reviews = await auditChoices(
      [{ n: 17, question: q }],
      async ({ input }) => {
        expect(input.questions).toEqual([
          {
            n: 17,
            prompt: q.prompt,
            options: q.choices!.map((choice) => ({
              choice,
              sentence: '明日は休み' + choice + '。',
            })),
          },
        ]);
        expect(JSON.stringify(input)).not.toContain(q.explanation);
        return [review];
      },
      new AbortController().signal,
    );
    const notes = reviews.get(17);
    if (!notes || typeof notes === 'string') throw Error(String(notes));
    const marked = { ...q, choiceNotes: notes };
    const paper: LectureQuestion = { ...marked, unitId: 'N4-01', part: 1, kind: 'grammar' };
    for (const v of [1, 5, 10]) {
      const shuffled = groupQuestions([paper], v)[0];
      expect(orderedReasons(shuffled).map((x) => x.choice)).toEqual(shuffled.choices);
      expect(orderedReasons(shuffled).find((x) => x.correct)?.choice).toBe('なんです');
    }
    const cues = quizCues(marked, '練習', '辨析');
    expect(cues).toHaveLength(2);
    const reveal = cues[1];
    expect(reveal.revealAnswer).toBe(true);
    expect(reveal.focusIndex).toBeUndefined();
    for (const jp of [false, true]) {
      const text = lecturePlayback(reveal, jp)
        .speech.map((x) => x.text)
        .join('');
      expect(text.split('明日は休みなんです。')).toHaveLength(2);
      for (const note of review.options.filter((r) => !r.fits))
        expect(text).not.toContain(jp ? note.ja : note.zh);
      expect(text).toContain(jp ? review.options[2].ja : q.explanation);
      expect(
        lecturePlayback(cues[0], jp)
          .speech.map((x) => x.text)
          .join(''),
      ).not.toContain(q.explanation);
    }
  });
  it('rejects semantic giveaways, nonunique answers, dissent, missing options, stale indices and empty reasons', () => {
    const change = (patch: Partial<(typeof review.options)[number]>) => ({
      ...review,
      options: [{ ...review.options[0], ...patch }, ...review.options.slice(1)],
    });
    for (const r of [
      change({ fits: true }),
      change({ plausible: false }),
      change({ choice: 'です' }),
      change({ zh: '第三项不正确。' }),
      change({ ja: '' }),
      change({ zh: review.options[2].zh }),
      { ...review, options: review.options.slice(0, 2) },
      { ...review, fair: false },
      { ...review, options: review.options.map((o) => ({ ...o, fits: o.choice === 'です' })) },
    ]) {
      expect(typeof evaluateReview(q, r)).toBe('string');
    }
  });
  it('fails closed for a missing review and honors cancellation', async () => {
    const signal = new AbortController();
    expect(
      typeof (await auditChoices([{ n: 17, question: q }], async () => [], signal.signal)).get(17),
    ).toBe('string');
    signal.abort();
    await expect(
      auditChoices([{ n: 17, question: q }], async () => [review], signal.signal),
    ).rejects.toThrow();
  });
});
