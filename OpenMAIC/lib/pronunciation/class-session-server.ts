/**
 * Browser client for the server-backed class session (M2).
 * Creates and caches a server session id, syncs attempts, and reads the
 * backend-computed summary. Every call degrades silently to the local store
 * when the server is unavailable, so the classroom keeps working offline.
 */
import type { ClassSummary } from './summary';
import type { PronunciationAttemptPayload } from './types';

function serverSessionKey(stageId: string): string {
  return `pronunciation.serverSessionId.${stageId}`;
}

function storage(): Storage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Get (or create) the cached server session id for a stage. */
export async function ensureServerSession(stageId: string): Promise<string | null> {
  const store = storage();
  const cached = store?.getItem(serverSessionKey(stageId));
  if (cached) return cached;
  try {
    const response = await fetch('/api/class-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stageId }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { sessionId?: unknown };
    const sessionId = typeof data.sessionId === 'string' ? data.sessionId : null;
    if (sessionId) store?.setItem(serverSessionKey(stageId), sessionId);
    return sessionId;
  } catch {
    return null;
  }
}

/** Push the full current attempt set to the server session. */
export async function syncClassAttemptsToServer(
  stageId: string,
  attempts: PronunciationAttemptPayload[],
): Promise<boolean> {
  const sessionId = await ensureServerSession(stageId);
  if (!sessionId) return false;
  try {
    const response = await fetch(`/api/class-session/${sessionId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attempts }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Read the backend-computed class summary, or null when unavailable. */
export async function fetchServerSummary(stageId: string): Promise<ClassSummary | null> {
  const sessionId = await ensureServerSession(stageId);
  if (!sessionId) return null;
  try {
    const response = await fetch(`/api/class-session/${sessionId}/summary`);
    if (!response.ok) return null;
    const data = (await response.json()) as { summary?: ClassSummary | null };
    return data.summary ?? null;
  } catch {
    return null;
  }
}
