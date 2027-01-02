import {
  enrichLectureCourseWithAi,
  isCleanJapaneseScript,
  type AiDialoguePayload,
  type LectureCourse,
  type LectureDrill,
  type LectureProgram,
} from '../lecture-course';
import {
  isBeginnerGrammarLevel,
  lesson as lessonSchema,
  type DueReviewHint,
  type Example,
  type Exercise,
  type Lesson,
} from '../lesson';
import { BEGINNER_MINUTES, MINUTES } from '../hour-lesson';
import type { WorkspaceUnitFile } from '../workspace-bridge';
import type { PartitionAuditLevelSummary } from './partitioner';
import {
  ARCHETYPE_META,
  summarizeScorecard,
  type CourseTopologyPayload,
  type HarnessScorecard,
  type JapaneseLessonArtifact,
} from './schema';
import { buildArchetypeTopologyPlan } from './topology';

export function buildEnrichedCourseFromDiscourse(
  baseCourse: LectureCourse,
  artifact: Pick<JapaneseLessonArtifact, 'blueprint' | 'discourse' | 'archetype'>,
): LectureCourse {
  const { blueprint, discourse } = artifact;
  const payload: AiDialoguePayload = {
    design: {
      goalZh: blueprint.goalZh,
      openingJa: blueprint.openingJa,
      openingZh: blueprint.openingZh,
      closeJa: blueprint.closeJa,
      closeZh: blueprint.closeZh,
      core: blueprint.coreVocabIds,
    },
    title: discourse.title,
    sceneZh: discourse.sceneZh,
    lines: discourse.lines.map((l) => ({
      speaker: l.speaker,
      role: l.role,
      ja: l.ja,
      kana: l.kana,
      zh: l.zh,
      grammarNote: l.grammarNote,
      patternBadge: l.patternBadge,
    })),
    grammarTips: discourse.grammarGuides.map((gg) => ({
      id: gg.id,
      comparisons: gg.minimalPairs,
      teacherTipZh: gg.teacherTipZh,
      examples: gg.examples,
      teacherTipJa: gg.teacherTipJa,
      teacherTipTranslationZh: gg.teacherTipTranslationZh,
      meaningJa: gg.meaningJa,
      structureJa: gg.structureJa,
      pitfallZh: gg.pitfallZh,
      pitfallJa: gg.pitfallJa,
      ruleCards: gg.ruleCards,
    })),
    vocabCollocations: discourse.vocabCollocations.map((c) => ({
      id: c.id,
      ja: c.ja,
      kana: c.kana,
      zh: c.zh,
    })),
  };

  const enriched = enrichLectureCourseWithAi(baseCourse, payload);

  // For N3/N2/N1 archetypes with a formal written register note, surface it in the unit overview & scene context.
  if (discourse.writtenNote) {
    const noteSummary = `【${discourse.writtenNote.labelZh}】${discourse.writtenNote.ja}（${discourse.writtenNote.zh}）`;
    return {
      ...enriched,
      warmup: {
        ...enriched.warmup,
        overviewZh: `${enriched.warmup.overviewZh}\n${noteSummary}`,
      },
      dialogue: {
        ...enriched.dialogue,
        sceneZh: `${enriched.dialogue.sceneZh} · 附对照书面材料：${discourse.writtenNote.labelZh}`,
      },
    };
  }
  return enriched;
}

