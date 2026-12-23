import type { ProviderId } from '@/lib/types/provider';
import type { TTSProviderId } from '@/lib/audio/types';

export type Speaker = 'en' | 'partner' | 'ja' | 'zh';
export type ServiceKind = 'chat' | 'tts';
export type ClassroomLanguage = 'en' | 'ja';
export type ServiceSlot = `${ClassroomLanguage}:${ServiceKind}`;
// Only the classroom server can resolve this engine. It has no client-supplied URL or key.
export const japaneseLocalSpeech = 'japanese-local-tts';
export const englishLocalSpeech = 'english-local-tts';
export const englishEngines = ['auto', 'kokoro', 'f5', 'fish', 's2pro'] as const;
export type EnglishEngine = (typeof englishEngines)[number];
export type EnglishVoicePair = Record<'en' | 'partner', string>;
export const englishPurposes = ['example', 'conversation', 'listening'] as const;
export type EnglishPurpose = (typeof englishPurposes)[number] | 'preview';
export const englishEngineNames: Record<EnglishEngine, string> = {
  auto: '自动选择',
  kokoro: 'Kokoro',
  f5: 'F5-TTS',
  fish: 'Fish S1-mini',
  s2pro: 'Fish S2-Pro',
};
export const japaneseLocalModel = '本机中日语音';
export type JapaneseVoicePair = Record<'ja' | 'zh', string>;
export type TeacherService = { enabled: boolean; model: string; baseUrl: string } & (
  | { kind: 'chat'; provider: ProviderId }
  | { kind: 'tts'; provider: TTSProviderId; voices: Record<Speaker, string> }
  | { kind: 'tts'; provider: typeof japaneseLocalSpeech; voices: JapaneseVoicePair }
  | {
      kind: 'tts';
      provider: typeof englishLocalSpeech;
      model: EnglishEngine;
      voices: EnglishVoicePair;
    }
);
export type AdminService = { config: TeacherService; revision: string; hasKey: boolean };
export type AdminServices = Partial<Record<ServiceKind | 'alternateTts', AdminService>>;
// Only this explicitly projected metadata is sent to learner devices.
export type ServiceSummary = { provider: string; model: string; revision: string };
export type TeacherDefaults = Partial<Record<ServiceKind, ServiceSummary>>;
export const speakerNames: Record<Speaker, string> = {
  en: '英语主声',
  partner: '英语对话搭档',
  ja: '日语示范',
  zh: '中文讲解',
};
export const customChat = 'custom-teacher';
export const customSpeech = 'custom-tts-teacher';
