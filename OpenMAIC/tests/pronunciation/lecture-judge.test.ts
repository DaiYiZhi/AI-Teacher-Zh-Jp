import { describe, expect, it } from 'vitest';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';
import { judgeTask, localVerdict } from '@/lib/japanese-classroom/lecture-judge';

const gap: LectureDrill = {
  id: 'word',
  itemId: 'train',
  itemKind: 'vocab',
  term: '地下鉄',
  round: 'words',
  category: 'connection',
  prompt: { ja: '今日は（　）でデパートに行きます。', zh: '填入合适的词。' },
  accept: ['地下鉄', 'ちかてつ'],
  explanation: '乘坐地铁。',
};
describe('lecture assistant', () => {
  it('accepts recall, dictated kana and full sentences but not a substring or a set of guesses', () => {
    for (const answer of [
      '地下鉄',
      'ちかてつ',
      'チカテツです。',
      '今日は地下鉄でデパートに行きます。',
      '今日は ちかてつ でデパートに行きます',
    ]) {
      expect(localVerdict(gap, answer, false, true)).toBe('correct');
    }
    for (const answer of ['地下鉄じゃありません', '地下鉄駅', 'バス、地下鉄']) {
      expect(localVerdict(gap, answer, false, true)).toBe('review');
    }
    expect(localVerdict(gap, 'バス\nちかてつ', true, false)).toBe('correct');
    expect(localVerdict(gap, 'バス、地下鉄', true, false)).toBe('correct');
    expect(localVerdict(gap, '地下鉄じゃありません', true, false)).toBe('different');
  });
  it('asks the model only for semantic questions without silently grading missing audio', () => {
    expect(localVerdict(gap, ' ', false, true)).toBe('empty');
    expect(localVerdict(gap, 'バス', false, true)).toBe('review');
    expect(localVerdict(gap, 'バス', false, false)).toBe('different');
    expect(localVerdict({ ...gap, round: 'exit', open: true }, 'バス', true, true)).toBe('unclear');
    expect(
      localVerdict({ ...gap, round: 'mixed', choices: ['地下鉄', 'バス'] }, 'バス', true, true),
    ).toBe('wrong');
    expect(judgeTask(gap, 'バス', 'ja_only', false)).toMatchObject({
      kind: 'word',
      answer: 'バス',
      teachingMode: 'ja_only',
      classroom: false,
    });
  });
});
