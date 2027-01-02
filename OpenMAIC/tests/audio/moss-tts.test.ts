import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  generateTTS,
  resolveMossSpeechUrl,
  TTSRateLimitError,
} from '@/lib/audio/tts-providers';

const mockFetch = vi.hoisted(() => vi.fn() as Mock);
vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return { ...actual, fetch: mockFetch };
});

function audioResponse(bytes: number[] = [73, 68, 51, 4], contentType = 'audio/mpeg') {
  const data = new Uint8Array(bytes);
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 404 ? 'Not Found' : 'Error',
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('MOSS TTS provider', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('normalizes moss and legacy mosi base URLs to /v1/audio/speech', () => {
    expect(resolveMossSpeechUrl('https://api.moss.cn')).toBe('https://api.moss.cn/v1/audio/speech');
    expect(resolveMossSpeechUrl('https://api.moss.cn/v1')).toBe('https://api.moss.cn/v1/audio/speech');
    expect(resolveMossSpeechUrl('https://api.moss.cn/v1/audio/speech')).toBe(
      'https://api.moss.cn/v1/audio/speech',
    );
    expect(resolveMossSpeechUrl('https://api.mosi.cn')).toBe('https://api.mosi.cn/v1/audio/speech');
  });

  it('sends Bearer auth, voice_id, delivery_method=audio and omits speed', async () => {
    mockFetch.mockResolvedValueOnce(audioResponse([1, 2, 3, 4]));

    const result = await generateTTS(
      {
        providerId: 'moss-tts',
        apiKey: 'moss-secret-key',
        voice: '6c3152b1-1d4f-4e49-ade3-09f447712fec',
        speed: 1.25,
      },
      '欢迎使用 MOSS API。[pause 0.8s]现在开始生成语音。',
    );

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.moss.cn/v1/audio/speech');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer moss-secret-key');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      model: 'moss-tts-2.0-flash-preview',
      input: '欢迎使用 MOSS API。[pause 0.8s]现在开始生成语音。',
      voice_id: '6c3152b1-1d4f-4e49-ade3-09f447712fec',
      response_format: 'mp3',
      delivery_method: 'audio',
    });
    expect('speed' in body).toBe(false);
    expect(result).toEqual({ audio: new Uint8Array([1, 2, 3, 4]), format: 'mp3' });
  });

  it('sends normalized language and text_normalization_mode on 2.0-pro-preview, omits both on 1.0-pro', async () => {
    mockFetch
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(audioResponse());

    await generateTTS(
      {
        providerId: 'moss-tts',
        apiKey: 'k',
        modelId: 'moss-tts-2.0-pro-preview',
        voice: 'v-ja',
        providerOptions: { language: 'ja-JP', textNormalizationMode: 'quality' },
      },
      'こんにちは。',
    );
    const proBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(proBody.language).toBe('Japanese');
    expect(proBody.text_normalization_mode).toBe('quality');

    await generateTTS(
      {
        providerId: 'moss-tts',
        apiKey: 'k',
        modelId: 'moss-tts-2.0-flash-preview',
        voice: 'v-zh',
        providerOptions: { languageType: 'zh-CN' },
      },
      '你好。',
    );
    expect(JSON.parse(mockFetch.mock.calls[1][1].body as string).language).toBe('Chinese');

    await generateTTS(
      {
        providerId: 'moss-tts',
        apiKey: 'k',
        modelId: 'moss-tts-2.0-flash-preview',
        voice: 'v-en',
        providerOptions: { language: 'en-US' },
      },
      'Hello.',
    );
    expect(JSON.parse(mockFetch.mock.calls[2][1].body as string).language).toBe('English');

    await generateTTS(
      {
        providerId: 'moss-tts',
        apiKey: 'k',
        modelId: 'moss-tts-1.0-pro',
        voice: 'v-10',
        providerOptions: { language: 'Chinese', textNormalizationMode: 'quality' },
      },
      '旧版模型测试',
    );
    const legacyBody = JSON.parse(mockFetch.mock.calls[3][1].body as string);
    expect('language' in legacyBody).toBe(false);
    expect('text_normalization_mode' in legacyBody).toBe(false);
  });

  it('downloads audio bytes when a gateway responds with JSON url', async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'SUCCESS',
          url: 'https://cdn.example.com/generated.wav',
          response_format: 'wav',
        }),
      )
      .mockResolvedValueOnce(audioResponse([82, 73, 70, 70], 'audio/wav'));

    const result = await generateTTS(
      { providerId: 'moss-tts', apiKey: 'k', voice: 'v-url' },
      'URL fallback test',
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1][0]).toBe('https://cdn.example.com/generated.wav');
    expect(result).toEqual({ audio: new Uint8Array([82, 73, 70, 70]), format: 'wav' });
  });

  it('maps HTTP 429 to TTSRateLimitError and adds voice_id hint on HTTP 404', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'rate limit' } }, 429))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'voice_not_found' } }, 404));

    await expect(
      generateTTS({ providerId: 'moss-tts', apiKey: 'k', voice: 'v1' }, 'hi'),
    ).rejects.toBeInstanceOf(TTSRateLimitError);

    await expect(
      generateTTS({ providerId: 'moss-tts', apiKey: 'k', voice: 'bad-id' }, 'hi'),
    ).rejects.toThrow(/voice_id/);
  });
});
