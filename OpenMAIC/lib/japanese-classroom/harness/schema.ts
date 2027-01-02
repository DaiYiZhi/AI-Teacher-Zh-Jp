import { z } from 'zod';
import type { ExampleContrast } from '../grammar-review';
import type { LectureDrill } from '../lecture-course';
import { detailSchema } from '../answer-guide';

export const courseArchetypeSchema = z.enum([
  'beginner_onboarding',
  'transactional_survival',
  'register_bridge',
  'discourse_pragmatics',
]);
export type CourseArchetype = z.infer<typeof courseArchetypeSchema>;

export const ARCHETYPE_META: Record<
  CourseArchetype,
  {
    labelZh: string;
    levelBand: string;
    discourseFormatZh: string;
    cognitiveFocusZh: string;
    dialogueRange: [number, number];
    needsWrittenNote: boolean;
  }
> = {
  beginner_onboarding: {
    labelZh: '零基础小白导入课',
    levelBand: 'N0（五十音起步）',
    discourseFormatZh: '4–6 轮超短高频生活破冰对话（每句 6–22 字、只用当前已解锁词形、包含 1 处简单确认或小改口）',
    cognitiveFocusZh: '干嘛用动机先行 → 特殊拍与词块跟读 → 直觉积木拆解（零术语轰炸） → 慢速听辨 → 脚手架开口对话',
    dialogueRange: [4, 6],
    needsWrittenNote: false,
  },
  transactional_survival: {
    labelZh: '日常生存交际课',
    levelBand: 'N5–N4',
    discourseFormatZh: '6–8 轮双人日常交际对话（必须包含 1 处小阻碍、误解或条件变更）',
    cognitiveFocusZh: '前置活用唤醒 → 词块搭配 → 四词类接续对比 → 跨轮听辨 → 6 轮带突发条件对话',
    dialogueRange: [6, 8],
    needsWrittenNote: false,
  },
  register_bridge: {
    labelZh: '口语—书面语体衔接课',
    levelBand: 'N3',
    discourseFormatZh: '7–9 轮生活/职场对话 + 1 段简短书面通知或留言对照',
    cognitiveFocusZh: '口语与书面体切换、近义语法语感边界、跨轮信息转述与条件修正',
    dialogueRange: [7, 9],
    needsWrittenNote: true,
  },
  discourse_pragmatics: {
    labelZh: '高阶语篇与语用课',
    levelBand: 'N2–N1',
    discourseFormatZh: '7–10 轮正式讨论/采访/汇报 + 1 段评述或正式文本对照',
    cognitiveFocusZh: '立场限定、隐含意图与反方保留、正式/口语语体改写与长语篇整合',
    dialogueRange: [7, 10],
    needsWrittenNote: true,
  },
};

export const grammarRegisterSchema = z.enum([
  'formal_written',
  'neutral_polite',
  'casual_spoken',
]);
export type GrammarRegister = z.infer<typeof grammarRegisterSchema>;

export const registerModeSchema = z.enum([
  'unified_spoken',
  'dual_register_container',
  'formal_discourse_and_discussion',
]);
export type RegisterMode = z.infer<typeof registerModeSchema>;

export const contrastCompanionSchema = z.object({
  id: z.string(),
  title: z.string(),
  structure: z.string(),
  meaningZh: z.string(),
  nuanceZh: z.string(),
  exampleJa: z.string(),
  exampleZh: z.string(),
  relationZh: z.string(),
});
export type ContrastCompanion = z.infer<typeof contrastCompanionSchema>;

export const partitionGrammarTargetSchema = z.object({
  id: z.string(),
  title: z.string(),
  structure: z.string(),
  meaningZh: z.string(),
  explanationZh: z.string(),
  usageNoteZh: z.string(),
  pitfallZh: z.string(),
  exampleJa: z.string(),
  exampleZh: z.string(),
  register: grammarRegisterSchema.default('neutral_polite'),
});

