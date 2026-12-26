// The tunnel preserves the entire path. Keep the local app at its original URLs.
export const classroomMount = '/ai/teacher';

export function classroomLanguage(
  pathname = typeof window === 'undefined' ? '' : window.location?.pathname ?? '',
) {
  const path = isSharedClassroom(pathname) ? pathname.slice(classroomMount.length) : pathname;
  if (/^\/english(?:\/|$)/.test(path)) return 'en' as const;
  if (/^\/japanese(?:\/|$)/.test(path)) return 'ja' as const;
  return undefined;
}

export function settingsStorageKey(language = classroomLanguage()) {
  return classroomKey(language ? 'settings-storage:' + language : 'settings-storage');
}

export function isSharedClassroom(
  pathname = typeof window === 'undefined' ? '' : window.location?.pathname ?? '',
) {
  return pathname === classroomMount || pathname.startsWith(classroomMount + '/');
}

export function classroomPath(path: string, pathname?: string) {
  return isSharedClassroom(pathname) && /^\/(?!\/)/.test(path) && !isSharedClassroom(path)
    ? classroomMount + path
    : path;
}

// The cookie only namespaces browser data. Authorization always uses the signed JWT.
// Pin the namespace for this document. A login in a second tab must never
// redirect this tab's existing conversation into a different learner's store.
let documentScope: string | undefined;
export function classroomKey(key: string) {
  if (typeof document === 'undefined' || !isSharedClassroom()) return key;
  documentScope ??=
    document.cookie.match(/(?:^|;\s*)teacher_scope=([a-f0-9]{32})(?:;|$)/)?.[1] || 'preview';
  return key + ':' + documentScope;
}

export function classroomRewrites() {
  // Only alias classroom dependencies. Never forward /api/* wholesale.
  return [
    '/english',
    '/japanese',
    '/japanese/exercises',
    '/japanese/lecture',
    '/course-outlines/campus.md',
    '/course-outlines/campus.docx',
    '/api/japanese-classroom/plan',
    '/api/japanese-classroom/lesson',
    '/api/japanese-classroom/turn',
    '/api/japanese-classroom/lecture',
    '/api/japanese-classroom/lecture-script',
    '/api/japanese-classroom/lecture-ask',
    '/api/japanese-classroom/voices',
    '/api/japanese-classroom/ja-kana',
    '/api/japanese-classroom/qwen-realtime-tts',
    '/api/generate/tts',
    '/api/pronunciation/local/assess',
    '/api/pronunciation/feedback',
    '/api/english-classroom',
    '/api/pronunciation/local/reference',
    '/api/transcription',
    '/api/access-code/status',
    '/api/access-code/verify',
    '/api/server-providers',
    '/api/verify-model',
    '/api/provider/probe-models',
    '/logos/:path*',
    '/_next/static/:path*',
    '/favicon.ico',
  ].map((destination) => ({ source: classroomMount + destination, destination }));
}
