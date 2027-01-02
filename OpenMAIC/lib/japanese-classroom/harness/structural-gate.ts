import {
  buildLectureSlides,
  type LectureCourse,
  type LectureDrill,
  type LectureSlide,
} from '../lecture-course';
import { isBeginnerGrammarLevel } from '../lesson';
import { question, repeatSeconds, secondsForAnswer } from '../lecture-practice';
import { auditLexicalCompliance, generateInflectedSurfaceForms } from './lexicon-gate';
import { selectCourseArchetype } from './partitioner';
import {
  ARCHETYPE_META,
  type AnchorDiscourse,
  type GrammarTargetAudit,
  type HarnessActivity,
  type HarnessScorecard,
  type JapaneseLessonArtifact,
  type UnitPartitionPlan,
} from './schema';

const norm = (v: string) =>
  v
    .normalize('NFKC')
    .replace(/[\s「」『』。、！？!?.,（）()]/gu, '')
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));

const THROWAWAY_OPTION_RE =
  /^(以上都不对|以上皆非|全部无关|都不是|无关|语法错误|不符合题意|选项\s*[ABCD]|第\s*[1-4一二三四]\s*项|すべて違う|全部間違い|該当なし)[。！]*$/u;

export interface McqHeuristicResult {
  ok: boolean;
  reasons: string[];
}

