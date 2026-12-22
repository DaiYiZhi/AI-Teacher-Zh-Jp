import Dexie, { type Table } from 'dexie';
import { z } from 'zod';
import { classroomKey } from '@/lib/classroom-path';
import {
  levels,
  packSchema,
  tracks,
  type Pack,
} from './course';
import {
  liveGeneratedBundleSchema,
  liveTurnHistorySchema,
  type LiveGeneratedBundle,
} from './live-lesson';

export const ARCHIVE_UPDATED_EVENT = 'english-archive-updated';

export const archiveKindSchema = z.enum(['live_lesson', 'generalize', 'worksheet']);
export type ArchiveKind = z.infer<typeof archiveKindSchema>;

export const archiveSkillSchema = z.enum([
  'listening',
  'reading',
  'speaking',
  'writing',
  'mixed',
]);
export type ArchiveSkill = z.infer<typeof archiveSkillSchema>;

export const archivedRecordSchema = z.object({
  id: z.string().trim().min(4).max(120),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
  kind: archiveKindSchema,
  track: z.enum(tracks),
  level: z.enum(levels),
  skill: archiveSkillSchema,
  unitId: z.string().trim().min(1).max(80),
  unitTitle: z.string().trim().min(1).max(180),
  topicTitle: z.string().trim().min(1).max(200),
  genreLabel: z.string().trim().min(1).max(100),
  aiGenerated: z.boolean(),
  starred: z.boolean().default(false),
  status: z.enum(['in_progress', 'completed']).default('in_progress'),
  scoreSummary: z
    .object({
      correct: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      gate: z.enum(['PASS', 'CONDITIONAL_PASS', 'HOLD']).optional(),
    })
    .optional(),
  packs: z.array(packSchema).min(1).max(8),
  answers: z.record(z.string(), z.string().max(9000)).default({}),
  liveBundle: liveGeneratedBundleSchema.optional(),
  roleplayLog: z
    .array(z.object({ partner: z.string().max(600), student: z.string().max(2000) }))
    .max(12)
    .optional(),
  tutorHistory: z.array(liveTurnHistorySchema).max(12).optional(),
});

export type ArchivedEnglishRecord = z.infer<typeof archivedRecordSchema>;

class EnglishArchiveDexie extends Dexie {
  records!: Table<ArchivedEnglishRecord, string>;

  constructor(dbName: string) {
    super(dbName);
    this.version(1).stores({
      records: 'id, updatedAt, createdAt, kind, track, level, skill, unitId, starred',
    });
  }
}

let dbInstance: EnglishArchiveDexie | null = null;
const memoryFallback = new Map<string, ArchivedEnglishRecord>();

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function getDb(): EnglishArchiveDexie | null {
  if (!hasIndexedDb()) return null;
  if (!dbInstance) {
    dbInstance = new EnglishArchiveDexie(classroomKey('english-archive-db-v1'));
  }
  return dbInstance;
}

function fallbackStorageKey(): string {
  return classroomKey('english-archive-fallback-v1');
}

function readFallbackList(): ArchivedEnglishRecord[] {
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(fallbackStorageKey());
      if (raw) {
        const parsed = z.array(archivedRecordSchema).safeParse(JSON.parse(raw));
        if (parsed.success) return parsed.data;
      }
    } catch {
      /* fall through to in-memory map */
    }
  }
  return [...memoryFallback.values()];
}

function writeFallbackList(list: ArchivedEnglishRecord[]) {
  memoryFallback.clear();
  for (const item of list) memoryFallback.set(item.id, item);
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(fallbackStorageKey(), JSON.stringify(list.slice(0, 80)));
    } catch {
      /* ignore quota */
    }
  }
}

function notifyArchiveChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ARCHIVE_UPDATED_EVENT));
  }
}

export function createArchiveSessionId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export async function saveArchiveRecord(
  input: Omit<ArchivedEnglishRecord, 'createdAt' | 'updatedAt' | 'starred'> & {
    createdAt?: number;
    updatedAt?: number;
    starred?: boolean;
  },
): Promise<ArchivedEnglishRecord> {
  const now = Date.now();
  const db = getDb();

  let existing: ArchivedEnglishRecord | undefined;
  if (db) {
    try {
      existing = await db.records.get(input.id);
    } catch {
      existing = undefined;
    }
  } else {
    existing = readFallbackList().find((r) => r.id === input.id);
  }

  const record = archivedRecordSchema.parse({
    ...input,
    createdAt: existing?.createdAt ?? input.createdAt ?? now,
    updatedAt: input.updatedAt ?? now,
    starred: input.starred ?? existing?.starred ?? false,
  });

  if (db) {
    try {
      await db.records.put(record);
      notifyArchiveChanged();
      return record;
    } catch {
      /* fall through to fallback storage */
    }
  }

  const current = readFallbackList().filter((r) => r.id !== record.id);
  writeFallbackList([record, ...current].sort((a, b) => b.updatedAt - a.updatedAt));
  notifyArchiveChanged();
  return record;
}

