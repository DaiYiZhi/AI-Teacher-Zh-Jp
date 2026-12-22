import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecording, getRecordingPart, type EnglishVoice } from '@/app/english/audio';
import { recordingParts } from '@/app/english/recording-parts';
import { fetchTTSRecording } from '@/lib/audio/tts-recording';
import { englishKokoroVoice } from '@/lib/audio/classroom-voices';

const voice: EnglishVoice = {
  providerId: 'qwen-tts',
  voice: 'Cherry',
  speed: 1.2,
  config: { enabled: true, apiKey: 'fixture', baseUrl: '', modelId: 'qwen3-tts-flash' },
};
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe('classroom TTS', () => {
  it('stops after a timeout and keeps the shared partner voice on every continuation', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ format: 'wav', base64: btoa('audio') }),
    );
    request.mockResolvedValueOnce(Response.json({ format: 'wav', base64: btoa('audio') }));
    request.mockResolvedValueOnce(Response.json({ error: '语音合成超时' }, { status: 504 }));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        sampleRate = 24000;
        async decodeAudioData() {
          return { sampleRate: this.sampleRate, length: 12, numberOfChannels: 1 };
        }
      },
    );
    await expect(
      getRecording('B: ' + 'The train arrives at seven. '.repeat(180), false, signal, {
        ...voice,
        shared: true,
      }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(request).toHaveBeenCalledTimes(2);
    for (const [, init] of request.mock.calls) {
      const body = JSON.parse(String(init.body));
      expect(body.teacherVoice).toBe('partner');
      expect(body.text).not.toContain('B:');
      expect(body.text.length).toBeLessThanOrEqual(4000);
      expect(body.text.endsWith('seven.')).toBe(true);
      expect(body).not.toHaveProperty('ttsApiKey');
    }
  });

  it('strips display markup while keeping speakers, contractions, decimals and prices', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ format: 'wav', base64: btoa('audio') }),
    );
    vi.stubGlobal('fetch', request);
    const raw = "**B：** I'll pay **$3.50**. 🎧";
    await getRecording(raw, false, signal, voice);
    for (const part of recordingParts("**A：** It's fine.\n" + raw)) {
      await getRecordingPart(part.text, false, signal);
    }
    const sent = JSON.parse(String(request.mock.calls[0][1].body));
    expect(sent.text).toBe("I'll pay $3.50.");
    expect(sent.ttsVoice).not.toBe(voice.voice);
    const local = request.mock.calls
      .slice(1)
      .map(([, init]) => (init.body as FormData).get('referenceText'));
    expect(local).toEqual(["A: It's fine.", "B: I'll pay $3.50."]);
  });
  it('routes previews and English recordings through the same shared path', async () => {
    vi.stubGlobal('window', { location: { pathname: '/ai/teacher/english' } });
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ format: 'wav', base64: btoa('fixture') }),
    );
    vi.stubGlobal('fetch', request);
    await fetchTTSRecording(
      { providerId: voice.providerId, voice: voice.voice, text: 'Test', speed: 1 },
      'preview',
    );
    const blob = await getRecording('A: Hello.', true, signal, voice);
    expect(blob.type).toBe('audio/wav');
    expect(await blob.text()).toBe('fixture');
    const [preview, reading] = request.mock.calls.map(([url, init]) => {
      expect(url).toBe('/ai/teacher/api/generate/tts');
      return JSON.parse(String(init.body));
    });
    expect(preview.audioId).toBe('preview');
    expect(reading).toMatchObject({
      text: 'Hello.',
      ttsVoice: 'Cherry',
      ttsSpeed: 1.05,
      ttsApiKey: 'fixture',
      ttsModelId: 'qwen3-tts-flash',
      ttsProviderOptions: { languageType: 'English' },
    });
    expect(request.mock.calls[1][1].signal).toBe(signal);
  });

  it('keeps Kokoro as the default and for downloadable browser-speech tests', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) => new Response('audio'));
    vi.stubGlobal('fetch', request);
    await getRecording('Hello.', false, signal);
    await getRecording('Hello.', true, signal, { ...voice, providerId: 'browser-native-tts' });
    expect(
      request.mock.calls.map(([url, init]) => {
        expect(url).toBe('/api/pronunciation/local/reference');
        const form = init.body as FormData;
        expect(form.get('language')).toBe('en');
        return form.get('speed');
      }),
    ).toEqual(['0.96', '0.84']);
  });

  it('uses the chosen offline speaker and rate for demonstrations and browser-speech WAVs', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) => new Response('audio'));
    vi.stubGlobal('fetch', request);
    for (const providerId of ['lemonade-tts', 'browser-native-tts'] as const) {
      await getRecording('A: Good morning.', true, signal, {
        ...voice,
        providerId,
        voice: providerId === 'lemonade-tts' ? 'bm_george' : 'browser:english',
        offlineVoice: englishKokoroVoice('bm_george'),
      });
    }
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, init] of request.mock.calls) {
      expect(url).toBe('/api/pronunciation/local/reference');
      expect(Object.fromEntries(init.body as FormData)).toEqual({
        language: 'en',
        referenceText: 'A: Good morning.',
        voice: 'bm_george',
        speed: '1.05',
      });
    }
    expect(englishKokoroVoice('jf_alpha')).toBe('bf_emma');
    expect(englishKokoroVoice('unknown')).toBe('bf_emma');
  });

  it('uses a second voice for dialogue without changing the model or reading the role labels', async () => {
    const request = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ format: 'wav', base64: btoa('audio') }),
    );
    vi.stubGlobal('fetch', request);
    const kokoro = {
      ...voice,
      providerId: 'lemonade-tts' as const,
      voice: 'bf_emma',
      config: { enabled: true, apiKey: '', baseUrl: '', isServerConfigured: true },
    };
    await getRecording('A: Hello.', false, signal, kokoro);
    await getRecording('B: Good morning.', false, signal, kokoro);
    const [a, b] = request.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    expect(a).toMatchObject({ text: 'Hello.', ttsModelId: 'kokoro-v1', ttsVoice: 'bf_emma' });
    expect(b).toMatchObject({ text: 'Good morning.', ttsModelId: 'kokoro-v1' });
    expect(b.ttsVoice).toMatch(/^bm_/);
    expect(b).not.toHaveProperty('ttsApiKey');
  });

  it('does not send a passage when the provider is missing a key or disabled by the server', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    for (const overrides of [{ apiKey: '' }, { serverDisabled: true }]) {
      await expect(
        getRecording('Hi', false, signal, { ...voice, config: { ...voice.config, ...overrides } }),
      ).rejects.toThrow('TTS');
    }
    expect(request).not.toHaveBeenCalled();
  });
});
