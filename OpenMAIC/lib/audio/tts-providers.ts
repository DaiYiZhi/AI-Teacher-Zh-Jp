/**
 * TTS (Text-to-Speech) Provider Implementation
 *
 * Factory pattern for routing TTS requests to appropriate provider implementations.
 * Follows the same architecture as lib/ai/providers.ts for consistency.
 *
 * Currently Supported Providers:
 * - OpenAI TTS: https://platform.openai.com/docs/guides/text-to-speech
 * - Azure TTS: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/text-to-speech
 * - GLM TTS: https://docs.bigmodel.cn/cn/guide/models/sound-and-video/glm-tts
 * - Qwen TTS: https://bailian.console.aliyun.com/
 * - MiniMax TTS: https://platform.minimaxi.com/docs/api-reference/speech-t2a-http
 * - Doubao TTS: https://www.volcengine.com/docs/6561/1257543
 * - ElevenLabs TTS: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
 * - Browser Native: Web Speech API (client-side only)
 *
 * HOW TO ADD A NEW PROVIDER:
 *
 * 1. Add provider ID to TTSProviderId in lib/audio/types.ts
 *    Example: | 'elevenlabs-tts'
 *
 * 2. Add provider configuration to lib/audio/constants.ts
 *    Example:
 *    'elevenlabs-tts': {
 *      id: 'elevenlabs-tts',
 *      name: 'ElevenLabs',
 *      requiresApiKey: true,
 *      defaultBaseUrl: 'https://api.elevenlabs.io/v1',
 *      icon: '/logos/elevenlabs.svg',
 *      voices: [...],
 *      supportedFormats: ['mp3', 'pcm'],
 *      speedRange: { min: 0.5, max: 2.0, default: 1.0 }
 *    }
 *
 * 3. Implement provider function in this file
 *    Pattern: async function generateXxxTTS(config, text): Promise<TTSGenerationResult>
 *    - Validate config and build API request
 *    - Handle API authentication (apiKey, headers)
 *    - Convert provider-specific parameters (voice, speed, format)
 *    - Return { audio: Uint8Array, format: string }
 *
 *    Example:
 *    async function generateElevenLabsTTS(
 *      config: TTSModelConfig,
 *      text: string
 *    ): Promise<TTSGenerationResult> {
 *      const baseUrl = config.baseUrl || TTS_PROVIDERS['elevenlabs-tts'].defaultBaseUrl;
 *
 *      const response = await fetch(`${baseUrl}/text-to-speech/${config.voice}`, {
 *        method: 'POST',
 *        headers: {
 *          'xi-api-key': config.apiKey!,
 *          'Content-Type': 'application/json',
 *        },
 *        body: JSON.stringify({
 *          text,
 *          model_id: 'eleven_multilingual_v2',
 *          voice_settings: {
 *            stability: 0.5,
 *            similarity_boost: 0.75,
 *          }
 *        }),
 *      });
 *
 *      if (!response.ok) {
 *        throw new Error(`ElevenLabs TTS API error: ${response.statusText}`);
 *      }
 *
 *      const arrayBuffer = await response.arrayBuffer();
 *      return {
 *        audio: new Uint8Array(arrayBuffer),
 *        format: 'mp3',
 *      };
 *    }
 *
 * 4. Add case to generateTTS() switch statement
 *    case 'elevenlabs-tts':
 *      return await generateElevenLabsTTS(config, text);
 *
 * 5. Add i18n translations in lib/i18n.ts
 *    providerElevenLabsTTS: { zh: 'ElevenLabs TTS', en: 'ElevenLabs TTS' }
 *
 * Error Handling Patterns:
 * - Always validate API key if requiresApiKey is true
 * - Throw descriptive errors for API failures
 * - Include response.statusText or error messages from API
 * - For client-only providers (browser-native), throw error directing to client-side usage
 *
 * API Call Patterns:
 * - Direct API: Use fetch with appropriate headers and body format (recommended for better encoding support)
 * - SSML: For Azure-like providers requiring SSML markup
 * - URL-based: For providers returning audio URL (download in second step)
 */

import type { TTSModelConfig } from './types';
import { isCustomTTSProvider } from './types';
import {
  DEFAULT_MOSS_TTS_MODEL,
  DEFAULT_MOSS_VOICE,
  DOUBAO_TTS_2_MODEL,
  DOUBAO_TTS_3_MODEL,
  isQwenCloneVoice,
  QWEN_TTS_REALTIME_MODEL,
  resolveDoubaoResourceId,
  resolveTTSModelForVoice,
  TTS_PROVIDERS,
} from './constants';
import { downloadAudio, QwenVoiceCloneError, synthesizeQwenVoiceClone } from './qwen-voice-clone';
import { evictQwenVoiceRegistrationMemo } from './qwen-voice-clone-registration';
import { splitConcatenatedJsonObjects } from './json-stream';
import {
  VOXCPM_VLLM_MODEL_ID,
  VOXCPM_AUTO_VOICE_ID,
  normalizeVoxCPMBackend,
  type VoxCPMProviderOptions,
} from './voxcpm';
import { createLogger } from '@/lib/logger';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import { ttsRequestTimeoutMs } from '@/lib/server/tts-timeout';

const log = createLogger('TTSProviders');

/**
 * Every server-side provider request goes through the strict redirect +
 * pinned-DNS helper under the address policy the route resolved (strict public
 * for a client BYOK URL, operator policy for a server-managed provider).
 */
function ttsFetch(
  publicOnly: boolean | undefined,
  url: string,
  init: RequestInit,
): Promise<Response> {
  // `publicOnly` is the route's server-side decision: a client BYOK target is
  // pinned to the strict public policy; a server-managed/default target falls
  // back to the process-wide ALLOW_LOCAL_NETWORKS behavior.
  return audioProviderFetch(url, init, {
    allowLocalNetworks: publicOnly ? false : undefined,
    synthesis: true,
  });
}

/**
 * Result of TTS generation
 */
export interface TTSGenerationResult {
  audio: Uint8Array;
  format: string;
}

/**
 * Thrown when a TTS provider returns a rate-limit / concurrency-quota error.
 * Allows downstream consumers to distinguish rate-limit errors from other TTS failures.
 *
 * TODO: The API route currently catches all errors uniformly as GENERATION_FAILED.
 * This class enables future retry/backoff logic without changing the throw sites.
 */
export class TTSRateLimitError extends Error {
  constructor(
    public readonly provider: string,
    message: string,
  ) {
    super(message);
    this.name = 'TTSRateLimitError';
  }
}

/** Neutral identity for ordinary Qwen TTS failures (never VC-branded). */
export class QwenTTSError extends Error {
  readonly code = 'QWEN_TTS_ERROR';
  readonly httpStatus: number;

  constructor(message: string, httpStatus = 502) {
    super(message);
    this.name = 'QwenTTSError';
    this.httpStatus = httpStatus;
  }
}

/**
 * Thrown when a TTS provider responds with HTTP 200 but returns a non-audio body
 * (such as HTML error page, web front-end response, or JSON without an audioUrl).
 * Prevents non-audio bytes from being stored, referenced, or billed.
 */
