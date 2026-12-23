import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destroyAudioProviderDispatchersForTests } from '@/lib/server/audio-provider-fetch';

function makeMinimalWav(): Uint8Array {
  const buf = new ArrayBuffer(48);
  const view = new DataView(buf);
  const ascii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 40, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, 4, true);
  return new Uint8Array(buf);
}

const servers: Server[] = [];

async function startMockLemonade(): Promise<{ baseUrl: string }> {
  const wav = makeMinimalWav();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.url === '/v1/audio/speech') {
        res.writeHead(200, { 'Content-Type': 'audio/wav' });
        res.end(Buffer.from(wav));
        return;
      }
      if (req.url === '/v1/audio/transcriptions') {
        const bodyText = Buffer.concat(chunks).toString('latin1');
        if (!bodyText.includes('RIFF') || !bodyText.includes('WAVE')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'missing WAV payload' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: '切手をください。' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const port = (server.address() as AddressInfo).port;
  return { baseUrl: `http://127.0.0.1:${port}/v1` };
}

describe('server-managed local Lemonade TTS and ASR via .env.local', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    destroyAudioProviderDispatchersForTests();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    destroyAudioProviderDispatchersForTests();
    await Promise.all(
      servers.splice(0).map(
        (s) =>
          new Promise<void>((resolve) => {
            s.closeAllConnections();
            s.close(() => resolve());
          }),
      ),
    );
  });

  it('only advertises whole-script role switching for the classroom speech endpoint', async () => {
    vi.stubEnv('TTS_LEMONADE_BASE_URL', 'http://127.0.0.1:18765/v1/');
    vi.stubEnv('JAPANESE_SPEECH_URL', 'http://127.0.0.1:18765/v1');
    const { getServerTTSProviders } = await import('@/lib/server/provider-config');
    expect(getServerTTSProviders()['lemonade-tts']).toEqual({ englishDialogue: true });
    vi.stubEnv('JAPANESE_SPEECH_URL', 'http://127.0.0.1:18766/v1');
    expect(getServerTTSProviders()['lemonade-tts']).toEqual({});
  });

  it('allows server-configured lemonade-tts and lemonade-asr on 127.0.0.1 when ALLOW_LOCAL_NETWORKS=true', async () => {
    const mock = await startMockLemonade();
    vi.stubEnv('ALLOW_LOCAL_NETWORKS', 'true');
    vi.stubEnv('TTS_LEMONADE_BASE_URL', mock.baseUrl);
    vi.stubEnv('ASR_LEMONADE_BASE_URL', mock.baseUrl);

    const { POST: ttsPost } = await import('@/app/api/generate/tts/route');
    const ttsRes = await ttsPost(
      new NextRequest('http://localhost/api/generate/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'こんにちは',
          audioId: 'test-1',
          ttsProviderId: 'lemonade-tts',
          ttsVoice: 'jf_alpha',
          // Even if the browser sends localhost in the form, server-managed takes precedence cleanly.
          ttsBaseUrl: 'http://localhost:13305/v1',
        }),
      }),
    );
    expect(ttsRes.status).toBe(200);
    const ttsJson = await ttsRes.json();
    expect(ttsJson.success).toBe(true);
    expect(ttsJson.format).toBe('wav');
    expect(typeof ttsJson.base64).toBe('string');
    expect(ttsJson.base64.length).toBeGreaterThan(20);

    const { POST: asrPost } = await import('@/app/api/transcription/route');
    const form = new FormData();
    form.set('audio', new File([Buffer.from(makeMinimalWav())], 'clip.wav', { type: 'audio/wav' }));
    form.set('providerId', 'lemonade-asr');
    form.set('modelId', 'Whisper-Base');
    form.set('language', 'ja');
    form.set('baseUrl', 'http://localhost:13305/v1');

    const asrRes = await asrPost(
      new NextRequest('http://localhost/api/transcription', {
        method: 'POST',
        body: form,
      }),
    );
    expect(asrRes.status).toBe(200);
    const asrJson = await asrRes.json();
    expect(asrJson.success).toBe(true);
    expect(asrJson.text).toBe('切手をください。');
  });
});
