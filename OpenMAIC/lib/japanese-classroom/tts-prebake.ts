'use client';

import { classroomKey } from '@/lib/classroom-path';
import {
  buildInflectionSpeechLines,
  buildVocabCollocationSpeechLines,
  cleanForSpeech,
  spokenPiece,
  type SpokenLine,
} from './speech-text';
import type { LectureCourse } from './lecture-course';

export type PrebakeStage = 'inflections' | 'vocab' | 'grammar' | 'dialogue';

export interface PrebakeStageSelection {
  /** Step 0 warmup inflection board + Step 1 vocab 5-form conjugations */
  inflections: boolean;
  /** Step 1 core vocabulary headwords + particle collocation blocks + Kanji words */
  vocab: boolean;
  /** Step 2 grammar representative example sentences + Step 5 golden sentences */
  grammar: boolean;
  /** Step 3 situational application dialogue lines (dual-voice Role A / Role B) */
  dialogue: boolean;
}

export interface ClassroomPrebakePrefs {
  /** Whether `speak()` serves pre-baked audio clips for fixed lesson segments when available */
  enabled: boolean;
  /** High-quality TTS engine used during classroom preparation ('local' GPU or 'openmaic-tts') */
  engine: 'local' | 'openmaic-tts';
  /** High-quality local Japanese voice ID used to pre-bake fixed items (e.g. 's2pro:q5_k_m:zh_female') */
  jaVoice: string;
  /** Which fixed classroom stages to pre-generate during preparation */
  stages: PrebakeStageSelection;
  /** Automatically release heavy pre-bake GPU model and pre-warm fast live lecture TTS when done */
  autoHandoffToFastLive: boolean;
}

export interface PrebakeClipTask {
  /** Lookup key in active session memory (`${lang}:${roleTag}:${matchKey}`) */
  lookupKey: string;
  stage: PrebakeStage;
  lang: 'ja' | 'zh';
  /** Exact normalized spoken text sent to TTS */
  text: string;
  rateScale?: number;
  voiceRole?: 'teacher' | 'A' | 'B';
  /** Short human-readable label for live progress UI */
  label: string;
}

export interface PrebakeProgressState {
  completed: number;
  total: number;
  cachedHits: number;
  synthesizedCount: number;
  currentLabel: string;
  phase: 'idle' | 'baking' | 'handoff' | 'done' | 'error';
  voiceLabel?: string;
  error?: string;
}

export const PREBAKE_PREFS_STORAGE_KEY = 'jp-classroom-prebake-prefs-v1';
const PREBAKE_CACHE_STORAGE_NAME = 'jp-classroom-tts-prebake-v1';

export const DEFAULT_PREBAKE_STAGES: PrebakeStageSelection = {
  inflections: true,
  vocab: true,
  grammar: true,
  dialogue: true,
};

export const DEFAULT_PREBAKE_PREFS: ClassroomPrebakePrefs = {
  enabled: true,
  engine: 'local',
  jaVoice: 's2pro:q5_k_m:zh_female',
  stages: { ...DEFAULT_PREBAKE_STAGES },
  autoHandoffToFastLive: true,
};

export function loadPrebakePrefs(): ClassroomPrebakePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_PREBAKE_PREFS };
  try {
    const raw = window.localStorage.getItem(classroomKey(PREBAKE_PREFS_STORAGE_KEY));
    if (!raw) return { ...DEFAULT_PREBAKE_PREFS };
    const parsed = JSON.parse(raw) as Partial<ClassroomPrebakePrefs>;
    return {
      enabled: parsed.enabled !== false,
      engine: parsed.engine === 'openmaic-tts' ? 'openmaic-tts' : 'local',
      jaVoice:
        typeof parsed.jaVoice === 'string' && parsed.jaVoice.trim()
          ? parsed.jaVoice.trim()
          : DEFAULT_PREBAKE_PREFS.jaVoice,
      stages: {
        inflections: parsed.stages?.inflections !== false,
        vocab: parsed.stages?.vocab !== false,
        grammar: parsed.stages?.grammar !== false,
        dialogue: parsed.stages?.dialogue !== false,
      },
      autoHandoffToFastLive: parsed.autoHandoffToFastLive !== false,
    };
  } catch {
    return { ...DEFAULT_PREBAKE_PREFS };
  }
}

