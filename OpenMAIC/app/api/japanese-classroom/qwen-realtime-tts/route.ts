import type { NextRequest } from 'next/server';
import { QWEN_TTS_REALTIME_MODEL } from '@/lib/audio/constants';
import { resolveQwenRealtimeWsUrl } from '@/lib/audio/tts-providers';
import { apiError } from '@/lib/server/api-response';
import {
  isServerConfiguredProvider,
  isServerTTSProviderDisabled,
  resolveTTSApiKey,
  resolveTTSBaseUrl,
} from '@/lib/server/provider-config';
import { validatePublicUrlForSSRF } from '@/lib/server/ssrf-guard';

export const maxDuration = 30;

/**
 * Low-latency streaming PCM endpoint for Alibaba DashScope `qwen3-tts-flash-realtime`.
 * Opens a server-side WSS connection to DashScope and forwards raw 24kHz 16-bit signed LE
 * mono PCM frames as they arrive (~380ms TTFA) so the browser plays audio while synthesis runs.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    text?: string;
    voice?: string;
    modelId?: string;
    speed?: number;
    languageType?: string;
    apiKey?: string;
    baseUrl?: string;
  } | null;

  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 1200) {
    return apiError('INVALID_REQUEST', 400, 'Text must be between 1 and 1200 characters.');
  }

  if (isServerTTSProviderDisabled('qwen-tts')) {
    return apiError('PROVIDER_DISABLED', 403, 'Qwen TTS is disabled by the server.');
  }

  const managed = isServerConfiguredProvider('tts', 'qwen-tts');
  const clientBaseUrl = managed ? undefined : body?.baseUrl?.trim() || undefined;
  if (clientBaseUrl) {
    const ssrfError = await validatePublicUrlForSSRF(clientBaseUrl);
    if (ssrfError) {
      return apiError('INVALID_URL', 403, ssrfError);
    }
  }

  const apiKey = resolveTTSApiKey('qwen-tts', managed ? undefined : body?.apiKey?.trim() || undefined);
  if (!apiKey) {
    return apiError('MISSING_API_KEY', 400, 'No API key configured for Qwen TTS.');
  }

  const baseUrl = resolveTTSBaseUrl('qwen-tts', clientBaseUrl) || 'https://dashscope.aliyuncs.com/api/v1';
  const modelId =
    typeof body?.modelId === 'string' && /realtime/i.test(body.modelId.trim())
      ? body.modelId.trim()
      : QWEN_TTS_REALTIME_MODEL;
  const voice = typeof body?.voice === 'string' && body.voice.trim() ? body.voice.trim() : 'Cherry';
  const speechRate = Math.max(0.5, Math.min(2.0, Number(body?.speed || 1.0)));
  const languageType =
    typeof body?.languageType === 'string' && body.languageType.trim()
      ? body.languageType.trim()
      : 'Auto';

  const wsUrl = resolveQwenRealtimeWsUrl(baseUrl, modelId);
  const { WebSocket: UndiciWebSocket } = await import('undici');

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const ws = new UndiciWebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });

      let closed = false;
      const closeStream = (err?: Error) => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        req.signal.removeEventListener('abort', onAbort);
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
        try {
          if (err) controller.error(err);
          else controller.close();
        } catch {
          // Stream already closed
        }
      };

      const onAbort = () => closeStream();
      if (req.signal.aborted) {
        closeStream();
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        closeStream(new Error('Qwen Realtime TTS stream timed out'));
      }, 22_000);

      ws.addEventListener('open', () => {
        try {
          ws.send(
            JSON.stringify({
              event_id: `evt_cfg_${Date.now()}`,
              type: 'session.update',
              session: {
                mode: 'server_commit',
                voice,
                language_type: languageType,
                response_format: 'pcm',
                sample_rate: 24000,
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
          closeStream(err instanceof Error ? err : new Error(String(err)));
        }
      });

      ws.addEventListener('message', (event) => {
        if (closed) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            delta?: string;
            error?: { message?: string; code?: string };
          };
          if (msg.type === 'response.audio.delta' && msg.delta) {
            const bytes = new Uint8Array(Buffer.from(msg.delta, 'base64'));
            if (bytes.byteLength > 0) {
              controller.enqueue(bytes);
            }
          } else if (msg.type === 'session.finished') {
            closeStream();
          } else if (msg.type === 'error') {
            closeStream(
              new Error(msg.error?.message || msg.error?.code || 'Qwen Realtime TTS error'),
            );
          }
        } catch {
          // Ignore malformed JSON frames
        }
      });

      ws.addEventListener('error', () => {
        closeStream(new Error('Qwen Realtime WebSocket error'));
      });

      ws.addEventListener('close', () => {
        closeStream();
      });
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Audio-Format': 'pcm_s16le',
      'X-Sample-Rate': '24000',
    },
  });
}
