import { describe, expect, it } from 'vitest';
import { summarizePronunciationAttempts } from '@/lib/pronunciation/summary';
import type { PronunciationAttemptPayload } from '@/lib/pronunciation/types';

function attempt(
  studentNo: string,
  pronScore: number,
  words: { word: string; accuracyScore: number }[],
  createdAt: string,
): PronunciationAttemptPayload {
  return {
    payloadVersion: 1,
    classId: 'class-1',
    studentNo,
    createdAt,
    result: {
      referenceText: words.map((w) => w.word).join(' '),
      recognizedText: words.map((w) => w.word).join(' '),
      language: 'en-US',
      scores: {
        pronScore,
        accuracyScore: pronScore,
        fluencyScore: pronScore,
        completenessScore: pronScore,
      },
      words: words.map((w) => ({
        word: w.word,
        accuracyScore: w.accuracyScore,
        errorType: 'None',
        offsetMs: 0,
        durationMs: 0,
        phonemes: [],
      })),
    },
  };
}

describe('summarizePronunciationAttempts', () => {
  it('groups by student and averages scores', () => {
    const summary = summarizePronunciationAttempts([
      attempt('2', 80, [{ word: 'りんご', accuracyScore: 90 }], '2026-01-01T00:00:00.000Z'),
      attempt('2', 90, [{ word: 'りんご', accuracyScore: 85 }], '2026-01-02T00:00:00.000Z'),
      attempt('1', 60, [{ word: 'みかん', accuracyScore: 40 }], '2026-01-03T00:00:00.000Z'),
    ]);

    expect(summary.totalAttempts).toBe(3);
    expect(summary.studentCount).toBe(2);
    expect(summary.rows.map((r) => r.studentNo)).toEqual(['1', '2']);
    const two = summary.rows.find((r) => r.studentNo === '2')!;
    expect(two.attemptCount).toBe(2);
    expect(two.averagePronScore).toBe(85);
    expect(two.bestPronScore).toBe(90);
    expect(two.lastAttemptAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('surfaces weak words below the accuracy threshold', () => {
    const summary = summarizePronunciationAttempts([
      attempt('1', 70, [{ word: 'つ', accuracyScore: 30 }], '2026-01-01T00:00:00.000Z'),
      attempt('1', 70, [{ word: 'つ', accuracyScore: 25 }], '2026-01-02T00:00:00.000Z'),
      attempt('1', 70, [{ word: 'し', accuracyScore: 59 }], '2026-01-03T00:00:00.000Z'),
    ]);
    expect(summary.rows[0].weakWords).toContain('つ');
    expect(summary.rows[0].weakWords).toContain('し');
  });
});
