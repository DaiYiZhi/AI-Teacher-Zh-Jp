import { TTS_PROVIDERS } from './constants';

export const englishKokoroVoices = TTS_PROVIDERS['lemonade-tts'].voices.filter((voice) =>
  voice.language.startsWith('en'),
);

export function englishKokoroVoice(voice?: string) {
  return englishKokoroVoices.find((candidate) => candidate.id === voice)?.id ?? 'bf_emma';
}
