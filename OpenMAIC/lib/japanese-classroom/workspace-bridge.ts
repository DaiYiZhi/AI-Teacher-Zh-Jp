import { makeUnitLesson, partCount, splitUnit } from './hour-lesson';
import {
  compileArtifactToTutorLesson,
  partitionSignature,
  readHarnessArtifact,
} from './harness';
import { createHash } from 'node:crypto';
import {
  applyGuide,
  guideOutline,
  normalizeGuide,
  parseCurriculumGuide,
  protocolRules,
} from './curriculum-guide';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DueReviewHint, Lesson, Phase, SrsSignal } from './lesson';

const execFileAsync = promisify(execFile);

export interface WorkspaceModuleSummary {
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

export interface WorkspaceUnitSummary {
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

export interface WorkspaceGrammarItem {
  id: string;
  title: string;
  theme: string;
  structure: string;
  connection_matrix?: { pos: string; rule: string }[];
  meaning_zh: string;
  explanation_zh: string;
  usage_note_zh: string;
  example_jp: string;
  example_zh: string;
  common_mistake_zh: string;
  memory_tip_zh: string;
}

export interface WorkspaceVocabForms {
  polite: string;
  te: string;
  ta: string;
  nai: string;
}

export interface WorkspaceVocabCollocation {
  ja: string;
  kana: string;
  zh: string;
  particle?: string;
}

export interface WorkspaceVocabItem {
  id: string;
  word: string;
  reading: string;
  pitch: string;
  pos: string[];
  pos_badge_zh?: string;
  cluster?: string;
  phonetic_notes?: string[];
  meaning_zh: string;
  meanings_en: string[];
  clean_collocation?: WorkspaceVocabCollocation;
  forms?: WorkspaceVocabForms;
  example?: { ja: string; furigana?: string; en?: string };
}

export interface WorkspaceUnitContrastRow {
  id: string;
  pattern: string;
  structure: string;
  meaning_zh: string;
  nuance_zh: string;
  caution_zh: string;
  example_jp: string;
  example_zh: string;
}

export interface WorkspaceUnitFile {
  unit_id: string;
  level: string;
  order: number;
  module_id?: string;
  module_order?: number;
  module_title?: string;
  featured_grammar?: string[];
  theme: string;
  title: string;
  lesson_guide?: string;
  onboarding?: {
    stage_index: number;
    why_learn_zh: string;
    mental_model_zh: string;
    unlocked_forms: string[];
    unlocked_scope_zh: string;
    forbidden_patterns_zh: string[];
    pronunciation_focus_zh: string;
    show_full_inflection_board?: boolean;
    warmup_examples: { ja: string; zh: string; focus_note_zh?: string }[];
  };
  sample_dialogues?: Record<
    string,
    {
      title: string;
      scene_zh: string;
      lines: {
        speaker: string;
        role: 'A' | 'B';
        ja: string;
        kana?: string;
        zh: string;
        grammar_note: string;
        pattern_badge?: string;
        item_id?: string;
      }[];
    }
  >;
  module?: {
    id: string;
    order: number;
    title: string;
    overview_zh: string;
    prerequisites_zh: string;
    warmup_focus_zh?: string;
    key_distinctions_zh: string;
  };
  contrasts?: {
    focus_zh: string;
    rows: WorkspaceUnitContrastRow[];
  };
  counts: { vocab: number; grammar: number; kanji: number };
  grammar: WorkspaceGrammarItem[];
  vocab: WorkspaceVocabItem[];
  kanji: {
    id: string;
    character: string;
    strokes?: number;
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
  return JSON.parse(await readFile(path.join(root, 'curriculum', 'index.json'), 'utf-8')) as {
    summary: Record<
      string,
      { modules?: number; units: number; vocab: number; grammar: number; kanji: number }
    >;
    modules?: Record<string, WorkspaceModuleSummary[]>;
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
    modules: indexRaw.modules ?? {},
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

const VALID_UNIT_ID = /^N[0-5]-\d{2}$/;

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

export async function teachingProtocol(phase?: Phase) {
  const root = resolveCurriculumWorkspaceRoot();
  const file = root && path.join(root, 'curriculum', 'shared', 'teaching-protocol.md');
  const source = file && existsSync(file) ? await readFile(file, 'utf8') : '';
  return protocolRules(source, phase);
}

export async function readUnitGuide(root: string, unit: WorkspaceUnitFile) {
  if (!unit.lesson_guide) return;
  if (!/^curriculum\/N[0-5]\/lesson-\d{2}-[\w-]+\.md$/.test(unit.lesson_guide)) {
    throw new Error('单元的精编教案路径无效。');
  }
  const source = normalizeGuide(await readFile(path.join(root, unit.lesson_guide), 'utf8'));
  const guide = parseCurriculumGuide(source);
  if (guide?.unitId !== unit.unit_id || guide.parts.length !== partCount(unit.counts)) {
    throw new Error('精编教案的单元编号或课次与课库不一致。');
  }
  return { guide, digest: createHash('sha256').update(source).digest('hex') };
}

export async function loadWorkspaceUnit(
  unitId: string,
  part: number = 1,
  mode: 'owner' | 'shared' = 'owner',
) {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) return null;
  const unit = await readWorkspaceUnitFile(root, unitId);
  if (!unit?.order || !Number.isInteger(part) || part < 1 || part > partCount(unit.counts))
    return null;
  const compiled = await readUnitGuide(root, unit);

  const today = new Date().toISOString().slice(0, 10);
  const due =
    mode === 'shared'
      ? null
      : await runSrsScript<{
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
  const initial = buildInstantUnitLesson(unit, dueHints, part);
  let instantLesson = compiled ? applyGuide(initial, compiled.guide, part) : initial;
  if (
    compiled &&
    ((unitId === 'N5-01' && part === 1) || (unitId === 'N4-01' && part === 2)) &&
    compiled.guide.lines.length === 6
  ) {
    instantLesson.sections[4].examples = compiled.guide.lines;
  }
  const scope = splitUnit(unit, part);
  let hasAiArtifact = false;
  if (mode === 'owner') {
    const sig = partitionSignature({
      unitId: unit.unit_id,
      part,
      grammarIds: scope.grammar.map((g) => g.id),
      vocabIds: scope.vocab.map((v) => v.id),
    });
    const artifact = await readHarnessArtifact(unit.unit_id, part, sig);
    if (artifact) {
      try {
        instantLesson = compileArtifactToTutorLesson(artifact, unit, instantLesson, dueHints);
        hasAiArtifact = true;
      } catch {
        // Keep the deterministic local unit lesson if a saved artifact cannot compile cleanly.
      }
    }
  }

  // A single part is the boundary for both re-preparation and saved courses.
  const outlineText = [
    compiled ? guideOutline(compiled.guide, part) : '# ' + instantLesson.title,
    `第 ${part}/${instantLesson.partCount} 课，每课 ${instantLesson.durationMinutes ?? 60} 分钟。只教本课范围。级别 ${unit.level}，主题 ${unit.theme}。`,
    ...instantLesson.goals,
    ...(!compiled
      ? [
          ...(instantLesson.guardrails ?? []),
          ...instantLesson.sections.map(
            (sec, i) => 'P' + (i + 1) + ' ' + sec.title + ' · ' + sec.goal,
          ),
        ]
      : []),
    '',
    ...(unit.onboarding
      ? [
          '## 零基础导入边界',
          `- 本讲干嘛用：${unit.onboarding.why_learn_zh}`,
          `- 直觉模型：${unit.onboarding.mental_model_zh}`,
          `- 已解锁范围：${unit.onboarding.unlocked_scope_zh}`,
          `- 严禁超前：${unit.onboarding.forbidden_patterns_zh.join('；')}`,
          '',
        ]
      : []),
    '## 核心语法',
    ...scope.grammar.map(
      (g) =>
        `- **${g.title}**（${g.structure}）：${g.meaning_zh}。${g.common_mistake_zh ? `｜易错：${g.common_mistake_zh}` : ''}`,
    ),
    '',
    '## 本课词汇（前十个精讲，后续只辨认）',
    ...instantLesson.sections[1].examples.map((v) => `- ${v.ja}（${v.kana}） · ${v.zh}`),
    '## 本课听读',
    ...instantLesson.sections[4].examples.map((v) => [v.ja, v.kana, v.zh].join(' | ')),
  ].join('\n');

  return {
    unit,
    guideDigest: compiled?.digest,
    partTitles: compiled?.guide.parts.map((p) => p.title),
    hasAiArtifact,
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

/**
 * Sync only missed / weak items from the independent Lecture Mode exam or fundamentals drills
 * into `tools/srs.py` WITHOUT advancing or altering the 1-on-1 private tutor's `current_unit`.
 */
export async function syncLectureMistakesToWorkspace(input: {
  unitId: string;
  part: number;
  lessonTitle: string;
  signals: SrsSignal[];
}) {
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    return {
      ok: false as const,
      error: '当前运行目录未检测到工作区 curriculum/ 与 tools/srs.py。',
    };
  }
  if (!input.signals.length) {
    return { ok: true as const, today: new Date().toISOString().slice(0, 10), recorded: 0, events: [] };
  }

  const today = new Date().toISOString().slice(0, 10);
  const itemsPayload = input.signals.map((s) => ({
    ...(s.id ? { id: s.id } : {}),
    label: s.term,
    reading: s.reading || '',
    meaning_zh: s.meaningZh || '',
    kind: s.kind || 'vocab',
    unit: input.unitId,
    rating: s.rating,
    note: s.note || '大课基本功/统考错题',
    confused_with: s.confusedWith || '',
    last_mistake: s.lastMistake || '',
  }));

  const srsResult = await runSrsScript<{
    ok: boolean;
    today: string;
    recorded: number;
    events: { id: string; event: string; next_review: string; weak: boolean }[];
  }>(root, [
    'record',
    '--today',
    today,
    '--sync-docs',
    '--items-json',
    JSON.stringify(itemsPayload),
  ]);

  if (!srsResult?.ok) {
    return { ok: false as const, error: '调用 tools/srs.py 同步大课错题失败。' };
  }

  const lessonsDir = path.join(root, 'state', 'lessons');
  await mkdir(lessonsDir, { recursive: true });
  const logFile = path.join(lessonsDir, `${today}.md`);
  const logEntry = [
    '',
    `## ${today} · [大课错题回流] ${input.unitId} 第 ${input.part} 讲 ${input.lessonTitle}`,
    `- **同步错题**：${srsResult.recorded} 项已写入艾宾浩斯复习池（未改动一对一主线进度）`,
    `- **重点薄弱**：${input.signals.slice(0, 4).map((s) => s.term).join('、')}`,
    '',
  ].join('\n');
  await appendFile(logFile, logEntry, 'utf-8');

  return {
    ok: true as const,
    today,
    recorded: srsResult.recorded,
    events: srsResult.events,
  };
}
