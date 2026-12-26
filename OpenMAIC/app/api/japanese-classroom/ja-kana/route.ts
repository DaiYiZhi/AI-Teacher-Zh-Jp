import { japaneseSpeechBaseUrl } from '@/lib/server/japanese-speech';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import {
  convertKanjiToKanaOffline,
  tokenizeJapaneseOffline,
} from '@/lib/japanese-classroom/server-ja-tokenizer';

export const maxDuration = 15;
const DEFAULT_LOCAL_SPEECH_BASE = 'http://127.0.0.1:18765/v1';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text : '';
  const tokens = body?.tokens === true;
  if (!text.trim()) {
    return Response.json(tokens ? { tokens: [] } : { kana: text });
  }

  const offlineReply = () =>
    Response.json(
      tokens
        ? { tokens: tokenizeJapaneseOffline(text), source: 'curriculum-lexicon' }
        : { kana: convertKanjiToKanaOffline(text), source: 'curriculum-lexicon' },
      { headers: { 'cache-control': 'no-store' } },
    );

  const base = japaneseSpeechBaseUrl() || DEFAULT_LOCAL_SPEECH_BASE;
  try {
    const upstream = await audioProviderFetch(
      `${base}/ja-kana`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(tokens ? { text, tokens: true } : { text }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(1_800)]),
      },
      { allowLocalNetworks: true, rejectRedirects: true },
    );
    if (!upstream.ok) {
      return offlineReply();
    }
    const data = (await upstream.json().catch(() => null)) as {
      kana?: string;
      tokens?: unknown[];
    } | null;
    if (tokens) {
      if (Array.isArray(data?.tokens) && data.tokens.length > 0) {
        return Response.json(
          { tokens: data.tokens },
          { headers: { 'cache-control': 'no-store' } },
        );
      }
      return offlineReply();
    }
    return Response.json(
      {
        kana:
          typeof data?.kana === 'string' && data.kana.trim()
            ? data.kana
            : convertKanjiToKanaOffline(text),
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    // Graceful zero-downtime fallback when local Python speech server (18765) is not running
    return offlineReply();
  }
}
