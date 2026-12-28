import { guideBreakdown, referencePlayback, zh } from '@/lib/japanese-classroom/lecture-narration';
import { describe, it, expect } from 'vitest';
import {
  briefReason,
  referenceSentence,
  detailSchema,
  validDetail,
} from '@/lib/japanese-classroom/answer-guide';
import { answerCue, lecturePlayback } from '@/lib/japanese-classroom/lecture-narration';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';
const question: LectureDrill = {
  id: 'q',
  term: 'へ',
  itemId: 'gr-n5-73',
  itemKind: 'grammar',
  category: 'connection',
  prompt: { ja: '駅（　）道です。', zh: '选出方向修饰名词时的接续。' },
  accept: ['への'],
  japaneseChoices: true,
  choices: ['への', 'へと', 'には'],
  explanation: '「駅への道です。」方向短语需要加「の」修饰名词。',
};
const guide = detailSchema.parse({
  translation: '明天早上去公园。',
  kana: 'あしたのあさ、こうえんへいきます。',
  chunks: [
    { ja: '明日の朝', zh: '时间短语' },
    { ja: '公園へ', zh: '移动方向' },
    { ja: '行きます', zh: '礼貌形式' },
  ],
  pointZh: '「へ」指出方向。',
  pointJa: '「へ」は方向を示します。',
  variation: { ja: '明日の朝、学校へ行きます。', zh: '把目的地换成学校。' },
});
describe('answer presentation', () => {
  it('restores a full sentence and explains the rule once', () => {
    const jp = referenceSentence(question);
    expect(jp).toBe('駅への道です。');
    expect(briefReason(question)).toBe('方向短语需要加「の」修饰名词。');
    const speech = lecturePlayback(answerCue(question), false).speech.map((l) => l.text);
    expect(speech).toEqual(['选第 1 项。', jp, briefReason(question)]);
  });
  it('does not treat a Chinese rule containing kana as a Japanese answer', () => {
    const q = {
      ...question,
      prompt: { ja: '', zh: '接续方式' },
      japaneseChoices: false,
      choices: ['名词 + が', '名词 + は'],
      accept: ['名词 + が'],
    };
    expect(referenceSentence(q)).toBe('');
    expect(answerCue(q).jaOnlyText).not.toContain('名词');
  });
  it('binds the expanded lesson to exactly the reference and a different variation', () => {
    const sentence = '明日の朝、公園へ行きます。';
    expect(validDetail(guide, sentence)).toBe(true);
    expect(validDetail({ ...guide, chunks: guide.chunks.slice(1) }, sentence)).toBe(false);
    expect(validDetail({ ...guide, chunks: [...guide.chunks].reverse() }, sentence)).toBe(false);
    expect(validDetail({ ...guide, variation: { ja: sentence, zh: '重复' } }, sentence)).toBe(
      false,
    );
    const cue = answerCue({
      ...question,
      open: true,
      choices: undefined,
      accept: [sentence],
      answerGuide: guide,
    });
    expect(cue.jaOnlyText).toContain(guide.pointJa);
    expect(cue.bilingual.at(-1)?.text).toBe(guide.pointZh);
  });
});

describe('teaching mode in reference explanations', () => {
  it('requires Japanese explanations for every phrase and variant in immersion mode', () => {
    const sentence = '明日の朝、公園へ行きます。';
    expect(validDetail(guide, sentence, 'ja_only')).toBe(false);
    expect(validDetail(guide, sentence, 'bilingual')).toBe(true);
    const annotated = detailSchema.parse({
      ...guide,
      chunks: guide.chunks.map((chunk) => ({ ...chunk, noteJa: 'ここは文の一部です。' })),
      variation: { ...guide.variation, noteJa: '行き先を変えました。' },
    });
    expect(validDetail(annotated, sentence, 'ja_only')).toBe(true);
    const mixed = detailSchema.parse({
      ...annotated,
      chunks: annotated.chunks.map((chunk) => ({ ...chunk, noteJa: '这是中文讲解。' })),
    });
    expect(validDetail(mixed, sentence, 'ja_only')).toBe(false);
  });
  it('retains Chinese as a caption only, even for mixed or legacy playback lines', () => {
    const annotated = detailSchema.parse({
      ...guide,
      chunks: guide.chunks.map((chunk) => ({ ...chunk, noteJa: 'ここに注目しましょう。' })),
      variation: { ...guide.variation, noteJa: '行き先を変えました。' },
    });
    const jp = referencePlayback([...guideBreakdown(annotated, true), zh('这条不应朗读。')], true);
    expect(jp.speech.every((l) => l.lang === 'ja')).toBe(true);
    expect(jp.speech.map((l) => l.text)).toContain('行き先を変えました。');
    expect(jp.speech.map((l) => l.text)).toContain(guide.pointJa);
    expect(jp.captions.some((c) => c.zh === guide.pointZh)).toBe(true);
    const old = referencePlayback(guideBreakdown(guide, true), true);
    expect(old.speech.every((l) => l.lang === 'ja')).toBe(true);
    const bilingual = referencePlayback(guideBreakdown(guide, false), false);
    expect(bilingual.speech.map((l) => l.text)).toContain(guide.pointZh);
  });
});