export const partitionVocabSummarySchema = z.object({
  id: z.string(),
  word: z.string(),
  reading: z.string(),
  posBadgeZh: z.string(),
  cluster: z.string(),
  meaningZh: z.string(),
  collocationJa: z.string(),
});

export const spiralAnchorSchema = z.object({
  id: z.string(),
  kind: z.enum(['grammar', 'vocab']),
  label: z.string(),
  reading: z.string(),
  meaningZh: z.string(),
  sourceUnit: z.string(),
  isWeak: z.boolean().optional(),
});

export const onboardingMetaSchema = z.object({
  stageIndex: z.number().int().positive(),
  whyLearnZh: z.string(),
  mentalModelZh: z.string(),
  unlockedForms: z.array(z.string()),
  unlockedScopeZh: z.string(),
  forbiddenPatternsZh: z.array(z.string()),
  pronunciationFocusZh: z.string(),
  showFullInflectionBoard: z.boolean().default(false),
  warmupExamples: z.array(
    z.object({
      ja: z.string(),
      zh: z.string(),
      focusNoteZh: z.string().optional(),
    }),
  ),
});
export type OnboardingMeta = z.infer<typeof onboardingMetaSchema>;

export const focusAllocationSchema = z.object({
  primaryGrammarIds: z.array(z.string()).default([]),
  recognitionGrammarIds: z.array(z.string()).default([]),
  deferredGrammarIds: z.array(z.string()).default([]),
});
export type FocusAllocation = z.infer<typeof focusAllocationSchema>;

export const grammarTargetAuditSchema = z.object({
  id: z.string(),
  title: z.string(),
  role: z.enum(['primary', 'recognition', 'deferred']).default('primary'),
  fullSentenceChoiceCount: z.number().int().nonnegative().default(0),
  mandatoryFullSentenceChoiceCount: z.number().int().nonnegative().default(0),
  readAloudCount: z.number().int().nonnegative().default(0),
  mixedDiscriminationCount: z.number().int().nonnegative().default(0),
  mandatoryMixedDiscriminationCount: z.number().int().nonnegative().default(0),
  progressiveFillCount: z.number().int().nonnegative().default(0),
  independentOutputCount: z.number().int().nonnegative().default(0),
  bidirectionalCovered: z.boolean().default(false),
  choiceFallbackGap: z.boolean().default(false),
  allMaterialCovered: z.boolean().default(false),
  mandatoryCovered: z.boolean().default(false),
  missingMandatorySteps: z.array(z.string()).default([]),
});
export type GrammarTargetAudit = z.infer<typeof grammarTargetAuditSchema>;

export const unitPartitionPlanSchema = z.object({
  unitId: z.string(),
  level: z.string(),
  part: z.number().int().positive(),
  partCount: z.number().int().positive(),
  archetype: courseArchetypeSchema,
  theme: z.string(),
  unitTitle: z.string(),
  moduleTitle: z.string(),
  grammarTargets: z.array(partitionGrammarTargetSchema),
  focusAllocation: focusAllocationSchema.optional(),
  coreVocab: z.array(partitionVocabSummarySchema),
  ambientVocab: z.array(partitionVocabSummarySchema),
  spiralAnchors: z.array(spiralAnchorSchema),
  registerMode: registerModeSchema.default('unified_spoken'),
  contrastCompanions: z.array(contrastCompanionSchema).default([]),
  onboarding: onboardingMetaSchema.optional(),
  posBalance: z.object({
    totalInPart: z.number().int().nonnegative(),
    verbs: z.number().int().nonnegative(),
    adjectives: z.number().int().nonnegative(),
    nouns: z.number().int().nonnegative(),
    others: z.number().int().nonnegative(),
  }),
});
export type UnitPartitionPlan = z.infer<typeof unitPartitionPlanSchema>;

export const encounterEntrySchema = z.object({
  itemId: z.string(),
  itemKind: z.enum(['grammar', 'vocab']),
  label: z.string(),
  noticingFocusZh: z.string(),
  controlledFocusZh: z.string(),
  interleavedTrapZh: z.string(),
  transferTaskZh: z.string(),
});

