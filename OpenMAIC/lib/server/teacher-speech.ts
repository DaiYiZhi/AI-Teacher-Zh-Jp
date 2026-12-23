import { generateTTS, TTSRequestTimeoutError } from '@/lib/audio/tts-providers';
import { localSpeechForm } from '@/lib/japanese-classroom/local-speech';
import {
  englishLocalSpeech,
  japaneseLocalSpeech,
  type EnglishPurpose,
} from '@/lib/teacher-services';
import { englishSpeechForm } from '@/lib/audio/english-local';
import { audioProviderFetch } from './audio-provider-fetch';
import { japaneseSpeechBaseUrl } from './japanese-speech';
import type { teacherSpeech } from './teacher-provider';
import { ttsRequestTimeoutMs } from './tts-timeout';

export class EnglishPromptCacheError extends Error {}

export function acceptsTeacherScript(provider: string, text: string, purpose?: EnglishPurpose) {
  return provider === englishLocalSpeech || (text.length <= 4000 && !purpose);
}

/** Admin auditions and learner playback must resolve the same voice and language. */
export async function generateTeacherSpeech(
  config: ReturnType<typeof teacherSpeech>,
  text: string,
  options: { longForm?: boolean; test?: boolean; purpose?: EnglishPurpose } = {},
) {
  if (config.providerId !== japaneseLocalSpeech && config.providerId !== englishLocalSpeech)
    return generateTTS({ ...config, longForm: options.longForm }, text);

  const base = japaneseSpeechBaseUrl();
  if (!base) throw new Error('Local Japanese speech is not configured');
  const english = config.providerId === englishLocalSpeech;
  const timeout = AbortSignal.timeout(ttsRequestTimeoutMs(english));
  try {
    const response = await audioProviderFetch(
      `${base}/reference`,
      {
        method: 'POST',
        body: english
          ? englishSpeechForm(
              text,
              config.modelId,
              { en: config.voice, partner: config.partner },
              config.speed,
              options.purpose ?? (options.test ? 'preview' : 'example'),
            )
          : localSpeechForm(text, config.speaker, config.voice, config.speed),
        signal: AbortSignal.any([config.signal, timeout]),
      },
      { allowLocalNetworks: true, rejectRedirects: true, synthesis: true },
    );
    if (english && !response.ok && options.test) {
      const result = await response.json().catch(() => null);
      if (result?.errorCode === 'ENGLISH_PROMPT_CACHE') throw new EnglishPromptCacheError();
    }
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/wav'))
      throw new Error('Local speech unavailable');
    const audio = new Uint8Array(await response.arrayBuffer());
    if (!audio.length) throw new Error('Empty local speech');
    // The engine can fall back to another voice on inference failure. Never
    // present that fallback as a successful audition of the selected voice.
    const actual = response.headers.get('x-voice-actual');
    if (english) {
      const engine = actual === 'kokoro-en' ? 'kokoro' : actual;
      if (!engine || (config.modelId !== 'auto' && engine !== config.modelId))
        throw new Error('English speech engine changed');
      return { audio, format: 'wav', engine };
    }
    if (
      options.test &&
      actual &&
      actual !== config.voice &&
      !actual.endsWith(':' + config.voice) &&
      !(actual === 'melo-zh' && config.voice === 'melo_zh')
    )
      throw new Error('Local voice fell back');
    return { audio, format: 'wav' };
  } catch (error) {
    if (timeout.aborted)
      throw new TTSRequestTimeoutError(config.providerId, 'Local speech timed out');
    throw error;
  }
}
