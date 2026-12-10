/**
 * Shared pronunciation-practice state (M2).
 *
 * The pronunciation view owns the recording, but the same-screen TA console
 * must read and change the current speaker number and target. A small zustand
 * store is the coordination point; the student number stays mirrored to
 * localStorage (`lib/pronunciation/class-session`) so a reload restores it.
 */
import { create } from 'zustand';

import { getCurrentStudentNo, setCurrentStudentNo } from '@/lib/pronunciation/class-session';

interface PronunciationState {
  stageId: string | null;
  classId: string | null;
  /** Server-backed class-session id, when the deployment serves one. */
  serverSessionId: string | null;
  sceneId: string | null;
  currentStudentNo: string;
  activeTargetIndex: number;
  /** Bind the active pronunciation scene (also restores the saved student number). */
  bindScene: (args: { stageId: string; classId: string; sceneId: string }) => void;
  setCurrentStudentNo: (studentNo: string) => void;
  setActiveTargetIndex: (index: number) => void;
  setServerSessionId: (id: string | null) => void;
  reset: () => void;
}

export const usePronunciationStore = create<PronunciationState>((set, get) => ({
  stageId: null,
  classId: null,
  serverSessionId: null,
  sceneId: null,
  currentStudentNo: '',
  activeTargetIndex: 0,

  bindScene: ({ stageId, classId, sceneId }) => {
    set({
      stageId,
      classId,
      sceneId,
      currentStudentNo: getCurrentStudentNo(stageId),
    });
  },

  setCurrentStudentNo: (studentNo) => {
    const trimmed = studentNo.slice(0, 12);
    const { stageId } = get();
    if (stageId) setCurrentStudentNo(stageId, trimmed);
    set({ currentStudentNo: trimmed });
  },

  setActiveTargetIndex: (index) => set({ activeTargetIndex: Math.max(0, index) }),

  setServerSessionId: (id) => set({ serverSessionId: id }),

  reset: () =>
    set({
      stageId: null,
      classId: null,
      serverSessionId: null,
      sceneId: null,
      currentStudentNo: '',
      activeTargetIndex: 0,
    }),
}));