export const storyWorldSchema = z.object({
  settingZh: z.string().trim().min(2).max(200),
  roleA: z.string().trim().min(1).max(60),
  roleB: z.string().trim().min(1).max(60),
  initialGoalZh: z.string().trim().min(2).max(200),
  complicationZh: z.string().trim().min(2).max(220),
  resolutionZh: z.string().trim().min(2).max(220),
  transferSettingZh: z.string().trim().min(2).max(220),
  allowedStoryNounsJa: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
});

export const lessonBlueprintSchema = z.object({
  goalZh: z.string().trim().min(5).max(220),
  openingJa: z.string().trim().min(2).max(160),
  openingZh: z.string().trim().min(2).max(220),
  closeJa: z.string().trim().min(2).max(180),
  closeZh: z.string().trim().min(2).max(240),
  coreVocabIds: z.array(z.string().trim().min(1)).max(12),
  outOfScopeZh: z.array(z.string().trim().min(2).max(160)).max(6).default([]),
  storyWorld: storyWorldSchema,
  encounterPlan: z.array(encounterEntrySchema).max(20).default([]),
});
export type LessonBlueprint = z.infer<typeof lessonBlueprintSchema>;

export const exampleContrastSchema = z.object({
  left: z.object({ ja: z.string(), zh: z.string(), focus: z.string() }),
  right: z.object({ ja: z.string(), zh: z.string(), focus: z.string() }),
  differenceZh: z.string(),
  differenceJa: z.string(),
}) satisfies z.ZodType<ExampleContrast>;

export const discourseLineSchema = z.object({
  speaker: z.string().trim().min(1).max(30),
  role: z.enum(['A', 'B']),
  ja: z.string().trim().min(1).max(220),
  kana: z.string().trim().max(300).optional(),
  zh: z.string().trim().min(1).max(260),
  grammarNote: z.string().trim().min(1).max(320),
  patternBadge: z.string().trim().max(60).optional(),
  itemId: z.string().trim().max(80).optional(),
});

export const grammarRuleCardSchema = z.object({
  posJa: z.string().trim().min(1).max(60),
  posZh: z.string().trim().min(1).max(60),
  ruleJa: z.string().trim().min(1).max(160),
  ruleZh: z.string().trim().min(1).max(160),
  highlight: z.boolean().optional(),
});

export const grammarGuideSchema = z.object({
  id: z.string(),
  teacherTipZh: z.string(),
  teacherTipJa: z.string().optional(),
  teacherTipTranslationZh: z.string().optional(),
  meaningJa: z.string().trim().max(180).optional(),
  structureJa: z.string().trim().max(180).optional(),
  pitfallZh: z.string().trim().max(240).optional(),
  pitfallJa: z.string().trim().max(240).optional(),
  ruleCards: z.array(grammarRuleCardSchema).max(4).optional(),
  examples: z.array(z.object({ ja: z.string(), zh: z.string() })),
  minimalPairs: z.array(exampleContrastSchema),
});

export const anchorDiscourseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  sceneZh: z.string().trim().min(2).max(320),
  complicationTurnIndex: z.number().int().positive(),
  lines: z.array(discourseLineSchema).min(4).max(12),
  writtenNote: z
    .object({
      labelZh: z.string().trim().min(2).max(80),
      ja: z.string().trim().min(4).max(480),
      zh: z.string().trim().min(4).max(520),
      paragraphs: z
        .array(
          z.object({
            ja: z.string().trim().min(2).max(260),
            zh: z.string().trim().min(2).max(280),
            focusNoteZh: z.string().trim().max(200).optional(),
            focusNoteJa: z.string().trim().max(200).optional(),
          }),
        )
        .max(4)
        .optional(),
      registerTipZh: z.string().trim().max(240).optional(),
      registerTipJa: z.string().trim().max(240).optional(),
    })
    .optional(),
  grammarGuides: z.array(grammarGuideSchema),
  vocabCollocations: z.array(
    z.object({
      id: z.string(),
      ja: z.string(),
      kana: z.string().optional(),
      zh: z.string(),
    }),
  ),
});
export type AnchorDiscourse = z.infer<typeof anchorDiscourseSchema>;