export class TTSInvalidResponseError extends Error {
  readonly code = 'TTS_INVALID_RESPONSE';
  readonly httpStatus: number;

  constructor(
    public readonly provider: string,
    message: string,
    httpStatus = 502,
  ) {
    super(message);
    this.name = 'TTSInvalidResponseError';
    this.httpStatus = httpStatus;
  }
}

/**
 * Thrown when a single TTS provider request exceeds {@link ttsRequestTimeoutMs}.
 * Distinct from `AbortSignal`-driven cancellation (session cancel): a timeout
 * is a provider failure the caller may retry.
 */
export class TTSRequestTimeoutError extends Error {
  constructor(
    public readonly provider: string,
    message: string,
  ) {
    super(message);
    this.name = 'TTSRequestTimeoutError';
  }
}

/** Combine the caller's cancel signal with the per-request timeout. */
function ttsRequestSignal(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

/** True when `signal` aborted because the per-request timeout fired. */
function isTimeoutSignal(signal: AbortSignal): boolean {
  return (
    signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
  );
}

/**
 * Map an upstream HTTP 429 to a typed {@link TTSRateLimitError} so the API route
 * can surface it as 429 instead of a generic 500. Call right after an
 * `!response.ok` check, before building the provider-specific error message.
 */
export function throwIfTtsRateLimited(provider: string, status: number): void {
  if (status === 429) {
    throw new TTSRateLimitError(provider, `${provider} TTS rate limit exceeded (HTTP 429)`);
  }
}

/**
 * Generate speech using specified TTS provider
 *
 * Every provider request is created with a signal that combines the caller's
 * cancel signal (`config.signal`) with the per-request timeout, so a session
 * cancel aborts the in-flight fetch within seconds and a hung provider fails
 * with {@link TTSRequestTimeoutError} instead of hanging forever.
 */
export async function generateTTS(
  config: TTSModelConfig,
  text: string,
): Promise<TTSGenerationResult> {
  const provider = TTS_PROVIDERS[config.providerId as keyof typeof TTS_PROVIDERS];

  // Validate API key if required (only for built-in providers with known config)
  if (provider?.requiresApiKey && !config.apiKey) {
    throw new Error(`API key required for TTS provider: ${config.providerId}`);
  }

  const timeoutMs = ttsRequestTimeoutMs(config.longForm);
  const signal = ttsRequestSignal(timeoutMs, config.signal);
  try {
    switch (config.providerId) {
      case 'openai-tts':
        return await generateOpenAITTS(config, text, signal);

      case 'azure-tts':
        return await generateAzureTTS(config, text, signal);

      case 'glm-tts':
        return await generateGLMTTS(config, text, signal);

      case 'qwen-tts':
        return await generateQwenTTS(config, text, signal);

      case 'voxcpm-tts':
        return await generateVoxCPMTTS(config, text, signal);

      case 'minimax-tts':
        return await generateMiniMaxTTS(config, text, signal);
      case 'moss-tts':
        return await generateMossTTS(config, text, signal);
      case 'doubao-tts':
        return await generateDoubaoTTS(config, text, signal);
      case 'elevenlabs-tts':
        return await generateElevenLabsTTS(config, text, signal);

      case 'lemonade-tts':
        return await generateLemonadeTTS(config, text, signal);

      case 'browser-native-tts':
        throw new Error(
          'Browser Native TTS must be handled client-side using Web Speech API. This provider cannot be used on the server.',
        );

      default:
        if (isCustomTTSProvider(config.providerId)) {
          return await generateOpenAITTS(config, text, signal);
        }
        throw new Error(`Unsupported TTS provider: ${config.providerId}`);
    }
  } catch (error) {
    // A caller cancel must propagate as-is so the enclosing run treats it as an
    // interruption, not a provider failure.
    if (config.signal?.aborted) throw error;
    if (isTimeoutSignal(signal)) {
      throw new TTSRequestTimeoutError(
        config.providerId,
        `TTS request timed out after ${timeoutMs}ms (provider ${config.providerId}) — the provider did not respond. Retry the tool call.`,
      );
    }
    throw error;
  }
}

/**
 * OpenAI TTS implementation (direct API call with explicit UTF-8 encoding)
 */
async function generateOpenAITTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = config.baseUrl || TTS_PROVIDERS['openai-tts'].defaultBaseUrl;

  // Use gpt-4o-mini-tts for best quality and intelligent realtime applications
  const response = await ttsFetch(config.publicOnly, `${baseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      model: config.modelId || 'gpt-4o-mini-tts',
      input: text,
      voice: config.voice,
      speed: config.speed || 1.0,
    }),
    signal,
  });

  if (!response.ok) {
    throwIfTtsRateLimited('OpenAI', response.status);
    const error = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(`OpenAI TTS API error: ${error.error?.message || response.statusText}`);
  }

  return await validateTTSAudioResponse(response, 'OpenAI');
}

/**
 * Lemonade TTS implementation (OpenAI-compatible /v1/audio/speech).
 */
async function generateLemonadeTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = (config.baseUrl || TTS_PROVIDERS['lemonade-tts'].defaultBaseUrl || '').replace(
    /\/$/,
    '',
  );
  const modelId = config.modelId || TTS_PROVIDERS['lemonade-tts'].defaultModelId;
  const voice = config.voice || 'af_heart';

  const response = await ttsFetch(config.publicOnly, `${baseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getBackendAuthHeaders(config.apiKey),
    },
    body: JSON.stringify({
      model: modelId,
      input: text,
      voice,
      speed: config.speed || 1.0,
      response_format: config.format || 'wav',
    }),
    signal,
  });

  if (!response.ok) {
    throwIfTtsRateLimited('Lemonade', response.status);
    throw new Error(`Lemonade TTS API error: ${await readTTSApiError(response)}`);
  }

  return await validateTTSAudioResponse(response, 'Lemonade', config.format || 'wav');
}

/**
 * VoxCPM2 TTS implementation.
 *
 * OpenMAIC keeps one internal VoxCPM request shape, then adapts it to the
 * selected official backend protocol.
 */