export function compileArtifactToLectureCourse(
  artifact: JapaneseLessonArtifact,
  baseCourse: LectureCourse,
  prebuiltTopology?: CourseTopologyPayload,
): LectureCourse {
  const enriched = buildEnrichedCourseFromDiscourse(baseCourse, artifact);
  const { partition, blueprint, activities, discourse, scorecard } = artifact;
  const topology =
    prebuiltTopology ??
    buildArchetypeTopologyPlan({
      partition,
      blueprint,
      discourse,
      stage2Course: enriched,
    }).topology;

  const tasks: Record<string, LectureDrill> = {};
  const retries: Record<string, LectureDrill> = {};
  const retryPools: Record<string, LectureDrill[]> = {};
  const groupStats = new Map<string, { accepted: number; planned: number }>();
  const labelForPhase: Record<string, string> = {
    warmup: '导入与诊断',
    vocab: '核心词汇提取',
    grammar: '语法辨析与受控操练',
    drill: '交错复测与改错',
    listen: '跨轮听辨与复述',
    roleplay: '六轮情景应用',
    exit: '课末独立迁移测验',
  };

  let approvedGrammarMcq = 0;
  let repairedGrammarMcq = 0;
  let omittedGrammarMcq = 0;

  for (const act of activities) {
    const groupLabel = labelForPhase[act.phase] ?? act.phase;
    const st = groupStats.get(groupLabel) ?? { accepted: 0, planned: 0 };
    st.planned++;
    if (act.provenance !== 'quarantined_fallback') {
      st.accepted++;
      if (act.isBackup) {
        if (!retries[act.itemId]) retries[act.itemId] = act.drill;
        (retryPools[act.itemId] ??= []).push(act.drill);
      } else {
        tasks[act.slotId] = act.drill;
      }
    } else if (act.isBackup) {
      if (!retries[act.itemId]) retries[act.itemId] = act.drill;
      (retryPools[act.itemId] ??= []).push(act.drill);
    } else {
      tasks[act.slotId] = act.drill;
    }
    groupStats.set(groupLabel, st);

    if (
      act.kind === 'grammar_mcq' ||
      act.kind === 'full_sentence_choice' ||
      act.kind === 'mixed_sentence_choice' ||
      act.kind === 'exit_mcq' ||
      act.kind === 'retry_backup'
    ) {
      if (act.provenance === 'quarantined_fallback') omittedGrammarMcq++;
      else if (act.provenance === 'ai_repaired') {
        approvedGrammarMcq++;
        repairedGrammarMcq++;
      } else {
        approvedGrammarMcq++;
      }
    }
  }

  const validDesign =
    [blueprint.openingJa, blueprint.closeJa].every(
      (s) => isCleanJapaneseScript(s) && /[ぁ-んァ-ヶ]/u.test(s),
    );
  const validIds = new Set(enriched.vocab.clusters.flatMap((c) => c.items.map((w) => w.id)));
  const core = [...new Set(blueprint.coreVocabIds)].filter((id) => validIds.has(id)).slice(0, 10);

  const program: LectureProgram = {
    version: 2,
    design: validDesign
      ? {
          goalZh: blueprint.goalZh,
          openingJa: blueprint.openingJa,
          openingZh: blueprint.openingZh,
          closeJa: blueprint.closeJa,
          closeZh: blueprint.closeZh,
          core,
        }
      : undefined,
    review: {
      approved: approvedGrammarMcq,
      rewritten: repairedGrammarMcq,
      omitted: omittedGrammarMcq,
      pairs: discourse.grammarGuides.reduce((n, g) => n + g.minimalPairs.length, 0),
    },
    harness: summarizeScorecard(scorecard),
    topology,
    tasks,
    retries,
    retryPools,
    groups: [...groupStats.entries()].map(([label, stat]) => ({ label, ...stat })),
  };

  const passChecks = topology.listeningPasses
    .map((p) => tasks[p.drillId])
    .filter((d): d is LectureDrill => Boolean(d));
  const listeningChecks = passChecks.length
    ? passChecks
    : enriched.dialogue.listeningChecks.map((chk) => tasks[chk.id] ?? chk);

  return {
    ...enriched,
    program,
    dialogue: {
      ...enriched.dialogue,
      listeningChecks,
    },
  };
}

function clamp(text: string, max: number, fallback = ' '): string {
  const clean = (text || '').trim();
  if (!clean) return fallback.trim() || '—';
  return clean.slice(0, max);
}