export const activityProvenanceSchema = z.enum([
  'ai_verified',
  'ai_repaired',
  'quarantined_fallback',
]);
export type ActivityProvenance = z.infer<typeof activityProvenanceSchema>;

export const activityPhaseSchema = z.enum([
  'warmup',
  'vocab',
  'grammar',
  'drill',
  'listen',
  'roleplay',
  'exit',
]);

export const activityKindSchema = z.enum([
  'diagnosis',
  'word_recall',
  'grammar_mcq',
  'full_sentence_choice',
  'mixed_sentence_choice',
  'progressive_fill',
  'independent_output',
  'grammar_open',
  'register_rewrite',
  'star_scramble',
  'error_repair',
  'multi_turn_listen',
  'discourse_retell',
  'roleplay_turn',
  'exit_mcq',
  'exit_open',
  'retry_backup',
]);

export const writtenBoardPayloadSchema = z.object({
  badgeZh: z.string(),
  title: z.string(),
  paragraphs: z
    .array(
      z.object({
        ja: z.string(),
        zh: z.string(),
        focusNoteZh: z.string().optional(),
        focusNoteJa: z.string().optional(),
      }),
    )
    .min(1)
    .max(4),
  registerTipZh: z.string(),
  registerTipJa: z.string().optional(),
});
export type WrittenBoardPayload = z.infer<typeof writtenBoardPayloadSchema>;

export const listeningPassPayloadSchema = z.object({
  pass: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  badgeZh: z.string(),
  title: z.string(),
  focusZh: z.string(),
  introJa: z.string(),
  introZh: z.string(),
  drillId: z.string(),
  useBlindPlayer: z.boolean().default(false),
});
export type ListeningPassPayload = z.infer<typeof listeningPassPayloadSchema>;

export const topologyBlockKindSchema = z.enum([
  'opening',
  'inflection_warmup',
  'register_warmup',
  'vocab_core',
  'kanji_overview',
  'grammar_workshop',
  'lateral_contrast',
  'interleaved_clinic',
  'written_discourse',
  'progressive_listening',
  'dialogue_shadowing',
  'escalating_roleplay',
  'cold_transfer_exit',
  'summary',
]);
export type TopologyBlockKind = z.infer<typeof topologyBlockKindSchema>;

export const extraContrastRowSchema = z.object({
  id: z.string(),
  pattern: z.string(),
  structure: z.string(),
  meaning_zh: z.string(),
  nuance_zh: z.string(),
  caution_zh: z.string().optional(),
  example_jp: z.string(),
  example_zh: z.string(),
});

export const courseTopologySchema = z.object({
  archetype: courseArchetypeSchema,
  registerMode: registerModeSchema,
  replaceInflectionWarmupWithDiscourse: z.boolean().default(false),
  warmupDiscourseBoard: writtenBoardPayloadSchema.optional(),
  writtenBoard: writtenBoardPayloadSchema.optional(),
  extraContrastRows: z.array(extraContrastRowSchema).default([]),
  listeningPasses: z.array(listeningPassPayloadSchema).default([]),
  blocks: z.array(
    z.object({
      id: z.string(),
      period: z.number().int().min(0).max(6),
      step: z.enum(['warmup', 'vocab', 'grammar', 'dialogue', 'drills', 'summary']),
      phaseLabel: z.string(),
      kind: topologyBlockKindSchema,
      title: z.string().optional(),
      drillIds: z.array(z.string()).default([]),
    }),
  ),
});
export type CourseTopologyPayload = z.infer<typeof courseTopologySchema>;