async function generateVoxCPMTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = (config.baseUrl || TTS_PROVIDERS['voxcpm-tts'].defaultBaseUrl || '').replace(
    /\/$/,
    '',
  );
  if (!baseUrl) {
    throw new Error('VoxCPM base URL is required');
  }

  const options = (config.providerOptions || {}) as VoxCPMProviderOptions;
  const backend = normalizeVoxCPMBackend(options.backend);
  const voicePrompt =
    options.voicePrompt ||
    (config.voice && config.voice !== 'default' && config.voice !== VOXCPM_AUTO_VOICE_ID
      ? config.voice
      : undefined);
  // A registered voice carries timbre by id, so no voice prompt is required.
  const registeredVoiceId = options.registeredVoiceId?.trim() || undefined;
  if (config.voice === VOXCPM_AUTO_VOICE_ID && !voicePrompt && !registeredVoiceId) {
    throw new Error('VoxCPM Auto Voice requires agent context');
  }
  const cfgValue = options.cfgValue ?? 2.0;
  const inferenceTimesteps = options.inferenceTimesteps ?? 10;
  const normalize = options.normalize ?? false;
  const denoise = options.denoise ?? false;
  const usePromptContinuation = Boolean(options.promptText?.trim() && options.referenceAudioBase64);

  const request = {
    targetText: usePromptContinuation ? text : buildVoxCPMTargetText(text, voicePrompt),
    rawText: text,
    registeredVoiceId,
    voicePrompt,
    promptText: options.promptText,
    cfgValue,
    inferenceTimesteps,
    normalize,
    denoise,
    referenceAudioBase64: options.referenceAudioBase64,
    referenceAudioMimeType: options.referenceAudioMimeType,
    referenceAudioName: options.referenceAudioName,
  };

  const response =
    backend === 'nano-vllm'
      ? await postVoxCPMNanoVLLM(baseUrl, request, config.apiKey, signal, config.publicOnly)
      : backend === 'python-api'
        ? await postVoxCPMPythonAPI(baseUrl, request, config.apiKey, signal, config.publicOnly)
        : await postVoxCPMVLLMOmni(baseUrl, request, config, signal);

  if (!response.ok) {
    throwIfTtsRateLimited('VoxCPM', response.status);
    throw new Error(`VoxCPM TTS API error: ${await readTTSApiError(response)}`);
  }

  return await validateTTSAudioResponse(response, 'VoxCPM', 'wav');
}

function buildVoxCPMTargetText(text: string, voicePrompt?: string): string {
  const prompt = voicePrompt
    ?.replace(/[\p{C}]+/gu, ' ')
    .replace(/[()（）]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return prompt ? `(${prompt})${text}` : text;
}

function findFirstNonWhitespaceByte(bytes: Uint8Array): number | null {
  let i = 0;
  // Skip UTF-8 BOM if present: 0xEF, 0xBB, 0xBF
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    i = 3;
  }
  for (; i < bytes.length; i++) {
    const b = bytes[i];
    // Skip ASCII whitespace: space (0x20), tab (0x09), newline (0x0A), carriage return (0x0D)
    if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
      return b;
    }
  }
  return null;
}

/**
 * Shared validator for TTS audio responses.
 *
 * Rejects 200 responses containing non-audio bodies (HTML pages, JSON responses,
 * text/plain, or empty/blank responses) with a typed TTSInvalidResponseError (502) before
 * bytes can be treated as narration, billed, or saved.
 *
 * Headerless audio formats like raw PCM, μ-law, and A-law have no magic numbers and ~1.2%
 * of valid audio chunks start with '<', '{', or '['. Therefore, when the response
 * Content-Type indicates audio/*, the leading-byte sniff is skipped entirely (#1395).
 */
async function validateTTSAudioResponse(
  response: Response,
  provider: string,
  fallbackFormat = 'mp3',
): Promise<TTSGenerationResult> {
  const contentType = response.headers.get('content-type') || '';
  const lowerContentType = contentType.toLowerCase();
  const arrayBuffer = await response.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  if (bytes.byteLength === 0) {
    throw new TTSInvalidResponseError(
      provider,
      `${provider} TTS returned an empty audio response (0 bytes)`,
    );
  }

  // When Content-Type begins with audio/*, trust it as audio without inspecting
  // leading bytes, avoiding false positives on headerless formats (PCM, μ-law, A-law)
  // whose raw samples can start with '<', '{', or '[' (#1395).
  if (lowerContentType.startsWith('audio/')) {
    return {
      audio: bytes,
      format: getAudioResponseFormat(contentType, fallbackFormat),
    };
  }

  const firstByte = findFirstNonWhitespaceByte(bytes);
  if (firstByte === null) {
    throw new TTSInvalidResponseError(
      provider,
      `${provider} TTS returned a blank/whitespace-only response`,
    );
  }

  const isHtml =
    lowerContentType.includes('text/html') ||
    lowerContentType.includes('application/xhtml+xml') ||
    firstByte === 0x3c; // '<'

  if (isHtml) {
    const textSnippet = new TextDecoder('utf-8').decode(bytes).slice(0, 300);
    log.warn(`${provider} TTS returned HTML instead of audio: ${textSnippet}`);
    throw new TTSInvalidResponseError(
      provider,
      `${provider} TTS returned an HTML response instead of audio. Check provider base URL.`,
    );
  }

  const isJson =
    lowerContentType.includes('application/json') ||
    firstByte === 0x7b || // '{'
    firstByte === 0x5b; // '['

  if (isJson) {
    const textSnippet = new TextDecoder('utf-8').decode(bytes).slice(0, 300);
    log.warn(`${provider} TTS returned JSON instead of audio: ${textSnippet}`);
    throw new TTSInvalidResponseError(
      provider,
      `${provider} TTS returned a JSON response instead of audio.`,
    );
  }

  if (lowerContentType.includes('text/plain')) {
    const textSnippet = new TextDecoder('utf-8').decode(bytes).slice(0, 300);
    log.warn(`${provider} TTS returned text/plain instead of audio: ${textSnippet}`);
    throw new TTSInvalidResponseError(
      provider,
      `${provider} TTS returned text/plain instead of audio.`,
    );
  }

  return {
    audio: bytes,
    format: getAudioResponseFormat(contentType, fallbackFormat),
  };
}

function getAudioResponseFormat(contentType: string, fallbackFormat = 'mp3'): string {
  const lower = contentType.toLowerCase();
  if (lower.includes('audio/wav') || lower.includes('audio/x-wav')) return 'wav';
  if (lower.includes('audio/mpeg') || lower.includes('audio/mp3')) return 'mp3';
  if (lower.includes('audio/flac')) return 'flac';
  if (lower.includes('audio/ogg')) return 'ogg';
  if (lower.includes('audio/webm')) return 'webm';
  return fallbackFormat;
}

function getVoxCPMAudioFormat(mimeType?: string, fileName?: string): string {
  const lowerName = fileName?.toLowerCase() || '';
  if (mimeType?.includes('wav') || lowerName.endsWith('.wav')) return 'wav';
  if (mimeType?.includes('mpeg') || mimeType?.includes('mp3') || lowerName.endsWith('.mp3')) {
    return 'mp3';
  }
  if (mimeType?.includes('flac') || lowerName.endsWith('.flac')) return 'flac';
  if (mimeType?.includes('ogg') || lowerName.endsWith('.ogg')) return 'ogg';
  if (mimeType?.includes('webm') || lowerName.endsWith('.webm')) return 'webm';
  return 'wav';
}

function getVLLMOmniSpeechUrl(baseUrl: string): string {
  return baseUrl.endsWith('/v1') ? `${baseUrl}/audio/speech` : `${baseUrl}/v1/audio/speech`;
}

function getVLLMOmniModelId(config: TTSModelConfig): string {
  const modelId = config.modelId?.trim();
  if (!modelId || modelId === 'VoxCPM2') return VOXCPM_VLLM_MODEL_ID;
  return modelId;
}

