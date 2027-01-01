import {
  buildLectureSlides,
  type LectureCourse,
  type LectureSlide,
} from '../lecture-course';
import { question, repeatSeconds, secondsForAnswer } from '../lecture-practice';
import { auditLexicalCompliance, generateInflectedSurfaceForms } from './lexicon-gate';
import { selectCourseArchetype } from './partitioner';
import {
  ARCHETYPE_META,
  type AnchorDiscourse,
  type HarnessActivity,
  type HarnessScorecard,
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

export function simulateLessonPacing(slides: LectureSlide[], speed = 1.0) {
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
        const rep = cue.jaOnlyText || '';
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
  return {
    teacherTtsMinutes: Number((teacherTtsSeconds / 60).toFixed(1)),
    studentActiveMinutes: Number((studentActiveSeconds / 60).toFixed(1)),
    totalEstimatedMinutes,
    extensionBufferMinutes: Number((extensionSeconds / 60).toFixed(1)),
    activeStudentRatio,
    withinBudget:
      totalEstimatedMinutes >= 40 && totalEstimatedMinutes <= 60 && activeStudentRatio >= 0.45,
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

export function evaluateEncounterCoverage(
  partition: UnitPartitionPlan,
  discourse: AnchorDiscourse,
  activities: HarnessActivity[],
) {
  const discourseText = discourse.lines.map((l) => l.ja).join(' ');
  const active = activities.filter((a) => !a.isBackup);
  const missingEncounters: string[] = [];

  let grammarCovered = 0;
  for (const g of partition.grammarTargets) {
    const mine = active.filter((a) => a.itemId === g.id);
    const hasInput =
      discourse.grammarGuides.some((gg) => gg.id === g.id && gg.examples.length > 0) ||
      discourse.lines.some((l) => l.itemId === g.id);
    const hasControlled = mine.some((a) => a.phase === 'grammar');
    const hasInterleaved = mine.some((a) => a.phase === 'drill');
    const hasTransfer = mine.some((a) => a.phase === 'exit' || a.phase === 'roleplay');
    const missing: string[] = [];
    if (!hasInput) missing.push('输入/例句');
    if (!hasControlled) missing.push('受控操练');
    if (!hasInterleaved) missing.push('交错/纠错');
    if (!hasTransfer) missing.push('独立迁移');
    if (!missing.length) grammarCovered++;
    else missingEncounters.push(`语法「${g.title}」缺：${missing.join('、')}`);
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
  const coveredCore = grammarCovered + vocabCovered;
  const encounterChainCoverage =
    totalCore === 0 ? 1 : Number((coveredCore / totalCore).toFixed(3));

  return {
    encounterChainCoverage,
    coreGrammarCovered: grammarCovered,
    coreGrammarTotal: partition.grammarTargets.length,
    coreVocabCovered: vocabCovered,
    coreVocabTotal: partition.coreVocab.length,
    missingEncounters,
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
  const pacing = simulateLessonPacing(slides);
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
        d.open
          ? d.accept[0]
          : d.prompt.ja.includes('（　）')
            ? d.prompt.ja.replace('（　）', d.accept[0])
            : d.prompt.ja,
      ),
  ];
  const lexical = auditLexicalCompliance(jaTexts, course.level, curriculumRoot, extraAllowed);

  const missingEncounters: string[] = [];
  let grammarCovered = 0;
  for (const g of grammarPoints) {
    const mine = drills.filter((d) => d.itemId === g.id);
    const ok =
      mine.some((d) => d.round === 'guided') &&
      mine.some((d) => d.round === 'mixed') &&
      mine.some((d) => d.round === 'exit');
    if (ok) grammarCovered++;
    else missingEncounters.push(`语法「${g.title}」缺少完整递进链`);
  }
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
    overallScore,
  };
}
