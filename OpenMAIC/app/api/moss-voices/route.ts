import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { audioProviderFetch } from '@/lib/server/audio-provider-fetch';
import {
  isServerConfiguredProvider,
  isServerTTSProviderDisabled,
  resolveTTSApiKey,
  resolveTTSBaseUrl,
} from '@/lib/server/provider-config';
import { findUnsafeNetworkTargetError, validatePublicUrlForSSRF } from '@/lib/server/ssrf-guard';
import { resolveMossApiV1Url } from '@/lib/audio/tts-providers';

const log = createLogger('MOSS Voices');

export const maxDuration = 30;

interface MossVoiceItem {
  id: string;
  name: string;
  language: string;
  gender?: 'male' | 'female' | 'neutral';
  scope: 'private' | 'public';
}

function normalizeGender(raw: unknown): 'male' | 'female' | 'neutral' | undefined {
  if (typeof raw !== 'string') return undefined;
  const g = raw.trim().toLowerCase();
  if (g === 'male' || g === 'female' || g === 'neutral') return g;
  return undefined;
}

function parseVoiceList(payload: unknown, scope: 'private' | 'public'): MossVoiceItem[] {
  const list =
    payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : [];
  const items: MossVoiceItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const id =
      typeof row.id === 'string' && row.id.trim()
        ? row.id.trim()
        : typeof row.voice_id === 'string' && row.voice_id.trim()
          ? row.voice_id.trim()
          : '';
    if (!id) continue;
    const name =
      typeof row.name === 'string' && row.name.trim()
        ? row.name.trim()
        : typeof row.voice_name === 'string' && row.voice_name.trim()
          ? row.voice_name.trim()
          : id;
    const language = typeof row.language === 'string' ? row.language.trim() : '';
    const gender = normalizeGender(row.gender);
    items.push({ id, name, language, ...(gender ? { gender } : {}), scope });
  }
  return items;
}

/**
 * MOSS Voices List API
 * Fetches private and public voices available to the caller's MOSS API key.
 */
export async function POST(req: NextRequest) {
  if (isServerTTSProviderDisabled('moss-tts')) {
    return apiError('PROVIDER_DISABLED', 403, 'This TTS provider is disabled by the server');
  }

  let baseUrl: string | undefined;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      apiKey?: unknown;
      baseUrl?: unknown;
      keyword?: unknown;
    };

    const managed = isServerConfiguredProvider('tts', 'moss-tts');
    const clientApiKey =
      !managed && typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : undefined;
    const clientBaseUrl =
      !managed && typeof body.baseUrl === 'string' && body.baseUrl.trim()
        ? body.baseUrl.trim()
        : undefined;
    const publicOnly = Boolean(clientBaseUrl);

    if (clientBaseUrl) {
      const ssrfError = await validatePublicUrlForSSRF(clientBaseUrl);
      if (ssrfError) {
        return apiError('INVALID_URL', 403, ssrfError);
      }
    }

    const apiKey = resolveTTSApiKey('moss-tts', clientApiKey);
    baseUrl = resolveTTSBaseUrl('moss-tts', clientBaseUrl);

    if (!apiKey) {
      return apiError('MISSING_API_KEY', 400, 'No API key configured for TTS provider: moss-tts');
    }

    const v1Url = resolveMossApiV1Url(baseUrl);
    const keyword =
      typeof body.keyword === 'string' && body.keyword.trim() ? body.keyword.trim() : '';
    const qs = new URLSearchParams({ limit: '50' });
    if (keyword) qs.set('keyword', keyword);

    const headers = { Authorization: `Bearer ${apiKey}` };
    const fetchOpts = { allowLocalNetworks: publicOnly ? false : undefined };

    const fetchScope = async (scope: 'private' | 'public') => {
      const url = `${v1Url}/audio/voices/${scope}?${qs.toString()}`;
      const res = await audioProviderFetch(
        url,
        {
          method: 'GET',
          headers,
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(15000)]),
        },
        fetchOpts,
      );
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        return { ok: false as const, status: res.status, error: text || res.statusText };
      }
      const data = await res.json().catch(() => null);
      return { ok: true as const, voices: parseVoiceList(data, scope) };
    };

    const [priv, pub] = await Promise.allSettled([fetchScope('private'), fetchScope('public')]);

    const seen = new Set<string>();
    const voices: MossVoiceItem[] = [];
    let anyOk = false;
    let firstError: { status: number; message: string } | undefined;

    for (const settled of [priv, pub]) {
      if (settled.status === 'fulfilled') {
        if (settled.value.ok) {
          anyOk = true;
          for (const v of settled.value.voices) {
            if (seen.has(v.id)) continue;
            seen.add(v.id);
            voices.push(v);
          }
        } else if (!firstError) {
          firstError = { status: settled.value.status, message: settled.value.error };
        }
      } else {
        const blocked = findUnsafeNetworkTargetError(settled.reason);
        if (blocked) {
          return apiError('INVALID_URL', 403, blocked.message);
        }
        if (!firstError) {
          firstError = {
            status: 502,
            message:
              settled.reason instanceof Error ? settled.reason.message : String(settled.reason),
          };
        }
      }
    }

    if (!anyOk) {
      return apiError(
        'UPSTREAM_ERROR',
        firstError?.status || 502,
        'Failed to fetch voices from MOSS',
        firstError?.message,
      );
    }

    return apiSuccess({ voices });
  } catch (error) {
    const blocked = findUnsafeNetworkTargetError(error);
    if (blocked) {
      return apiError('INVALID_URL', 403, blocked.message);
    }
    log.error(`MOSS voices fetch failed [baseUrl="${baseUrl ?? 'unknown'}"]:`, error);
    return apiError(
      'INTERNAL_ERROR',
      500,
      'Failed to fetch voices',
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}