function toTutorExercise(drill: LectureDrill): Exercise {
  const choices =
    drill.choices &&
    drill.choices.length >= 2 &&
    drill.choices.length <= 5 &&
    new Set(drill.choices).size === drill.choices.length &&
    drill.choices.includes(drill.accept[0])
      ? drill.choices.map((c) => clamp(c, 260, '—'))
      : undefined;
  const accept = choices
    ? [clamp(drill.accept[0], 260, '—')]
    : [...new Set(drill.accept.map((a) => clamp(a, 260, '—')).filter(Boolean))].slice(0, 8);
  const promptJa =
    drill.prompt.ja.trim() ||
    drill.partner?.ja?.trim() ||
    drill.wordClue?.ja?.trim() ||
    (drill.listening ? '聞いて答えてください。' : '答えてください。');
  return {
    testsReading: drill.testsReading,
    japaneseChoices: drill.japaneseChoices,
    ...(drill.drillStage ? { drillStage: drill.drillStage } : {}),
    ...(drill.fullSentenceChoice ? { fullSentenceChoice: true } : {}),
    ...(drill.contrastGroupId ? { contrastGroupId: drill.contrastGroupId } : {}),
    ...(drill.contrastDirection ? { contrastDirection: drill.contrastDirection } : {}),
    ...(drill.decisiveClueZh ? { decisiveClueZh: drill.decisiveClueZh } : {}),
    ...(drill.shortBlank ? { shortBlank: drill.shortBlank } : {}),
    ...(drill.requiresReadAloud ? { requiresReadAloud: true } : {}),
    ...(drill.crossLessonRetest ? { crossLessonRetest: true } : {}),
    prompt: {
      ja: clamp(promptJa, 260, '答えてください。'),
      zh: clamp(drill.prompt.zh, 600, '请作答。'),
    },
    ...(choices ? { choices } : {}),
    ...(choices && drill.choiceNotes?.length
      ? {
          choiceNotes: drill.choiceNotes.slice(0, 5).map((n) => ({
            choice: clamp(n.choice, 260, '—'),
            zh: clamp(n.zh, 260, '—'),
            ja: clamp(n.ja, 260, '—'),
          })),
        }
      : {}),
    accept: accept.length ? accept : ['—'],
    explanation: clamp(drill.explanation, 600, '对照本课例句核对表达。'),
    ...(drill.itemId ? { itemId: clamp(drill.itemId, 80, 'item') } : {}),
  };
}

/**
 * Compiles the canonical verified JapaneseLessonArtifact into the 7-phase `Lesson` schema
 * consumed by `/japanese` (1-on-1 interactive private tutor), eliminating local template fallback.
 */
