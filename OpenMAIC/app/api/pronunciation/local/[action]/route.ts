import { japaneseSpeechBaseUrl } from '@/lib/server/japanese-speech';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import { apiError } from '@/lib/server/api-response';
import { ttsRequestTimeoutMs } from '@/lib/server/tts-timeout';

export const maxDuration = 600;
const MAX_BYTES = 6 * 1024 * 1024;

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action !== 'assess' && action !== 'reference')
    return apiError('NOT_FOUND', 404, 'Unknown operation');
  const base = japaneseSpeechBaseUrl();
  if (!base) return apiError('MISSING_PROVIDER', 503, 'Local Japanese speech is not configured');
  const contentType = req.headers.get('content-type') || '';
  if (!contentType.startsWith('multipart/form-data') || !req.body) {
    return apiError('INVALID_REQUEST', 400, 'Expected a multipart form');
  }
  const limit = action === 'assess' ? MAX_BYTES : 40 * 1024;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return apiError('INVALID_REQUEST', 413, 'Recording or reference exceeds the limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const timeout = AbortSignal.timeout(action === 'reference' ? ttsRequestTimeoutMs(true) : 55_000);
  try {
    const upstream = await audioProviderFetch(
      `${base}/${action}`,
      {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: Buffer.concat(chunks),
        signal: AbortSignal.any([req.signal, timeout]),
      },
      { allowLocalNetworks: true, rejectRedirects: true, synthesis: action === 'reference' },
    );
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': action === 'reference' && upstream.ok ? 'audio/wav' : 'application/json',
        ...(action === 'reference' && upstream.headers.get('x-voice-actual') && {
          'x-voice-actual': upstream.headers.get('x-voice-actual')!,
        }),
        'cache-control': 'no-store',
      },
    });
  } catch {
    if (action === 'reference' && timeout.aborted)
      return apiError('UPSTREAM_ERROR', 504, '语音合成超时，请稍后重试。');
    return apiError(
      'UPSTREAM_ERROR',
      503,
      '本机日语语音服务未响应，请运行 python speech/manage.py start。',
    );
  }
}
