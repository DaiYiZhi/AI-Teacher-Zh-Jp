import { describe, expect, it } from 'vitest';
import {
  isPronunciationAttemptPayload,
  parseAzurePronunciationResult,
} from '@/lib/pronunciation/types';

const SAMPLE = JSON.stringify({
  RecognitionStatus: 'Success',
  DisplayText: 'Good morning.',
  NBest: [
    {
      Lexical: 'good morning',
      Display: 'Good morning.',
      PronunciationAssessment: {
        AccuracyScore: 88,
        FluencyScore: 92,
        CompletenessScore: 100,
        PronScore: 90.5,
        ProsodyScore: 80,
      },
      Words: [
        {
          Word: 'good',
          Offset: 700000,
          Duration: 2600000,
          PronunciationAssessment: { AccuracyScore: 95, ErrorType: 'None' },
          Phonemes: [
            { Phoneme: 'g', PronunciationAssessment: { AccuracyScore: 98 } },
            { Phoneme: 'ʊ', PronunciationAssessment: { AccuracyScore: 92 } },
          ],
        },
        {
          Word: 'morning',
          Offset: 3400000,
          Duration: 5700000,
          PronunciationAssessment: { AccuracyScore: 52, ErrorType: 'Mispronunciation' },
          Phonemes: [],
        },
      ],
    },
  ],
});

describe('parseAzurePronunciationResult', () => {
  it('parses scores, words and phonemes', () => {
    const result = parseAzurePronunciationResult(SAMPLE, 'Good morning.', 'en-US');
    expect(result).not.toBeNull();
    expect(result!.scores.pronScore).toBe(90.5);
    expect(result!.scores.accuracyScore).toBe(88);
    expect(result!.scores.prosodyScore).toBe(80);
    expect(result!.recognizedText).toBe('Good morning.');
    expect(result!.words).toHaveLength(2);
    expect(result!.words[0].word).toBe('good');
    expect(result!.words[0].phonemes).toHaveLength(2);
    expect(result!.words[1].errorType).toBe('Mispronunciation');
    // Azure ticks (100 ns) → ms
    expect(result!.words[0].offsetMs).toBe(70);
    expect(result!.words[0].durationMs).toBe(260);
  });

  it('falls back to the reference text when DisplayText is absent', () => {
    const result = parseAzurePronunciationResult(
      JSON.stringify({ NBest: [{ PronunciationAssessment: { PronScore: 1 }, Words: [] }] }),
      'こんにちは',
      'ja-JP',
    );
    expect(result!.recognizedText).toBe('こんにちは');
  });

  it('returns null on malformed or empty input', () => {
    expect(parseAzurePronunciationResult(null, 'x', 'en-US')).toBeNull();
    expect(parseAzurePronunciationResult('not json', 'x', 'en-US')).toBeNull();
    expect(parseAzurePronunciationResult('{}', 'x', 'en-US')).toBeNull();
  });
});

describe('isPronunciationAttemptPayload', () => {
  const valid = {
    payloadVersion: 1,
    classId: 'class-1',
    studentNo: '12',
    createdAt: new Date().toISOString(),
    result: {
      referenceText: 'hi',
      recognizedText: 'hi',
      language: 'en-US',
      scores: {
        pronScore: 90,
        accuracyScore: 90,
        fluencyScore: 90,
        completenessScore: 90,
      },
      words: [],
    },
  };

  it('accepts a well-formed payload', () => {
    expect(isPronunciationAttemptPayload(valid)).toBe(true);
  });

  it('rejects a missing student number', () => {
    expect(isPronunciationAttemptPayload({ ...valid, studentNo: '' })).toBe(false);
  });

  it('rejects a wrong payload version', () => {
    expect(isPronunciationAttemptPayload({ ...valid, payloadVersion: 2 })).toBe(false);
  });
});
