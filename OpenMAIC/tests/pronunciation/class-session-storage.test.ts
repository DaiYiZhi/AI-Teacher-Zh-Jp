import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PronunciationAttemptPayload } from '@/lib/pronunciation/types';

let dir: string;
let storage: typeof import('@/lib/server/class-session-storage');

function attempt(studentNo: string, pronScore: number): PronunciationAttemptPayload {
  return {
    payloadVersion: 1,
    classId: 'class-1',
    studentNo,
    createdAt: new Date().toISOString(),
    result: {
      referenceText: 'hello',
      recognizedText: 'hello',
      language: 'en-US',
      scores: {
        pronScore,
        accuracyScore: pronScore,
        fluencyScore: pronScore,
        completenessScore: pronScore,
      },
      words: [],
    },
  };
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maic-class-session-'));
  process.env.OPENMAIC_CLASS_SESSIONS_DIR = dir;
  vi.resetModules();
  storage = await import('@/lib/server/class-session-storage');
});

afterAll(() => {
  delete process.env.OPENMAIC_CLASS_SESSIONS_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('class-session-storage', () => {
  it('creates and reads a session', async () => {
    const session = await storage.createClassSession('stage-1');
    expect(session.id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(session.stageId).toBe('stage-1');
    expect(session.attempts).toEqual([]);

    const read = await storage.readClassSession(session.id);
    expect(read?.id).toBe(session.id);
  });

  it('returns null for a missing session', async () => {
    expect(await storage.readClassSession('does-not-exist')).toBeNull();
  });

  it('replaces attempts and filters malformed ones', async () => {
    const session = await storage.createClassSession('stage-2');
    const updated = await storage.replaceClassSessionAttempts(session.id, [
      attempt('7', 90),
      { nope: true },
      attempt('7', 70),
    ]);
    expect(updated?.attempts).toHaveLength(2);
    const read = await storage.readClassSession(session.id);
    expect(read?.attempts.map((a) => a.studentNo)).toEqual(['7', '7']);
  });

  it('rejects ids that escape the store directory', async () => {
    expect(storage.isValidClassSessionId('../evil')).toBe(false);
    expect(storage.isValidClassSessionId('ok_id-123')).toBe(true);
  });
});