function getBackendAuthHeaders(apiKey?: string): Record<string, string> {
  return apiKey?.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {};
}

async function postVoxCPMVLLMOmni(
  baseUrl: string,
  params: {
    targetText: string;
    rawText?: string;
    registeredVoiceId?: string;
    promptText?: string;
    referenceAudioBase64?: string;
    referenceAudioMimeType?: string;
    referenceAudioName?: string;
  },
  config: TTSModelConfig,
  signal: AbortSignal,
): Promise<Response> {
  const payload: Record<string, unknown> = {
    model: getVLLMOmniModelId(config),
    input: params.targetText,
    voice: 'default',
    response_format: 'wav',
    stream: false,
  };

  if (params.registeredVoiceId) {
    // A registered voice carries timbre by id (pre-encoded latents): reference it
    // directly and send the raw text — no inline voice-design prompt or ref_audio.
    payload.voice = params.registeredVoiceId;
    payload.input = params.rawText ?? params.targetText;
  } else if (params.referenceAudioBase64) {
    const referenceAudio = getVoxCPMDataAudioUrl(
      params.referenceAudioBase64,
      params.referenceAudioMimeType,
      params.referenceAudioName,
    );
    payload.ref_audio = referenceAudio;
    if (params.promptText?.trim()) {
      payload.prompt_audio = referenceAudio;
      payload.prompt_text = params.promptText.trim();
    }
  }

  return ttsFetch(config.publicOnly, getVLLMOmniSpeechUrl(baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getBackendAuthHeaders(config.apiKey),
    },
    body: JSON.stringify(payload),
    signal,
  });
}

function getVoxCPMDataAudioUrl(base64: string, mimeType?: string, fileName?: string): string {
  const format = getVoxCPMAudioFormat(mimeType, fileName);
  const mediaType =
    mimeType?.trim() ||
    (format === 'mp3'
      ? 'audio/mpeg'
      : format === 'flac'
        ? 'audio/flac'
        : format === 'ogg'
          ? 'audio/ogg'
          : format === 'webm'
            ? 'audio/webm'
            : 'audio/wav');
  return `data:${mediaType};base64,${base64}`;
}

function base64ToBlob(base64: string, mimeType?: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType || 'audio/wav' });
}

async function postVoxCPMPythonAPI(
  baseUrl: string,
  params: {
    targetText: string;
    promptText?: string;
    cfgValue: number;
    inferenceTimesteps: number;
    normalize: boolean;
    denoise: boolean;
    referenceAudioBase64?: string;
    referenceAudioMimeType?: string;
    referenceAudioName?: string;
  },
  apiKey?: string,
  signal?: AbortSignal,
  publicOnly?: boolean,
): Promise<Response> {
  const formData = new FormData();
  formData.set('text', params.targetText);
  formData.set('cfg_value', String(params.cfgValue));
  formData.set('inference_timesteps', String(params.inferenceTimesteps));
  formData.set('normalize', String(params.normalize));
  formData.set('denoise', String(params.denoise));

  if (params.referenceAudioBase64) {
    const audioBlob = base64ToBlob(params.referenceAudioBase64, params.referenceAudioMimeType);
    const audioName = params.referenceAudioName || 'reference.wav';
    formData.set('reference_audio', audioBlob, audioName);
    if (params.promptText?.trim()) {
      formData.set('prompt_audio', audioBlob, audioName);
      formData.set('prompt_text', params.promptText.trim());
    }
  }

  return ttsFetch(publicOnly, `${baseUrl}/tts/upload`, {
    method: 'POST',
    headers: getBackendAuthHeaders(apiKey),
    body: formData,
    signal,
  });
}

async function postVoxCPMNanoVLLM(
  baseUrl: string,
  params: {
    targetText: string;
    promptText?: string;
    cfgValue: number;
    referenceAudioBase64?: string;
    referenceAudioMimeType?: string;
    referenceAudioName?: string;
  },
  apiKey?: string,
  signal?: AbortSignal,
  publicOnly?: boolean,
): Promise<Response> {
  const payload: Record<string, unknown> = {
    target_text: params.targetText,
    cfg_value: params.cfgValue,
  };

  if (params.referenceAudioBase64) {
    const format = getVoxCPMAudioFormat(params.referenceAudioMimeType, params.referenceAudioName);
    payload.ref_audio_wav_base64 = params.referenceAudioBase64;
    payload.ref_audio_wav_format = format;
    if (params.promptText?.trim()) {
      payload.prompt_wav_base64 = params.referenceAudioBase64;
      payload.prompt_wav_format = format;
      payload.prompt_text = params.promptText.trim();
    }
  }

  return ttsFetch(publicOnly, `${baseUrl}/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getBackendAuthHeaders(apiKey),
    },
    body: JSON.stringify(payload),
    signal,
  });
}

async function readTTSApiError(response: Response): Promise<string> {
  const text = await response.text().catch(() => response.statusText);
  if (!text) return response.statusText;
  try {
    const json = JSON.parse(text) as { detail?: unknown; error?: { message?: string } | string };
    if (typeof json.detail === 'string') return json.detail;
    if (typeof json.error === 'string') return json.error;
    if (json.error?.message) return json.error.message;
  } catch {
    // Fall through to raw text.
  }
  return text;
}

/**
 * Azure TTS implementation (direct API call with SSML)
 */
async function generateAzureTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = config.baseUrl || TTS_PROVIDERS['azure-tts'].defaultBaseUrl;

  // Build SSML
  const rate = config.speed ? `${((config.speed - 1) * 100).toFixed(0)}%` : '0%';
  const ssml = `
    <speak version='1.0' xml:lang='zh-CN'>
      <voice xml:lang='zh-CN' name='${config.voice}'>
        <prosody rate='${rate}'>${escapeXml(text)}</prosody>
      </voice>
    </speak>
  `.trim();

  const response = await ttsFetch(config.publicOnly, `${baseUrl}/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': config.apiKey!,
      'Content-Type': 'application/ssml+xml; charset=utf-8',
      'X-Microsoft-OutputFormat': 'audio-16khz-128kbitrate-mono-mp3',
    },
    body: ssml,
    signal,
  });

  if (!response.ok) {
    throwIfTtsRateLimited('Azure', response.status);
    throw new Error(`Azure TTS API error: ${response.statusText}`);
  }

  return await validateTTSAudioResponse(response, 'Azure', 'mp3');
}

/**
 * GLM TTS implementation (GLM API)
 */
