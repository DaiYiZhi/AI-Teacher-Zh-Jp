import { generateTTS, TTSRequestTimeoutError } from '@/lib/audio/tts-providers';
import { localSpeechForm } from '@/lib/japanese-classroom/local-speech';
import { japaneseLocalSpeech } from '@/lib/teacher-services';
import { audioProviderFetch } from './audio-provider-fetch';
import { japaneseSpeechBaseUrl } from './japanese-speech';
import type { teacherSpeech } from './teacher-provider';
import { ttsRequestTimeoutMs } from './tts-timeout';

/** Admin auditions and learner playback must resolve the same voice and language. */
export async function generateTeacherSpeech(
  config: ReturnType<typeof teacherSpeech>,
  text: string,
  options: { longForm?: boolean; test?: boolean } = {},
) {
  if (config.providerId !== japaneseLocalSpeech)
    return generateTTS({ ...config, longForm: options.longForm }, text);

  const base = japaneseSpeechBaseUrl();
  if (!base) throw new Error('Local Japanese speech is not configured');
  const timeout = AbortSignal.timeout(ttsRequestTimeoutMs());
  try {
    const response = await audioProviderFetch(
      `${base}/reference`,
      {
        method: 'POST',
        body: localSpeechForm(text, config.speaker, config.voice, config.speed),
        signal: AbortSignal.any([config.signal, timeout]),
      },
      { allowLocalNetworks: true, rejectRedirects: true, synthesis: true },
    );
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/wav'))
      throw new Error('Local speech unavailable');
    const audio = new Uint8Array(await response.arrayBuffer());
    if (!audio.length) throw new Error('Empty local speech');
    // The engine can fall back to another voice on inference failure. Never
    // present that fallback as a successful audition of the selected voice.
    const actual = response.headers.get('x-voice-actual');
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
