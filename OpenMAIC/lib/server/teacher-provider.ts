import type { NextRequest } from 'next/server';
import type { ThinkingConfig } from '@/lib/types/provider';
import { getModel } from '@/lib/ai/providers';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { fetchWithRedirectValidation } from './fetch-with-redirect-validation';
import type { LlmStage } from './model-routes';
import type { ClassroomLanguage, TeacherService, Speaker } from '@/lib/teacher-services';
import { customChat } from '@/lib/teacher-services';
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
): TTSModelConfig {
  const providerId = connection.provider;
  if (isServerTTSProviderDisabled(providerId)) throw new Error('Speech provider disabled');
  const voice = connection.voices[speaker];
  const languageType = speaker === 'zh' ? 'Chinese' : speaker === 'ja' ? 'Japanese' : 'English';
  return {
    providerId,
    voice,
    modelId: resolveTTSModelForVoice(providerId, voice, connection.model),
    speed: Math.min(2, Math.max(0.5, speed)),
    apiKey: connection.apiKey,
    baseUrl: connection.baseUrl || undefined,
    signal,
    providerOptions: providerId === 'qwen-tts' ? { languageType } : undefined,
  };
}
