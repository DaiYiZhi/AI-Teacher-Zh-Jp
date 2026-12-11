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

export async function POST(req: Request) {
  const base = japaneseSpeechBaseUrl();
  if (!base) {
    return Response.json({ ok: false, status: 'unavailable' }, { status: 200 });
  }
  const rawBody = await req.text().catch(() => '{}');
  if (rawBody.length > 4096) {
    return apiError('INVALID_REQUEST', 413, 'Payload too large');
  }
  try {
    const upstream = await audioProviderFetch(
      `${base}/warm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: rawBody || '{}',
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(4_000)]),
      },
      { allowLocalNetworks: true, rejectRedirects: true },
    );
    if (upstream.status === 404) {
      return Response.json({ ok: false, status: 'stale' }, { status: 200 });
    }
    const text = await upstream.text();
    return new Response(text || '{"ok":true}', {
      status: upstream.status,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return Response.json({ ok: false, status: 'unavailable' }, { status: 200 });
  }
}