export function savePrebakePrefs(prefs: ClassroomPrebakePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(classroomKey(PREBAKE_PREFS_STORAGE_KEY), JSON.stringify(prefs));
  } catch {
    /* session-only fallback */
  }
}

/**
 * Pick a complementary gender voice on the SAME local TTS engine for Dialogue Speaker B
 * so dual-voice dialogue pre-baking never triggers an expensive mid-bake GPU model swap.
 */
export function resolvePrebakePartnerVoice(primaryJaVoice: string): string {
  const v = primaryJaVoice.trim();
  const lower = v.toLowerCase();
  if (lower.startsWith('s2pro:')) {
    if (lower.endsWith(':zh_female')) return v.replace(/:zh_female$/i, ':zh_male');
    if (lower.endsWith(':zh_male')) return v.replace(/:zh_male$/i, ':zh_female');
    return v;
  }
  if (lower.startsWith('fish:')) {
    if (lower.endsWith(':zh_female')) return 'fish:zh_male';
    if (lower.endsWith(':zh_male')) return 'fish:zh_female';
    return v;
  }
  if (lower.startsWith('sbv2:')) {
    return /_(m1|m2|male)/i.test(lower) ? 'sbv2:jvnv_f1' : 'sbv2:jvnv_m1';
  }
  if (lower.startsWith('jm_')) return 'jf_alpha';
  if (lower.startsWith('jf_')) return 'jm_kumo';
  return v;
}

export function normalizePrebakeSpokenText(lang: 'ja' | 'zh', rawText: string): string {
  const cleaned = cleanForSpeech(rawText, true, lang);
  return spokenPiece(cleaned, lang);
}

export function normalizePrebakeMatchKey(lang: 'ja' | 'zh', rawText: string): string {
  return normalizePrebakeSpokenText(lang, rawText)
    .replace(/[。．.！？!?、，,\s]+$/gu, '')
    .trim();
}

function roleTag(role?: 'teacher' | 'A' | 'B'): 'T' | 'A' | 'B' {
  if (role === 'A' || role === 'B') return role;
  return 'T';
}

export function makePrebakeLookupKey(
  lang: 'ja' | 'zh',
  rawText: string,
  role?: 'teacher' | 'A' | 'B',
): string {
  const match = normalizePrebakeMatchKey(lang, rawText);
  if (!match) return '';
  return `${lang}:${roleTag(role)}:${match}`;
}

// Fast O(1) synchronous in-memory registry for active lesson playback
const activePrebakeMemory = new Map<string, { blob: Blob; voiceSignature: string }>();
let prebakePlaybackEnabled = true;

export function setPrebakePlaybackEnabled(enabled: boolean): void {
  prebakePlaybackEnabled = enabled;
}

export function isPrebakePlaybackEnabled(): boolean {
  return prebakePlaybackEnabled;
}

export function putActivePrebakedBlob(
  lookupKey: string,
  blob: Blob,
  voiceSignature = 'prebake',
): void {
  if (!lookupKey || blob.size === 0) return;
  activePrebakeMemory.set(lookupKey, { blob, voiceSignature });
}

export function clearActivePrebakeMemory(): void {
  activePrebakeMemory.clear();
}

export function getActivePrebakeCount(): number {
  return activePrebakeMemory.size;
}

export function getActivePrebakedBlob(
  lang: 'ja' | 'zh',
  rawText: string,
  role?: 'teacher' | 'A' | 'B',
): Blob | null {
  if (!prebakePlaybackEnabled || activePrebakeMemory.size === 0) return null;
  const match = normalizePrebakeMatchKey(lang, rawText);
  if (!match) return null;
  const r = roleTag(role);
  const direct = activePrebakeMemory.get(`${lang}:${r}:${match}`);
  if (direct) return direct.blob;
  if (r !== 'T') {
    const teacherFallback = activePrebakeMemory.get(`${lang}:T:${match}`);
    if (teacherFallback) return teacherFallback.blob;
  } else {
    const roleAFallback = activePrebakeMemory.get(`${lang}:A:${match}`);
    if (roleAFallback) return roleAFallback.blob;
    const roleBFallback = activePrebakeMemory.get(`${lang}:B:${match}`);
    if (roleBFallback) return roleBFallback.blob;
  }
  return null;
}

export function hasActivePrebakedAudio(
  lang: 'ja' | 'zh',
  rawText: string,
  role?: 'teacher' | 'A' | 'B',
): boolean {
  return getActivePrebakedBlob(lang, rawText, role) !== null;
}

