/**
 * Pronunciation-assessment domain types (M1).
 *
 * These are provider-neutral: the browser Azure Speech SDK adapter in
 * `./azure-client` produces them, the runtime layer in `./runtime` persists
 * them, and the `pronunciation` scene renderer displays them. Nothing here
 * touches the network or the DOM, so the parser is unit-testable in Node.
 */

/** Word-level error classification reported by Azure. */
export type PronunciationErrorType =
  | 'None'
  | 'Omission'
  | 'Insertion'
  | 'Mispronunciation'
  | 'UnexpectedBreak'
  | 'MissingBreak'
  | 'Monotone'
  | (string & {});

export interface PronunciationPhoneme {
  /** Expected phoneme symbol; empty when the locale reports scores only. */
  phoneme: string;
  accuracyScore: number;
}

export interface PronunciationWord {
  word: string;
  accuracyScore: number;
  errorType: PronunciationErrorType;
  /** Start offset in milliseconds (Azure reports 100-ns ticks). */
  offsetMs: number;
  /** Duration in milliseconds. */
  durationMs: number;
  phonemes: PronunciationPhoneme[];
}

export interface PronunciationScores {
  /** Overall pronunciation score (0-100). */
  pronScore: number;
  accuracyScore: number;
  fluencyScore?: number;
  completenessScore: number;
  /** Only present when prosody assessment is enabled and supported. */
  prosodyScore?: number;
}

export interface PronunciationAssessmentResult {
  referenceText: string;
  recognizedText: string;
  /** BCP-47 locale the assessment ran in. */
  language: string;
  scores: PronunciationScores;
  words: PronunciationWord[];
  /** Independent acoustic observations from Japanese phoneme recognition. */
  phoneComparison?: {
    expected: string[];
    heard: string[];
    edits: { at: number; expected: string; heard: string }[];
  };
}

/** Granularity accepted by the provider. */
export type PronunciationGranularity = 'Phoneme' | 'Word' | 'FullText';

export interface PronunciationAssessOptions {
  referenceText: string;
  language: string;
  granularity?: PronunciationGranularity;
  enableMiscue?: boolean;
  enableProsodyAssessment?: boolean;
}

// ---------------------------------------------------------------------------
// Payload persisted in the runtime store (one record per attempt)
// ---------------------------------------------------------------------------

export const PRONUNCIATION_PAYLOAD_VERSION = 1;

export interface PronunciationAttemptPayload {
  payloadVersion: typeof PRONUNCIATION_PAYLOAD_VERSION;
  /** Class/session the attempt belongs to (M1: one per classroom device). */
  classId: string;
  /** Assistant-entered student number the attempt is attributed to. */
  studentNo: string;
  /** Logical target id within the scene, when the attempt came from a target. */
  targetId?: string;
  sceneId?: string;
  result: PronunciationAssessmentResult;
  createdAt: string;
}

/** Structural guard for {@link PronunciationAttemptPayload}. */
export function isPronunciationAttemptPayload(
  payload: unknown,
): payload is PronunciationAttemptPayload {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  if (p.payloadVersion !== PRONUNCIATION_PAYLOAD_VERSION) return false;
  if (typeof p.classId !== 'string' || p.classId.length === 0) return false;
  if (typeof p.studentNo !== 'string' || p.studentNo.length === 0) return false;
  if (typeof p.createdAt !== 'string' || p.createdAt.length === 0) return false;
  if (typeof p.result !== 'object' || p.result === null) return false;
  const result = p.result as Record<string, unknown>;
  if (typeof result.referenceText !== 'string') return false;
  if (typeof result.language !== 'string') return false;
  if (typeof result.scores !== 'object' || result.scores === null) return false;
  if (!Array.isArray(result.words)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Azure Speech SDK / REST JSON result parsing (pure)
// ---------------------------------------------------------------------------

interface AzureWordJson {
  Word?: unknown;
  Offset?: unknown;
  Duration?: unknown;
  PronunciationAssessment?: { AccuracyScore?: unknown; ErrorType?: unknown } | null;
  Phonemes?: unknown;
}

interface AzureNBestJson {
  PronunciationAssessment?: Record<string, unknown> | null;
  Text?: unknown;
  Display?: unknown;
  Lexical?: unknown;
  Words?: unknown;
}

interface AzureResultJson {
  RecognitionStatus?: unknown;
  DisplayText?: unknown;
  NBest?: unknown;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Azure reports time in 100-nanosecond ticks; convert to milliseconds. */
function ticksToMs(value: unknown): number {
  return Math.round(num(value) / 10_000);
}

function parseWords(raw: unknown): PronunciationWord[] {
  if (!Array.isArray(raw)) return [];
  const words: PronunciationWord[] = [];
  for (const entry of raw as AzureWordJson[]) {
    if (!entry || typeof entry !== 'object') continue;
    const pa = entry.PronunciationAssessment ?? {};
    const phonemes: PronunciationPhoneme[] = [];
    if (Array.isArray(entry.Phonemes)) {
      for (const ph of entry.Phonemes as AzureWordJson[]) {
        if (!ph || typeof ph !== 'object') continue;
        const phPa = ph.PronunciationAssessment ?? {};
        phonemes.push({
          phoneme: str((ph as Record<string, unknown>).Phoneme),
          accuracyScore: num(phPa.AccuracyScore),
        });
      }
    }
    words.push({
      word: str(entry.Word),
      accuracyScore: num(pa.AccuracyScore),
      errorType: str(pa.ErrorType, 'None') as PronunciationErrorType,
      offsetMs: ticksToMs(entry.Offset),
      durationMs: ticksToMs(entry.Duration),
      phonemes,
    });
  }
  return words;
}

/**
 * Parse the JSON payload Azure returns (as a string) into the provider-neutral
 * {@link PronunciationAssessmentResult}. Tolerant by design: missing optional
 * fields default to zero/empty instead of throwing, so a partially-supported
 * locale (e.g. `ja-JP`, which returns phoneme scores without names) still
 * yields a usable result. Returns `null` when the payload is not an object or
 * carries no scoring data at all.
 */
export function parseAzurePronunciationResult(
  rawJson: string | null | undefined,
  referenceText: string,
  language: string,
): PronunciationAssessmentResult | null {
  if (!rawJson || typeof rawJson !== 'string') return null;
  let parsed: AzureResultJson;
  try {
    parsed = JSON.parse(rawJson) as AzureResultJson;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const nbest = Array.isArray(parsed.NBest) ? (parsed.NBest as AzureNBestJson[]) : [];
  const best = nbest.find((entry) => entry && typeof entry === 'object');
  if (!best) return null;

  const pa = best.PronunciationAssessment ?? {};
  const scores: PronunciationScores = {
    pronScore: num(pa.PronScore),
    accuracyScore: num(pa.AccuracyScore),
    fluencyScore: num(pa.FluencyScore),
    completenessScore: num(pa.CompletenessScore),
  };
  if (typeof pa.ProsodyScore === 'number') scores.prosodyScore = num(pa.ProsodyScore);

  const recognizedText = str(
    parsed.DisplayText ?? best.Display ?? best.Text ?? best.Lexical,
    referenceText,
  );

  return {
    referenceText,
    recognizedText,
    language,
    scores,
    words: parseWords(best.Words),
  };
}

/** Overall pass/fail against a threshold (0-100). */
export function isPronunciationPass(
  result: PronunciationAssessmentResult,
  passThreshold: number,
): boolean {
  return result.scores.pronScore >= passThreshold;
}
