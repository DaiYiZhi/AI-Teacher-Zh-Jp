import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { partCount } from './hour-lesson';
import {
  buildLecturePaper,
  lectureSources,
  type LectureConfig,
  type LecturePaper,
} from './lecture-exercises';
import {
  readWorkspaceIndex,
  readWorkspaceUnitFile,
  resolveCurriculumWorkspaceRoot,
  runSrsScript,
  type WorkspaceUnitFile,
  type WorkspaceUnitSummary,
} from './workspace-bridge';

export async function lectureCatalog() {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) return null;
  const { units } = await readWorkspaceIndex(root);
  return { root, units: units.filter((u) => u.order > 0) };
}

// A direct visit follows the main course. A link from the classroom carries its open JLPT part.
export async function lectureStart(
  { root, units }: NonNullable<Awaited<ReturnType<typeof lectureCatalog>>>,
  unitId?: string,
  part?: number,
): Promise<LectureConfig> {
  if (!units.some((u) => u.unit_id === unitId)) {
    const progress = await runSrsScript<{ current_unit: string; current_part: number }>(root, [
      'progress',
    ]);
    unitId = progress?.current_unit ?? 'N4-01';
    part = progress?.current_part;
  }
  const unit = units.find((u) => u.unit_id === unitId) ?? units[0];
  return {
    unitId: unit.unit_id,
    part: part && Number.isInteger(part) && part > 0 && part <= partCount(unit.counts) ? part : 1,
    count: 20,
    variant: 1,
    scope: 'lesson',
  };
}

export async function loadLecture(
  root: string,
  index: WorkspaceUnitSummary[],
  config: LectureConfig,
) {
  const ids = new Set(lectureSources(config, index).map((ref) => ref.unitId));
  const units = new Map<string, WorkspaceUnitFile>();
  for (const id of ids) {
    const unit = await readWorkspaceUnitFile(root, id);
    if (!unit) throw new Error('课程文件缺失。');
    units.set(id, unit);
  }
  return { paper: buildLecturePaper(config, index, units), units };
}

// Cache only validated papers, never keys, prompts, answers submitted by learners or private records.
export function lectureCache(paper: LecturePaper, plan: unknown) {
  const key = createHash('sha256')
    .update(JSON.stringify([paper, plan]))
    .digest('hex');
  const dir = path.join(process.cwd(), 'data', 'japanese-lectures');
  const file = path.join(dir, key + '.json');
  async function read(): Promise<LecturePaper | null> {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch {
      return null;
    }
  }
  async function save(result: LecturePaper) {
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify(result), { flag: 'wx' });
      return result;
    } catch {
      return read(); // Concurrent requests for the same paper use the first version.
    }
  }
  return { read, save };
}
