import { teacherDatabase } from './teacher-database';
import type { ClassroomLanguage, ServiceKind, TeacherDefaults } from '@/lib/teacher-services';

export function sharedServices(language: ClassroomLanguage): TeacherDefaults {
  const result: TeacherDefaults = {};
  for (const kind of ['chat', 'tts'] as const) {
    const row = teacherDatabase().service(`${language}:${kind}`);
    if (row?.config.enabled)
      result[kind] = {
        provider: row.config.provider,
        model: row.config.model,
        revision: row.revision,
      };
  }
  return result;
}

// x-teacher-shared is stamped only by middleware on authenticated classroom
// routes and the loopback preview. Unprefixed requests cannot supply it.
export function sharedCredential(headers: Headers, language: ClassroomLanguage, kind: ServiceKind) {
  if (headers.get('x-teacher-shared') !== '1' || headers.get('x-teacher-personal') === '1') return;
  const db = teacherDatabase();
  const slot = `${language}:${kind}` as const;
  const row = db.service(slot);
  if (!row?.config.enabled || row.config.kind !== kind) return;
  return { ...row.config, apiKey: db.serviceKey(slot, row.revision) };
}
