import { makeUnitLesson, partCount, splitUnit } from './hour-lesson';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DueReviewHint, Lesson, SrsSignal } from './lesson';

const execFileAsync = promisify(execFile);

export interface WorkspaceUnitSummary {
  unit_id: string;
  level: string;
  order: number;
  theme: string;
  title: string;
  file: string;
  role?: string;
  lesson_guide?: string;
  counts: { vocab: number; grammar: number; kanji: number; conjugations?: number };
}

export interface WorkspaceGrammarItem {
  id: string;
  title: string;
  theme: string;
  structure: string;
  meaning_zh: string;
  explanation_zh: string;
  usage_note_zh: string;
  example_jp: string;
  example_zh: string;
  common_mistake_zh: string;
  memory_tip_zh: string;
}

export interface WorkspaceVocabItem {
  id: string;
  word: string;
  reading: string;
  pitch: string;
  pos: string[];
  meaning_zh: string;
  meanings_en: string[];
  example?: { ja: string; furigana?: string; en?: string };
}

export interface WorkspaceUnitFile {
  unit_id: string;
  level: string;
  order: number;
  theme: string;
  title: string;
  lesson_guide?: string;
  counts: { vocab: number; grammar: number; kanji: number };
  grammar: WorkspaceGrammarItem[];
  vocab: WorkspaceVocabItem[];
  kanji: {
    id: string;
    character: string;
    onyomi: string[];
    kunyomi: string[];
    meanings: string[];
    words: string[];
  }[];
}

export function resolveCurriculumWorkspaceRoot(): string | null {
  const candidates = [
    process.env.JP_CURRICULUM_ROOT,
    path.resolve(process.cwd(), '..'),
    process.cwd(),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'curriculum', 'index.json'))) {
      return dir;
    }
  }
  return null;
}