export function compileArtifactToTutorLesson(
  artifact: JapaneseLessonArtifact,
  unit: WorkspaceUnitFile,
  baseLesson: Lesson,
  dueReviews: DueReviewHint[] = [],
): Lesson {
  const { blueprint, discourse, partition, activities } = artifact;
  const collMap = new Map(discourse.vocabCollocations.map((c) => [c.id, c]));

  const coreOrder = new Map(blueprint.coreVocabIds.map((id, i) => [id, i]));
  const orderedCore = [...partition.coreVocab].sort(
    (a, b) => (coreOrder.get(a.id) ?? 99) - (coreOrder.get(b.id) ?? 99),
  );
  const vocabExamples: Example[] = [
    ...orderedCore.map((v) => {
      const coll = collMap.get(v.id);
      return {
        ja: clamp(v.word, 260, v.reading),
        kana: clamp(v.reading || v.word, 360, v.word),
        zh: clamp(`${v.meaningZh}${coll ? ` · 搭配：${coll.ja}（${coll.zh}）` : ''}`, 600, v.word),
        speaker: '核心词',
        itemId: clamp(v.id, 80, v.word),
        cue: clamp(coll ? `${coll.ja}（${coll.zh}）` : v.collocationJa, 400, v.word),
      };
    }),
    ...partition.ambientVocab.map((v) => ({
      ja: clamp(v.word, 260, v.reading),
      kana: clamp(v.reading || v.word, 360, v.word),
      zh: clamp(v.meaningZh, 600, v.word),
      speaker: '辨认词',
      itemId: clamp(v.id, 80, v.word),
      cue: '辨认词。先听读音，再说出中文意思即可。',
    })),
  ].slice(0, 20);

  const grammarExamples: Example[] = [];
  for (const g of partition.grammarTargets) {
    const gg = discourse.grammarGuides.find((x) => x.id === g.id);
    if (gg?.minimalPairs.length) {
      for (const pair of gg.minimalPairs) {
        grammarExamples.push({
          ja: clamp(pair.left.ja, 260, g.exampleJa),
          kana: clamp(pair.left.ja, 360, g.exampleJa),
          zh: clamp(pair.left.zh, 600, g.meaningZh),
          speaker: g.title.slice(0, 40),
          itemId: clamp(g.id, 80, g.id),
          cue: clamp(`对比：${pair.right.ja}（${pair.differenceZh}）`, 400, g.structure),
        });
        grammarExamples.push({
          ja: clamp(pair.right.ja, 260, g.exampleJa),
          kana: clamp(pair.right.ja, 360, g.exampleJa),
          zh: clamp(pair.right.zh, 600, g.meaningZh),
          speaker: g.title.slice(0, 40),
          itemId: clamp(g.id, 80, g.id),
          cue: clamp(pair.differenceZh, 400, g.structure),
        });
      }
    }
    for (const ex of gg?.examples ?? [{ ja: g.exampleJa, zh: g.exampleZh }]) {
      grammarExamples.push({
        ja: clamp(ex.ja, 260, g.exampleJa),
        kana: clamp(ex.ja, 360, g.exampleJa),
        zh: clamp(ex.zh, 600, g.meaningZh),
        speaker: g.title.slice(0, 40),
        itemId: clamp(g.id, 80, g.id),
        cue: clamp(`${g.structure}。${gg?.teacherTipZh || g.usageNoteZh || g.pitfallZh}`, 400, g.structure),
      });
    }
  }
  const dedupGrammarExamples = grammarExamples
    .filter((ex, idx) => grammarExamples.findIndex((o) => o.ja === ex.ja) === idx)
    .slice(0, 20);

  const stageOrder: Record<string, number> = {
    full_choice: 0,
    mixed_choice: 1,
    vocab_recall: 2,
    progressive_fill: 3,
    error_repair: 4,
    independent_output: 5,
  };
  const drillActivities = activities
    .filter(
      (a) =>
        !a.isBackup &&
        !a.drill.open &&
        (a.phase === 'grammar' || a.phase === 'drill' || a.phase === 'vocab'),
    )
    .sort((a, b) => {
      const bonusDiff = Number(Boolean(a.drill.bonus)) - Number(Boolean(b.drill.bonus));
      if (bonusDiff !== 0) return bonusDiff;
      return (stageOrder[a.drill.drillStage ?? ''] ?? 2) - (stageOrder[b.drill.drillStage ?? ''] ?? 2);
    });
  const drillExercises = drillActivities.map((a) => toTutorExercise(a.drill)).slice(0, 64);
  const backupExercises = activities
    .filter((a) => a.isBackup && a.drill.itemKind === 'grammar')
    .map((a) => toTutorExercise(a.drill))
    .slice(0, 32);

  const writtenExamples: Example[] = discourse.writtenNote
    ? (discourse.writtenNote.paragraphs?.length
        ? discourse.writtenNote.paragraphs
        : [{ ja: discourse.writtenNote.ja, zh: discourse.writtenNote.zh }]
      )
        .slice(0, 2)
        .map((p) => ({
          ja: clamp(p.ja, 260, discourse.writtenNote!.ja),
          kana: clamp(p.ja, 360, discourse.writtenNote!.ja),
          zh: clamp(p.zh, 600, discourse.writtenNote!.zh),
          speaker: clamp(discourse.writtenNote!.labelZh, 40, '书面材料'),
          cue: clamp(
            p.focusNoteZh || discourse.writtenNote!.registerTipZh || '对照口语对话比较语体差异。',
            400,
            '注意书面语体特征。',
          ),
        }))
    : [];
  const listenExamples: Example[] = [
    ...writtenExamples,
    ...discourse.lines.slice(0, Math.max(2, 8 - writtenExamples.length)).map((l) => ({
      ja: clamp(l.ja, 260, '聞いてください。'),
      kana: clamp(l.kana || l.ja, 360, l.ja),
      zh: clamp(l.zh, 600, '对话示范'),
      speaker: clamp(l.speaker, 40, l.role),
      ...(l.itemId ? { itemId: clamp(l.itemId, 80, 'line') } : {}),
      cue: clamp(l.grammarNote, 400, '注意听清语气与关键信息。'),
    })),
  ].slice(0, 8);

  const roleActivities = activities
    .filter((a) => !a.isBackup && a.phase === 'roleplay')
    .slice(0, 12);
  const roleExamples: Example[] = roleActivities.length
    ? roleActivities
        .filter((_, idx) => idx % 2 === 0 || roleActivities.length <= 6)
        .slice(0, 6)
        .map((a, idx) => ({
          ja: clamp(a.drill.partner?.ja || a.drill.accept[0], 260, 'どうですか。'),
          kana: clamp(a.drill.partner?.ja || a.drill.accept[0], 360, 'どうですか。'),
          zh: clamp(a.drill.prompt.zh, 600, `第 ${idx + 1} 轮情景回应`),
          speaker: `第 ${idx + 1} 轮`,
          itemId: clamp(a.itemId, 80, 'role'),
          cue: clamp(`参考：${a.drill.accept[0]}`, 400, '自然回应。'),
        }))
    : baseLesson.sections[5].examples;
  const firstRole = roleActivities[0]?.drill;

  const exitActivities = activities.filter((a) => !a.isBackup && a.phase === 'exit');
  const exitExercises = exitActivities.map((a) => toTutorExercise(a.drill)).slice(0, 12);

  const preserveGuideGoals = Boolean(unit.lesson_guide);
  const goalOf = (idx: number, fallback: string) =>
    preserveGuideGoals ? baseLesson.sections[idx].goal : clamp(fallback, 260, fallback);

  const isBeginner = isBeginnerGrammarLevel(unit.level);
  const phaseMins = isBeginner ? BEGINNER_MINUTES : MINUTES;
  const compiled: Lesson = {
    ...baseLesson,
    level: unit.level,
    unitId: unit.unit_id,
    part: artifact.part,
    partCount: artifact.partCount,
    durationMinutes: isBeginner ? 90 : 60,
    passThreshold: baseLesson.passThreshold,
    dueReviews,
    goals: [
      clamp(blueprint.goalZh, 220, baseLesson.goals[0]),
      clamp(`课型：${ARCHETYPE_META[artifact.archetype].labelZh} · 场景：${blueprint.storyWorld.settingZh}`, 220, '掌握本课核心表达。'),
      clamp(`迁移检验：${blueprint.storyWorld.transferSettingZh}`, 220, '在新场景独立输出。'),
    ],
    guardrails: [
      ...(baseLesson.guardrails ?? []),
      ...blueprint.outOfScopeZh.slice(0, 3).map((s) => clamp(s, 260, s)),
    ].slice(0, 6),
    sections: [
      {
        ...baseLesson.sections[0],
        durationMinutes: phaseMins[0],
        goal: goalOf(0, `情境导入：${blueprint.storyWorld.settingZh}`),
        teacher: {
          ja: clamp(blueprint.openingJa, 260, baseLesson.sections[0].teacher.ja),
          zh: clamp(blueprint.openingZh, 600, baseLesson.sections[0].teacher.zh),
        },
        question: {
          ja: clamp(blueprint.openingJa, 260, baseLesson.sections[0].question.ja),
          zh: clamp(blueprint.openingZh, 600, baseLesson.sections[0].question.zh),
        },
      },
      {
        ...baseLesson.sections[1],
        durationMinutes: phaseMins[1],
        goal: goalOf(1, `精讲 ${orderedCore.length} 个核心词并结合故事搭配造句，其余作辨认词。`),
        examples: vocabExamples.length ? vocabExamples : baseLesson.sections[1].examples,
      },
      {
        ...baseLesson.sections[2],
        durationMinutes: phaseMins[2],
        goal: goalOf(2, discourse.grammarGuides.map((g) => g.teacherTipZh).join(' ') || baseLesson.sections[2].goal || ''),
        teacher: {
          ja: clamp(
            discourse.grammarGuides[0]?.teacherTipJa || baseLesson.sections[2].teacher.ja,
            260,
            baseLesson.sections[2].teacher.ja,
          ),
          zh: clamp(
            discourse.grammarGuides.map((g) => g.teacherTipZh).join(' ') || baseLesson.sections[2].teacher.zh,
            600,
            baseLesson.sections[2].teacher.zh,
          ),
        },
        examples: dedupGrammarExamples.length
          ? dedupGrammarExamples
          : baseLesson.sections[2].examples,
      },
      {
        ...baseLesson.sections[3],
        durationMinutes: phaseMins[3],
        goal: goalOf(3, '完成审校通过的整句选择、混合辨析与渐进填空，错题隔题再问。'),
        exercises: drillExercises.length ? drillExercises : baseLesson.sections[3].exercises,
        ...(backupExercises.length ? { backupExercises } : {}),
        question: drillExercises[0]?.prompt ?? baseLesson.sections[3].question,
      },
      {
        ...baseLesson.sections[4],
        durationMinutes: phaseMins[4],
        goal: goalOf(4, `听读「${discourse.title}」并留意转折细节（第 ${discourse.complicationTurnIndex} 句附近）。`),
        examples: listenExamples.length >= 2 ? listenExamples : baseLesson.sections[4].examples,
      },
      {
        ...baseLesson.sections[5],
        durationMinutes: phaseMins[5],
        goal: goalOf(5, `在「${blueprint.storyWorld.settingZh}」完成 6 轮带突发条件对话。`),
        teacher: firstRole?.partner
          ? {
              ja: clamp(firstRole.partner.ja, 260, baseLesson.sections[5].teacher.ja),
              zh: clamp(firstRole.partner.zh, 600, baseLesson.sections[5].teacher.zh),
            }
          : baseLesson.sections[5].teacher,
        question: firstRole?.partner
          ? {
              ja: clamp(firstRole.partner.ja, 260, baseLesson.sections[5].question.ja),
              zh: clamp(firstRole.prompt.zh, 600, baseLesson.sections[5].question.zh),
            }
          : baseLesson.sections[5].question,
        examples: roleExamples,
      },
      {
        ...baseLesson.sections[6],
        durationMinutes: phaseMins[6],
        goal: goalOf(6, `独立完成无提示测验与「${blueprint.storyWorld.transferSettingZh}」迁移输出。`),
        teacher: {
          ja: clamp(blueprint.closeJa, 260, baseLesson.sections[6].teacher.ja),
          zh: clamp(blueprint.closeZh, 600, baseLesson.sections[6].teacher.zh),
        },
        exercises: exitExercises.length ? exitExercises : baseLesson.sections[6].exercises,
        question: exitExercises[0]?.prompt ?? baseLesson.sections[6].question,
      },
    ],
  };

  return lessonSchema.parse(compiled);
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function renderHarnessReportHtml(
  reports: {
    unitId: string;
    part: number;
    level: string;
    title: string;
    source: 'harness' | 'legacy_cache';
    scorecard: HarnessScorecard;
  }[],
  partitionSummary?: {
    totalUnits: number;
    totalParts: number;
    totalZeroVerbPartsInMultiVerbUnits: number;
    levels: PartitionAuditLevelSummary[];
  },
): string {
  const avgScore = reports.length
    ? Math.round(reports.reduce((n, r) => n + r.scorecard.overallScore, 0) / reports.length)
    : 0;
  const avgI1 = reports.length
    ? Math.round(
        (reports.reduce((n, r) => n + r.scorecard.i1LexicalComplianceRate, 0) / reports.length) *
          100,
      )
    : 0;
  const avgActive = reports.length
    ? Math.round(
        (reports.reduce((n, r) => n + r.scorecard.pacing.activeStudentRatio, 0) / reports.length) *
          100,
      )
    : 0;
  const totalOutOfLevel = reports.reduce((n, r) => n + r.scorecard.outOfLevelTokens.length, 0);

  const pct = (v: number) => `${Math.round(v * 100)}%`;

  const partitionHtml = partitionSummary
    ? `<section>
      <h2>全课库词性均衡分课体检（${partitionSummary.totalUnits} 单元 / ${partitionSummary.totalParts} 讲）</h2>
      <p>在包含至少 N 个动词的单元中，出现“0 动词课次”的问题讲次：<strong>${partitionSummary.totalZeroVerbPartsInMultiVerbUnits}</strong> 讲。</p>
      <table><thead><tr><th>级别</th><th>课型拓扑</th><th>单元 / 讲次</th><th>平均动词/讲</th><th>平均词数/讲</th><th>1语法薄讲</th><th>双语体讲</th><th>0动词失衡讲</th></tr></thead><tbody>
      ${partitionSummary.levels
        .map(
          (l) => `<tr><td><strong>${esc(l.level)}</strong></td><td>${esc(ARCHETYPE_META[l.archetype].labelZh)}</td><td>${l.units} / ${l.parts}</td><td>${l.avgVerbsPerPart}</td><td>${l.avgVocabPerPart}</td><td>${l.singleGrammarParts ?? 0}</td><td>${l.dualRegisterParts ?? 0}</td><td>${l.zeroVerbPartsInMultiVerbUnits}</td></tr>`,
        )
        .join('')}
      </tbody></table>
    </section>`
    : '';

  const rowsHtml = reports
    .map((r) => {
      const s = r.scorecard;
      const ool = s.outOfLevelTokens
        .slice(0, 8)
        .map((t) => `<span class="chip warn">${esc(t.token)} (${esc(t.detectedLevel)})</span>`)
        .join(' ');
      return `<article class="card">
        <div class="head">
          <div>
            <span class="badge">${esc(r.unitId)} · 第 ${r.part} 讲</span>
            <span class="badge soft">${esc(s.archetypeLabelZh)}</span>
            <span class="badge soft">${r.source === 'harness' ? 'Harness IR' : '旧版缓存'}</span>
            <h3>${esc(r.title)}</h3>
          </div>
          <div class="score">${s.overallScore}<span>/100</span></div>
        </div>
        <p class="story">${esc(s.storyWorldSummaryZh)}</p>
        <div class="grid">
          <div><label>全部素材 / 必做覆盖</label><strong>${s.allMaterialGrammarCovered ?? s.coreGrammarCovered}/${s.coreGrammarTotal} · ${s.mandatoryGrammarCovered ?? s.coreGrammarCovered}/${s.coreGrammarTotal}</strong><small>词 ${s.coreVocabCovered}/${s.coreVocabTotal}${s.questionCounts ? ` · 主练 ${s.questionCounts.mandatoryMainGrammar}/${s.questionCounts.plannedMainGrammar} · 备用 ${s.questionCounts.backupGrammar}` : ''}</small></div>
          <div><label>i+1 词表合规</label><strong>${pct(s.i1LexicalComplianceRate)}</strong><small>超纲词 ${s.outOfLevelTokens.length} 个</small></div>
          <div><label>盲测审题通过</label><strong>${pct(s.mcqFinalPassRate)}</strong><small>首轮 ${pct(s.mcqFirstPassRate)} · 对比例 ${s.minimalPairCount} 组</small></div>
          <div><label>跨轮听辨质量</label><strong>${pct(s.multiTurnListeningRatio)}</strong><small>跨阶段词块复现 ${pct(s.crossPhaseBindingRate ?? 0)} · 隔离 ${s.provenance.quarantinedFallback}</small></div>
          <div><label>核心必做 / 拓展池</label><strong>${s.pacing.totalEstimatedMinutes} 分</strong><small>拓展池 +${s.pacing.extensionBufferMinutes ?? 0}m · 主动 ${pct(s.pacing.activeStudentRatio)} · ${s.pacing.withinBudget ? '达标' : '待调'}</small></div>
        </div>
        ${s.grammarTargetAudits?.length ? `<table style="margin:10px 0;font-size:13px"><thead><tr><th>语法目标</th><th>角色</th><th>整句选择</th><th>朗读</th><th>混合辨析</th><th>渐进填空</th><th>独立输出</th><th>双向</th><th>状态</th></tr></thead><tbody>${s.grammarTargetAudits.map((g) => `<tr><td>${esc(g.title)}</td><td>${esc(g.role)}</td><td>${g.mandatoryFullSentenceChoiceCount}/${g.fullSentenceChoiceCount}</td><td>${g.readAloudCount}</td><td>${g.mandatoryMixedDiscriminationCount}/${g.mixedDiscriminationCount}</td><td>${g.progressiveFillCount}</td><td>${g.independentOutputCount}</td><td>${g.bidirectionalCovered ? '是' : '否'}</td><td>${g.choiceFallbackGap ? '选择题缺口' : g.mandatoryCovered ? '达标' : esc(g.missingMandatorySteps.join('、'))}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="bar"><i class="tts" style="width:${Math.round((1 - s.pacing.activeStudentRatio) * 100)}%"></i><i class="act" style="width:${Math.round(s.pacing.activeStudentRatio * 100)}%"></i></div>
        ${ool ? `<div class="issues"><strong>超纲词样本：</strong>${ool}</div>` : ''}
        ${s.choiceFallbackGaps?.length ? `<div class="issues"><strong>选择题回退缺口：</strong>${s.choiceFallbackGaps.map(esc).join('；')}</div>` : ''}
        ${s.missingMandatoryEncounters?.length ? `<div class="issues"><strong>必做接触链缺口：</strong>${s.missingMandatoryEncounters.slice(0, 6).map(esc).join('；')}</div>` : ''}
        ${s.deferredGrammarTitles?.length ? `<div class="issues"><strong>待续强化语法：</strong>${s.deferredGrammarTitles.map(esc).join('、')}</div>` : ''}
        ${s.missingEncounters.length ? `<div class="issues"><strong>素材覆盖提示：</strong>${s.missingEncounters.slice(0, 6).map(esc).join('；')}</div>` : ''}
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>日语 AI 课程生成 Harness 结构诊断报告</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f8f6;color:#172a2e;font:15px/1.65 "Microsoft YaHei UI","Microsoft YaHei",sans-serif}
main{width:min(94%,1080px);margin:auto;padding:36px 20px 64px}
header{border-top:5px solid #14574e;padding:20px 0 24px;border-bottom:1px solid #cdd7d4}
h1{margin:6px 0 10px;font-size:30px;letter-spacing:-.02em}
h2{margin:28px 0 12px;font-size:20px}h3{margin:8px 0 4px;font-size:17px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:20px 0}
.kpis div{background:#fff;border:1px solid #d7dfdd;border-radius:8px;padding:14px}
.kpis b{display:block;font:600 28px/1.3 Consolas,sans-serif;color:#14574e}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #d7dfdd;font-size:14px}
th,td{padding:9px 12px;border-bottom:1px solid #e5ebe9;text-align:left}th{background:#edf2f0;color:#274744}
.card{background:#fff;border:1px solid #d7dfdd;border-radius:10px;padding:18px 20px;margin:16px 0}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.badge{display:inline-block;background:#14574e;color:#fff;font-size:12px;padding:2px 8px;border-radius:4px;margin-right:6px}
.badge.soft{background:#e7efec;color:#1c4b45}
.score{font:700 32px/1 Consolas,sans-serif;color:#14574e;white-space:nowrap}.score span{font-size:14px;color:#5a7174}
.story{color:#41565a;margin:8px 0 12px;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin:10px 0}
.grid div{background:#f4f7f5;border-radius:6px;padding:9px 10px}
.grid label{display:block;font-size:12px;color:#50686c}.grid strong{display:block;font-size:18px;color:#134e47}.grid small{font-size:11px;color:#5f7477}
.bar{display:flex;height:10px;border-radius:99px;overflow:hidden;background:#e4e9e7;margin:10px 0}.bar .tts{background:#2d6d63}.bar .act{background:#c57335}
.issues{margin-top:8px;font-size:13px;color:#783d16;background:#fbf2ea;border-left:3px solid #c57335;padding:7px 10px;border-radius:3px}
.chip{display:inline-block;padding:1px 6px;border-radius:3px;font-size:12px;margin:2px 4px 2px 0}.chip.warn{background:#f3d8c2;color:#6c320d}
@media(max-width:760px){.kpis,.grid{grid-template-columns:1fr 1fr}}
</style></head><body><main>
<header>
  <div>AI TEACHER JP-ZH · COURSE GENERATION HARNESS</div>
  <h1>日语课程结构与质量诊断评分卡</h1>
  <p>评估时间：${esc(new Date().toISOString().slice(0, 19).replace('T', ' '))} · 样本数：${reports.length} 讲（条形图：青色=讲授音频，橙色=学生主动跟读与作答）。</p>
  <div class="kpis">
    <div><span>样本均分</span><b>${avgScore}</b></div>
    <div><span>i+1 词表合规均值</span><b>${avgI1}%</b></div>
    <div><span>学生主动时长占比</span><b>${avgActive}%</b></div>
    <div><span>检出超纲词项</span><b>${totalOutOfLevel}</b></div>
  </div>
</header>
${partitionHtml}
<section>
  <h2>单讲结构与质量明细</h2>
  ${rowsHtml || '<p>暂无已生成的课程样本。</p>'}
</section>
</main></body></html>`;
}
