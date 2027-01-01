'use client';

import { withLectureDeadline } from './lecture-deadline';
import { teacherModelHeaders } from '@/lib/pronunciation/feedback';
import { classroomPath, isSharedClassroom } from '@/lib/classroom-path';
import type { PronunciationAssessmentResult } from '@/lib/pronunciation/types';
import { assessLocally, recordWav } from '@/lib/pronunciation/local-client';
import type { ThinkingConfig } from '@/lib/types/provider';
import type { DueReviewHint, Lesson, SrsSignal } from './lesson';
import { getActiveClassroomThinkingConfig } from './thinking';

export interface TeacherTimingMeta {
  llmMs?: number;
  attempts?: number;
  thinkingMode?: string;
}

export async function askTeacher<T>(
  action: 'plan' | 'lesson' | 'turn' | 'lecture' | 'lecture-script' | 'lecture-ask',
  input: unknown,
  signal: AbortSignal,
  opts?: {
    thinkingConfig?: ThinkingConfig;
    onProgress?: (message: string) => void;
    onTiming?: (timing: TeacherTimingMeta) => void;
  },
): Promise<T> {
  const localPaper =
    (action === 'lecture' || action === 'lecture-script') &&
    (input as { engine?: string })?.engine === 'local';
  const effectiveThinking = localPaper
    ? undefined
    : opts && 'thinkingConfig' in opts
      ? opts.thinkingConfig
      : getActiveClassroomThinkingConfig();
  const payload =
    effectiveThinking && input && typeof input === 'object' && !Array.isArray(input)
      ? { ...(input as Record<string, unknown>), thinkingConfig: effectiveThinking }
      : input;

  const isLectureAi =
    action === 'lecture' || action === 'lecture-script' || action === 'lecture-ask';
  async function send(signal: AbortSignal, activity: () => void): Promise<T> {
    const res = await fetch(classroomPath(`/api/japanese-classroom/${action}`), {
      method: 'POST',
      headers: localPaper
        ? { 'Content-Type': 'application/json' }
        : {
            ...teacherModelHeaders(),
            ...(isLectureAi && { 'x-teacher-engine': 'ai' }),
          },
      body: JSON.stringify(payload),
      signal,
    });
    if (res.body && res.headers.get('content-type')?.includes('application/x-ndjson')) {
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (value) activity();
          buffer += value ?? '';
          const rows = buffer.split('\n');
          buffer = done ? '' : (rows.pop() ?? '');
          for (const row of rows) {
            if (!row.trim()) continue;
            const packet = JSON.parse(row);
            if (packet.progress) opts?.onProgress?.(packet.progress);
            if (packet.error) throw new Error(packet.error);
            if (packet.result) return packet.result as T;
          }
          if (done) throw new Error('备课连接提前结束，原讲义仍可用。');
        }
      } finally {
        reader.releaseLock();
      }
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '教学模型未能完成请求，请重试。');
    if (opts?.onTiming && data.timing && typeof data.timing === 'object') {
      opts.onTiming(data.timing as TeacherTimingMeta);
    }
    return data.result;
  }
  if (!localPaper && (action === 'lecture-script' || action === 'lecture')) {
    const streaming = action === 'lecture-script' && !!(input as { stream?: boolean })?.stream;
    return withLectureDeadline(signal, streaming, send);
  }
  return send(signal, () => {});
}

export type ClassroomAsrLanguage = 'zhja' | 'ja' | 'zh' | 'en';

export async function assessClassroomReading(...args: Parameters<typeof assessLocally>) {
  if (!isSharedClassroom()) return assessLocally(...args);
  const [text, signal, onRecording] = args;
  const body = new FormData();
  body.set('referenceText', text);
  body.set('audio', await recordWav(signal, onRecording), 'reading.wav');
  const res = await fetch(classroomPath('/api/pronunciation/local/assess'), {
    method: 'POST',
    body,
    signal,
  });
  const result: PronunciationAssessmentResult = await res.json();
  if (!res.ok || !result.phoneComparison || !Number.isFinite(result.scores?.pronScore))
    throw new Error('未能完成跟读评估，请稍后重试。');
  return result;
}

