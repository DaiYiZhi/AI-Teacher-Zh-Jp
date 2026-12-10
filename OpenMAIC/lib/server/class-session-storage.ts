/**
 * File-backed class-session store for server-side pronunciation aggregation (M2).
 *
 * The classroom runs on one device and keeps the live copy of attempts in the
 * browser runtime store; this server store is the durable, cross-reload copy
 * the TA summary endpoint reads. It mirrors the classroom file store's
 * conventions (atomic writes, path-safe ids, an overridable root directory) so
 * deployments without a database still get backend aggregation.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';

import type { PronunciationAttemptPayload } from '@/lib/pronunciation/types';
import { isPronunciationAttemptPayload } from '@/lib/pronunciation/types';
import { writeJsonFileAtomic } from '@/lib/server/classroom-storage';

export const CLASS_SESSIONS_DIR = process.env.OPENMAIC_CLASS_SESSIONS_DIR
  ? path.resolve(process.env.OPENMAIC_CLASS_SESSIONS_DIR)
  : path.join(process.cwd(), 'data', 'class-sessions');

const CLASS_SESSION_ID_LENGTH = 12;

export interface PersistedClassSession {
  id: string;
  stageId: string;
  attempts: PronunciationAttemptPayload[];
  createdAt: string;
  updatedAt: string;
}

export function isValidClassSessionId(id: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(id);
}

function resolveClassSessionFilePath(id: string): string {
  const resolvedRoot = path.resolve(CLASS_SESSIONS_DIR);
  const filePath = path.resolve(resolvedRoot, `${id}.json`);
  const rootPrefix = `${resolvedRoot}${path.sep}`;
  if (filePath !== resolvedRoot && !filePath.startsWith(rootPrefix)) {
    throw new Error(`Class-session id "${id}" resolves outside the class-sessions directory`);
  }
  return filePath;
}

function sanitizeAttempts(raw: unknown): PronunciationAttemptPayload[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPronunciationAttemptPayload);
}

export async function createClassSession(stageId: string): Promise<PersistedClassSession> {
  const now = new Date().toISOString();
  const session: PersistedClassSession = {
    id: nanoid(CLASS_SESSION_ID_LENGTH),
    stageId,
    attempts: [],
    createdAt: now,
    updatedAt: now,
  };
  await writeJsonFileAtomic(resolveClassSessionFilePath(session.id), session);
  return session;
}

export async function readClassSession(id: string): Promise<PersistedClassSession | null> {
  try {
    const content = await fs.readFile(resolveClassSessionFilePath(id), 'utf-8');
    const parsed = JSON.parse(content) as Partial<PersistedClassSession>;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.stageId !== 'string') {
      return null;
    }
    return {
      id: parsed.id,
      stageId: parsed.stageId,
      attempts: sanitizeAttempts(parsed.attempts),
      createdAt: parsed.createdAt ?? new Date(0).toISOString(),
      updatedAt: parsed.updatedAt ?? new Date(0).toISOString(),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Replace a session's attempts (last-write-wins). The single classroom device
 * posts its full current set, so replace is idempotent across retries and needs
 * no per-attempt identity. Returns null when the session does not exist.
 */
export async function replaceClassSessionAttempts(
  id: string,
  rawAttempts: unknown,
): Promise<PersistedClassSession | null> {
  const existing = await readClassSession(id);
  if (!existing) return null;
  const updated: PersistedClassSession = {
    ...existing,
    attempts: sanitizeAttempts(rawAttempts),
    updatedAt: new Date().toISOString(),
  };
  await writeJsonFileAtomic(resolveClassSessionFilePath(id), updated);
  return updated;
}
