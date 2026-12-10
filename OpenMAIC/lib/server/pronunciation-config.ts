/**
 * Server-side configuration for the pronunciation-assessment capability.
 *
 * Kept separate from the generic `provider-config` capability maps because the
 * browser Speech SDK only needs a short-lived authorization token plus a
 * region — not a per-request credential the client never sees. The server key
 * is used solely to mint those tokens here and never leaves the process.
 *
 * Env:
 *   PRONUNCIATION_AZURE_KEY      subscription key (required)
 *   PRONUNCIATION_AZURE_REGION   region, e.g. `japaneast` (required)
 *   PRONUNCIATION_AZURE_ENDPOINT optional custom-subdomain endpoint
 *   PRONUNCIATION_AZURE_ENABLED  `false` force-disables the capability
 */

import { createLogger } from '@/lib/logger';
import { japaneseSpeechBaseUrl } from './japanese-speech';

const log = createLogger('PronunciationConfig');

export const PRONUNCIATION_PROVIDER_ID = 'azure-pronunciation';

const TOKEN_TTL_MS = 9 * 60 * 1000;

export interface PronunciationAzureConfig {
  apiKey: string;
  region: string;
  /** Optional custom-subdomain endpoint, e.g. `https://res.cognitiveservices.azure.com`. */
  endpoint?: string;
}

function parseBooleanEnv(raw: string): boolean {
  return !/^(false|0|no|off)$/i.test(raw.trim());
}

/** Whether the operator force-disabled pronunciation assessment. */
export function isPronunciationDisabled(): boolean {
  const raw = process.env.PRONUNCIATION_AZURE_ENABLED;
  if (raw === undefined || raw.trim() === '') return false;
  return !parseBooleanEnv(raw);
}

/** Resolve server-managed Azure credentials, or undefined when unconfigured. */
export function resolvePronunciationAzureConfig(): PronunciationAzureConfig | undefined {
  const apiKey = process.env.PRONUNCIATION_AZURE_KEY?.trim();
  const region = process.env.PRONUNCIATION_AZURE_REGION?.trim();
  if (!apiKey || !region) return undefined;
  const endpoint = process.env.PRONUNCIATION_AZURE_ENDPOINT?.trim() || undefined;
  return { apiKey, region, endpoint };
}

/** Whether pronunciation assessment can be served at all right now. */
export function isPronunciationConfigured(): boolean {
  if (isPronunciationDisabled()) return false;
  return resolvePronunciationAzureConfig() !== undefined;
}

/**
 * Public capability listing for `/api/server-providers`. Mirrors the other
 * capability sections: presence = managed, `{ disabled: true }` = force-off.
 * Never exposes the key or endpoint.
 */
export function getServerPronunciationProviders(): Record<string, { disabled?: boolean }> {
  const providers: Record<string, { disabled?: boolean }> = {};
  if (japaneseSpeechBaseUrl()) providers['japanese-local'] = {};
  if (isPronunciationDisabled()) {
    providers[PRONUNCIATION_PROVIDER_ID] = { disabled: true };
  } else if (resolvePronunciationAzureConfig()) {
    providers[PRONUNCIATION_PROVIDER_ID] = {};
  }
  return providers;
}

function issueTokenUrl(config: PronunciationAzureConfig): string {
  const base =
    config.endpoint?.replace(/\/+$/, '') ?? `https://${config.region}.api.cognitive.microsoft.com`;
  return `${base}/sts/v1.0/issueToken`;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedToken>();

/**
 * Mint a short-lived Azure Speech authorization token. Cached per (region,
 * endpoint) for ~9 minutes to avoid a token round-trip on every utterance.
 */
export async function issuePronunciationToken(
  config: PronunciationAzureConfig,
): Promise<{ token: string; region: string }> {
  const cacheKey = `${config.region}|${config.endpoint ?? ''}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { token: cached.token, region: config.region };
  }

  const url = issueTokenUrl(config);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': config.apiKey,
      'Content-Length': '0',
    },
    // The endpoint is operator-supplied trusted config; never follow a
    // redirect to an unexpected host.
    redirect: 'manual',
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    log.error(`Azure token request failed (${response.status}): ${detail.slice(0, 300)}`);
    throw new Error(`Azure token request failed (${response.status})`);
  }

  const token = (await response.text()).trim();
  if (!token) throw new Error('Azure token response was empty');

  tokenCache.set(cacheKey, { token, expiresAt: Date.now() + TOKEN_TTL_MS });
  return { token, region: config.region };
}
