import { classroomPath } from '@/lib/classroom-path';
import type { EnglishPurpose, Speaker } from '@/lib/teacher-services';

export interface TTSRecordingOptions {
  text: string;
  providerId: string;
  modelId?: string;
  voice: string;
  speed: number;
  apiKey?: string;
  baseUrl?: string;
  providerOptions?: unknown;
}

// Previews and lessons must use the same authenticated endpoint on a shared mount.
export async function fetchTTSRecording(
  options:
    | TTSRecordingOptions
    | { teacherVoice: Speaker; text: string; speed: number; englishPurpose?: EnglishPurpose },
  audioId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(classroomPath('/api/generate/tts'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(
      'teacherVoice' in options
        ? {
            teacherVoice: options.teacherVoice,
            englishPurpose: options.englishPurpose,
            text: options.text,
            ttsSpeed: options.speed,
            audioId,
          }
        : {
            text: options.text,
            audioId,
            ttsProviderId: options.providerId,
            ttsModelId: options.modelId,
            ttsVoice: options.voice,
            ttsSpeed: options.speed,
            ttsApiKey: options.apiKey?.trim() ? options.apiKey : undefined,
            ttsBaseUrl: options.baseUrl?.trim() ? options.baseUrl : undefined,
            ttsProviderOptions: options.providerOptions,
          },
    ),
  });
  const data = await res.json().catch(() => ({ error: res.statusText }));
  signal?.throwIfAborted();
  if (res.status === 504) throw new DOMException('语音合成超时。', 'TimeoutError');
  if (!res.ok || !data.base64) {
    throw new Error(data.error || `OpenMAIC TTS failed (HTTP ${res.status})`);
  }
  const binary = atob(data.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: `audio/${data.format || 'mp3'}` });
}
