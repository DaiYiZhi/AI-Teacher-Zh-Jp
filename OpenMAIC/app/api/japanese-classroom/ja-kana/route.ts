import { japaneseSpeechBaseUrl } from '@/lib/server/japanese-speech';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import { apiError } from '@/lib/server/api-response';

export const maxDuration = 15;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text : '';
  if (!text.trim()) {
    return Response.json({ kana: text });
  }
  const base = japaneseSpeechBaseUrl();
  if (!base) {
    return Response.json({ kana: text });
  }
  try {
    const upstream = await audioProviderFetch(
      `${base}/ja-kana`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(4_000)]),
      },
      { allowLocalNetworks: true, rejectRedirects: true },
    );
    if (!upstream.ok) {
      return Response.json({ kana: text });
    }
    const data = (await upstream.json().catch(() => null)) as { kana?: string } | null;
    return Response.json(
      { kana: typeof data?.kana === 'string' && data.kana.trim() ? data.kana : text },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return apiError('UPSTREAM_ERROR', 503, '本机假名转换服务暂不可用');
  }
}
