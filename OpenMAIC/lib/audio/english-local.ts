import { z } from 'zod';
import {
  englishEngines,
  type EnglishEngine,
  type EnglishVoicePair,
  type EnglishPurpose,
} from '@/lib/teacher-services';
import { englishKokoroVoice } from './classroom-voices';

export const englishVoiceKey = 'english-study-v1:local-speech';
export const englishPreferences = z.object({
  model: z.enum(englishEngines),
  en: z.string().optional(),
  partner: z.string().optional(),
});
export type EnglishSettings = { model: EnglishEngine; voices: EnglishVoicePair };

export function resolveEnglishSettings(
  prefs: z.infer<typeof englishPreferences>,
  fallback?: string,
): EnglishSettings {
  const en = englishKokoroVoice(prefs.en || fallback);
  const partner = prefs.partner && englishKokoroVoice(prefs.partner);
  return {
    model: prefs.model,
    voices: {
      en,
      partner: partner && partner !== en ? partner : matchingEnglishPartner(en),
    },
  };
}

export function englishSpeechForm(
  text: string,
  engine: EnglishEngine,
  voices: EnglishVoicePair,
  speed: number,
  purpose: EnglishPurpose,
) {
  const data = new FormData();
  data.set('language', 'en');
  data.set('referenceText', text);
  data.set('englishEngine', engine);
  data.set('voice', voices.en);
  data.set('partnerVoice', voices.partner);
  data.set('speed', String(speed));
  data.set('purpose', purpose);
  return data;
}

export function matchingEnglishPartner(voice: string) {
  if (voice.startsWith('a')) return voice.startsWith('af') ? 'am_michael' : 'af_heart';
  return voice.startsWith('bf') ? 'bm_george' : 'bf_emma';
}
