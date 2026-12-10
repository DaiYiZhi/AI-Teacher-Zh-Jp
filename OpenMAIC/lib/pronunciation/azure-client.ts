/**
 * Browser Speech SDK adapter for Azure pronunciation assessment.
 *
 * The Node Speech SDK cannot capture a microphone, so assessment runs in the
 * browser. The subscription key stays server-side: this module fetches a
 * short-lived token from `/api/pronunciation/token` and feeds it to
 * `SpeechConfig.fromAuthorizationToken`.
 *
 * The SDK is imported dynamically so it never enters the server bundle.
 */
import {
  parseAzurePronunciationResult,
  type PronunciationAssessOptions,
  type PronunciationAssessmentResult,
} from './types';

type SpeechSdk = typeof import('microsoft-cognitiveservices-speech-sdk');

let sdkPromise: Promise<SpeechSdk> | undefined;

function loadSpeechSdk(): Promise<SpeechSdk> {
  sdkPromise ??= import('microsoft-cognitiveservices-speech-sdk');
  return sdkPromise;
}

interface PronunciationToken {
  token: string;
  region: string;
}

// The server caches its token for ~9 minutes; refresh the client copy a minute
// early so a token never expires mid-utterance.
const CLIENT_TOKEN_TTL_MS = 8 * 60 * 1000;

let cachedToken: PronunciationToken | undefined;
let cachedTokenExpiresAt = 0;

async function requestToken(): Promise<PronunciationToken> {
  const response = await fetch('/api/pronunciation/token', { method: 'POST' });
  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    token?: string;
    region?: string;
    error?: string;
  } | null;
  if (!response.ok || !data?.success || !data.token || !data.region) {
    throw new Error(data?.error || `Failed to obtain a pronunciation token (${response.status})`);
  }
  return { token: data.token, region: data.region };
}

/** Get (and cache) a short-lived token for the browser SDK. */
export async function getPronunciationToken(forceRefresh = false): Promise<PronunciationToken> {
  if (!forceRefresh && cachedToken && cachedTokenExpiresAt > Date.now()) return cachedToken;
  const token = await requestToken();
  cachedToken = token;
  cachedTokenExpiresAt = Date.now() + CLIENT_TOKEN_TTL_MS;
  return token;
}

/** Test seam: clear the cached token. */
export function resetPronunciationTokenCache(): void {
  cachedToken = undefined;
  cachedTokenExpiresAt = 0;
}

interface SpeechRecognitionResultLike {
  reason: number;
  properties?: { getProperty(name: string | number): string | undefined };
}

function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /401|403|unauthorized|forbidden/i.test(message);
}

async function recognizeOnce(
  options: PronunciationAssessOptions,
): Promise<PronunciationAssessmentResult> {
  const sdk = await loadSpeechSdk();
  const { token, region } = await getPronunciationToken();

  const speechConfig = sdk.SpeechConfig.fromAuthorizationToken(token, region);
  speechConfig.speechRecognitionLanguage = options.language;

  const audioConfig = sdk.AudioConfig.fromDefaultMicrophoneInput();
  const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig);

  const assessmentConfig = sdk.PronunciationAssessmentConfig.fromJSON(
    JSON.stringify({
      referenceText: options.referenceText,
      gradingSystem: 'HundredMark',
      granularity: options.granularity ?? 'Phoneme',
      enableMiscue: options.enableMiscue ?? true,
      ...(options.enableProsodyAssessment ? { enableProsodyAssessment: true } : {}),
    }),
  );
  assessmentConfig.applyTo(recognizer);

  try {
    const result = await new Promise<SpeechRecognitionResultLike>((resolve, reject) => {
      recognizer.recognizeOnceAsync(
        (r) => resolve(r as unknown as SpeechRecognitionResultLike),
        (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
      );
    });

    if (result.reason === sdk.ResultReason.NoMatch) {
      throw new Error('No speech detected. Please try again.');
    }
    if (result.reason === sdk.ResultReason.Canceled) {
      const details = sdk.CancellationDetails.fromResult(
        result as unknown as Parameters<typeof sdk.CancellationDetails.fromResult>[0],
      );
      throw new Error(details?.errorDetails || 'Speech recognition was canceled');
    }

    const json = result.properties?.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult);
    const parsed = parseAzurePronunciationResult(json, options.referenceText, options.language);
    if (!parsed) throw new Error('Pronunciation assessment returned no usable result');
    return parsed;
  } finally {
    recognizer.close();
    audioConfig.close();
    speechConfig.close();
  }
}

/**
 * Capture one utterance from the default microphone and score its
 * pronunciation against `options.referenceText`. Resolves once the learner
 * stops speaking. Retries once with a fresh token if the cached one is stale.
 */
export async function assessPronunciation(
  options: PronunciationAssessOptions,
): Promise<PronunciationAssessmentResult> {
  try {
    return await recognizeOnce(options);
  } catch (error) {
    if (!isAuthError(error)) throw error;
    resetPronunciationTokenCache();
    return recognizeOnce(options);
  }
}