export async function listArchiveRecords(): Promise<ArchivedEnglishRecord[]> {
  const db = getDb();
  if (db) {
    try {
      const rows = await db.records.orderBy('updatedAt').reverse().toArray();
      return rows
        .map((r) => archivedRecordSchema.safeParse(r))
        .filter((r): r is { success: true; data: ArchivedEnglishRecord } => r.success)
        .map((r) => r.data);
    } catch {
      /* fall through */
    }
  }
  return readFallbackList().sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getRecentArchivedTopics(limit = 24): Promise<string[]> {
  const records = await listArchiveRecords();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    const t = r.topicTitle.trim();
    const key = t.toLowerCase();
    if (t && !seen.has(key)) {
      seen.add(key);
      out.push(t.slice(0, 160));
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function getRecentArchivedSources(
  skill?: ArchiveSkill,
  limit = 4,
): Promise<string[]> {
  const records = await listArchiveRecords();
  const out: string[] = [];
  for (const r of records) {
    if (skill && r.skill !== skill) continue;
    for (const p of r.packs) {
      if (p.source.trim() && !out.includes(p.source)) {
        out.push(p.source);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

export async function toggleStarArchiveRecord(id: string): Promise<boolean> {
  const db = getDb();
  if (db) {
    try {
      const existing = await db.records.get(id);
      if (!existing) return false;
      const nextStar = !existing.starred;
      await db.records.update(id, { starred: nextStar });
      notifyArchiveChanged();
      return nextStar;
    } catch {
      /* fall through */
    }
  }
  const list = readFallbackList();
  const target = list.find((r) => r.id === id);
  if (!target) return false;
  target.starred = !target.starred;
  writeFallbackList(list);
  notifyArchiveChanged();
  return target.starred;
}

export async function deleteArchiveRecord(id: string): Promise<void> {
  const db = getDb();
  if (db) {
    try {
      await db.records.delete(id);
      notifyArchiveChanged();
      return;
    } catch {
      /* fall through */
    }
  }
  writeFallbackList(readFallbackList().filter((r) => r.id !== id));
  notifyArchiveChanged();
}

export async function clearAllArchiveRecords(): Promise<void> {
  const db = getDb();
  if (db) {
    try {
      await db.records.clear();
    } catch {
      /* ignore */
    }
  }
  writeFallbackList([]);
  notifyArchiveChanged();
}

const exportBundleSchema = z.object({
  version: z.literal(1),
  exportedAt: z.number().int(),
  records: z.array(archivedRecordSchema),
});

export async function exportArchiveJson(): Promise<string> {
  const records = await listArchiveRecords();
  return JSON.stringify(
    {
      version: 1,
      exportedAt: Date.now(),
      records,
    },
    null,
    2,
  );
}

export async function importArchiveJson(rawJson: string): Promise<number> {
  const parsedJson = JSON.parse(rawJson) as unknown;
  const bundle = exportBundleSchema.safeParse(parsedJson);
  const rows = bundle.success
    ? bundle.data.records
    : z.array(archivedRecordSchema).parse(parsedJson);

  const db = getDb();
  if (db) {
    await db.records.bulkPut(rows);
  } else {
    const map = new Map(readFallbackList().map((r) => [r.id, r]));
    for (const r of rows) map.set(r.id, r);
    writeFallbackList([...map.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  }
  notifyArchiveChanged();
  return rows.length;
}

export function formatRecordMarkdown(record: ArchivedEnglishRecord): string {
  const dateStr = new Date(record.createdAt).toLocaleString('zh-CN');
  const lines: string[] = [
    `# ${record.topicTitle}`,
    '',
    `- **记录时间**：${dateStr}`,
    `- **类型**：${record.kind === 'live_lesson' ? '一对一 AI 私教课' : record.kind === 'generalize' ? 'AI 泛化精练' : 'AI 习题套卷'}`,
    `- **级别与技能**：${record.level} · ${record.track} · ${record.genreLabel}`,
    `- **所属课题**：${record.unitTitle}`,
  ];
  if (record.scoreSummary) {
    lines.push(
      `- **完成情况**：${record.scoreSummary.correct} / ${record.scoreSummary.total}${record.scoreSummary.gate ? ` (${record.scoreSummary.gate})` : ''}`,
    );
  }
  lines.push('');

  record.packs.forEach((pack, pIdx) => {
    lines.push(`## 语篇 / 题组 ${pIdx + 1}`);
    if (pack.task) lines.push(`> ${pack.task}`, '');
    if (pack.source.trim()) {
      lines.push('```text', pack.source, '```', '');
    }
    pack.items.forEach((item, qIdx) => {
      const ansKey = `${pIdx}-${qIdx}`;
      const studentAns = record.answers[ansKey] ?? '';
      lines.push(`### Q${qIdx + 1}. ${item.prompt}`);
      if (item.choices?.length) {
        item.choices.forEach((c, cIdx) => {
          lines.push(`- ${String.fromCharCode(65 + cIdx)}. ${c}`);
        });
      }
      if (studentAns) lines.push(`- **我的作答**：${studentAns}`);
      lines.push(`- **标准答案**：${item.answer}`);
      lines.push(`- **解析**：${item.why}`);
      if (item.distractorNotes) {
        for (const [choice, note] of Object.entries(item.distractorNotes)) {
          lines.push(`  - *干扰项 [${choice}]*：${note}`);
        }
      }
      lines.push('');
    });
  });

  if (record.roleplayLog?.length) {
    lines.push('## 一对一情景连麦实录', '');
    record.roleplayLog.forEach((turn, idx) => {
      lines.push(`- **Round ${idx + 1} 外教/考官**：${turn.partner}`);
      lines.push(`- **我的回答**：${turn.student}`, '');
    });
  }

  return lines.join('\n');
}

export function extractPacksFromLiveBundle(
  bundle: LiveGeneratedBundle,
  fallbackPack: Pack,
): Pack[] {
  const out: Pack[] = [bundle.primaryPack ?? fallbackPack];
  if (bundle.secondaryPack) out.push(bundle.secondaryPack);
  return out;
}