export const harnessActivitySchema = z.object({
  slotId: z.string(),
  phase: activityPhaseSchema,
  kind: activityKindSchema,
  itemId: z.string(),
  term: z.string(),
  isBackup: z.boolean().optional(),
  provenance: activityProvenanceSchema,
  evidenceLines: z.array(z.number().int().positive()).max(4).optional(),
  requiresCrossTurnInference: z.boolean().optional(),
  gateNotes: z.array(z.string()).default([]),
  drill: z.custom<LectureDrill>((v) => Boolean(v && typeof v === 'object' && 'id' in v)),
});
export type HarnessActivity = z.infer<typeof harnessActivitySchema>;

export const rawActivityDraftSchema = z.object({
  n: z.coerce.number().int().positive(),
  zh: z.string().trim().min(3).max(200),
  why: z.string().trim().min(3).max(280),
  whyJa: z.string().trim().max(200).optional().catch(undefined),
  detail: detailSchema.optional().catch(undefined),
  markedJa: z.string().trim().max(180).nullish(),
  shortMarkedJa: z.string().trim().max(180).nullish(),
  ja: z.string().trim().max(180).nullish(),
  key: z.string().trim().min(1).max(120).nullish(),
  occurrence: z.coerce.number().int().positive().nullish(),
  wrong: z.array(z.string().trim().min(1).max(120)).max(5).nullish(),
  alt: z.array(z.string().trim().min(1).max(65)).max(4).nullish(),
  hint: z.string().trim().max(120).nullish(),
  say: z.string().trim().max(110).nullish(),
  partnerJa: z.string().trim().max(160).nullish(),
  partnerZh: z.string().trim().max(180).nullish(),
  line: z.coerce.number().int().positive().nullish(),
  evidenceLines: z.array(z.coerce.number().int().positive()).min(1).max(3).nullish(),
  quote: z.string().trim().max(200).nullish(),
  fullSentenceChoice: z.boolean().optional(),
  contrastGroupId: z.string().trim().max(80).nullish(),
  contrastDirection: z.enum(['target', 'counterpart']).nullish(),
  decisiveClueZh: z.string().trim().max(240).nullish(),
});
export type RawActivityDraft = z.infer<typeof rawActivityDraftSchema>;

export const outOfLevelTokenSchema = z.object({
  token: z.string(),
  detectedLevel: z.string(),
  contextJa: z.string(),
});

export const harnessScorecardSchema = z.object({
  archetype: courseArchetypeSchema,
  archetypeLabelZh: z.string(),
  storyWorldSummaryZh: z.string(),
  encounterChainCoverage: z.number().min(0).max(1),
  coreGrammarCovered: z.number().int().nonnegative(),
  coreGrammarTotal: z.number().int().nonnegative(),
  coreVocabCovered: z.number().int().nonnegative(),
  coreVocabTotal: z.number().int().nonnegative(),
  i1LexicalComplianceRate: z.number().min(0).max(1),
  outOfLevelTokens: z.array(outOfLevelTokenSchema),
  mcqFirstPassRate: z.number().min(0).max(1),
  mcqFinalPassRate: z.number().min(0).max(1),
  multiTurnListeningRatio: z.number().min(0).max(1),
  minimalPairCount: z.number().int().nonnegative(),
  crossPhaseBindingRate: z.number().min(0).max(1).default(0),
  pacing: z.object({
    teacherTtsMinutes: z.number().nonnegative(),
    studentActiveMinutes: z.number().nonnegative(),
    totalEstimatedMinutes: z.number().nonnegative(),
    extensionBufferMinutes: z.number().nonnegative().default(0),
    activeStudentRatio: z.number().min(0).max(1),
    withinBudget: z.boolean().default(true),
  }),
  provenance: z.object({
    aiVerified: z.number().int().nonnegative(),
    aiRepaired: z.number().int().nonnegative(),
    quarantinedFallback: z.number().int().nonnegative(),
  }),
  missingEncounters: z.array(z.string()).default([]),
  allMaterialGrammarCovered: z.number().int().nonnegative().optional(),
  mandatoryGrammarCovered: z.number().int().nonnegative().optional(),
  missingMandatoryEncounters: z.array(z.string()).default([]),
  choiceFallbackGaps: z.array(z.string()).default([]),
  deferredGrammarTitles: z.array(z.string()).default([]),
  questionCounts: z
    .object({
      plannedMainGrammar: z.number().int().nonnegative(),
      mandatoryMainGrammar: z.number().int().nonnegative(),
      backupGrammar: z.number().int().nonnegative(),
      exitGrammar: z.number().int().nonnegative(),
    })
    .optional(),
  grammarTargetAudits: z.array(grammarTargetAuditSchema).default([]),
  overallScore: z.number().min(0).max(100),
});
export type HarnessScorecard = z.infer<typeof harnessScorecardSchema>;

