import { audioProviderFetch } from './audio-provider-fetch';
import type { JapaneseVoicePair } from '@/lib/teacher-services';

/** The local teaching engine is an operator-owned loopback service. */
export function japaneseSpeechBaseUrl(): string | undefined {
  const value = process.env.JAPANESE_SPEECH_URL?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('JAPANESE_SPEECH_URL must be a loopback HTTP URL');
  return url.href.replace(/\/+$/, '');
}

export function localVoiceCatalog(base: string, signal: AbortSignal) {
  return audioProviderFetch(
    `${base}/voices`,
    { method: 'GET', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) },
    { allowLocalNetworks: true, rejectRedirects: true },
  );
}

// Check the installed voices on configuration changes, never on every spoken sentence.
export async function installedVoicePair(voices: JapaneseVoicePair, signal: AbortSignal) {
  const base = japaneseSpeechBaseUrl();
  if (!base) throw new Error('Local Japanese speech is not configured');
  const response = await localVoiceCatalog(base, signal);
  if (!response.ok) throw new Error('Local voice catalog unavailable');
  const catalog = await response.json();
  return (['ja', 'zh'] as const).every((lang) => {
    const options = catalog[lang + 'Voices'];
    return (
      Array.isArray(options) &&
      (options.some((v) => v?.id === voices[lang]) ||
        (Array.isArray(catalog.allKokoroVoices) && catalog.allKokoroVoices.includes(voices[lang])))
    );
  });
}