async function generateGLMTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = config.baseUrl || TTS_PROVIDERS['glm-tts'].defaultBaseUrl;

  const response = await ttsFetch(config.publicOnly, `${baseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      model: config.modelId || 'glm-tts',
      input: text,
      voice: config.voice,
      speed: config.speed || 1.0,
      volume: 1.0,
      response_format: 'wav',
    }),
    signal,
  });

  if (!response.ok) {
    throwIfTtsRateLimited('GLM', response.status);
    const errorText = await response.text().catch(() => response.statusText);
    let errorMessage = `GLM TTS API error: ${errorText}`;
    try {
      const errorJson = JSON.parse(errorText);
      if (errorJson.error?.message) {
        errorMessage = `GLM TTS API error: ${errorJson.error.message} (code: ${errorJson.error.code})`;
      }
    } catch {
      // If not JSON, use the text as is
    }
    throw new Error(errorMessage);
  }

  return await validateTTSAudioResponse(response, 'GLM', 'wav');
}

/**
 * Build the DashScope Realtime WebSocket URL from a DashScope HTTP/WS base URL.
 * e.g. https://dashscope.aliyuncs.com/api/v1 -> wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=...
 */
export function resolveQwenRealtimeWsUrl(baseUrl: string, modelId: string): string {
  const trimmed = (baseUrl || TTS_PROVIDERS['qwen-tts'].defaultBaseUrl || 'https://dashscope.aliyuncs.com/api/v1').trim();
  const parsed = new URL(trimmed);
  parsed.protocol = parsed.protocol === 'http:' || parsed.protocol === 'ws:' ? 'ws:' : 'wss:';
  parsed.pathname = '/api-ws/v1/realtime';
  parsed.search = '';
  parsed.searchParams.set('model', modelId || QWEN_TTS_REALTIME_MODEL);
  return parsed.toString();
}

/**
 * Wrap raw 16-bit signed mono PCM bytes into a standard 44-byte RIFF/WAVE file.
 */
export function pcm16MonoToWav(pcm: Uint8Array, sampleRate = 24000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const wav = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[offset + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, 44);
  return wav;
}

/**
 * Qwen3 TTS Realtime WebSocket synthesis (`qwen3-tts-flash-realtime`).
 * Streams 24kHz PCM frames directly over WSS (no OSS upload/download round-trip).
 */
async function generateQwenRealtimeTTS(
  config: TTSModelConfig,
  text: string,
  modelId: string,
  baseUrl: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const { WebSocket: UndiciWebSocket } = await import('undici');
  const wsUrl = resolveQwenRealtimeWsUrl(baseUrl, modelId);
  const sampleRate = 24000;
  const speechRate = Math.max(0.5, Math.min(2.0, Number(config.speed || 1.0)));
  const languageType =
    typeof config.providerOptions?.languageType === 'string' &&
    config.providerOptions.languageType.trim()
      ? config.providerOptions.languageType.trim()
      : 'Auto';

  const pcmChunks: Uint8Array[] = [];

  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
      return;
    }

    const ws = new UndiciWebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
    });

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      try {
        ws.close();
      } catch {
        // Ignore close errors
      }
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () =>
      finish(signal.reason instanceof Error ? signal.reason : new Error('Qwen Realtime TTS aborted'));
    signal.addEventListener('abort', onAbort, { once: true });

    ws.addEventListener('open', () => {
      try {
        ws.send(
          JSON.stringify({
            event_id: `evt_cfg_${Date.now()}`,
            type: 'session.update',
            session: {
              mode: 'server_commit',
              voice: config.voice || 'Cherry',
              language_type: languageType,
              response_format: 'pcm',
              sample_rate: sampleRate,
              speech_rate: speechRate,
            },
          }),
        );
        ws.send(
          JSON.stringify({
            event_id: `evt_txt_${Date.now()}`,
            type: 'input_text_buffer.append',
            text,
          }),
        );
        ws.send(
          JSON.stringify({
            event_id: `evt_fin_${Date.now()}`,
            type: 'session.finish',
          }),
        );
      } catch (err) {
        finish(err instanceof Error ? err : new QwenTTSError(String(err), 502));
      }
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          delta?: string;
          error?: { message?: string; code?: string };
        };
        if (msg.type === 'response.audio.delta' && msg.delta) {
          pcmChunks.push(new Uint8Array(Buffer.from(msg.delta, 'base64')));
        } else if (msg.type === 'session.finished') {
          finish();
        } else if (msg.type === 'error') {
          const errMsg = msg.error?.message || msg.error?.code || 'unknown realtime error';
          finish(new QwenTTSError(`Qwen Realtime TTS failed: ${errMsg}`, 502));
        }
      } catch {
        // Ignore malformed non-JSON frames
      }
    });

    ws.addEventListener('error', (event) => {
      const msg =
        event && typeof event === 'object' && 'message' in event
          ? String((event as { message?: unknown }).message || 'WebSocket connection failed')
          : 'WebSocket connection failed';
      finish(new QwenTTSError(`Qwen Realtime TTS connection error: ${msg}`, 502));
    });

    ws.addEventListener('close', (event) => {
      if (!settled) {
        if (pcmChunks.length > 0) {
          finish();
        } else {
          const code =
            event && typeof event === 'object' && 'code' in event
              ? String((event as { code?: unknown }).code)
              : '';
          finish(
            new QwenTTSError(
              `Qwen Realtime TTS closed unexpectedly${code ? ` (code ${code})` : ''}.`,
              502,
            ),
          );
        }
      }
    });
  });

  if (pcmChunks.length === 0) {
    throw new QwenTTSError('Qwen Realtime TTS returned no audio data.', 502);
  }

  const totalLen = pcmChunks.reduce((sum, c) => sum + c.byteLength, 0);
  const combinedPcm = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of pcmChunks) {
    combinedPcm.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    audio: pcm16MonoToWav(combinedPcm, sampleRate),
    format: 'wav',
  };
}

/**
 * Qwen TTS implementation (DashScope API - Qwen3 TTS Flash & Realtime)
 */
async function generateQwenTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = config.baseUrl || TTS_PROVIDERS['qwen-tts'].defaultBaseUrl || 'https://dashscope.aliyuncs.com/api/v1';
  const cloneVoice = isQwenCloneVoice(config.voice);

  if (cloneVoice) {
    const targetModel =
      config.providerOptions?.qwenVoiceClone === true
        ? config.modelId
        : resolveTTSModelForVoice('qwen-tts', config.voice, config.modelId);
    try {
      return await synthesizeQwenVoiceClone(
        { apiKey: config.apiKey, baseUrl, targetModel, publicOnly: config.publicOnly },
        text,
        config.voice,
        config.speed,
        signal,
      );
    } catch (error) {
      if (error instanceof QwenVoiceCloneError && error.code === 'QWEN_VC_VOICE_NOT_FOUND') {
        evictQwenVoiceRegistrationMemo(config.voice);
      }
      throw error;
    }
  }

  const modelId = resolveTTSModelForVoice('qwen-tts', config.voice, config.modelId);
  if (modelId && /realtime/i.test(modelId)) {
    return await generateQwenRealtimeTTS(config, text, modelId, baseUrl, signal);
  }

  // Calculate speed: Qwen3 uses rate parameter from -500 to 500
  // speed 1.0 = rate 0, speed 2.0 = rate 500, speed 0.5 = rate -250
  const rate = Math.max(-500, Math.min(500, Math.round(((config.speed || 1.0) - 1.0) * 500)));
  const languageType =
    typeof config.providerOptions?.languageType === 'string' &&
    config.providerOptions.languageType.trim()
      ? config.providerOptions.languageType.trim()
      : 'Chinese';

  const response = await ttsFetch(
    config.publicOnly,
    `${baseUrl}/services/aigc/multimodal-generation/generation`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        model: modelId || 'qwen3-tts-flash',
        input: {
          text,
          voice: config.voice,
          language_type: languageType,
        },
        parameters: {
          rate, // Speech rate from -500 to 500
        },
      }),
      signal,
    },
  );

  if (!response.ok) {
    throwIfTtsRateLimited('Qwen', response.status);
    const errorText = await response.text().catch(() => response.statusText);
    throw new QwenTTSError(`Qwen TTS request failed: ${errorText}`, response.status);
  }

  const data = await response.json();

  // Check for audio URL in response
  if (!data.output?.audio?.url) {
    throw new QwenTTSError('Qwen TTS returned no audio URL.');
  }

  // Download audio from URL
  let downloaded;
  try {
    downloaded = await downloadAudio(data.output.audio.url, signal, baseUrl, config.publicOnly);
  } catch (error) {
    if (error instanceof QwenVoiceCloneError) {
      const host = (() => {
        try {
          return new URL(String(data.output.audio.url)).hostname || 'unknown';
        } catch {
          return 'invalid';
        }
      })();
      throw new QwenTTSError(
        error.code === 'QWEN_VC_AUDIO_URL_INVALID'
          ? `The generated Qwen audio URL host "${host}" is not allowed.`
          : 'The generated Qwen audio could not be downloaded.',
        error.httpStatus,
      );
    }
    throw error;
  }

  return {
    audio: downloaded.bytes,
    format: 'wav', // Qwen3 TTS returns WAV format
  };
}

/**
 * MiniMax TTS implementation (synchronous HTTP API)
 */
async function generateMiniMaxTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const rawBaseUrl = (config.baseUrl || TTS_PROVIDERS['minimax-tts'].defaultBaseUrl || '').trim();
  const endpointUrl = (() => {
    try {
      const parsed = new URL(rawBaseUrl);
      const path = parsed.pathname.replace(/\/+$/, '');
      if (/\/t2a_v2$/i.test(path)) {
        parsed.pathname = path;
      } else if (/\/v1$/i.test(path)) {
        parsed.pathname = `${path}/t2a_v2`;
      } else {
        parsed.pathname = `${path}/v1/t2a_v2`;
      }
      return parsed.toString();
    } catch {
      return `${rawBaseUrl.replace(/\/+$/, '')}/v1/t2a_v2`;
    }
  })();
  const modelName = config.modelId || 'speech-2.8-hd';
  const rawEmotion =
    typeof config.providerOptions?.emotion === 'string'
      ? config.providerOptions.emotion.trim().toLowerCase()
      : '';
  const safeEmotion =
    rawEmotion === 'calm' && /speech-0[12]/i.test(modelName) ? 'neutral' : rawEmotion;

  const buildMiniMaxBody = (includeEmotion: boolean) =>
    JSON.stringify({
      model: modelName,
      text,
      stream: false,
      output_format: 'hex',
      voice_setting: {
        voice_id: config.voice,
        speed: Number(config.speed || 1.0),
        vol: 1,
        pitch: 0,
        ...(includeEmotion && safeEmotion ? { emotion: safeEmotion } : {}),
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: config.format || 'mp3',
        channel: 1,
      },
      language_boost: 'auto',
    });

  const sendMiniMax = async (includeEmotion: boolean) => {
    const res = await ttsFetch(config.publicOnly, endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: buildMiniMaxBody(includeEmotion),
      signal,
    });
    if (!res.ok) {
      throwIfTtsRateLimited('MiniMax', res.status);
      const errorText = await res.text().catch(() => res.statusText);
      throw new Error(`MiniMax TTS API error: ${errorText}`);
    }
    return res.json();
  };

  let data = await sendMiniMax(Boolean(safeEmotion));
  // If a specific voice/model rejects the emotion parameter (e.g. legacy 2013 invalid params), retry once cleanly without emotion.
  if (
    safeEmotion &&
    typeof data?.base_resp?.status_code === 'number' &&
    data.base_resp.status_code === 2013 &&
    /emotion/i.test(String(data?.base_resp?.status_msg || ''))
  ) {
    data = await sendMiniMax(false);
  }
  const statusCode = data?.base_resp?.status_code;
  if (typeof statusCode === 'number' && statusCode !== 0) {
    const statusMsg = data?.base_resp?.status_msg || 'Unknown MiniMax error';
    const regionHint =
      statusCode === 1004 || statusCode === 2049
        ? '（提示：国内版 Key 请用 https://api.minimaxi.com，国际版 Key 请用 https://api.minimax.io；若为旧版 JWT Key 请在 URL 后附 ?GroupId=你的GroupId）'
        : '';
    throw new Error(`MiniMax TTS error (${statusCode}): ${statusMsg}${regionHint}`);
  }
  const hexAudio = data?.data?.audio;
  if (!hexAudio || typeof hexAudio !== 'string') {
    throw new Error(`MiniMax TTS error: No audio returned. Response: ${JSON.stringify(data)}`);
  }

  const cleanedHex = hexAudio.trim();
  if (cleanedHex.length % 2 !== 0) {
    throw new Error('MiniMax TTS error: invalid hex audio payload length');
  }

  const audio = new Uint8Array(
    cleanedHex.match(/.{1,2}/g)?.map((byte: string) => parseInt(byte, 16)) || [],
  );
  return {
    audio,
    format: data?.extra_info?.audio_format || config.format || 'mp3',
  };
}

const MOSS_SUPPORTED_FORMATS = new Set(['mp3', 'wav', 'pcm', 'flac', 'aac', 'opus']);

export function resolveMossApiV1Url(rawBaseUrl?: string): string {
  const base = (
    rawBaseUrl ||
    TTS_PROVIDERS['moss-tts'].defaultBaseUrl ||
    'https://api.moss.cn/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  try {
    const parsed = new URL(base);
    let pathname = parsed.pathname.replace(/\/+$/, '');
    pathname = pathname.replace(/\/audio\/speech$/i, '');
    if (!/\/v1$/i.test(pathname)) {
      pathname = `${pathname}/v1`;
    }
    parsed.pathname = pathname;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    const stripped = base.replace(/\/audio\/speech$/i, '').replace(/\/+$/, '');
    return /\/v1$/i.test(stripped) ? stripped : `${stripped}/v1`;
  }
}

export function resolveMossSpeechUrl(rawBaseUrl?: string): string {
  const base = (
    rawBaseUrl ||
    TTS_PROVIDERS['moss-tts'].defaultBaseUrl ||
    'https://api.moss.cn/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  try {
    const parsed = new URL(base);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (/\/audio\/speech$/i.test(pathname)) {
      parsed.pathname = pathname;
      return parsed.toString();
    }
  } catch {
    if (/\/audio\/speech$/i.test(base)) return base;
  }
  return `${resolveMossApiV1Url(base)}/audio/speech`;
}

function normalizeMossLanguage(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  switch (trimmed.toLowerCase()) {
    case 'auto':
      return undefined;
    case 'zh':
    case 'zh-cn':
    case 'zh-tw':
    case 'chinese':
      return 'Chinese';
    case 'zh-hk':
    case 'yue':
    case 'cantonese':
      return 'Cantonese';
    case 'ja':
    case 'ja-jp':
    case 'japanese':
      return 'Japanese';
    case 'en':
    case 'en-us':
    case 'en-gb':
    case 'english':
      return 'English';
    case 'ko':
    case 'ko-kr':
    case 'korean':
      return 'Korean';
    default:
      return trimmed;
  }
}

/**
 * MOSS TTS single-speaker speech synthesis (`POST /v1/audio/speech`).
 * Uses `voice_id` and omits `speed` (not supported by MOSS speech API).
 */
async function generateMossTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const endpointUrl = resolveMossSpeechUrl(config.baseUrl);
  const modelId = (
    config.modelId ||
    TTS_PROVIDERS['moss-tts'].defaultModelId ||
    DEFAULT_MOSS_TTS_MODEL
  ).trim();
  const voiceId = (config.voice || DEFAULT_MOSS_VOICE).trim();
  if (!voiceId) {
    throw new Error('MOSS TTS requires a voice_id');
  }
  const lowerFormat = (config.format || '').toLowerCase();
  const requestedFormat = MOSS_SUPPORTED_FORMATS.has(lowerFormat) ? lowerFormat : 'mp3';

  const payload: Record<string, unknown> = {
    model: modelId,
    input: text,
    voice_id: voiceId,
    response_format: requestedFormat,
    delivery_method: 'audio',
  };
  const isLegacy10 = /^moss-tts-1\.0(?:-|$)/i.test(modelId);
  if (!isLegacy10) {
    const lang = normalizeMossLanguage(
      config.providerOptions?.language ?? config.providerOptions?.languageType,
    );
    if (lang) payload.language = lang;
    if (
      /^moss-tts-2\.0-pro(?:-|$)/i.test(modelId) &&
      (config.providerOptions?.textNormalizationMode === 'basic' ||
        config.providerOptions?.textNormalizationMode === 'quality')
    ) {
      payload.text_normalization_mode = config.providerOptions.textNormalizationMode;
    }
  }

  const response = await ttsFetch(config.publicOnly, endpointUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    throwIfTtsRateLimited('MOSS', response.status);
    const detail = await readTTSApiError(response);
    const hint =
      response.status === 404
        ? '（请确认 voice_id 来自 MOSS 公开/私有音色接口或 MOSS Create 音色库）'
        : '';
    throw new Error(`MOSS TTS API error (${response.status}): ${detail}${hint}`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const data = (await response.json().catch(() => null)) as {
      url?: unknown;
      response_format?: unknown;
      error?: { message?: string } | string;
    } | null;
    if (typeof data?.url === 'string' && data.url.trim()) {
      const dl = await ttsFetch(config.publicOnly, data.url.trim(), {
        method: 'GET',
        signal,
      });
      if (!dl.ok) {
        throw new Error(`MOSS TTS audio download failed (${dl.status})`);
      }
      const urlFormat =
        typeof data.response_format === 'string' && data.response_format.trim()
          ? data.response_format.trim().toLowerCase()
          : requestedFormat;
      return await validateTTSAudioResponse(dl, 'MOSS', urlFormat);
    }
    throw new TTSInvalidResponseError('MOSS', 'MOSS TTS returned JSON without an audio URL.');
  }

  return await validateTTSAudioResponse(response, 'MOSS', requestedFormat);
}

/**
 * ElevenLabs TTS implementation (direct API call with voice-specific endpoint)
 */
async function generateElevenLabsTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const baseUrl = config.baseUrl || TTS_PROVIDERS['elevenlabs-tts'].defaultBaseUrl;
  const requestedFormat = config.format || 'mp3';
  const clampedSpeed = Math.min(1.2, Math.max(0.7, config.speed || 1.0));
  const outputFormatMap: Record<string, string> = {
    mp3: 'mp3_44100_128',
    opus: 'opus_48000_96',
    pcm: 'pcm_44100',
    wav: 'wav_44100',
    ulaw: 'ulaw_8000',
    alaw: 'alaw_8000',
  };
  const outputFormat = outputFormatMap[requestedFormat] || outputFormatMap.mp3;

  const rawStability = Number(config.providerOptions?.stability);
  const stability = Number.isFinite(rawStability)
    ? Math.min(1.0, Math.max(0.0, rawStability))
    : 0.5;

  const response = await ttsFetch(
    config.publicOnly,
    `${baseUrl}/text-to-speech/${encodeURIComponent(config.voice)}?output_format=${outputFormat}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': config.apiKey!,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        text,
        model_id: config.modelId || 'eleven_multilingual_v2',
        voice_settings: {
          stability,
          similarity_boost: 0.75,
          speed: clampedSpeed,
        },
      }),
      signal,
    },
  );

  if (!response.ok) {
    throwIfTtsRateLimited('ElevenLabs', response.status);
    const errorText = await response.text().catch(() => response.statusText);
    throw new Error(`ElevenLabs TTS API error: ${errorText || response.statusText}`);
  }

  return await validateTTSAudioResponse(response, 'ElevenLabs', requestedFormat);
}

