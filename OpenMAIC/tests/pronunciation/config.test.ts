import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getServerPronunciationProviders,
  isPronunciationConfigured,
  isPronunciationDisabled,
  issuePronunciationToken,
  resolvePronunciationAzureConfig,
} from '@/lib/server/pronunciation-config';

const ENV_KEYS = [
  'PRONUNCIATION_AZURE_KEY',
  'PRONUNCIATION_AZURE_REGION',
  'PRONUNCIATION_AZURE_ENDPOINT',
  'PRONUNCIATION_AZURE_ENABLED',
] as const;

function clearEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

afterEach(() => {
  clearEnv();
  vi.restoreAllMocks();
});

describe('pronunciation-config', () => {
  it('is unconfigured without a key/region', () => {
    clearEnv();
    expect(resolvePronunciationAzureConfig()).toBeUndefined();
    expect(isPronunciationConfigured()).toBe(false);
    expect(getServerPronunciationProviders()).toEqual({});
  });

  it('is configured once key and region are present', () => {
    process.env.PRONUNCIATION_AZURE_KEY = 'secret';
    process.env.PRONUNCIATION_AZURE_REGION = 'japaneast';
    expect(resolvePronunciationAzureConfig()).toEqual({
      apiKey: 'secret',
      region: 'japaneast',
      endpoint: undefined,
    });
    expect(getServerPronunciationProviders()).toEqual({ 'azure-pronunciation': {} });
  });

  it('honors the force-off switch', () => {
    process.env.PRONUNCIATION_AZURE_KEY = 'secret';
    process.env.PRONUNCIATION_AZURE_REGION = 'japaneast';
    process.env.PRONUNCIATION_AZURE_ENABLED = 'false';
    expect(isPronunciationDisabled()).toBe(true);
    expect(isPronunciationConfigured()).toBe(false);
    expect(getServerPronunciationProviders()).toEqual({
      'azure-pronunciation': { disabled: true },
    });
  });

  it('mints and caches a token', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('TOKEN-1', { status: 200 }));
    const config = { apiKey: 'secret', region: 'westus-test' };

    const first = await issuePronunciationToken(config);
    const second = await issuePronunciationToken(config);

    expect(first).toEqual({ token: 'TOKEN-1', region: 'westus-test' });
    expect(second.token).toBe('TOKEN-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain(
      'https://westus-test.api.cognitive.microsoft.com/sts/v1.0/issueToken',
    );
  });

  it('uses a custom endpoint when provided', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('TOKEN-2', { status: 200 }));
    await issuePronunciationToken({
      apiKey: 'secret',
      region: 'eastasia',
      endpoint: 'https://my-res.cognitiveservices.azure.com/',
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://my-res.cognitiveservices.azure.com/sts/v1.0/issueToken',
    );
  });
});
