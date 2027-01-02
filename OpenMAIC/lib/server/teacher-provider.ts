import type { NextRequest } from 'next/server';
import type { ThinkingConfig } from '@/lib/types/provider';
import { getModel } from '@/lib/ai/providers';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { fetchWithRedirectValidation } from './fetch-with-redirect-validation';
import type { LlmStage } from './model-routes';
import type { ClassroomLanguage, TeacherService, Speaker } from '@/lib/teacher-services';
import { customChat, englishLocalSpeech, japaneseLocalSpeech } from '@/lib/teacher-services';
import { sharedCredential } from './teacher-credentials';
import type { TTSModelConfig } from '@/lib/audio/types';
import { resolveTTSModelForVoice } from '@/lib/audio/constants';
import { isServerTTSProviderDisabled } from './provider-config';

type Connection = TeacherService & { apiKey: string };
export function teacherChat(connection: Extract<Connection, { kind: 'chat' }>) {
  return getModel({
    providerId: connection.provider,
    modelId: connection.model,
    apiKey: connection.apiKey,
    baseUrl: connection.baseUrl || undefined,
    providerType: connection.provider === customChat ? 'openai' : undefined,
    fetchImpl: fetchWithRedirectValidation,
  }).model;
}

export async function resolveClassroomModel(
  req: NextRequest,
  body: unknown,
  stage: LlmStage,
  language: ClassroomLanguage = 'ja',
) {
  const shared = sharedCredential(req.headers, language, 'chat');
  if (shared?.kind === 'chat') {
    // Never combine a teacher key with a learner's URL, protocol, or model.
    return {
      model: teacherChat(shared),
      thinkingConfig: { mode: 'disabled', enabled: false } as ThinkingConfig,
    };
  }
  return resolveModelFromRequest(req, body, stage);
}

export function teacherSpeech(
  connection: Extract<Connection, { kind: 'tts' }>,
  speaker: Speaker,
  speed: number,
  signal: AbortSignal,
) {
  const providerId = connection.provider;
  if (isServerTTSProviderDisabled(providerId)) throw new Error('Speech provider disabled');
  const rate = Math.min(2, Math.max(0.5, speed));
  if (connection.provider === englishLocalSpeech) {
    if (speaker !== 'en' && speaker !== 'partner') throw new Error('Unknown English speaker');
    return {
      providerId: connection.provider,
      modelId: connection.model,
      voice: connection.voices[speaker],
      partner: connection.voices[speaker === 'en' ? 'partner' : 'en'],
      speed: rate,
      signal,
    } as const;
  }
  if (connection.provider === japaneseLocalSpeech) {
    if (speaker !== 'ja' && speaker !== 'zh') throw new Error('Unknown local classroom speaker');
    return {
      providerId: connection.provider,
      modelId: connection.model,
      voice: connection.voices[speaker],
      speaker,
      speed: rate,
      signal,
    } as const;
  }
  const voice = connection.voices[speaker];
  const languageType = speaker === 'zh' ? 'Chinese' : speaker === 'ja' ? 'Japanese' : 'English';
  return {
    providerId: connection.provider,
    voice,
    modelId: resolveTTSModelForVoice(connection.provider, voice, connection.model),
    speed: rate,
    apiKey: connection.apiKey,
    baseUrl: connection.baseUrl || undefined,
    signal,
    providerOptions:
      providerId === 'qwen-tts'
        ? { languageType }
        : providerId === 'moss-tts'
          ? { language: languageType }
          : undefined,
  } satisfies TTSModelConfig;
}
