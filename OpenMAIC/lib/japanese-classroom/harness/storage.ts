import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { LectureCourse } from '../lecture-course';
import { japaneseLessonArtifactSchema, type JapaneseLessonArtifact } from './schema';

export function harnessDirFor(unitId: string, part: number, baseDataDir?: string): string {
  const root = baseDataDir ?? process.cwd();
  return path.join(root, 'data', 'japanese-lectures', 'harness', `${unitId}-part${part}`);
}

export function partitionSignature(
  target:
    | Pick<LectureCourse, 'unitId' | 'part' | 'grammar' | 'vocab'>
    | { unitId: string; part: number; grammarIds: string[]; vocabIds: string[] },
): string {
  const payload =
    'grammarIds' in target
      ? {
          unitId: target.unitId,
          part: target.part,
          grammar: target.grammarIds,
          vocab: target.vocabIds,
        }
      : {
          unitId: target.unitId,
          part: target.part,
          grammar: target.grammar.points.map((g) => g.id),
          vocab: target.vocab.clusters.flatMap((c) => c.items.map((i) => i.id)),
        };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', flag: 'wx' });
    await rename(tmp, filePath);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

export async function readStageCheckpoint<T>(
  unitId: string,
  part: number,
  stageFile: string,
  schema: z.ZodType<T>,
  baseDataDir?: string,
): Promise<T | null> {
  const filePath = path.join(harnessDirFor(unitId, part, baseDataDir), stageFile);
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'));
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeStageCheckpoint(
  unitId: string,
  part: number,
  stageFile: string,
  payload: unknown,
  baseDataDir?: string,
): Promise<void> {
  const filePath = path.join(harnessDirFor(unitId, part, baseDataDir), stageFile);
  await atomicWriteJson(filePath, payload);
}

export async function readHarnessArtifact(
  unitId: string,
  part: number,
  expectedSignature?: string,
  baseDataDir?: string,
): Promise<JapaneseLessonArtifact | null> {
  const filePath = path.join(harnessDirFor(unitId, part, baseDataDir), 'artifact.json');
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'));
    const parsed = japaneseLessonArtifactSchema.safeParse(raw);
    if (!parsed.success) return null;
    if (expectedSignature && parsed.data.signature !== expectedSignature) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function writeHarnessArtifact(
  artifact: JapaneseLessonArtifact,
  signature: string,
  baseDataDir?: string,
): Promise<JapaneseLessonArtifact> {
  const stamped: JapaneseLessonArtifact = { ...artifact, signature };
  const dir = harnessDirFor(artifact.unitId, artifact.part, baseDataDir);
  await atomicWriteJson(path.join(dir, '4_artifact.json'), stamped);
  await atomicWriteJson(path.join(dir, 'artifact.json'), stamped);
  return stamped;
}

export async function clearHarnessArtifact(
  unitId: string,
  part: number,
  baseDataDir?: string,
): Promise<void> {
  const dir = harnessDirFor(unitId, part, baseDataDir);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