function cacheStorageUrl(voiceSignature: string, lookupKey: string): string {
  return `https://jp-prebake.local/v1/${encodeURIComponent(voiceSignature)}/${encodeURIComponent(lookupKey)}`;
}

async function openPrebakeCacheStorage(): Promise<Cache | null> {
  if (typeof window === 'undefined' || typeof window.caches === 'undefined') return null;
  try {
    return await window.caches.open(classroomKey(PREBAKE_CACHE_STORAGE_NAME));
  } catch {
    return null;
  }
}

export async function readPersistedPrebakeBlob(
  voiceSignature: string,
  lookupKey: string,
): Promise<Blob | null> {
  const mem = activePrebakeMemory.get(lookupKey);
  if (mem && mem.voiceSignature === voiceSignature && mem.blob.size > 0) {
    return mem.blob;
  }
  const cache = await openPrebakeCacheStorage();
  if (!cache) return null;
  try {
    const res = await cache.match(cacheStorageUrl(voiceSignature, lookupKey));
    if (!res || !res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

export async function persistPrebakeBlob(
  voiceSignature: string,
  lookupKey: string,
  blob: Blob,
): Promise<void> {
  if (!lookupKey || blob.size === 0) return;
  putActivePrebakedBlob(lookupKey, blob, voiceSignature);
  const cache = await openPrebakeCacheStorage();
  if (!cache) return;
  try {
    const response = new Response(blob, {
      headers: {
        'Content-Type': blob.type || 'audio/wav',
        'X-Prebake-Voice': voiceSignature,
      },
    });
    await cache.put(cacheStorageUrl(voiceSignature, lookupKey), response);
  } catch {
    /* ignore storage quota errors; in-memory cache still works */
  }
}

export async function clearPersistedPrebakeForTasks(
  tasks: PrebakeClipTask[],
  voiceSignature?: string,
): Promise<void> {
  clearActivePrebakeMemory();
  const cache = await openPrebakeCacheStorage();
  if (!cache) return;
  try {
    if (!voiceSignature) {
      await window.caches.delete(classroomKey(PREBAKE_CACHE_STORAGE_NAME));
      return;
    }
    await Promise.all(tasks.map((t) => cache.delete(cacheStorageUrl(voiceSignature, t.lookupKey))));
  } catch {
    /* ignore */
  }
}

/**
 * Hydrate any previously persisted pre-baked blobs for `course` + `voiceSignature`
 * from Browser Cache Storage into synchronous RAM so refreshing `/japanese/lecture`
 * restores instant 0ms playback without re-running GPU synthesis.
 */
export async function hydrateCoursePrebakeCache(
  course: LectureCourse,
  stages: PrebakeStageSelection,
  voiceSignature: string,
): Promise<{ hydrated: number; total: number }> {
  clearActivePrebakeMemory();
  const tasks = collectLecturePrebakeTasks(course, stages);
  if (tasks.length === 0) return { hydrated: 0, total: 0 };
  const cache = await openPrebakeCacheStorage();
  if (!cache) return { hydrated: 0, total: tasks.length };

  let hydrated = 0;
  await Promise.all(
    tasks.map(async (task) => {
      try {
        const res = await cache.match(cacheStorageUrl(voiceSignature, task.lookupKey));
        if (!res || !res.ok) return;
        const blob = await res.blob();
        if (blob.size > 0) {
          putActivePrebakedBlob(task.lookupKey, blob, voiceSignature);
          hydrated += 1;
        }
      } catch {
        /* skip corrupted entry */
      }
    }),
  );
  return { hydrated, total: tasks.length };
}

/**
 * Count how many fixed TTS clips belong to each stage of a `LectureCourse`.
 */
export function countLecturePrebakeByStage(course: LectureCourse): Record<PrebakeStage, number> {
  return {
    inflections: collectLecturePrebakeTasks(course, {
      inflections: true,
      vocab: false,
      grammar: false,
      dialogue: false,
    }).length,
    vocab: collectLecturePrebakeTasks(course, {
      inflections: false,
      vocab: true,
      grammar: false,
      dialogue: false,
    }).length,
    grammar: collectLecturePrebakeTasks(course, {
      inflections: false,
      vocab: false,
      grammar: true,
      dialogue: false,
    }).length,
    dialogue: collectLecturePrebakeTasks(course, {
      inflections: false,
      vocab: false,
      grammar: false,
      dialogue: true,
    }).length,
  };
}

/**
 * Extract all deduplicated fixed Japanese demonstration utterances for the selected stages
 * of a `LectureCourse`, matching the exact normalized text & pacing used in Big-Screen & Workbook.
 */
export function collectLecturePrebakeTasks(
  course: LectureCourse,
  stages: PrebakeStageSelection,
): PrebakeClipTask[] {
  const tasks: PrebakeClipTask[] = [];
  const seen = new Set<string>();

  const pushSpokenLine = (
    line: SpokenLine,
    stage: PrebakeStage,
    label: string,
    role?: 'teacher' | 'A' | 'B',
  ) => {
    const effectiveRole = role ?? line.voiceRole ?? 'teacher';
    const spoken = normalizePrebakeSpokenText(line.lang, line.text);
    const lookupKey = makePrebakeLookupKey(line.lang, line.text, effectiveRole);
    if (!spoken || !lookupKey || seen.has(lookupKey)) return;
    seen.add(lookupKey);
    tasks.push({
      lookupKey,
      stage,
      lang: line.lang,
      text: spoken,
      rateScale: line.rateScale,
      voiceRole: effectiveRole,
      label,
    });
  };

  // 1. Vocabulary & Warmup 5-Form Inflections (highest priority fixed pedagogical drills)
  if (stages.inflections) {
    for (const row of course.warmup.inflectionTable) {
      const lines = buildInflectionSpeechLines({
        word: row.word,
        polite: row.forms.polite,
        te: row.forms.te,
        ta: row.forms.ta,
        nai: row.forms.nai,
      });
      for (const l of lines) {
        pushSpokenLine(l, 'inflections', `活用变形 · ${l.text.replace(/。$/u, '')}`);
      }
    }
    for (const cluster of course.vocab.clusters) {
      for (const v of cluster.items) {
        if (!v.forms) continue;
        const lines = buildInflectionSpeechLines({
          word: v.word,
          polite: v.forms.polite,
          te: v.forms.te,
          ta: v.forms.ta,
          nai: v.forms.nai,
        });
        for (const l of lines) {
          pushSpokenLine(l, 'inflections', `生词活用 · ${l.text.replace(/。$/u, '')}`);
        }
      }
    }
  }

  // 2. Core Vocabulary Headwords, Particle Collocations & Kanji Board Words
  if (stages.vocab) {
    for (const cluster of course.vocab.clusters) {
      for (const v of cluster.items) {
        const lines = buildVocabCollocationSpeechLines(v.word, v.collocation.ja, 320);
        for (const l of lines) {
          pushSpokenLine(l, 'vocab', `核心词块 · ${l.text.replace(/。$/u, '')}`);
        }
      }
    }
    if (course.vocab.kanjiCards.length > 0) {
      const sampleWordsJa = course.vocab.kanjiCards
        .slice(0, 6)
        .flatMap((k) => k.lessonWords.slice(0, 1))
        .map((w) => w.replace(/（[^）]*）/gu, ''))
        .filter(Boolean)
        .join('、');
      if (sampleWordsJa) {
        pushSpokenLine({ lang: 'ja', text: sampleWordsJa }, 'vocab', '汉字例词组');
      }
    }
  }

  // 3. Grammar Representative Examples & Summary Golden Sentences
  if (stages.grammar) {
    for (const pt of course.grammar.points) {
      for (const ex of [
        ...pt.examples,
        ...(pt.comparisons ?? []).flatMap((p) => [p.left, p.right]),
      ]) {
        if (ex.ja?.trim()) {
          pushSpokenLine(
            { lang: 'ja', text: ex.ja, noMerge: true },
            'grammar',
            `句型例句 · ${pt.title}`,
          );
        }
      }
    }
    for (const gold of course.summary.goldenSentences) {
      if (gold.ja?.trim()) {
        pushSpokenLine({ lang: 'ja', text: gold.ja, noMerge: true }, 'grammar', '板书代表金句');
      }
    }
  }

  // 4. Situational Dialogue Dual-Voice Lines (Role A & Role B)
  if (stages.dialogue) {
    course.dialogue.lines.forEach((line, idx) => {
      if (!line.ja?.trim()) return;
      pushSpokenLine(
        { lang: 'ja', text: line.ja, noMerge: true, voiceRole: line.role },
        'dialogue',
        `课文第 ${idx + 1} 句 · ${line.speaker}`,
        line.role,
      );
    });
  }

  return tasks;
}
