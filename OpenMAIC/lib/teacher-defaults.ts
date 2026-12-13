'use client';

import { create } from 'zustand';
import { classroomKey, classroomLanguage, isSharedClassroom } from './classroom-path';
import type { ServiceKind, TeacherDefaults } from './teacher-services';

interface DefaultsState {
  services: TeacherDefaults;
  personal: Partial<Record<ServiceKind, boolean>>;
}

export const useTeacherDefaults = create<DefaultsState>(() => ({ services: {}, personal: {} }));
const key = (kind: ServiceKind) =>
  classroomKey('teacher-personal:' + classroomLanguage() + ':' + kind);
export function setPersonal(kind: ServiceKind, personal: boolean) {
  useTeacherDefaults.setState((state) => ({ personal: { ...state.personal, [kind]: personal } }));
  try {
    localStorage.setItem(key(kind), personal ? '1' : '0');
  } catch {
    /* session only */
  }
}
export function loadTeacherPreferences() {
  const personal: DefaultsState['personal'] = {};
  if (isSharedClassroom())
    try {
      for (const kind of ['chat', 'tts'] as const)
        personal[kind] = localStorage.getItem(key(kind)) === '1';
    } catch {
      /* default to the shared classroom */
    }
  useTeacherDefaults.setState({ personal, services: {} });
}
export function updateTeacherServices(services: TeacherDefaults) {
  const before = useTeacherDefaults.getState().services;
  if (
    before.chat?.revision !== services.chat?.revision ||
    before.tts?.revision !== services.tts?.revision
  )
    useTeacherDefaults.setState({ services });
}
export function useTeacherService(kind: ServiceKind) {
  return useTeacherDefaults((state) => (state.personal[kind] ? undefined : state.services[kind]));
}
