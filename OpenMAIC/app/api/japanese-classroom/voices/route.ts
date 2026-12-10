import { japaneseSpeechBaseUrl } from '@/lib/server/japanese-speech';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import { apiError } from '@/lib/server/api-response';

export const maxDuration = 30;

export async function GET(req: Request) {
  const base = japaneseSpeechBaseUrl();
  if (!base) return apiError('MISSING_PROVIDER', 503, 'Local Japanese speech is not configured');
  try {
    const upstream = await audioProviderFetch(
      `${base}/voices`,
      {
        method: 'GET',
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
      },
      { allowLocalNetworks: true, rejectRedirects: true },
    );
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return apiError(
      'UPSTREAM_ERROR',
      503,
      '本机语音服务未响应，请先启动课堂服务（启动日语课堂.cmd）。',
    );
  }
}
