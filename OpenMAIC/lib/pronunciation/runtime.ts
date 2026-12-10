/**
 * Client-side runtime persistence for pronunciation attempts (M1).
 *
 * One `pronunciationAttempt` session per `(stageId, classId)`; each attempt is
 * an append-only record carrying the student number and the assessment result.
 * The default runtime store is browser IndexedDB, so the single-classroom-device
 * model keeps every student's attempts in one learner partition and the summary
 * can be computed without cross-learner access (which the RuntimeStore contract
 * deliberately forbids — see `@openmaic/storage` runtime types).
 */
import type { RuntimeStore } from '@openmaic/storage';

import { getRuntimeStore } from '@/lib/runtime/store';
import { getLearnerKey } from '@/lib/runtime/learner-key';
import {
  PRONUNCIATION_PAYLOAD_VERSION,
  isPronunciationAttemptPayload,
  type PronunciationAssessmentResult,
  type PronunciationAttemptPayload,
} from './types';

export const PRONUNCIATION_SESSION_KIND = 'pronunciationAttempt';

export function pronunciationSessionId(stageId: string, classId: string): string {
  return `pronunciation:${stageId}:${classId}`;
}

export interface PronunciationAttemptInput {
  stageId: string;
  classId: string;
  studentNo: string;
  result: PronunciationAssessmentResult;
  targetId?: string;
  sceneId?: string;
  createdAt?: string;
}

export interface PronunciationRuntimeDeps {
  store?: RuntimeStore;
  learnerKey?: string;
  now?: () => string;
  mintId?: () => string;
}

function defaultMintId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function ensureSession(
  store: RuntimeStore,
  sessionId: string,
  stageId: string,
  learnerKey: string,
  timestamp: string,
): Promise<void> {
  const existing = await store.getSession(sessionId);
  if (existing) return;
  try {
    await store.createSession({
      id: sessionId,
      kind: PRONUNCIATION_SESSION_KIND,
      stageId,
      learnerKey,
      status: 'active',
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  } catch (error) {
    // Another tab may have won the deterministic create after our read.
    const raced = await store.getSession(sessionId);
    if (raced) return;
    throw error;
  }
}

/** Append one pronunciation attempt to its class session. */
export async function recordPronunciationAttempt(
  input: PronunciationAttemptInput,
  deps: PronunciationRuntimeDeps = {},
): Promise<PronunciationAttemptPayload> {
  const store = deps.store ?? getRuntimeStore();
  const learnerKey = deps.learnerKey ?? (await getLearnerKey());
  const now = deps.now ?? (() => new Date().toISOString());
  const mintId = deps.mintId ?? defaultMintId;
  const timestamp = input.createdAt ?? now();
  const sessionId = pronunciationSessionId(input.stageId, input.classId);

  const payload: PronunciationAttemptPayload = {
    payloadVersion: PRONUNCIATION_PAYLOAD_VERSION,
    classId: input.classId,
    studentNo: input.studentNo,
    ...(input.targetId ? { targetId: input.targetId } : {}),
    ...(input.sceneId ? { sceneId: input.sceneId } : {}),
    result: input.result,
    createdAt: timestamp,
  };

  await ensureSession(store, sessionId, input.stageId, learnerKey, timestamp);
  await store.appendRecord({
    id: mintId(),
    sessionId,
    ...(input.sceneId ? { sceneId: input.sceneId } : {}),
    createdAt: timestamp,
    payload,
  });

  return payload;
}

/** All attempts recorded for one class, in append order. */
export async function loadClassAttempts(
  stageId: string,
  classId: string,
  deps: PronunciationRuntimeDeps = {},
): Promise<PronunciationAttemptPayload[]> {
  const store = deps.store ?? getRuntimeStore();
  const sessionId = pronunciationSessionId(stageId, classId);
  const session = await store.getSession(sessionId);
  if (!session) return [];
  const records = await store.listRecords(sessionId);
  return records
    .map((record) => record.payload)
    .filter((payload): payload is PronunciationAttemptPayload =>
      isPronunciationAttemptPayload(payload),
    );
}

/** All attempts across every class session on a stage (M2 aggregation path). */
export async function loadStageAttempts(
  stageId: string,
  deps: PronunciationRuntimeDeps = {},
): Promise<PronunciationAttemptPayload[]> {
  const store = deps.store ?? getRuntimeStore();
  const learnerKey = deps.learnerKey ?? (await getLearnerKey());
  const sessions = await store.listSessions(stageId, learnerKey);
  const attempts: PronunciationAttemptPayload[] = [];
  for (const session of sessions) {
    if (session.kind !== PRONUNCIATION_SESSION_KIND) continue;
    const records = await store.listRecords(session.id);
    for (const record of records) {
      if (isPronunciationAttemptPayload(record.payload)) attempts.push(record.payload);
    }
  }
  return attempts;
}
