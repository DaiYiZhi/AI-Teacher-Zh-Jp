/**
 * Pure aggregation of pronunciation attempts for the class summary.
 * No DOM, no storage — unit-testable in Node.
 */
import type { PronunciationAttemptPayload, PronunciationWord } from './types';

export interface ClassSummaryRow {
  studentNo: string;
  attemptCount: number;
  /** Average overall pronunciation score across attempts (0-100). */
  averagePronScore: number;
  /** Highest overall score across attempts (0-100). */
  bestPronScore: number;
  /** ISO timestamp of the most recent attempt. */
  lastAttemptAt: string;
  /** Distinct words scored below `weakWordThreshold`, most-missed first. */
  weakWords: string[];
}

export interface ClassSummary {
  totalAttempts: number;
  studentCount: number;
  rows: ClassSummaryRow[];
}

const WEAK_WORD_ACCURACY = 60;
const MAX_WEAK_WORDS = 5;

function collectWeakWords(attempts: PronunciationAttemptPayload[]): string[] {
  const missCounts = new Map<string, number>();
  for (const attempt of attempts) {
    const seen = new Set<string>();
    for (const word of attempt.result.words as PronunciationWord[]) {
      if (!word.word || seen.has(word.word)) continue;
      seen.add(word.word);
      if (word.accuracyScore < WEAK_WORD_ACCURACY) {
        missCounts.set(word.word, (missCounts.get(word.word) ?? 0) + 1);
      }
    }
  }
  return [...missCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_WEAK_WORDS)
    .map(([word]) => word);
}

/** Group attempts by student number and fold them into per-student rows. */
export function summarizePronunciationAttempts(
  attempts: readonly PronunciationAttemptPayload[],
): ClassSummary {
  const byStudent = new Map<string, PronunciationAttemptPayload[]>();
  for (const attempt of attempts) {
    const list = byStudent.get(attempt.studentNo);
    if (list) list.push(attempt);
    else byStudent.set(attempt.studentNo, [attempt]);
  }

  const rows: ClassSummaryRow[] = [];
  for (const [studentNo, studentAttempts] of byStudent) {
    let sum = 0;
    let best = 0;
    let lastAttemptAt = '';
    for (const attempt of studentAttempts) {
      const score = attempt.result.scores.pronScore;
      sum += score;
      if (score > best) best = score;
      if (attempt.createdAt > lastAttemptAt) lastAttemptAt = attempt.createdAt;
    }
    rows.push({
      studentNo,
      attemptCount: studentAttempts.length,
      averagePronScore: Math.round((sum / studentAttempts.length) * 10) / 10,
      bestPronScore: Math.round(best * 10) / 10,
      lastAttemptAt,
      weakWords: collectWeakWords(studentAttempts),
    });
  }

  rows.sort((a, b) => a.studentNo.localeCompare(b.studentNo));
  return { totalAttempts: attempts.length, studentCount: rows.length, rows };
}
