#!/usr/bin/env tsx
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  auditCatalogPartitions,
  auditExistingLectureCourse,
  japaneseLessonArtifactSchema,
  recomputeArtifactScorecard,
  renderHarnessReportHtml,
  runJapaneseLessonHarness,
  type HarnessModelCaller,
  type HarnessScorecard,
} from '@/lib/japanese-classroom/harness';
import { buildLectureCourse, type LectureCourse } from '@/lib/japanese-classroom/lecture-course';
import { lectureCourseCache, loadLectureCourse } from '@/lib/japanese-classroom/lecture-workspace';
import {
  readUnitGuide,
  readWorkspaceIndex,
  readWorkspaceUnitFile,
  resolveCurriculumWorkspaceRoot,
} from '@/lib/japanese-classroom/workspace-bridge';
import { guideOutline } from '@/lib/japanese-classroom/curriculum-guide';

function parseArgs(argv: string[]) {
  const command = argv[0] || 'help';
  const flags = new Map<string, string | true>();
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      flags.set(key, next);
      i++;
    } else {
      flags.set(key, true);
    }
  }
  return { command, flags };
}

async function runAuditPartition(root: string, asJson: boolean) {
  const summary = auditCatalogPartitions(root);
  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  }
  console.log(
    `[audit-partition] ${summary.totalUnits} units / ${summary.totalParts} parts | ` +
      `0-verb imbalanced parts (in multi-verb units): ${summary.totalZeroVerbPartsInMultiVerbUnits}`,
  );
  for (const lvl of summary.levels) {
    console.log(
      `  ${lvl.level} (${lvl.archetype}): ${lvl.units}u / ${lvl.parts}p | ` +
        `avgVerbs=${lvl.avgVerbsPerPart} avgVocab=${lvl.avgVocabPerPart} | ` +
        `zeroVerbParts=${lvl.zeroVerbPartsInMultiVerbUnits}`,
    );
  }
  if (summary.brokenParts.length) {
    console.log('  Broken parts:', summary.brokenParts.slice(0, 10).join(', '));
  }
  return summary;
}

async function runAuditCached(root: string, reportPath: string) {
  const partitionSummary = auditCatalogPartitions(root);
  const dataDir = path.join(process.cwd(), 'data', 'japanese-lectures');
  const reports: {
    unitId: string;
    part: number;
    level: string;
    title: string;
    source: 'harness' | 'legacy_cache';
    scorecard: HarnessScorecard;
  }[] = [];

  const harnessRoot = path.join(dataDir, 'harness');
  const coveredKeys = new Set<string>();
  if (existsSync(harnessRoot)) {
    for (const entry of readdirSync(harnessRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const artifactFile = path.join(harnessRoot, entry.name, 'artifact.json');
      if (!existsSync(artifactFile)) continue;
      const raw = JSON.parse(await readFile(artifactFile, 'utf8'));
      const parsed = japaneseLessonArtifactSchema.safeParse(raw);
      if (!parsed.success) continue;
      const a = parsed.data;
      coveredKeys.add(`${a.unitId}-part${a.part}`);
      reports.push({
        unitId: a.unitId,
        part: a.part,
        level: a.level,
        title: `${a.unitId} · 第 ${a.part} 讲（${a.discourse.title}）`,
        source: 'harness',
        scorecard: recomputeArtifactScorecard(a, root),
      });
    }
  }

  if (existsSync(dataDir)) {
    for (const name of readdirSync(dataDir)) {
      if (!name.startsWith('course-') || !name.endsWith('.json')) continue;
      const fullPath = path.join(dataDir, name);
      try {
        const course = JSON.parse(await readFile(fullPath, 'utf8')) as LectureCourse;
        const key = `${course.unitId}-part${course.part}`;
        if (coveredKeys.has(key)) continue;
        const scorecard = auditExistingLectureCourse(course, root);
        reports.push({
          unitId: course.unitId,
          part: course.part,
          level: course.level,
          title: `${course.unitId} · 第 ${course.part} 讲（${course.dialogue?.title || course.unitTitle}）`,
          source: 'legacy_cache',
          scorecard,
        });
      } catch {
        console.warn(`[audit-cached] skipped unreadable cache: ${name}`);
      }
    }
  }

  reports.sort((a, b) => a.unitId.localeCompare(b.unitId) || a.part - b.part);
  console.log(`[audit-cached] evaluated ${reports.length} cached course(s):`);
  for (const r of reports) {
    const s = r.scorecard;
    const allCov = s.allMaterialGrammarCovered ?? s.coreGrammarCovered;
    const mandCov = s.mandatoryGrammarCovered ?? s.coreGrammarCovered;
    const fallbackNote = s.choiceFallbackGaps?.length
      ? ` choiceGap=${s.choiceFallbackGaps.length}`
      : '';
    const mandNote = s.missingMandatoryEncounters?.length
      ? ` missing=[${s.missingMandatoryEncounters.join(' | ')}]`
      : '';
    console.log(
      `  ${r.unitId}-P${r.part} [${r.source}] score=${s.overallScore}/100 ` +
        `grammar(all=${allCov}/${s.coreGrammarTotal}, mand=${mandCov}/${s.coreGrammarTotal})${fallbackNote} ` +
        `i+1=${Math.round(s.i1LexicalComplianceRate * 100)}% (ool=${s.outOfLevelTokens.length}) ` +
        `mcq=${Math.round(s.mcqFinalPassRate * 100)}% ` +
        `listen=${Math.round(s.multiTurnListeningRatio * 100)}% ` +
        `pace=${s.pacing.totalEstimatedMinutes}m (active=${Math.round(s.pacing.activeStudentRatio * 100)}%)` +
        mandNote,
    );
  }

  const html = renderHarnessReportHtml(reports, partitionSummary);
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, html, 'utf8');
  console.log(`[audit-cached] HTML report written -> ${reportPath}`);
}

function parseJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/i);
  const body = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1));
    throw new Error('模型未返回合法 JSON 对象');
  }
}

async function runGenerate(
  root: string,
  flags: Map<string, string | true>,
  reportPath: string,
) {
  const unitId = String(flags.get('unit') || '').trim().toUpperCase();
  if (!/^N[0-5]-\d{2}$/.test(unitId)) {
    throw new Error('请通过 --unit N4-05 或 --unit N0-02 指定有效单元编号。');
  }
  const part = Number(flags.get('part') || 1);
  const focus = typeof flags.get('focus') === 'string' ? (flags.get('focus') as string) : '';
  const resume = !flags.has('force');
  const modelString =
    (typeof flags.get('model') === 'string' ? (flags.get('model') as string) : '') ||
    process.env.HARNESS_MODEL ||
    process.env.DEFAULT_MODEL;
  if (!modelString) {
    throw new Error('未指定模型。请传 --model provider/modelId 或设置 HARNESS_MODEL / DEFAULT_MODEL。');
  }

  const [{ callLLM }, { resolveModel }] = await Promise.all([
    import('@/lib/ai/llm'),
    import('@/lib/server/resolve-model'),
  ]);
  const resolved = await resolveModel({
    modelString,
    apiKey: process.env.HARNESS_API_KEY,
    baseUrl: process.env.HARNESS_BASE_URL,
    providerType: process.env.HARNESS_PROVIDER_TYPE,
  });

  const { units } = await readWorkspaceIndex(root);
  const regular = units.filter((u) => u.order > 0);
  const { unit, course } = await loadLectureCourse(root, regular, unitId, part);
  const guide = await readUnitGuide(root, unit);
  const prevMeta =
    unit.order > 1
      ? regular.find((u) => u.level === unit.level && u.order === unit.order - 1)
      : undefined;
  const prevUnit = prevMeta ? await readWorkspaceUnitFile(root, prevMeta.unit_id) : null;

  const caller: HarnessModelCaller = async ({ system, input, stageName }) => {
    const answer = await callLLM(
      {
        model: resolved.model,
        system,
        prompt: JSON.stringify(input),
      },
      `jp-harness-${stageName}`,
      undefined,
      { mode: 'disabled', enabled: false },
    );
    return parseJsonFromText(answer.text);
  };

  const { artifact, course: compiled } = await runJapaneseLessonHarness({
    unit,
    part,
    catalog: regular,
    prevUnit,
    baseCourse: buildLectureCourse(unit, part, regular),
    guideOutlineText: guide ? guideOutline(guide.guide, part) : undefined,
    focus,
    curriculumRoot: root,
    caller,
    signal: new AbortController().signal,
    report: (msg) => console.log(`[harness] ${msg}`),
    resumeCheckpoints: resume,
  });

  await lectureCourseCache(course).save(compiled, true);
  console.log(
    `[generate] ${unitId}-P${part} complete! score=${artifact.scorecard.overallScore}/100 ` +
      `i+1=${Math.round(artifact.scorecard.i1LexicalComplianceRate * 100)}% ` +
      `encounter=${Math.round(artifact.scorecard.encounterChainCoverage * 100)}%`,
  );
  await runAuditCached(root, reportPath);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) {
    throw new Error('找不到包含 curriculum/index.json 的工作区根目录。');
  }
  const reportPath = path.resolve(
    typeof flags.get('report') === 'string'
      ? (flags.get('report') as string)
      : path.join(root, 'output', 'jp-harness-report.html'),
  );

  if (command === 'audit-partition') {
    await runAuditPartition(root, flags.has('json'));
  } else if (command === 'audit-cached') {
    await runAuditCached(root, reportPath);
  } else if (command === 'generate') {
    await runGenerate(root, flags, reportPath);
  } else {
    console.log(
      [
        'Usage: tsx scripts/jp-course-harness.ts <command> [options]',
        '  audit-partition [--json]',
        '  audit-cached [--report ../output/jp-harness-report.html]',
        '  generate --unit N4-05 [--part 2] [--focus "..."] [--model provider/model] [--force] [--report ...]',
      ].join('\n'),
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
