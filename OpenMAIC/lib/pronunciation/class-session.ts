/**
 * Device-local class-session state for the pronunciation practice loop (M1).
 *
 * The large-class deployment runs on one classroom device, so a single
 * localStorage-backed class id + "current speaker" student number is enough to
 * attribute attempts. Server-side class sessions and the TA console arrive in
 * M2; this module deliberately stays dependency-free and SSR-safe.
 */

const CLASS_ID_PREFIX = 'pronunciation.classId.';
const CURRENT_STUDENT_PREFIX = 'pronunciation.currentStudentNo.';

function storage(): Storage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function mintClassId(): string {
  const uuid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `class-${uuid}`;
}

/** Get the device's class id for a stage, minting and persisting one if absent. */
export function getOrCreateClassId(stageId: string): string {
  const store = storage();
  if (!store) return `class-${stageId}`;
  const key = `${CLASS_ID_PREFIX}${stageId}`;
  const existing = store.getItem(key);
  if (existing) return existing;
  const minted = mintClassId();
  store.setItem(key, minted);
  return minted;
}

/** Read the last entered speaker number for a stage, or empty string. */
export function getCurrentStudentNo(stageId: string): string {
  const store = storage();
  if (!store) return '';
  return store.getItem(`${CURRENT_STUDENT_PREFIX}${stageId}`) ?? '';
}

/** Persist the current speaker number for a stage. */
export function setCurrentStudentNo(stageId: string, studentNo: string): void {
  const store = storage();
  if (!store) return;
  store.setItem(`${CURRENT_STUDENT_PREFIX}${stageId}`, studentNo);
}
