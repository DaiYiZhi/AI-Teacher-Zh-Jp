/**
 * Pure builders for authoring a pronunciation-practice classroom (M1).
 *
 * The manual authoring form and the workbench agent share the same target
 * format and classroom renderer.
 */
import { nanoid } from 'nanoid';
import type { PronunciationContent, PronunciationTarget, Scene, Stage } from '@/lib/types/stage';

export interface PronunciationTargetDraft {
  text: string;
  reading?: string;
  translation?: string;
}

export interface PronunciationLessonDraft {
  title: string;
  language: string;
  passThreshold: number;
  targets: PronunciationTargetDraft[];
}

/** Languages offered by the authoring form. */
export const PRONUNCIATION_LANGUAGES = [
  { code: 'ja-JP', label: '日本語 (ja-JP)' },
  { code: 'zh-CN', label: '简体中文 (zh-CN)' },
  { code: 'en-US', label: 'English (en-US)' },
] as const;

export const DEFAULT_PASS_THRESHOLD = 80;

/**
 * Parse a textarea into targets: one per line, optional `|`-separated reading
 * and translation (`text | reading | translation`). Blank lines are skipped.
 */
export function parsePronunciationTargets(raw: string): PronunciationTargetDraft[] {
  const targets: PronunciationTargetDraft[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const [text, reading, translation] = line.split('|').map((part) => part.trim());
    if (!text) continue;
    targets.push({
      text,
      ...(reading ? { reading } : {}),
      ...(translation ? { translation } : {}),
    });
  }
  return targets;
}

/** Build the persisted content for a pronunciation scene. */
export function buildPronunciationContent(draft: PronunciationLessonDraft): PronunciationContent {
  const targets: PronunciationTarget[] = draft.targets.map((target, index) => ({
    id: `target-${index + 1}`,
    text: target.text,
    ...(target.reading ? { reading: target.reading } : {}),
    ...(target.translation ? { translation: target.translation } : {}),
  }));
  return {
    type: 'pronunciation',
    language: draft.language,
    targets,
    granularity: 'Phoneme',
    passThreshold: draft.passThreshold,
  };
}

/** Build a ready-to-persist pronunciation scene. */
export function buildPronunciationScene(
  stageId: string,
  order: number,
  draft: PronunciationLessonDraft,
): Scene {
  return {
    id: nanoid(),
    stageId,
    type: 'pronunciation',
    title: draft.title,
    order,
    content: buildPronunciationContent(draft),
    actions: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/** Build the stage shell for a new pronunciation classroom. */
export function buildPronunciationStage(id: string, name: string, description?: string): Stage {
  const now = Date.now();
  return {
    id,
    name,
    ...(description ? { description } : {}),
    createdAt: now,
    updatedAt: now,
  };
}