export async function takeDictation(
  signal: AbortSignal,
  onRecording: (stop: (() => void) | null) => void,
  language: ClassroomAsrLanguage = 'zhja',
) {
  const audio = await recordWav(signal, onRecording);
  const form = new FormData();
  form.set('audio', audio, 'classroom.wav');
  form.set('providerId', 'funasr-asr');
  form.set('modelId', 'sensevoice');
  form.set('language', language);
  const res = await fetch(classroomPath('/api/transcription'), {
    method: 'POST',
    body: form,
    signal,
  });
  const data = await res.json();
  if (!res.ok || typeof data.text !== 'string' || !data.text.trim())
    throw new Error(data.error || '没有听清这句话，请重说或打字。');
  return data.text.trim() as string;
}

export interface WorkspaceModuleMeta {
  module_id: string;
  level: string;
  order: number;
  code: string;
  name: string;
  title: string;
  theme: string;
  overview_zh: string;
  prerequisites_zh: string;
  warmup_focus_zh?: string;
  key_distinctions_zh: string;
  unit_ids: string[];
}

export interface WorkspaceUnitMeta {
  unit_id: string;
  level: string;
  order: number;
  module_id?: string;
  module_order?: number;
  module_title?: string;
  featured_grammar?: string[];
  theme: string;
  title: string;
  file: string;
  role?: string;
  lesson_guide?: string;
  counts: { vocab: number; grammar: number; kanji: number; conjugations?: number };
}

export interface WorkspaceCatalog {
  available: boolean;
  today?: string;
  currentUnit?: string;
  currentPart?: number;
  totalUnits?: number;
  summary?: Record<
    string,
    { modules?: number; units: number; vocab: number; grammar: number; kanji: number }
  >;
  modules?: Record<string, WorkspaceModuleMeta[]>;
  units?: WorkspaceUnitMeta[];
  progress?: {
    current_unit: string;
    lessons_completed: number;
    total_tracked_items: number;
    active_weak_count: number;
  } | null;
  due?: DueReviewHint[];
  dueMeta?: { totalOverdue: number; deferred: number; weakIncluded: number };
  weakCount?: number;
  weakPreview?: {
    id: string;
    unit: string;
    label: string;
    reading: string;
    note: string;
    confusedWith: string;
    lastMistake: string;
  }[];
}

export async function fetchWorkspaceCatalog(signal?: AbortSignal): Promise<WorkspaceCatalog> {
  const res = await fetch(classroomPath('/api/japanese-classroom/workspace?mode=catalog'), {
    signal,
  });
  if (!res.ok) return { available: false };
  const data = await res.json();
  return data;
}

export async function fetchWorkspaceUnit(
  unitId: string,
  signal?: AbortSignal,
  part = 1,
): Promise<{
  unit: WorkspaceUnitMeta & { grammar: unknown[]; vocab: unknown[] };
  guideDigest?: string;
  partTitles?: string[];
  hasAiArtifact?: boolean;
  dueReviews: DueReviewHint[];
  outlineText: string;
  instantLesson: Lesson;
}> {
  const res = await fetch(
    classroomPath(
      `/api/japanese-classroom/workspace?mode=unit&unitId=${encodeURIComponent(unitId)}&part=${part}`,
    ),
    { signal },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `无法加载单元 ${unitId}`);
  return data;
}

export async function archiveLessonToSrs(
  payload: {
    unitId?: string;
    lessonTitle: string;
    decision: 'PASS' | 'CONDITIONAL_PASS' | 'HOLD';
    weakPoints: string[];
    signals: SrsSignal[];
    advanceUnit?: string;
    advancePart?: number;
    summaryLine?: string;
  },
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  today: string;
  recorded: number;
  logPath: string;
  events: { id: string; event: string; next_review: string; weak: boolean }[];
}> {
  const res = await fetch(classroomPath('/api/japanese-classroom/workspace'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'archive', ...payload }),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '归档艾宾浩斯账本失败。');
  return data;
}

export async function syncLectureMistakesToSrs(
  payload: {
    unitId: string;
    part: number;
    lessonTitle: string;
    signals: SrsSignal[];
  },
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  today: string;
  recorded: number;
  events: { id: string; event: string; next_review: string; weak: boolean }[];
}> {
  const res = await fetch(classroomPath('/api/japanese-classroom/workspace'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sync-mistakes', ...payload }),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '同步大课错题至薄弱点账本失败。');
  return data;
}