export function auditJapaneseMcqHeuristics(params: {
  stemJa: string;
  promptZh: string;
  key: string;
  wrong: string[];
  isJapaneseChoices: boolean;
  reading?: string;
  dialogueLines?: { speaker: string; ja: string; zh: string }[];
  evidenceLines?: number[];
}): McqHeuristicResult {
  const reasons: string[] = [];
  const { promptZh, key, wrong, isJapaneseChoices, reading, dialogueLines, evidenceLines } = params;

  if (!key.trim()) {
    return { ok: false, reasons: ['缺少正确答案 key。'] };
  }
  if (wrong.length < 2) {
    return { ok: false, reasons: ['至少需要 2 个有效干扰项。'] };
  }

  const all = [key, ...wrong];
  const uniqueNorm = new Set(all.map(norm));
  if (uniqueNorm.size !== all.length) {
    reasons.push('存在重复或仅差标点/平片假名的选项。');
  }

  if (all.some((opt) => THROWAWAY_OPTION_RE.test(opt.trim()))) {
    reasons.push('存在无意义凑数干扰项（如“以上都不对/语法错误/第X项”）。');
  }

  // Prompt leak check
  const normPrompt = norm(promptZh);
  const normKey = norm(key);
  if (
    normKey.length >= 2 &&
    ((isJapaneseChoices && /[ぁ-ゖァ-ヶ]/u.test(key) && normPrompt.includes(normKey)) ||
      (!isJapaneseChoices && normPrompt.includes(normKey)))
  ) {
    reasons.push('题干中文说明直接泄露了答案。');
  }
  if (isJapaneseChoices && reading && norm(reading).length >= 2 && normPrompt.includes(norm(reading))) {
    reasons.push('题干中文说明泄露了目标假名读音。');
  }

  // Length giveaway check (avoid glaringly longest correct option)
  const sortedDistLens = wrong.map((w) => norm(w).length).sort((a, b) => a - b);
  const medianDist = sortedDistLens[Math.floor(sortedDistLens.length / 2)] || 1;
  if (normKey.length >= medianDist * 2.3 && normKey.length - medianDist >= 8) {
    reasons.push('正确选项长度明显高于干扰项（长度泄题）。');
  }

  // Multi-turn listening ambiguity guard (prevents the 244/520 same-speaker true-statement bug)
  if (dialogueLines && evidenceLines) {
    if (
      !evidenceLines.length ||
      evidenceLines.some((n) => !Number.isInteger(n) || n < 1 || n > dialogueLines.length)
    ) {
      reasons.push('evidenceLines 包含越界或无效的对话行号。');
    } else {
      const evidenceSet = new Set(evidenceLines.map((n) => n - 1));
      const targetSpeakers = new Set(
        evidenceLines.map((n) => dialogueLines[n - 1]?.speaker).filter(Boolean),
      );
      const leakedSameSpeakerTruth = wrong.some((w) =>
        dialogueLines.some(
          (line, idx) =>
            !evidenceSet.has(idx) &&
            targetSpeakers.has(line.speaker) &&
            norm(line.zh).length >= 4 &&
            norm(line.zh) === norm(w),
        ),
      );
      if (leakedSameSpeakerTruth) {
        reasons.push('干扰项直接复制了同一说话人在其他台词中说过的真实陈述，容易导致答案不唯一。');
      }
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function estimateSegmentSeconds(text: string, lang: 'ja' | 'zh', speed: number): number {
  const clean = text.replace(/[\s、。！？!?「」『』・（）()]/gu, '');
  if (!clean) return 0;
  const weight = Array.from(clean).reduce(
    (sum, ch) => sum + (lang === 'ja' && /[\p{Script=Han}]/u.test(ch) ? 1.7 : 1),
    0,
  );
  const rate = (lang === 'ja' ? 5.5 : 4.2) * Math.max(0.5, speed);
  return weight / rate;
}

export function auditBidirectionalChoiceGroup(
  drills: LectureDrill[],
  targetId: string,
): boolean {
  const choices = drills.filter(
    (d) =>
      d.itemId === targetId &&
      Boolean(d.choices?.length) &&
      !d.listening &&
      !d.open &&
      d.category !== 'scramble',
  );
  if (choices.length < 2) return false;
  const hasTarget = choices.some((d) => d.contrastDirection === 'target');
  const hasCounterpart = choices.some((d) => d.contrastDirection === 'counterpart');
  if (hasTarget && hasCounterpart) {
    const targetKeys = new Set(
      choices.filter((d) => d.contrastDirection === 'target').map((d) => norm(d.accept[0] ?? '')),
    );
    const counterpartKeys = new Set(
      choices
        .filter((d) => d.contrastDirection === 'counterpart')
        .map((d) => norm(d.accept[0] ?? '')),
    );
    return [...counterpartKeys].some((k) => k && !targetKeys.has(k));
  }
  const uniqueCorrectSentences = new Set(
    choices.filter((d) => d.fullSentenceChoice).map((d) => norm(d.accept[0] ?? '')),
  );
  if (uniqueCorrectSentences.size >= 2) {
    return choices.some((a) =>
      choices.some(
        (b) =>
          a !== b &&
          norm(a.accept[0] ?? '') !== norm(b.accept[0] ?? '') &&
          Boolean(a.choices?.some((c) => norm(c) === norm(b.accept[0] ?? ''))) &&
          Boolean(b.choices?.some((c) => norm(c) === norm(a.accept[0] ?? ''))),
      ),
    );
  }
  return false;
}

export function simulateLessonPacing(slides: LectureSlide[], speed = 1.0, level?: string) {
  let teacherTtsSeconds = 0;
  let studentActiveSeconds = 0;
  let extensionSeconds = 0;

  for (const slide of slides) {
    const q = question(slide);
    const isBonus = Boolean(q?.bonus);
    let slideTts = 1.5;
    let slideActive = 0;
    for (const cue of slide.cues) {
      const lines = cue.bilingual?.length ? cue.bilingual : cue.jaOnlyLines ?? [];
      for (const line of lines) {
        slideTts += estimateSegmentSeconds(line.text, line.lang, speed);
        slideTts += (line.pauseAfterMs ?? 240) / 1000;
      }
      if (cue.pauseKind === 'repeat') {
        const rep = cue.repeatTargetJa || cue.jaOnlyText || '';
        slideActive += repeatSeconds(rep, speed);
      }
    }
    if (q) {
      const ansSec = secondsForAnswer(q);
      // Include modest 15% self-correction / hint buffer on personal drills
      slideActive += ansSec * 1.15;
    }
    if (isBonus) {
      extensionSeconds += slideTts + slideActive;
    } else {
      teacherTtsSeconds += slideTts;
      studentActiveSeconds += slideActive;
    }
  }

  const totalSec = Math.max(1, teacherTtsSeconds + studentActiveSeconds);
  const totalEstimatedMinutes = Number((totalSec / 60).toFixed(1));
  const activeStudentRatio = Number((studentActiveSeconds / totalSec).toFixed(3));
  const isBeginner = isBeginnerGrammarLevel(level);
  const minBudget = isBeginner ? 65 : 40;
  const maxBudget = isBeginner ? 95 : 60;
  return {
    teacherTtsMinutes: Number((teacherTtsSeconds / 60).toFixed(1)),
    studentActiveMinutes: Number((studentActiveSeconds / 60).toFixed(1)),
    totalEstimatedMinutes,
    extensionBufferMinutes: Number((extensionSeconds / 60).toFixed(1)),
    activeStudentRatio,
    withinBudget:
      totalEstimatedMinutes >= minBudget &&
      totalEstimatedMinutes <= maxBudget &&
      activeStudentRatio >= 0.45,
  };
}

export function evaluateCrossPhaseBinding(
  partition: UnitPartitionPlan,
  activities: HarnessActivity[],
): number {
  if (!partition.coreVocab.length) return 1;
  const nonVocabText = activities
    .filter(
      (a) =>
        !a.isBackup &&
        (a.phase === 'grammar' ||
          a.phase === 'drill' ||
          a.phase === 'listen' ||
          a.phase === 'roleplay' ||
          a.phase === 'exit'),
    )
    .map((a) =>
      [
        a.drill.prompt.ja,
        a.drill.accept[0] || '',
        a.drill.partner?.ja || '',
        a.drill.explanation || '',
      ].join(' '),
    )
    .join('\n');

  let matched = 0;
  for (const v of partition.coreVocab) {
    const forms = generateInflectedSurfaceForms(v.word, v.reading);
    const hit =
      (v.word && nonVocabText.includes(v.word)) ||
      [...forms].some((f) => f.length >= 2 && nonVocabText.includes(f));
    if (hit) matched++;
  }
  return Number((matched / partition.coreVocab.length).toFixed(3));
}

function isChoiceActivityKind(kind: HarnessActivity['kind']): boolean {
  return (
    kind === 'grammar_mcq' ||
    kind === 'full_sentence_choice' ||
    kind === 'mixed_sentence_choice' ||
    kind === 'error_repair' ||
    kind === 'exit_mcq'
  );
}

function isProductionFallback(act: HarnessActivity): boolean {
  return (
    isChoiceActivityKind(act.kind) &&
    (act.provenance === 'quarantined_fallback' ||
      (Boolean(act.drill.open) && !act.drill.choices?.length))
  );
}

export function evaluateEncounterCoverage(
  partition: UnitPartitionPlan,
  discourse: AnchorDiscourse,
  activities: HarnessActivity[],
) {
  const discourseText = discourse.lines.map((l) => l.ja).join(' ');
  const active = activities.filter((a) => !a.isBackup);
  const mandatory = active.filter((a) => !a.drill.bonus);
  const missingEncounters: string[] = [];
  const missingMandatoryEncounters: string[] = [];
  const choiceFallbackGaps: string[] = [];
  const grammarTargetAudits: GrammarTargetAudit[] = [];

  const primarySet = new Set(partition.focusAllocation?.primaryGrammarIds ?? []);
  const recognitionSet = new Set(partition.focusAllocation?.recognitionGrammarIds ?? []);
  const deferredSet = new Set(partition.focusAllocation?.deferredGrammarIds ?? []);
  const deferredGrammarTitles: string[] = [];

  let allMaterialGrammarCovered = 0;
  let mandatoryGrammarCovered = 0;

  for (const g of partition.grammarTargets) {
    const role: GrammarTargetAudit['role'] = deferredSet.has(g.id)
      ? 'deferred'
      : recognitionSet.has(g.id)
        ? 'recognition'
        : primarySet.size === 0 || primarySet.has(g.id)
          ? 'primary'
          : 'recognition';
    if (role === 'deferred') deferredGrammarTitles.push(g.title);

    const mineAll = active.filter((a) => a.itemId === g.id);
    const mineMandatory = mandatory.filter((a) => a.itemId === g.id);
    const hasInput =
      discourse.grammarGuides.some((gg) => gg.id === g.id && gg.examples.length > 0) ||
      discourse.lines.some((l) => l.itemId === g.id);

    const hasControlledAll = mineAll.some((a) => a.phase === 'grammar');
    const hasInterleavedAll = mineAll.some((a) => a.phase === 'drill');
    const hasTransferAll = mineAll.some((a) => a.phase === 'exit' || a.phase === 'roleplay');

    const missingAll: string[] = [];
    if (!hasInput) missingAll.push('输入/例句');
    if (!hasControlledAll) missingAll.push('受控操练');
    if (!hasInterleavedAll) missingAll.push('交错/纠错');
    if (!hasTransferAll) missingAll.push('独立迁移');
    if (!missingAll.length) allMaterialGrammarCovered++;
    else missingEncounters.push(`语法「${g.title}」缺：${missingAll.join('、')}`);

    // Mandatory audit: exclude bonus, backup, display-only, and open production fallbacks posing as MCQs
    const hasControlledMandatory = mineMandatory.some((a) => a.phase === 'grammar');
    const hasInterleavedMandatory = mineMandatory.some(
      (a) => a.phase === 'drill' && !isProductionFallback(a),
    );
    const hasTransferMandatory = mineMandatory.some(
      (a) => a.phase === 'exit' || a.phase === 'roleplay',
    );
    const choiceFallbackGap = mineMandatory.some((a) => isProductionFallback(a));
    if (choiceFallbackGap) {
      choiceFallbackGaps.push(`语法「${g.title}」存在选择题回退缺口（开放题不计为选择辨析）`);
    }

    const missingMandatory: string[] = [];
    if (!hasInput) missingMandatory.push('输入/例句');
    if (!hasControlledMandatory) missingMandatory.push('必做受控操练');
    if (!hasInterleavedMandatory) missingMandatory.push('必做交错辨析');
    if (!hasTransferMandatory) missingMandatory.push('必做独立迁移');
    if (!missingMandatory.length) mandatoryGrammarCovered++;
    else missingMandatoryEncounters.push(`语法「${g.title}」缺：${missingMandatory.join('、')}`);

    const allGrammarDrills = mineAll.map((a) => a.drill);
    const mandGrammarDrills = mineMandatory.map((a) => a.drill);
    const fullChoiceAll = mineAll.filter(
      (a) =>
        (a.kind === 'full_sentence_choice' || a.drill.fullSentenceChoice) &&
        a.drill.choices?.length,
    );
    const fullChoiceMand = mineMandatory.filter(
      (a) =>
        (a.kind === 'full_sentence_choice' || a.drill.fullSentenceChoice) &&
        a.drill.choices?.length,
    );
    const mixedAll = mineAll.filter(
      (a) =>
        a.phase === 'drill' &&
        (a.kind === 'mixed_sentence_choice' ||
          a.kind === 'error_repair' ||
          a.drill.drillStage === 'mixed_choice' ||
          a.drill.category === 'scramble') &&
        !isProductionFallback(a),
    );
    const mixedMand = mineMandatory.filter(
      (a) =>
        a.phase === 'drill' &&
        (a.kind === 'mixed_sentence_choice' ||
          a.kind === 'error_repair' ||
          a.drill.drillStage === 'mixed_choice' ||
          a.drill.category === 'scramble') &&
        !isProductionFallback(a),
    );
    const progressiveFillCount = mineMandatory.filter(
      (a) =>
        a.kind === 'progressive_fill' ||
        a.drill.drillStage === 'progressive_fill' ||
        (!a.drill.choices && !a.drill.open && a.drill.prompt.ja.includes('（　）')),
    ).length;
    const independentOutputCount = mineMandatory.filter(
      (a) =>
        a.kind === 'independent_output' ||
        a.drill.drillStage === 'independent_output' ||
        a.kind === 'exit_open' ||
        a.kind === 'roleplay_turn',
    ).length;
    const readAloudCount = mineMandatory.filter(
      (a) => a.drill.requiresReadAloud || (Boolean(a.drill.choices?.length) && a.drill.japaneseChoices),
    ).length;

    grammarTargetAudits.push({
      id: g.id,
      title: g.title,
      role,
      fullSentenceChoiceCount: fullChoiceAll.length,
      mandatoryFullSentenceChoiceCount: fullChoiceMand.length,
      readAloudCount,
      mixedDiscriminationCount: mixedAll.length,
      mandatoryMixedDiscriminationCount: mixedMand.length,
      progressiveFillCount,
      independentOutputCount,
      bidirectionalCovered:
        auditBidirectionalChoiceGroup(mandGrammarDrills, g.id) ||
        auditBidirectionalChoiceGroup(allGrammarDrills, g.id),
      choiceFallbackGap,
      allMaterialCovered: missingAll.length === 0,
      mandatoryCovered: missingMandatory.length === 0,
      missingMandatorySteps: missingMandatory,
    });
  }

  let vocabCovered = 0;
  for (const v of partition.coreVocab) {
    const mine = active.filter((a) => a.itemId === v.id);
    const hasInput =
      discourseText.includes(v.word) ||
      discourse.vocabCollocations.some((c) => c.id === v.id);
    const hasRecall = mine.some((a) => a.phase === 'vocab');
    const hasMixed = mine.some((a) => a.phase === 'drill');
    if (hasInput && (hasRecall || hasMixed)) vocabCovered++;
    else if (!hasRecall && !hasMixed) missingEncounters.push(`核心词「${v.word}」缺少提取/复现题`);
  }

  const totalCore = partition.grammarTargets.length + partition.coreVocab.length;
  const effectiveGrammarCovered = mandatoryGrammarCovered;
  const coveredCore = effectiveGrammarCovered + vocabCovered;
  const encounterChainCoverage =
    totalCore === 0 ? 1 : Number((coveredCore / totalCore).toFixed(3));

  const mainGrammarActs = active.filter(
    (a) => a.drill.itemKind === 'grammar' && (a.phase === 'grammar' || a.phase === 'drill'),
  );
  const questionCounts = {
    plannedMainGrammar: mainGrammarActs.length,
    mandatoryMainGrammar: mainGrammarActs.filter((a) => !a.drill.bonus).length,
    backupGrammar: activities.filter((a) => a.isBackup && a.drill.itemKind === 'grammar').length,
    exitGrammar: active.filter((a) => a.phase === 'exit' && a.drill.itemKind === 'grammar').length,
  };

  return {
    encounterChainCoverage,
    coreGrammarCovered: effectiveGrammarCovered,
    coreGrammarTotal: partition.grammarTargets.length,
    allMaterialGrammarCovered,
    mandatoryGrammarCovered,
    coreVocabCovered: vocabCovered,
    coreVocabTotal: partition.coreVocab.length,
    missingEncounters,
    missingMandatoryEncounters,
    choiceFallbackGaps,
    deferredGrammarTitles,
    questionCounts,
    grammarTargetAudits,
  };
}

export function recomputeArtifactScorecard(
  artifact: JapaneseLessonArtifact,
  curriculumRoot: string,
): HarnessScorecard {
  const encounter = evaluateEncounterCoverage(
    artifact.partition,
    artifact.discourse,
    artifact.activities,
  );
  return {
    ...artifact.scorecard,
    ...encounter,
    // Keep existing pacing/lexical/provenance numbers from artifact while refreshing truthful coverage audits
    encounterChainCoverage: encounter.encounterChainCoverage,
    coreGrammarCovered: encounter.mandatoryGrammarCovered,
    coreGrammarTotal: encounter.coreGrammarTotal,
    allMaterialGrammarCovered: encounter.allMaterialGrammarCovered,
    mandatoryGrammarCovered: encounter.mandatoryGrammarCovered,
    missingMandatoryEncounters: encounter.missingMandatoryEncounters,
    choiceFallbackGaps: encounter.choiceFallbackGaps,
    deferredGrammarTitles: encounter.deferredGrammarTitles,
    questionCounts: encounter.questionCounts,
    grammarTargetAudits: encounter.grammarTargetAudits,
    ...(curriculumRoot ? {} : {}),
  };
}

export function computeOverallScore(metrics: {
  encounterChainCoverage: number;
  i1LexicalComplianceRate: number;
  mcqFinalPassRate: number;
  multiTurnListeningRatio: number;
  activeStudentRatio: number;
  minimalPairCount: number;
  grammarTotal: number;
  quarantinedFallback: number;
  totalActivities: number;
  crossPhaseBindingRate?: number;
  withinBudget?: boolean;
}): number {
  const encounterPts = metrics.encounterChainCoverage * 24;
  const lexicalPts = metrics.i1LexicalComplianceRate * 19;
  const mcqPts = metrics.mcqFinalPassRate * 19;
  const listenPts = metrics.multiTurnListeningRatio * 10;
  // Ideal active student ratio around >= 0.45 -> full 13 pts; budget fit adds 3 pts
  const pacingPts =
    Math.min(1, metrics.activeStudentRatio / 0.45) * 12 + (metrics.withinBudget ? 3 : 0);
  const pairTarget = Math.max(1, metrics.grammarTotal * 2);
  const pairPts = Math.min(1, metrics.minimalPairCount / pairTarget) * 9;
  const bindingPts = (metrics.crossPhaseBindingRate ?? 0) * 4;
  const quarantinePenalty =
    metrics.totalActivities > 0
      ? Math.min(15, (metrics.quarantinedFallback / metrics.totalActivities) * 35)
      : 0;
  return Math.round(
    Math.max(
      0,
      Math.min(
        100,
        encounterPts + lexicalPts + mcqPts + listenPts + pacingPts + pairPts + bindingPts - quarantinePenalty,
      ),
    ),
  );
}

/**
 * Evaluates any LectureCourse (legacy cached AI course or newly compiled Harness course)
 * into a unified HarnessScorecard so the CLI audit report can compare before vs after apples-to-apples.
 */
export function auditExistingLectureCourse(
  course: LectureCourse,
  curriculumRoot: string,
): HarnessScorecard {
  const archetype = course.program?.harness?.archetype ?? selectCourseArchetype(course.level);
  const slides = buildLectureSlides(course);
  const pacing = simulateLessonPacing(slides, 1.0, course.level);
  const drills = slides.flatMap((s) => {
    const q = question(s);
    return q ? [q] : [];
  });

  const grammarPoints = course.grammar.points;
  const coreVocab = course.vocab.clusters.flatMap((c) => c.items).slice(0, 10);
  const extraAllowed = new Set<string>([
    ...course.vocab.clusters.flatMap((c) => c.items.flatMap((v) => [v.word, v.reading])),
    ...(course.previous?.map((p) => p.title) ?? []),
  ]);

  const jaTexts = [
    ...course.dialogue.lines.map((l) => l.ja),
    ...grammarPoints.flatMap((g) => [
      ...g.examples.map((e) => e.ja),
      ...(g.comparisons?.flatMap((p) => [p.left.ja, p.right.ja]) ?? []),
    ]),
    ...drills
      .filter((d) => !d.listening)
      .map((d) =>
        d.open || d.fullSentenceChoice
          ? d.accept[0]
          : d.prompt.ja.includes('（　）')
            ? d.prompt.ja.replace('（　）', d.accept[0])
            : d.prompt.ja,
      ),
  ];
  const lexical = auditLexicalCompliance(jaTexts, course.level, curriculumRoot, extraAllowed);

  const missingEncounters: string[] = [];
  const missingMandatoryEncounters: string[] = [];
  const choiceFallbackGaps: string[] = [];
  const grammarTargetAudits: GrammarTargetAudit[] = [];
  let allMaterialGrammarCovered = 0;
  let mandatoryGrammarCovered = 0;
  for (const g of grammarPoints) {
    const mineAll = drills.filter((d) => d.itemId === g.id);
    const mineMand = mineAll.filter((d) => !d.bonus);
    const okAll =
      mineAll.some((d) => d.round === 'guided') &&
      mineAll.some((d) => d.round === 'mixed') &&
      mineAll.some((d) => d.round === 'exit');
    if (okAll) allMaterialGrammarCovered++;
    else missingEncounters.push(`语法「${g.title}」缺少完整递进链`);

    const missingMand: string[] = [];
    if (!mineMand.some((d) => d.round === 'guided')) missingMand.push('必做受控操练');
    if (!mineMand.some((d) => d.round === 'mixed')) missingMand.push('必做交错辨析');
    if (!mineMand.some((d) => d.round === 'exit' || d.round === 'speaking')) {
      missingMand.push('必做独立迁移');
    }
    const fallbackGap = mineMand.some(
      (d) =>
        (d.round === 'guided' || d.round === 'mixed') &&
        Boolean(d.open) &&
        !d.choices?.length &&
        d.drillStage !== 'independent_output',
    );
    if (fallbackGap) {
      choiceFallbackGaps.push(`语法「${g.title}」存在选择题回退缺口`);
    }
    if (!missingMand.length) mandatoryGrammarCovered++;
    else missingMandatoryEncounters.push(`语法「${g.title}」缺：${missingMand.join('、')}`);

    grammarTargetAudits.push({
      id: g.id,
      title: g.title,
      role: 'primary',
      fullSentenceChoiceCount: mineAll.filter((d) => d.fullSentenceChoice && d.choices?.length).length,
      mandatoryFullSentenceChoiceCount: mineMand.filter((d) => d.fullSentenceChoice && d.choices?.length).length,
      readAloudCount: mineMand.filter((d) => d.requiresReadAloud || (d.choices?.length && d.japaneseChoices)).length,
      mixedDiscriminationCount: mineAll.filter((d) => d.round === 'mixed' && !d.open).length,
      mandatoryMixedDiscriminationCount: mineMand.filter((d) => d.round === 'mixed' && !d.open).length,
      progressiveFillCount: mineMand.filter(
        (d) => d.drillStage === 'progressive_fill' || (!d.choices && !d.open && d.prompt.ja.includes('（　）')),
      ).length,
      independentOutputCount: mineMand.filter(
        (d) => d.drillStage === 'independent_output' || d.round === 'speaking' || (d.round === 'exit' && d.open),
      ).length,
      bidirectionalCovered:
        auditBidirectionalChoiceGroup(mineMand, g.id) || auditBidirectionalChoiceGroup(mineAll, g.id),
      choiceFallbackGap: fallbackGap,
      allMaterialCovered: okAll,
      mandatoryCovered: !missingMand.length,
      missingMandatorySteps: missingMand,
    });
  }
  const grammarCovered = mandatoryGrammarCovered;
  let vocabCovered = 0;
  for (const v of coreVocab) {
    const mine = drills.filter((d) => d.itemId === v.id);
    if (mine.some((d) => d.round === 'words') && mine.some((d) => d.round === 'mixed')) {
      vocabCovered++;
    } else missingEncounters.push(`核心词「${v.word}」缺少间隔复现`);
  }
  const totalCore = grammarPoints.length + coreVocab.length;
  const encounterChainCoverage =
    totalCore === 0 ? 1 : Number(((grammarCovered + vocabCovered) / totalCore).toFixed(3));

  const listenChecks = course.dialogue.listeningChecks;
  let validListenCount = 0;
  for (const chk of listenChecks) {
    const lines = course.dialogue.lines;
    const focus = chk.focusLine ?? 0;
    const targetSpeaker = lines[focus]?.speaker;
    const ambiguous =
      chk.choices &&
      targetSpeaker &&
      chk.choices.some(
        (c) =>
          c !== chk.accept[0] &&
          lines.some(
            (l, idx) =>
              idx !== focus &&
              l.speaker === targetSpeaker &&
              norm(l.zh).length >= 4 &&
              norm(l.zh) === norm(c),
          ),
      );
    // Legacy listening checks bind to 1 line; only multi-line evidence or clean non-ambiguous checks score full credit.
    const hasMultiEvidence = /第\s*\d+\s*[-–、,，]\s*\d+\s*句/u.test(chk.explanation);
    if (!ambiguous && hasMultiEvidence) validListenCount += 1;
    else if (!ambiguous) validListenCount += 0.5;
  }
  const multiTurnListeningRatio =
    listenChecks.length === 0 ? 0 : Number((validListenCount / listenChecks.length).toFixed(3));

  const grammarMcqs = drills.filter(
    (d) =>
      d.itemKind === 'grammar' &&
      d.category === 'connection' &&
      d.choices &&
      !d.listening &&
      !d.starMeta,
  );
  const reviewedMcqs = grammarMcqs.filter((d) => d.choiceNotes && d.choiceNotes.length >= 2);
  const mcqFinalPassRate =
    grammarMcqs.length === 0
      ? 1
      : Number((reviewedMcqs.length / grammarMcqs.length).toFixed(3));
  const reviewMeta = course.program?.review;
  const mcqFirstPassRate =
    course.program?.harness?.mcqFirstPassRate ??
    (reviewMeta && reviewMeta.approved + reviewMeta.omitted > 0
      ? Number(
          (
            Math.max(0, reviewMeta.approved - reviewMeta.rewritten) /
            (reviewMeta.approved + reviewMeta.omitted)
          ).toFixed(3),
        )
      : mcqFinalPassRate);

  const aiCount = drills.filter((d) => d.ai).length;
  const fallbackCount = Math.max(0, drills.length - aiCount);
  const minimalPairCount = grammarPoints.reduce(
    (sum, g) => sum + (g.comparisons?.length ?? 0),
    0,
  );

  const nonVocabAuditText = drills
    .filter((d) => !d.bonus && d.round !== 'words')
    .map((d) => [d.prompt.ja, d.accept[0] || '', d.partner?.ja || ''].join(' '))
    .join('\n');
  const coreMatchedCount = coreVocab.filter((v) => {
    const forms = generateInflectedSurfaceForms(v.word, v.reading);
    return (
      (v.word && nonVocabAuditText.includes(v.word)) ||
      [...forms].some((f) => f.length >= 2 && nonVocabAuditText.includes(f))
    );
  }).length;
  const crossPhaseBindingRate =
    course.program?.harness?.crossPhaseBindingRate ??
    (coreVocab.length === 0 ? 1 : Number((coreMatchedCount / coreVocab.length).toFixed(3)));

  const overallScore = computeOverallScore({
    encounterChainCoverage,
    i1LexicalComplianceRate: lexical.complianceRate,
    mcqFinalPassRate,
    multiTurnListeningRatio,
    activeStudentRatio: pacing.activeStudentRatio,
    minimalPairCount,
    grammarTotal: grammarPoints.length,
    quarantinedFallback: reviewMeta?.omitted ?? fallbackCount,
    totalActivities: Math.max(1, drills.length),
    crossPhaseBindingRate,
    withinBudget: pacing.withinBudget,
  });

  return {
    archetype,
    archetypeLabelZh: ARCHETYPE_META[archetype].labelZh,
    storyWorldSummaryZh: course.dialogue.sceneZh || course.dialogue.title,
    encounterChainCoverage,
    coreGrammarCovered: grammarCovered,
    coreGrammarTotal: grammarPoints.length,
    allMaterialGrammarCovered,
    mandatoryGrammarCovered,
    coreVocabCovered: vocabCovered,
    coreVocabTotal: coreVocab.length,
    i1LexicalComplianceRate: lexical.complianceRate,
    outOfLevelTokens: lexical.outOfLevelTokens,
    mcqFirstPassRate,
    mcqFinalPassRate,
    multiTurnListeningRatio,
    minimalPairCount,
    crossPhaseBindingRate,
    pacing,
    provenance: {
      aiVerified: aiCount,
      aiRepaired: reviewMeta?.rewritten ?? 0,
      quarantinedFallback: reviewMeta?.omitted ?? 0,
    },
    missingEncounters,
    missingMandatoryEncounters,
    choiceFallbackGaps,
    deferredGrammarTitles: [],
    questionCounts: {
      plannedMainGrammar: drills.filter(
        (d) => d.itemKind === 'grammar' && (d.round === 'guided' || d.round === 'mixed'),
      ).length,
      mandatoryMainGrammar: drills.filter(
        (d) =>
          !d.bonus && d.itemKind === 'grammar' && (d.round === 'guided' || d.round === 'mixed'),
      ).length,
      backupGrammar: Object.values(course.program?.retryPools ?? {}).reduce(
        (n, list) => n + list.length,
        0,
      ) || Object.keys(course.program?.retries ?? {}).length,
      exitGrammar: drills.filter((d) => d.itemKind === 'grammar' && d.round === 'exit').length,
    },
    grammarTargetAudits,
    overallScore,
  };
}