export const harnessSummarySchema = z.object({
  archetype: courseArchetypeSchema,
  archetypeLabelZh: z.string(),
  encounterChainCoverage: z.number().min(0).max(1),
  allMaterialGrammarCovered: z.number().int().nonnegative().optional(),
  mandatoryGrammarCovered: z.number().int().nonnegative().optional(),
  coreGrammarTotal: z.number().int().nonnegative().optional(),
  choiceFallbackGapCount: z.number().int().nonnegative().optional(),
  i1LexicalComplianceRate: z.number().min(0).max(1),
  mcqFirstPassRate: z.number().min(0).max(1),
  mcqFinalPassRate: z.number().min(0).max(1),
  multiTurnListeningRatio: z.number().min(0).max(1),
  crossPhaseBindingRate: z.number().min(0).max(1).default(0),
  estimatedMinutes: z.number().nonnegative(),
  extensionBufferMinutes: z.number().nonnegative().default(0),
  activeStudentRatio: z.number().min(0).max(1),
  withinBudget: z.boolean().default(true),
  quarantinedCount: z.number().int().nonnegative(),
  overallScore: z.number().min(0).max(100),
});
export type HarnessSummary = z.infer<typeof harnessSummarySchema>;

export function summarizeScorecard(scorecard: HarnessScorecard): HarnessSummary {
  return {
    archetype: scorecard.archetype,
    archetypeLabelZh: scorecard.archetypeLabelZh,
    encounterChainCoverage: scorecard.encounterChainCoverage,
    allMaterialGrammarCovered:
      scorecard.allMaterialGrammarCovered ?? scorecard.coreGrammarCovered,
    mandatoryGrammarCovered:
      scorecard.mandatoryGrammarCovered ?? scorecard.coreGrammarCovered,
    coreGrammarTotal: scorecard.coreGrammarTotal,
    choiceFallbackGapCount: scorecard.choiceFallbackGaps?.length ?? 0,
    i1LexicalComplianceRate: scorecard.i1LexicalComplianceRate,
    mcqFirstPassRate: scorecard.mcqFirstPassRate,
    mcqFinalPassRate: scorecard.mcqFinalPassRate,
    multiTurnListeningRatio: scorecard.multiTurnListeningRatio,
    crossPhaseBindingRate: scorecard.crossPhaseBindingRate,
    estimatedMinutes: scorecard.pacing.totalEstimatedMinutes,
    extensionBufferMinutes: scorecard.pacing.extensionBufferMinutes,
    activeStudentRatio: scorecard.pacing.activeStudentRatio,
    withinBudget: scorecard.pacing.withinBudget,
    quarantinedCount: scorecard.provenance.quarantinedFallback,
    overallScore: scorecard.overallScore,
  };
}

export const japaneseLessonArtifactSchema = z.object({
  schemaVersion: z.literal(1),
  signature: z.string(),
  generatedAt: z.string(),
  unitId: z.string(),
  part: z.number().int().positive(),
  partCount: z.number().int().positive(),
  level: z.string(),
  archetype: courseArchetypeSchema,
  focus: z.string().default(''),
  partition: unitPartitionPlanSchema,
  blueprint: lessonBlueprintSchema,
  discourse: anchorDiscourseSchema,
  activities: z.array(harnessActivitySchema),
  scorecard: harnessScorecardSchema,
});
export type JapaneseLessonArtifact = z.infer<typeof japaneseLessonArtifactSchema>;
