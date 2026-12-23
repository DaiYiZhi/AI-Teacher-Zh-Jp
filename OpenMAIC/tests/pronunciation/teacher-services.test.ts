import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as dbModule from '@/lib/server/teacher-database';
import { GET, PUT, POST, PATCH, DELETE } from '@/app/api/teacher-admin/keys/route';
import { GET as activity } from '@/app/ai/teacher/api/activity/route';
import { sharedCredential, sharedServices } from '@/lib/server/teacher-credentials';
import { teacherSpeech } from '@/lib/server/teacher-provider';
import {
  englishLocalSpeech,
  japaneseLocalModel,
  japaneseLocalSpeech,
} from '@/lib/teacher-services';
import { POST as english } from '@/app/api/english-classroom/route';
import { POST as japanese } from '@/app/api/japanese-classroom/[action]/route';
import { POST as speak } from '@/app/api/generate/tts/route';
import { middleware } from '@/middleware';
import { course } from '@/lib/english-classroom/course';
import { destroyAudioProviderDispatchersForTests } from '@/lib/server/audio-provider-fetch';
import { classroomLanguage } from '@/lib/classroom-path';

vi.mock('@/lib/server/usage-storage', () => ({
  recordUsage: vi.fn(),
  recordGenerationUsage: vi.fn(),
}));
let db: ReturnType<typeof dbModule.openTeacherDatabase>;
const local = {
  host: '127.0.0.1:3000',
  origin: 'http://127.0.0.1:3000',
  'content-type': 'application/json',
};
const shared = { 'x-teacher-shared': '1', 'content-type': 'application/json' };
const keyUrl = 'http://127.0.0.1:3000/api/teacher-admin/keys';
function admin(
  language: string,
  method = 'GET',
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(keyUrl + '?language=' + language, {
    method,
    headers: { ...local, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const config = {
  kind: 'chat',
  provider: 'openai',
  model: 'fixture-model',
  baseUrl: '',
  enabled: true,
} as const;
const voice = {
  kind: 'tts',
  provider: 'openai-tts',
  model: 'fixture-voice',
  baseUrl: '',
  enabled: true,
  voices: { en: 'alloy', partner: 'echo', zh: 'nova', ja: 'ash' },
} as const;
beforeEach(() => {
  vi.stubEnv('ALLOW_LOCAL_NETWORKS', 'true');
  db = dbModule.openTeacherDatabase(':memory:');
  vi.spyOn(dbModule, 'teacherDatabase').mockReturnValue(db);
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  destroyAudioProviderDispatchersForTests();
});

it('treats the dashboard as local only and blocks forged origin or shared-state headers', async () => {
  for (const headers of [
    { 'cf-ray': 'test' },
    { 'x-forwarded-for': '192.0.2.1' },
    { 'x-teacher-shared': '1' },
    { host: 'example.org' },
  ] as Record<string, string>[]) {
    expect((await GET(admin('en', 'GET', undefined, headers))).status).toBe(404);
  }
  expect(
    (
      await PUT(
        admin('en', 'PUT', { config, apiKey: 'test-secret' }, { origin: 'https://other.invalid' }),
      )
    ).status,
  ).toBe(404);
  expect(
    (await middleware(new NextRequest(keyUrl, { headers: { ...local, 'x-teacher-shared': '1' } })))
      .status,
  ).toBe(404);
  expect((await GET(admin('unknown'))).status).toBe(404);
  expect(classroomLanguage('/ai/teacher/japanese/exercises')).toBe('ja');
  expect(classroomLanguage('/ai/teacher/english')).toBe('en');
  expect(classroomLanguage('/teacher-admin')).toBeUndefined();
  expect(sharedServices('en')).toEqual({});
});

it('supports four independent settings, redacted output, key rotation, pausing and removing', async () => {
  for (const language of ['en', 'ja'] as const) {
    for (const entry of [config, voice]) {
      const apiKey = 'private-' + language + entry.kind;
      const response = await PUT(
        admin(language, 'PUT', {
          config: { ...entry, model: language + '-' + entry.kind },
          apiKey,
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain('private-');
    }
    const meta = await activity(
      new Request('http://127.0.0.1:3000/ai/teacher/api/activity?language=' + language, {
        headers: local,
      }),
    );
    expect(meta.headers.get('cache-control')).toContain('no-store');
    const info = await meta.json();
    expect(info.services.chat.model).toBe(language + '-chat');
    expect(info.services.tts.model).toBe(language + '-tts');
    expect(JSON.stringify(info)).not.toMatch(/apiKey|baseUrl|private-|voices/);
    expect(await (await GET(admin(language))).text()).not.toContain('private-');
    expect(sharedCredential(new Headers(shared), language, 'chat')?.apiKey).toBe(
      'private-' + language + 'chat',
    );
    expect(sharedCredential(new Headers(shared), language, 'tts')?.apiKey).toBe(
      'private-' + language + 'tts',
    );
  }
  expect(sharedCredential(new Headers(local), 'en', 'chat')).toBeUndefined();
  expect(
    sharedCredential(new Headers({ ...shared, 'x-teacher-personal': '1' }), 'en', 'chat'),
  ).toBeUndefined();
  const original = db.service('en:chat')!;
  const revision = original.revision;
  expect(
    (
      await PUT(
        admin('en', 'PUT', {
          config: { ...config, baseUrl: 'http://127.0.0.1:3099/v1' },
          revision,
        }),
      )
    ).status,
  ).toBe(400);
  expect((await PUT(admin('en', 'PUT', { config, revision }))).status).toBe(200);
  expect(sharedCredential(new Headers(shared), 'en', 'chat')?.apiKey).toBe('private-enchat');
  expect((await PUT(admin('en', 'PUT', { config, apiKey: 'new-key', revision }))).status).toBe(409);
  expect(
    (
      await PUT(
        admin('en', 'PUT', {
          config,
          apiKey: 'rotated-key',
          revision: db.service('en:chat')!.revision,
        }),
      )
    ).status,
  ).toBe(200);
  const ref = () => ({ kind: 'chat', revision: db.service('en:chat')!.revision });
  expect((await PATCH(admin('en', 'PATCH', ref()))).status).toBe(200);
  expect(sharedServices('en').chat).toBeUndefined();
  expect(sharedServices('ja').chat).toBeDefined();
  expect(sharedServices('en').tts).toBeDefined();
  expect((await PATCH(admin('en', 'PATCH', ref()))).status).toBe(200);
  expect(sharedCredential(new Headers(shared), 'en', 'chat')?.apiKey).toBe('rotated-key');
  expect((await DELETE(admin('en', 'DELETE', ref()))).status).toBe(200);
  expect(db.service('en:chat')).toBeUndefined();
  expect(sharedCredential(new Headers(shared), 'ja', 'chat')?.apiKey).toBe('private-jachat');
});

it('uses each saved Qwen speaker and its classroom language after a voice-only change', async () => {
  const initial = {
    ...voice,
    provider: 'qwen-tts',
    model: 'qwen3-tts-flash',
    voices: { en: 'Cherry', partner: 'Ethan', ja: 'Ono Anna', zh: 'Serena' },
  } as const;
  const headers = new Headers(shared);
  for (const lang of ['en', 'ja'] as const) {
    const slot = `${lang}:tts` as const;
    db.saveService(slot, initial, 'fixture-' + lang);
    const before = db.service(slot)!.revision;
    const voices =
      lang === 'en'
        ? { ...initial.voices, en: 'Jennifer', partner: 'Aiden' }
        : { ...initial.voices, ja: 'Serena', zh: 'Kai' };
    const response = await PUT(
      admin(lang, 'PUT', {
        config: { ...initial, voices },
        revision: before,
        apiKey: '',
      }),
    );
    expect(response.status).toBe(200);
    expect(sharedServices(lang).tts?.revision).not.toBe(before);
    expect(await response.text()).not.toContain('fixture-');
  }
  for (const [lang, role, id, languageType] of [
    ['en', 'en', 'Jennifer', 'English'],
    ['en', 'partner', 'Aiden', 'English'],
    ['ja', 'ja', 'Serena', 'Japanese'],
    ['ja', 'zh', 'Kai', 'Chinese'],
  ] as const) {
    const service = sharedCredential(headers, lang, 'tts');
    if (service?.kind !== 'tts') throw Error('Missing classroom TTS');
    expect(teacherSpeech(service, role, 1, new AbortController().signal)).toMatchObject({
      providerId: 'qwen-tts',
      modelId: initial.model,
      voice: id,
      apiKey: 'fixture-' + lang,
      providerOptions: { languageType },
    });
  }
});

it('shares local English engines and both voices, preserving the previous provider and Japanese settings', async () => {
  const config = {
    kind: 'tts',
    enabled: true,
    provider: englishLocalSpeech,
    baseUrl: '',
    model: 's2pro',
    voices: { en: 'af_heart', partner: 'am_michael' },
  } as const;
  const calls: Record<string, FormDataEntryValue>[] = [];
  let actual = 's2pro';
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/voices') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          englishEngines: ['kokoro', 's2pro', 'f5'],
          allKokoroVoices: ['af_heart', 'am_michael'],
        }),
      );
      return;
    }
    const bytes: Buffer[] = [];
    for await (const chunk of req) bytes.push(chunk);
    const body = new Response(Buffer.concat(bytes), {
      headers: { 'content-type': req.headers['content-type']! },
    });
    calls.push(Object.fromEntries(await body.formData()));
    if (actual === 'cache-denied') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ errorCode: 'ENGLISH_PROMPT_CACHE', error: 'private path' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'audio/wav', 'x-voice-actual': actual });
    res.end(Buffer.from('RIFFtest'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  vi.stubEnv(
    'JAPANESE_SPEECH_URL',
    'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
  );
  try {
    db.saveService('en:tts', voice, 'en-fixture');
    db.saveService('ja:tts', voice, 'ja-fixture');
    const revision = db.service('en:tts')!.revision;
    expect((await PUT(admin('ja', 'PUT', { config }))).status).toBe(400);
    for (const invalid of [
      { model: 'fish' },
      { voices: { en: 'af_heart', partner: 'af_heart' } },
      { baseUrl: 'http://localhost:4040' },
    ]) {
      expect(
        (await PUT(admin('en', 'PUT', { config: { ...config, ...invalid }, revision }))).status,
      ).toBe(400);
    }
    const audition = () => POST(admin('en', 'POST', { config, revision, preview: 'partner' }));
    const preview = await audition();
    expect(preview.status).toBe(200);
    expect((await preview.json()).engine).toBe('s2pro');
    expect(calls.at(-1)).toMatchObject({
      englishEngine: 's2pro',
      voice: 'am_michael',
      partnerVoice: 'af_heart',
      purpose: 'preview',
    });
    actual = 'kokoro-en';
    expect((await audition()).status).toBe(502);
    actual = 'cache-denied';
    const denied = await audition();
    expect(denied.status).toBe(503);
    const failure = await denied.json();
    expect(failure.error).toContain('缓存');
    expect(failure.error).not.toContain('private path');
    actual = 's2pro';
    expect((await PUT(admin('en', 'PUT', { config, revision }))).status).toBe(200);
    const saved = await (await GET(admin('en'))).json();
    expect(saved.alternateTts).toMatchObject({ config: voice, hasKey: true });
    expect(sharedServices('en').tts?.model).toBe('s2pro');
    const source = 'A: Good morning.\nB: ' + 'Thank you. '.repeat(420);
    const spoken = await speak(
      new NextRequest('http://localhost/ai/teacher/api/generate/tts', {
        method: 'POST',
        headers: shared,
        body: JSON.stringify({
          audioId: 'english',
          teacherVoice: 'en',
          text: source,
          englishPurpose: 'listening',
          ttsSpeed: 0.85,
        }),
      }),
    );
    expect(spoken.status).toBe(200);
    expect(calls.at(-1)).toMatchObject({
      voice: 'af_heart',
      partnerVoice: 'am_michael',
      language: 'en',
      englishEngine: 's2pro',
      purpose: 'listening',
      speed: '0.85',
      referenceText: source.trim().replaceAll('\n', '\r\n'),
    });
    expect(
      (await PUT(admin('en', 'PUT', { config: voice, revision: saved.tts.revision }))).status,
    ).toBe(200);
    expect(sharedCredential(new Headers(shared), 'en', 'tts')?.apiKey).toBe('en-fixture');
    await DELETE(admin('en', 'DELETE', { kind: 'tts', revision: db.service('en:tts')!.revision }));
    expect(await (await GET(admin('en'))).json()).toEqual({});
    expect(sharedCredential(new Headers(shared), 'ja', 'tts')?.apiKey).toBe('ja-fixture');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it('auditions and shares installed Japanese and Chinese voices through the same local engine', async () => {
  const pair = { ja: 'sbv2:jvnv_f2', zh: 'f5:zh_male' };
  const config = {
    kind: 'tts',
    provider: japaneseLocalSpeech,
    model: japaneseLocalModel,
    enabled: true,
    baseUrl: '',
    voices: pair,
  };
  const calls: Record<string, FormDataEntryValue>[] = [];
  let fallback = false;
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/voices') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jaVoices: [{ id: pair.ja }, { id: 'fish:speaker' }],
          zhVoices: [{ id: pair.zh }, { id: 'fish:speaker' }],
        }),
      );
      return;
    }
    if (req.url !== '/v1/reference' || req.headers.authorization) {
      res.writeHead(400).end();
      return;
    }
    const bytes: Buffer[] = [];
    for await (const chunk of req) bytes.push(chunk);
    const body = new Response(Buffer.concat(bytes), {
      headers: { 'content-type': req.headers['content-type']! },
    });
    const fields = Object.fromEntries(await body.formData());
    calls.push(fields);
    res.writeHead(200, {
      'content-type': 'audio/wav',
      'x-voice-actual': fallback ? 'kokoro-ja:jf_alpha' : 'engine:' + fields.voice,
    });
    res.end(
      Buffer.from('UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA', 'base64'),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  vi.stubEnv(
    'JAPANESE_SPEECH_URL',
    'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
  );
  try {
    expect((await PUT(admin('en', 'PUT', { config }))).status).toBe(400);
    expect((await PUT(admin('ja', 'PUT', { config, apiKey: 'secret' }))).status).toBe(400);
    for (const change of [
      { baseUrl: 'http://127.0.0.1:1234' },
      { voices: { ...pair, ja: pair.zh } },
    ]) {
      expect((await PUT(admin('ja', 'PUT', { config: { ...config, ...change } }))).status).toBe(
        400,
      );
    }
    db.saveService('ja:tts', voice, 'private');
    const revision = db.service('ja:tts')!.revision;
    const audition = () => POST(admin('ja', 'POST', { config, revision, preview: 'ja' }));
    fallback = true;
    expect((await audition()).status).toBe(502);
    fallback = false;
    expect(await (await audition()).json()).toMatchObject({
      format: 'wav',
      base64: expect.any(String),
    });
    expect(calls.at(-1)).toMatchObject({ language: 'ja', voice: pair.ja, speed: '1' });
    expect(db.serviceKey('ja:tts', revision)).toBe('private');
    expect((await PUT(admin('ja', 'PUT', { config, revision }))).status).toBe(200);
    expect(db.service('ja:tts')?.hasKey).toBe(false);
    expect(sharedServices('ja').tts).toEqual({
      provider: japaneseLocalSpeech,
      model: japaneseLocalModel,
      revision: expect.any(String),
    });
    const play = (teacherVoice: 'ja' | 'zh', text: string) =>
      speak(
        new NextRequest('http://localhost/ai/teacher/api/generate/tts', {
          method: 'POST',
          headers: shared,
          body: JSON.stringify({ teacherVoice, text, ttsSpeed: 0.9, audioId: 'lesson' }),
        }),
      );
    for (const [lang, text] of [
      ['ja', '東京'],
      ['zh', '今天上课。'],
    ] as const) {
      expect((await play(lang, text)).status).toBe(200);
      expect(calls.at(-1)).toMatchObject({
        language: lang,
        voice: pair[lang],
        referenceText: text,
        speed: '0.9',
      });
    }
    const update = { ...config, voices: { ja: 'fish:speaker', zh: 'fish:speaker' } };
    expect(
      (
        await PUT(
          admin('ja', 'PUT', {
            config: update,
            revision: db.service('ja:tts')!.revision,
          }),
        )
      ).status,
    ).toBe(200);
    expect((await play('ja', '大学')).status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ language: 'ja', voice: 'fish:speaker' });
    const localRevision = db.service('ja:tts')!.revision;
    const previous = await (await GET(admin('ja'))).json();
    expect(previous.alternateTts).toMatchObject({ config: voice, hasKey: true });
    expect(JSON.stringify(previous)).not.toContain('private');
    expect((await (await GET(admin('en'))).json()).alternateTts).toBeUndefined();
    const restore = (baseUrl: string) =>
      PUT(
        admin('ja', 'PUT', {
          revision: localRevision,
          config: { ...voice, baseUrl },
        }),
      );
    expect((await restore('http://127.0.0.1:3099/v1')).status).toBe(400);
    const restored = await restore('');
    expect(restored.status).toBe(200);
    expect((await restored.json()).alternateTts.config).toEqual(update);
    expect(sharedCredential(new Headers(shared), 'ja', 'tts')?.apiKey).toBe('private');
    const current = db.service('ja:tts')!;
    expect(
      (await DELETE(admin('ja', 'DELETE', { kind: 'tts', revision: current.revision }))).status,
    ).toBe(200);
    expect(await (await GET(admin('ja'))).json()).toEqual({});
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it('persists encrypted credentials and reopens them without exposing them in SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teacher-test-'));
  const filename = join(dir, 'fixture.sqlite');
  const secret = 'test-value-must-not-appear-in-sqlite';
  try {
    const first = dbModule.openTeacherDatabase(filename);
    first.saveService('ja:chat', config, secret);
    const revision = first.service('ja:chat')!.revision;
    first.close();
    expect(readFileSync(filename).includes(Buffer.from(secret))).toBe(false);
    const reopened = dbModule.openTeacherDatabase(filename);
    try {
      expect(reopened.serviceKey('ja:chat', revision)).toBe(secret);
      expect(() => reopened.serviceKey('en:chat', revision)).toThrow();
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('routes real SDK requests to separate local chat and audio fixtures, ignoring learner overrides', async () => {
  const seen: Array<{ path: string; auth?: string; model: string; voice?: string }> = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({
      path: req.url!,
      auth: req.headers.authorization,
      model: body.model,
      voice: body.voice,
    });
    if (req.url?.endsWith('/audio/speech')) {
      const wav = Buffer.alloc(64);
      wav.write('RIFF');
      wav.writeUInt32LE(56, 4);
      wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(24000, 24);
      wav.writeUInt32LE(48000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write('data', 36);
      wav.writeUInt32LE(20, 40);
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(wav);
      return;
    }
    const answer = req.url?.startsWith('/ja/')
      ? { title: 'テスト', lessons: [{ title: '学校', focus: 'おはよう', anchor: '学校' }] }
      : { tip: '答得清楚。', example: 'Hello, I am Lin.', followUp: 'And you?', review: false };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'local',
        object: 'chat.completion',
        created: 1,
        model: body.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: JSON.stringify(answer) },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    for (const language of ['en', 'ja']) {
      const baseUrl = root + '/' + language + '/v1';
      for (const entry of [config, voice]) {
        const fixture = {
          config: { ...entry, baseUrl, model: language + '-' + entry.kind },
          apiKey: 'secret-' + language + entry.kind,
        };
        const res = await POST(admin(language, 'POST', fixture));
        expect(res.status).toBe(200);
        expect((await PUT(admin(language, 'PUT', fixture))).status).toBe(200);
      }
    }
    const request = (body: unknown) =>
      new NextRequest('http://localhost/ai/teacher/api/test', {
        method: 'POST',
        headers: {
          ...shared,
          'x-base-url': root + '/invalid',
          'x-model': 'openai:unauthorized',
          'x-api-key': 'client',
        },
        body: JSON.stringify(body),
      });
    const coach = await english(
      request({
        id: 'first-hello',
        track: 'Academic',
        variant: 1,
        action: 'coach',
        index: 0,
        pack: course('Academic')[0].packs[0],
        history: [],
        answer: 'Hi, I am Lin.',
        ask: false,
      }),
    );
    expect(coach.status).toBe(200);
    expect(await coach.text()).not.toContain('secret-');
    const plan = await japanese(
      request({ outline: '学校のあいさつ。学校で先生に「おはよう」と言いましょう。' }),
      { params: Promise.resolve({ action: 'plan' }) },
    );
    expect(plan.status).toBe(200);
    for (const teacherVoice of ['en', 'partner', 'ja', 'zh']) {
      const r = await speak(
        request({ teacherVoice, text: 'Test.', audioId: 'lesson', ttsSpeed: 1 }),
      );
      expect(r.status).toBe(200);
      expect(await r.text()).not.toContain('secret-');
    }
    expect(
      (
        await speak(
          request({
            teacherVoice: 'en',
            text: 'Hi',
            audioId: 'test',
            ttsBaseUrl: root + '/override',
          }),
        )
      ).status,
    ).toBe(400);
    expect(seen.slice(4).map((r) => r.model)).toEqual([
      'en-chat',
      'ja-chat',
      'en-tts',
      'en-tts',
      'ja-tts',
      'ja-tts',
    ]);
    expect(seen.slice(-4).map((r) => r.voice)).toEqual(['alloy', 'echo', 'ash', 'nova']);
    for (const [lang, preview, expected] of [
      ['en', 'partner', 'echo'],
      ['ja', 'zh', 'nova'],
    ] as const) {
      const saved = db.service(`${lang}:tts`)!;
      const args = { config: saved.config, revision: saved.revision, preview };
      const played = await POST(admin(lang, 'POST', args));
      expect(played.status).toBe(200);
      expect((await played.json()).base64).toBeTruthy();
      expect(seen.at(-1)?.voice).toBe(expected);
      expect(db.service(`${lang}:tts`)?.revision).toBe(saved.revision);
      expect((await PUT(admin(lang, 'PUT', args))).status).toBe(400);
      const otherClass = lang === 'en' ? 'ja' : 'en';
      expect((await POST(admin(lang, 'POST', { ...args, preview: otherClass }))).status).toBe(400);
    }
    for (const request of seen) {
      const lang = request.model.slice(0, 2);
      expect(request.path.startsWith('/' + lang + '/v1/')).toBe(true);
      expect(request.auth).toBe('Bearer secret-' + request.model.replace('-', ''));
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 30000);