/**
 * Get current TTS configuration from settings store
 * Note: This function should only be called in browser context
 */
export async function getCurrentTTSConfig(): Promise<TTSModelConfig> {
  if (typeof window === 'undefined') {
    throw new Error('getCurrentTTSConfig() can only be called in browser context');
  }

  // Lazy import to avoid circular dependency
  const { useSettingsStore } = await import('@/lib/store/settings');
  const { ttsProviderId, ttsVoice, ttsSpeed, ttsProvidersConfig } = useSettingsStore.getState();

  const providerConfig = ttsProvidersConfig?.[ttsProviderId];

  return {
    providerId: ttsProviderId,
    modelId:
      providerConfig?.modelId ||
      TTS_PROVIDERS[ttsProviderId as keyof typeof TTS_PROVIDERS]?.defaultModelId ||
      '',
    apiKey: providerConfig?.apiKey,
    baseUrl: providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl,
    voice: ttsVoice,
    speed: ttsSpeed,
  };
}

// Re-export from constants for convenience
export { getAllTTSProviders, getTTSProvider, getTTSVoices } from './constants';

/**
 * Doubao TTS 2.0 implementation (Volcengine Seed-TTS 2.0).
 *
 * Two auth modes, distinguished by the API key shape — Volcengine exposes
 * Seed-TTS as two separate products that do NOT share credentials or endpoints
 * (verified: a plan key 401s on the normal endpoint, and the plan endpoint
 * rejects Bearer auth):
 *  - Standalone speech console: `appId:accessKey` → normal endpoint
 *    (.../api/v3/tts/unidirectional) with `X-Api-App-Id` + `X-Api-Access-Key`.
 *  - Ark Agent Plan: a single `ark-...` plan key → plan endpoint
 *    (.../api/plan/tts/unidirectional, carried in config.baseUrl) with
 *    `X-Api-Key`. Lit up via the Token Plan one-click setup.
 * The endpoint and auth header are bound together, so we pick both from the key
 * shape — never a normal endpoint with X-Api-Key, or vice versa.
 */