function resolvePythonExecutable(workspaceRoot: string): string {
  const candidates = [
    path.join(workspaceRoot, 'runtime', 'python', 'python.exe'),
    path.join(
      workspaceRoot,
      'OpenMAIC',
      'data',
      'japanese-speech',
      'venv',
      'Scripts',
      'python.exe',
    ),
    path.join(workspaceRoot, 'OpenMAIC', 'data', 'japanese-speech', 'venv', 'bin', 'python'),
    path.join(process.cwd(), 'data', 'japanese-speech', 'venv', 'Scripts', 'python.exe'),
    path.join(process.cwd(), 'runtime', 'python', 'python.exe'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export async function runSrsScript<T>(workspaceRoot: string, args: string[]): Promise<T | null> {
  const script = path.join(workspaceRoot, 'tools', 'srs.py');
  if (!existsSync(script)) return null;
  const python = resolvePythonExecutable(workspaceRoot);
  try {
    const { stdout } = await execFileAsync(python, [script, '--root', workspaceRoot, ...args], {
      timeout: 15_000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return JSON.parse(stdout) as T;
  } catch {
    return null;
  }
}

export async function readWorkspaceIndex(root: string) {
  return JSON.parse(
    await readFile(path.join(root, 'curriculum', 'index.json'), 'utf-8'),
  ) as {
    summary: Record<string, { units: number; vocab: number; grammar: number; kanji: number }>;
    total_units: number;
    units: WorkspaceUnitSummary[];
  };
}

export async function loadWorkspaceCatalog() {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    return { available: false as const };
  }
  const indexRaw = await readWorkspaceIndex(root);

  const today = new Date().toISOString().slice(0, 10);
  const progress = await runSrsScript<{
    current_unit: string;
    current_part?: number;
    lessons_completed: number;
    total_tracked_items: number;
    active_weak_count: number;
    levels: Record<
      string,
      {
        started_units: number;
        units: number;
        seen: number;
        core_total: number;
        mastered: number;
        mastery_pct: number;
        weak: number;
      }
    >;
  }>(root, ['progress']);

  const currentUnit = progress?.current_unit || 'N4-01';
  const due = await runSrsScript<{
    today: string;
    current_unit: string;
    current_theme: string;
    total_overdue_in_ledger: number;
    deferred_count: number;
    selected: {
      grammar: Record<string, unknown>[];
      vocab: Record<string, unknown>[];
      kanji: Record<string, unknown>[];
    };
    counts: { grammar: number; vocab: number; kanji: number; weak_included: number };
  }>(root, [
    'due',
    '--today',
    today,
    '--unit',
    currentUnit,
    '--max-vocab',
    '6',
    '--max-grammar',
    '2',
    '--json',
  ]);

  const weak = await runSrsScript<{
    count: number;
    weak_items: Record<string, unknown>[];
  }>(root, ['weak']);

  return {
    available: true as const,
    root,
    today,
    currentUnit,
    currentPart: progress?.current_part ?? 1,
    summary: indexRaw.summary,
    totalUnits: indexRaw.total_units,
    units: indexRaw.units,
    progress,
    due: due ? mapDueHints(due.selected) : [],
    dueMeta: due
      ? {
          totalOverdue: due.total_overdue_in_ledger,
          deferred: due.deferred_count,
          weakIncluded: due.counts.weak_included,
        }
      : { totalOverdue: 0, deferred: 0, weakIncluded: 0 },
    weakCount: weak?.count ?? 0,
    weakPreview: (weak?.weak_items ?? []).slice(0, 8).map((w) => ({
      id: String(w.id ?? ''),
      unit: String(w.unit ?? ''),
      label: String(w.label ?? ''),
      reading: String(w.reading ?? ''),
      note: String(w.note ?? ''),
      confusedWith: String(w.confused_with ?? ''),
      lastMistake: String(w.last_mistake ?? ''),
    })),
  };
}

function mapDueHints(selected: {
  grammar: Record<string, unknown>[];
  vocab: Record<string, unknown>[];
  kanji: Record<string, unknown>[];
}): DueReviewHint[] {
  const all = [...selected.grammar, ...selected.vocab, ...selected.kanji];
  return all.slice(0, 10).map((item) => ({
    id: String(item.id ?? ''),
    kind: (item.kind === 'grammar' || item.kind === 'kanji' ? item.kind : 'vocab') as
      | 'vocab'
      | 'grammar'
      | 'kanji',
    unit: String(item.unit ?? ''),
    label: String(item.label ?? ''),
    reading: String(item.reading ?? ''),
    meaningZh: String(item.meaning_zh ?? ''),
    weak: Boolean(item.weak),
    overdueDays: Number(item.overdue_days ?? 0),
    note: String(item.note ?? ''),
  }));
}

const VALID_UNIT_ID = /^N[1-5]-\d{2}$/;

function cleanVocabMeaningZh(raw: string | undefined, fallbackEn?: string): string {
  const cleaned = (raw || '')
    .replace(/【[^】]{1,12}】/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned) {
    // Keep the first 1-2 core meanings so beginners are not overwhelmed by rare dictionary senses.
    const senses = cleaned
      .split(/[；;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return senses.slice(0, 2).join('；');
  }
  return (fallbackEn || '').trim();
}

export function buildInstantUnitLesson(
  unit: WorkspaceUnitFile,
  dueReviews: DueReviewHint[] = [],
  part: number = 1,
): Lesson {
  return makeUnitLesson(unit, part, dueReviews);
}

export async function readWorkspaceUnitFile(root: string, unitId: string) {
  if (!VALID_UNIT_ID.test(unitId)) return null;

  const level = unitId.split('-')[0];
  const unitPath = path.join(root, 'curriculum', level, `${unitId}.json`);
  if (!existsSync(unitPath)) return null;

  return JSON.parse(await readFile(unitPath, 'utf-8')) as WorkspaceUnitFile;
}

export async function loadWorkspaceUnit(unitId: string, part: number = 1, mode: 'owner' | 'shared' = 'owner') {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) return null;
  const unit = await readWorkspaceUnitFile(root, unitId);
  if (!unit || !Number.isInteger(part) || part < 1 || part > partCount(unit.counts)) return null;
  let guideMarkdown = '';
  if (unit.lesson_guide) {
    const guidePath = path.join(root, unit.lesson_guide);
    if (existsSync(guidePath)) {
      guideMarkdown = await readFile(guidePath, 'utf-8');
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const due = mode === 'shared' ? null : await runSrsScript<{
    selected: {
      grammar: Record<string, unknown>[];
      vocab: Record<string, unknown>[];
      kanji: Record<string, unknown>[];
    };
  }>(root, [
    'due',
    '--today',
    today,
    '--unit',
    unitId,
    '--max-vocab',
    '6',
    '--max-grammar',
    '2',
    '--json',
  ]);

  const dueHints = due ? mapDueHints(due.selected) : [];
  const instantLesson = buildInstantUnitLesson(unit, dueHints, part);
  const scope = splitUnit(unit, part);

  // Build compact outline markdown for LLM `turn` & optional `lesson` re-generation
  const outlineText = [
    `# ${unit.unit_id} ${unit.title}`,
    `第 ${part}/${instantLesson.partCount} 课，每课 60 分钟。只教本课范围。级别 ${unit.level}，主题 ${unit.theme}。`,
    ...instantLesson.goals,
    `教学约束：严格遵守 ${unit.level} 词汇范围（i+1），例句除目标新词外只用 ${unit.level} 及以下最基础日常词，分组教授本课词汇和短搭配，再进语法与对话。`,
    '',
    '## 核心语法',
    ...scope.grammar.map(
      (g) =>
        `- **${g.title}**（${g.structure}）：${g.meaning_zh}。例：${g.example_jp}（${g.example_zh}）${g.common_mistake_zh ? `｜易错：${g.common_mistake_zh}` : ''}`,
    ),
    '',
    '## 本单元核心词汇（精选，不含超纲例句）',
    ...scope.vocab.map(
      (v) =>
        `- ${v.word}${v.reading && v.reading !== v.word ? `（${v.reading}）` : ''}：${cleanVocabMeaningZh(v.meaning_zh, v.meanings_en[0])}`,
    ),
    guideMarkdown,
  ].join('\n');

  return {
    unit,
    dueReviews: dueHints,
    outlineText,
    instantLesson,
  };
}

export async function archiveLessonToWorkspace(input: {
  unitId?: string;
  lessonTitle: string;
  decision: string;
  weakPoints: string[];
  signals: SrsSignal[];
  advanceUnit?: string;
  advancePart?: number;
  summaryLine?: string;
}) {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    return {
      ok: false as const,
      error: '当前运行目录未检测到工作区 curriculum/ 与 tools/srs.py。',
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const itemsPayload = input.signals.map((s) => ({
    ...(s.id ? { id: s.id } : {}),
    label: s.term,
    reading: s.reading || '',
    meaning_zh: s.meaningZh || '',
    kind: s.kind || 'vocab',
    unit: input.unitId || '',
    rating: s.rating,
    note: s.note || '',
    confused_with: s.confusedWith || '',
    last_mistake: s.lastMistake || '',
  }));

  const args = [
    'record',
    '--today',
    today,
    '--sync-docs',
    '--items-json',
    JSON.stringify(itemsPayload),
  ];
  if (input.decision !== 'HOLD') args.push('--complete-lesson');
  if (input.decision === 'PASS' && input.advanceUnit && VALID_UNIT_ID.test(input.advanceUnit)) {
    args.push(
      '--set-current-unit',
      input.advanceUnit,
      '--set-current-part',
      String(input.advancePart ?? 1),
    );
  }

  const srsResult = await runSrsScript<{
    ok: boolean;
    today: string;
    recorded: number;
    events: { id: string; event: string; next_review: string; weak: boolean }[];
  }>(root, args);

  if (!srsResult?.ok) {
    return { ok: false as const, error: '调用 tools/srs.py 写入艾宾浩斯账本失败。' };
  }

  // Append compact <=10-line log to state/lessons/YYYY-MM-DD.md
  const lessonsDir = path.join(root, 'state', 'lessons');
  await mkdir(lessonsDir, { recursive: true });
  const logFile = path.join(lessonsDir, `${today}.md`);
  const logEntry = [
    '',
    `## ${today} · ${input.unitId ? `${input.unitId} ` : ''}${input.lessonTitle}`,
    `- **放行判定**：\`${input.decision}\` · 入账复习条目 ${srsResult.recorded} 项`,
    `- **课堂摘要**：${input.summaryLine || '已完成互动与随堂检验'}`,
    `- **薄弱记录**：${input.weakPoints.length ? input.weakPoints.slice(0, 3).join('；') : '无显著薄弱点'}`,
    `- **新增薄弱/摘帽**：${
      srsResult.events
        .filter((e) => e.event === 'weak_added' || e.event === 'weak_cleared')
        .map((e) => `${e.id}(${e.event})`)
        .join('、') || '无状态变更'
    }`,
    '',
  ].join('\n');
  await appendFile(logFile, logEntry, 'utf-8');

  return {
    ok: true as const,
    today,
    recorded: srsResult.recorded,
    events: srsResult.events,
    logPath: `state/lessons/${today}.md`,
  };
}
