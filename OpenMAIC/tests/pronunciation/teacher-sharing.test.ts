import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { localTeacherRequest, verifiedLearner, learnerScope } from '@/lib/server/teacher-access';
import { openTeacherDatabase } from '@/lib/server/teacher-database';
import * as database from '@/lib/server/teacher-database';
import { POST as submit } from '@/app/ai/teacher/api/activity/route';
import { activitySchema } from '@/lib/teacher-activity';
import { classroomPath, classroomRewrites } from '@/lib/classroom-path';
import { GET as workspace } from '@/app/ai/teacher/api/japanese-classroom/workspace/route';
import { GET as list, PATCH } from '@/app/api/teacher-admin/route';
import { middleware } from '@/middleware';

const publicKeys = vi.hoisted(() => vi.fn());
vi.mock('jose', async (original) => ({
  ...(await original<typeof import('jose')>()),
  createRemoteJWKSet: publicKeys,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('shared lessons', () => {
  it('accepts signed classroom activity, rejects a different scope and enforces the local pause switch', async () => {
    const db = openTeacherDatabase(':memory:');
    vi.spyOn(database, 'teacherDatabase').mockReturnValue(db);
    const pair = await generateKeyPair('RS256');
    publicKeys.mockReturnValue(
      createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'app' }] }),
    );
    const issuer = 'https://school.cloudflareaccess.com';
    vi.stubEnv('TEACHER_ACCESS_ISSUER', issuer);
    vi.stubEnv('TEACHER_ACCESS_AUD', 'classroom');
    vi.stubEnv('TEACHER_PUBLIC_HOST', 'class.example.org');
    vi.stubEnv('ACCESS_CODE', '');
    const email = 'pupil@example.org';
    const token = await new SignJWT({ email, type: 'app' })
      .setSubject('subject')
      .setProtectedHeader({ alg: 'RS256', kid: 'app' })
      .setIssuer(issuer)
      .setAudience(['classroom'])
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(pair.privateKey);
    const headers = { 'cf-access-jwt-assertion': token, host: 'class.example.org' };
    const page = new NextRequest('https://class.example.org/ai/teacher/english', { headers });
    const admin = 'http://127.0.0.1:3000/api/teacher-admin';
    const local = {
      host: '127.0.0.1:3000',
      origin: 'http://127.0.0.1:3000',
      'content-type': 'application/json',
    };
    try {
      const allowed = await middleware(page);
      expect(allowed.status).toBe(200);
      expect(allowed.cookies.get('teacher_scope')?.value).toBe(learnerScope(email));
      const activity = {
        id: randomUUID(),
        language: 'ja',
        kind: 'paper',
        title: 'N5',
        items: [
          { prompt: 'A', student: 'B', correct: true, teacher: 'OK' },
          { prompt: 'C', student: '', correct: false, teacher: '…' },
        ],
      };
      const post = (user: string) =>
        new Request('https://class.example.org/ai/teacher/api/activity', {
          headers: { ...headers, 'x-teacher-scope': 'activity:' + learnerScope(user) },
          method: 'POST',
          body: JSON.stringify(activity),
        });
      expect((await submit(post('wrong@example.org'))).status).toBe(403);
      expect((await submit(post(email))).status).toBe(204);
      const summary = await (await list(new Request(admin, { headers: local }))).json();
      expect(summary.learners).toMatchObject([{ email, answers: 1, graded: 2, correct: 1 }]);
      const log = await (
        await list(new Request(admin + '?email=' + email, { headers: local }))
      ).json();
      expect(log[0].items).toEqual(activity.items);
      for (const paused of [true, false]) {
        const edit = new Request(admin, {
          headers: local,
          method: 'PATCH',
          body: JSON.stringify({ email, paused }),
        });
        expect((await PATCH(edit)).status).toBe(200);
        expect((await middleware(page)).status).toBe(paused ? 403 : 200);
        expect((await submit(post(email))).status).toBe(paused ? 403 : 204);
      }
    } finally {
      db.close();
    }
  });
  it('keeps all local URLs intact and limits public aliases to classroom dependencies', () => {
    const here = '/ai/teacher/english';
    expect(classroomPath('/api/transcription', here)).toBe('/ai/teacher/api/transcription');
    expect(classroomPath('/api/generate/tts', here)).toBe('/ai/teacher/api/generate/tts');
    for (const dest of [
      '//other.example/path',
      'https://other.example/',
      '/ai/teacher/japanese',
      'blob:123',
      '?x',
    ]) {
      expect(classroomPath(dest, here)).toBe(dest);
    }
    expect(classroomPath('/japanese', '/ai/teachers')).toBe('/japanese');
    expect(classroomPath('/english', '/japanese')).toBe('/english');
    const routes = classroomRewrites().map((x) => x.destination);
    expect(routes).toContain('/api/japanese-classroom/lecture');
    expect(routes).toContain('/api/generate/tts');
    expect(routes).not.toContain('/api/japanese-classroom/workspace');
    expect(routes).not.toContain('/api/teacher-admin');
    expect(routes).not.toContain('/api/:path*');
  });

  it('requires an app JWT with a verified issuer, audience, signature, and lifetime', async () => {
    const pair = await generateKeyPair('RS256');
    const issuer = 'https://example.cloudflareaccess.com',
      aud = 'example-application';
    const resolve = createLocalJWKSet({
      keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'signer' }],
    });
    const sign = (exp: string, type = 'app') =>
      new SignJWT({ email: 'Student@example.org', type })
        .setProtectedHeader({ alg: 'RS256', kid: 'signer' })
        .setSubject('abc')
        .setIssuer(issuer)
        .setAudience([aud])
        .setIssuedAt()
        .setExpirationTime(exp)
        .sign(pair.privateKey);
    const headers = new Headers({ 'cf-access-authenticated-user-email': 'someone@example.org' });
    expect(await verifiedLearner(headers, issuer, aud, resolve)).toBeNull();
    const token = await sign('10m');
    headers.set('cf-access-jwt-assertion', token);
    expect(await verifiedLearner(headers, issuer, aud, resolve)).toBe('student@example.org');
    expect(await verifiedLearner(headers, issuer, 'wrong', resolve)).toBeNull();
    expect(
      await verifiedLearner(headers, 'https://other.cloudflareaccess.com', aud, resolve),
    ).toBeNull();
    for (const bad of [
      token.slice(0, -8) + 'AB1234DF',
      await sign('-2h'),
      await sign('5m', 'org'),
    ]) {
      headers.set('cf-access-jwt-assertion', bad);
      expect(await verifiedLearner(headers, issuer, aud, resolve)).toBeNull();
    }
  });

  it('denies remote admin reads, cross-site edits, and unauthenticated shared requests', async () => {
    vi.stubEnv('TEACHER_PUBLIC_HOST', 'class.example.org');
    const headers = { host: 'class.example.org', 'cf-ray': 'abc' };
    expect(localTeacherRequest(new Headers({ host: '127.0.0.1:3000' }))).toBe(true);
    expect(localTeacherRequest(new Headers({ ...headers, host: 'localhost:3000' }))).toBe(false);
    expect(
      (await list(new Request('https://class.example.org/api/teacher-admin', { headers }))).status,
    ).toBe(404);
    expect(
      (
        await PATCH(
          new Request('http://localhost:3000/api/teacher-admin', {
            method: 'PATCH',
            headers: { host: 'localhost:3000', origin: 'https://external.example' },
          }),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await middleware(
          new NextRequest('https://class.example.org/ai/teacher/english', { headers }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await middleware(new NextRequest('https://class.example.org/teacher-admin', { headers })))
        .status,
    ).toBe(404);
    vi.stubEnv('ACCESS_CODE', 'test-only');
    expect(
      (
        await middleware(
          new NextRequest('http://localhost:3000/ai/teacher/api/server-providers', {
            headers: { host: 'localhost:3000' },
          }),
        )
      ).status,
    ).toBe(401);
  });

  it('returns curriculum without the SRS path, review items or owner progress', async () => {
    const base = 'http://localhost/ai/teacher/api/japanese-classroom/workspace';
    const catalog = await (await workspace(new NextRequest(base))).json();
    expect(catalog.available).toBe(true);
    expect(catalog).not.toHaveProperty('root');
    expect(catalog.progress).toBeNull();
    expect(catalog.due).toEqual([]);
    const data = await (
      await workspace(new NextRequest(base + '?mode=unit&unitId=N5-01&part=1'))
    ).json();
    expect(data.dueReviews).toEqual([]);
    expect(data.instantLesson.unitId).toBe('N5-01');
  });

  it('isolates records, ignores retries, and suspends a learner without wiping history', () => {
    const db = openTeacherDatabase(':memory:');
    try {
      const one = 'a@example.org',
        two = 'b@example.org';
      expect(learnerScope(one)).not.toBe(learnerScope(two));
      expect(db.visit(one, 'ai')).toBe(true);
      db.visit(two, 'speech');
      const event = activitySchema.parse({
        id: randomUUID(),
        kind: 'paper',
        language: 'en',
        title: 'A1',
        items: [
          { prompt: 'A', student: 'B', teacher: 'review', correct: false },
          { prompt: 'C', student: 'ok', teacher: 'feedback', correct: null },
        ],
      });
      expect(activitySchema.safeParse({ ...event, audio: 'no' }).success).toBe(false);
      expect(activitySchema.safeParse({ ...event, email: two }).success).toBe(false);
      db.record(one, event);
      db.record(one, event);
      db.pause(one, true);
      expect(db.enabled(one)).toBe(false);
      expect(db.visit(one, 'ai')).toBe(false);
      db.record(one, { ...event, id: randomUUID() });
      const summary = db.list().find((u) => u.email === one);
      expect(summary).toMatchObject({
        ai: 1,
        speech: 0,
        answers: 2,
        papers: 1,
        graded: 1,
        correct: 0,
        paused: 1,
      });
      expect(db.history(two, 99)).toHaveLength(0);
      expect(db.history(one, 99)[0].items).toEqual(event.items);
      db.pause(one, false);
      expect(db.visit(one)).toBe(true);
    } finally {
      db.close();
    }
  });
});