async function generateDoubaoTTS(
  config: TTSModelConfig,
  text: string,
  signal: AbortSignal,
): Promise<TTSGenerationResult> {
  const rawKey = config.apiKey || '';
  if (!rawKey) {
    throw new Error(
      'Doubao TTS requires an API key: an Agent Plan key, or "appId:accessKey" from the Volcengine speech console.',
    );
  }
  const colonIdx = rawKey.indexOf(':');
  // A colon means the classic appId:accessKey pair; otherwise treat the whole
  // value as an Agent Plan single key (X-Api-Key auth on the /plan endpoint).
  const isPlanKey = colonIdx < 0;
  const appId = isPlanKey ? '' : rawKey.slice(0, colonIdx);
  const accessKey = isPlanKey ? '' : rawKey.slice(colonIdx + 1);
  // A colon with an empty half is a malformed pair — fail clearly rather than
  // sending an empty appId/accessKey header that the API rejects opaquely.
  if (!isPlanKey && (!appId || !accessKey)) {
    throw new Error(
      'Doubao TTS appId:accessKey is malformed — both halves are required (or use an Agent Plan key).',
    );
  }

  const rawBaseUrl = (
    config.baseUrl ||
    TTS_PROVIDERS['doubao-tts'].defaultBaseUrl ||
    'https://openspeech.bytedance.com/api/v3/tts'
  ).replace(/\/+$/, '');
  const endpointUrl = rawBaseUrl.endsWith('/unidirectional')
    ? rawBaseUrl
    : `${rawBaseUrl}/unidirectional`;
  const speechRate = Math.max(-50, Math.min(100, Math.round(((config.speed || 1.0) - 1.0) * 100)));

  const authHeaders: Record<string, string> = isPlanKey
    ? { 'X-Api-Key': rawKey }
    : { 'X-Api-App-Id': appId, 'X-Api-Access-Key': accessKey };

  const primaryResourceId = resolveDoubaoResourceId(config.voice, config.modelId);

  const audioParams: Record<string, unknown> = {
    format: 'mp3',
    sample_rate: 24000,
    speech_rate: speechRate,
  };
  const providerOpts = config.providerOptions as
    | { emotion?: string; emotionScale?: number; contextTexts?: string[] }
    | undefined;
  if (typeof providerOpts?.emotion === 'string' && providerOpts.emotion.trim()) {
    audioParams.emotion = providerOpts.emotion.trim();
    if (typeof providerOpts.emotionScale === 'number' && Number.isFinite(providerOpts.emotionScale)) {
      audioParams.emotion_scale = Math.max(1, Math.min(5, providerOpts.emotionScale));
    }
  }

  const reqParams: Record<string, unknown> = {
    text,
    speaker: config.voice,
    audio_params: audioParams,
  };
  if (Array.isArray(providerOpts?.contextTexts) && providerOpts.contextTexts.length > 0) {
    reqParams.additions = JSON.stringify({
      context_texts: providerOpts.contextTexts.slice(0, 4),
    });
  }

  const requestWithResourceId = async (
    resourceId: string,
  ): Promise<{ ok: true; result: TTSGenerationResult } | { ok: false; mismatch: boolean; error: Error }> => {
    const response = await ttsFetch(config.publicOnly, endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        'X-Api-Resource-Id': resourceId,
      },
      body: JSON.stringify({
        user: { uid: 'openmaic' },
        req_params: reqParams,
      }),
      signal,
    });

    if (!response.ok) {
      throwIfTtsRateLimited('Doubao', response.status);
      const errorText = await response.text().catch(() => response.statusText);
      const mismatch =
        errorText.includes('55000000') || /resource\s*id.*mismatch/i.test(errorText);
      return {
        ok: false,
        mismatch,
        error: new Error(`Doubao TTS API error (${response.status}): ${errorText}`),
      };
    }

    const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
    if (contentType.startsWith('audio/')) {
      const arrayBuffer = await response.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      if (bytes.byteLength === 0) {
        return {
          ok: false,
          mismatch: false,
          error: new Error('Doubao TTS: no audio data received'),
        };
      }
      return { ok: true, result: { audio: bytes, format: 'mp3' } };
    }

    const responseText = await response.text();
    const audioChunks: Uint8Array[] = [];

    // Doubao streams a run of concatenated JSON objects with no delimiter. Split
    // them string-aware (see splitConcatenatedJsonObjects) — a naive `{`/`}` depth
    // counter miscounts braces that appear inside a string value (e.g. an error
    // `message` containing `}`), which corrupts the object boundaries.
    for (const objectText of splitConcatenatedJsonObjects(responseText)) {
      let chunk: { code: number; message?: string; data?: string };
      try {
        chunk = JSON.parse(objectText);
      } catch {
        continue;
      }

      if (chunk.code === 0 && chunk.data) {
        audioChunks.push(new Uint8Array(Buffer.from(chunk.data, 'base64')));
      } else if (chunk.code === 20000000) {
        break;
      } else if (chunk.code && chunk.code !== 0) {
        if (chunk.code === 45000000 || chunk.code === 45000292) {
          throw new TTSRateLimitError('doubao-tts', chunk.message || 'concurrency quota exceeded');
        }
        const msg = chunk.message || 'unknown';
        const mismatch = chunk.code === 55000000 || /resource\s*id.*mismatch/i.test(msg);
        return {
          ok: false,
          mismatch,
          error: new Error(`Doubao TTS error: ${msg} (code: ${chunk.code})`),
        };
      }
    }

    if (audioChunks.length === 0) {
      return {
        ok: false,
        mismatch: false,
        error: new Error('Doubao TTS: no audio data received'),
      };
    }

    const totalLength = audioChunks.reduce((sum, c) => sum + c.length, 0);
    const combined = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of audioChunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }

    return { ok: true, result: { audio: combined, format: 'mp3' } };
  };

  const first = await requestWithResourceId(primaryResourceId);
  if (first.ok) return first.result;

  // If Volcengine reports a speaker/resource-ID tier mismatch (55000000), try the alternate
  // Seed-TTS generation once automatically (3.0 <-> 2.0) before surfacing the error.
  if (first.mismatch) {
    const fallbackResourceId =
      primaryResourceId === DOUBAO_TTS_3_MODEL
        ? DOUBAO_TTS_2_MODEL
        : primaryResourceId === DOUBAO_TTS_2_MODEL
          ? DOUBAO_TTS_3_MODEL
          : null;
    if (fallbackResourceId) {
      log.info(
        `Doubao TTS resource mismatch on ${primaryResourceId} for voice "${config.voice}", retrying with ${fallbackResourceId}`,
      );
      const retry = await requestWithResourceId(fallbackResourceId);
      if (retry.ok) return retry.result;
      throw retry.error;
    }
  }

  throw first.error;
}

/**
 * Escape XML special characters for SSML
 */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
