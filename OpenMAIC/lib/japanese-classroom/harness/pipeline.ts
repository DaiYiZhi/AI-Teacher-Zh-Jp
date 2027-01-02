import { z } from 'zod';
import { validDetail } from '../answer-guide';
import { auditChoices, fullSentenceQuestionInstructions, pairInstructions, parseContrasts, questionInstructions } from '../grammar-review';
import { CLEAN_JA_LEAK_RE } from '../board-script';
import { isBeginnerGrammarLevel } from '../lesson';
import {
  buildLectureSlides,
  isCleanJapaneseScript,
  type LectureCourse,
  type LectureDrill,
} from '../lecture-course';
import {
  type TeachingSlot,
} from '../lecture-authoring';
import { recallInstruction, wordClueOK } from '../lecture-recall';
import { beginnerPeriods, periods, productionInstead } from '../lecture-practice';
import { sampler } from '../lecture-exercises';
import { buildBeginnerGrammarPack } from '../beginner-grammar-drills';
import type { DueReviewHint } from '../lesson';
import type { WorkspaceUnitFile, WorkspaceUnitSummary } from '../workspace-bridge';
import {
  buildEnrichedCourseFromDiscourse,
  compileArtifactToLectureCourse,
} from './compilers';
import {
  auditLexicalCompliance,
  auditOnboardingFormLocks,
  extractTargetBlank,
  generateInflectedSurfaceForms,
  matchesVocabLemma,
} from './lexicon-gate';
import { buildUnitPartitionPlan } from './partitioner';
import {
  ARCHETYPE_META,
  anchorDiscourseSchema,
  lessonBlueprintSchema,
  rawActivityDraftSchema,
  type AnchorDiscourse,
  type HarnessActivity,
  type HarnessScorecard,
  type JapaneseLessonArtifact,
  type LessonBlueprint,
  type RawActivityDraft,
  type UnitPartitionPlan,
} from './schema';
import {
  partitionSignature,
  readStageCheckpoint,
  writeHarnessArtifact,
  writeStageCheckpoint,
} from './storage';
import {
  auditJapaneseMcqHeuristics,
  computeOverallScore,
  evaluateCrossPhaseBinding,
  evaluateEncounterCoverage,
  simulateLessonPacing,
} from './structural-gate';
import {
  buildArchetypeTopologyPlan,
  regulateCorePacingBudget,
} from './topology';

export type HarnessModelCaller = (request: {
  stageName: string;
  system: string;
  input: Record<string, unknown>;
}) => Promise<unknown>;

const norm = (v: string) => v.normalize('NFKC').replace(/[\s「」『』。、！？!?.,]/gu, '');
const cleanJa = (s: string) =>
  Boolean(s) && /[ぁ-んァ-ヶ]/u.test(s) && isCleanJapaneseScript(s) && !/[＿_{}<>]|（\s*）/u.test(s);
const jpOption = (s: string) =>
  /^[\p{Script=Han}ぁ-ゖァ-ヶー々]+$/u.test(s) && isCleanJapaneseScript(s);

function hitsGrammarTerm(term: string, ja: string, key?: string) {
  const candidates = term
    .replace(/（[^）]*）|\[.*?\]/gu, '')
    .split(/[／・/〜～~]/u)
    .map((v) => v.trim())
    .filter((v) => v && jpOption(v) && !v.endsWith('形'));
  if (!candidates.length) return true;
  return candidates.some((v) => {
    const form = ja.includes(v)
      ? v
      : v.length >= 3 && /[うくすつぬぶむるいだ]$/u.test(v)
        ? v.slice(0, -1)
        : v;
    const start = key ? ja.indexOf(key) : 0;
    for (let pos = ja.indexOf(form); pos !== -1; pos = ja.indexOf(form, pos + 1)) {
      if (!key || (pos < start + key.length && start < pos + form.length)) return true;
    }
    return false;
  });
}

function phaseForDrill(d: LectureDrill): HarnessActivity['phase'] {
  if (d.round === 'diagnosis' || d.id.startsWith('start-')) return 'warmup';
  if (d.round === 'words') return 'vocab';
  if (d.round === 'guided') return 'grammar';
  if (d.round === 'mixed') return 'drill';
  if (d.listening || d.id.startsWith('retell-')) return 'listen';
  if (d.round === 'speaking') return 'roleplay';
  return 'exit';
}

function kindForSlot(slot: TeachingSlot): HarnessActivity['kind'] {
  if (slot.backup) return 'retry_backup';
  if (slot.drill.round === 'diagnosis' || slot.drill.id.startsWith('start-')) return 'diagnosis';
  if (slot.kind === 'word') return 'word_recall';
  if (slot.kind === 'listen') return 'multi_turn_listen';
  if (slot.drill.id.startsWith('retell-')) return 'discourse_retell';
  if (slot.kind === 'role') return 'roleplay_turn';
  if (slot.drill.round === 'exit') return slot.kind === 'open' ? 'exit_open' : 'exit_mcq';
  if (slot.drill.drillStage === 'full_choice') return 'full_sentence_choice';
  if (slot.drill.drillStage === 'mixed_choice') return 'mixed_sentence_choice';
  if (slot.drill.drillStage === 'progressive_fill') return 'progressive_fill';
  if (slot.drill.drillStage === 'error_repair' || slot.kind === 'repair') return 'error_repair';
  if (slot.drill.drillStage === 'independent_output') return 'independent_output';
  if (slot.drill.starMeta) return 'star_scramble';
  return slot.kind === 'open' ? 'grammar_open' : 'grammar_mcq';
}

function beginnerOnboardingGuardrails(partition: UnitPartitionPlan): string {
  if (partition.archetype !== 'beginner_onboarding' || !partition.onboarding) return '';
  const ob = partition.onboarding;
  return [
    '【零基础小白导入课专属约束（只认得五十音图）】',
    `- 本讲动机（先讲干嘛用）：${ob.whyLearnZh}`,
    `- 直觉模型：${ob.mentalModelZh}`,
    `- 已解锁词形范围：${ob.unlockedScopeZh}`,
    `- 严禁超前：${ob.forbiddenPatternsZh.join('；')}`,
    '- 严禁堆砌“连用形/未然形/体言/用言/五段活用”等枯燥语法术语；teacherTipZh 必须先用一句话大白话说明“这个表达是干嘛用的”，再用直觉口诀讲拼法。',
    '- 所有例句、对话、题干和选项保持简短清晰（6–24 字），严禁偷跑本课尚未解锁的动词变形。',
  ].join('\n');
}

function blueprintSystemPrompt(partition: UnitPartitionPlan): string {
  const meta = ARCHETYPE_META[partition.archetype];
  const beginnerRule = beginnerOnboardingGuardrails(partition);
  const regRule =
    partition.registerMode === 'dual_register_container'
      ? '【双语体容器要求】本讲存在书面/正式与口语语体差异。严禁把正式书面语法与随意口语终助词硬塞进同一个说话人的同一句话！请规划“正式书面材料（通知/邮件/评述）+ 口头讨论/反馈”的双轨 storyWorld。'
      : partition.registerMode === 'formal_discourse_and_discussion'
        ? '【高阶正式语篇要求】本讲围绕正式讨论/评述/方案审议展开，请设计具备立场提出、反方保留与折中结论的 storyWorld。'
        : '本讲以自然日常礼貌交际为主线。';
  const companionHint = partition.contrastCompanions.length
    ? `薄讲次对照强化：本讲附带对照表达「${partition.contrastCompanions.map((c) => c.title).join('、')}」，请在 encounterPlan 中体现与它的边界对比。`
    : '';
  const isBeginner = isBeginnerGrammarLevel(partition.level);
  return [
    isBeginner
      ? '你是日语全 AI 课程蓝图架构师。请严格根据给定的课纲分片（partition）设计整堂 90 分钟初级语法强化课的结构蓝图（P3+P4 合计 55 分钟：先整句选择并朗读正确句，分清后再渐进填空与改写）。'
      : '你是日语全 AI 课程蓝图架构师。请严格根据给定的课纲分片（partition）设计整堂 60 分钟课程的结构蓝图。',
    `本讲课型拓扑：${meta.labelZh}（${meta.levelBand}）。要求：${meta.discourseFormatZh}。认知重点：${meta.cognitiveFocusZh}。`,
    beginnerRule,
    regRule,
    companionHint,
    '你必须先设计一个有内在张力、首尾呼应的 storyWorld：包含角色 A/B、初始目标 initialGoalZh、中段阻碍/改口/条件变更 complicationZh（必须足够具体，以便后续命制跨轮听辨推理题！）、解决结果 resolutionZh，以及供课末独立迁移测验使用的完全不同场景 transferSettingZh。',
    '若故事需要 1–6 个超出当前级别但本场景必需的日常专名或名词，列在 allowedStoryNounsJa（纯日语词表）。',
    'coreVocabIds 从本讲 coreVocab/ambientVocab 中选 8–10 个最能驱动故事的原始 id（按教学顺序排列）。',
    'encounterPlan 为本讲每个语法和核心词规划 4 步接触轨迹（noticingFocusZh / controlledFocusZh / interleavedTrapZh / transferTaskZh）。',
    'openingJa/closeJa 必须是 100% 纯日语、平实克制、可直接朗读、不夹中文简化字。只返回纯 JSON 对象：',
    '{"goalZh":"课末可观察行为","openingJa":"日语开场","openingZh":"中文译文","closeJa":"日语收束","closeZh":"中文译文","coreVocabIds":["id1"],"outOfScopeZh":["本课禁讲边界"],"storyWorld":{"settingZh":"","roleA":"","roleB":"","initialGoalZh":"","complicationZh":"","resolutionZh":"","transferSettingZh":"","allowedStoryNounsJa":[]},"encounterPlan":[{"itemId":"","itemKind":"grammar|vocab","label":"","noticingFocusZh":"","controlledFocusZh":"","interleavedTrapZh":"","transferTaskZh":""}]}',
  ]
    .filter(Boolean)
    .join('\n');
}

function discourseSystemPrompt(partition: UnitPartitionPlan): string {
  const meta = ARCHETYPE_META[partition.archetype];
  const isBeginner = isBeginnerGrammarLevel(partition.level);
  const beginnerRule = beginnerOnboardingGuardrails(partition);
  const companionHint = partition.contrastCompanions.length
    ? `【强制对比要求】本讲 grammarGuides 必须至少有 1 组 minimalPairs 直接将本讲语法与对照表达「${partition.contrastCompanions.map((c) => c.title).join('、')}」放在对齐骨架中对比！`
    : '';
  const dualHint =
    partition.registerMode === 'dual_register_container'
      ? '【双语体隔离】正式书面语法放在 writtenNote 的正式段落中，口语/亲密语气放在对话 lines 中；切勿混入同一说话人的不自然句中！'
      : '';
  return [
    '你是日语课程主语篇与对比板书主创老师。请严格围绕蓝图 storyWorld 编写本堂课的唯一主语篇与语法精讲素材。',
    `课型要求：${meta.discourseFormatZh}。对话框行数控制在 ${meta.dialogueRange[0]}–${meta.dialogueRange[1]} 句（A/B 交替），在第 complicationTurnIndex 句（1 起）真实演出蓝图中的阻碍/改口/条件变化！`,
    beginnerRule,
    dualHint,
    meta.needsWrittenNote
      ? '本课为 N3–N1 课型，必须额外提供 writtenNote（含 labelZh、ja、zh、registerTipZh、registerTipJa（纯日语），以及 2–3 段 paragraphs 数组 [{ja, zh, focusNoteZh, focusNoteJa}]），用于口语讨论与正式书面材料对照。'
      : 'writtenNote 可省略。',
    companionHint,
    'STRICT i+1：除本讲目标词、目标语法、spiralAnchors 和 allowedStoryNounsJa 外，所有日语只能使用本级及以下最常见基础词，绝不夹带超纲生僻词，绝不出现中文简化字。',
    pairInstructions,
    isBeginner
      ? '每个 grammarGuides 元素须按原始 id 返回：teacherTipZh（简洁口语中文直击接续红线，最多 2 句、40–110 字）、teacherTipJa（100% 纯日语温和点拨，最多 2 句，严禁中文）、teacherTipTranslationZh（准确译文）、meaningJa（纯日语一句话核心含义）、structureJa（纯日语接续公式）、pitfallZh（中文一句避坑红线）、pitfallJa（纯日语一句避坑提醒，严禁中文）、ruleCards（最多 4 张接续卡片）、examples（3–5 组涵盖正例与形态变化的短例句）、comparisons（2–4 组骨架严格对齐的最小对比）。'
      : '每个 grammarGuides 元素须按原始 id 返回：teacherTipZh（简洁口语中文直击接续红线，最多 2 句、40–110 字）、teacherTipJa（100% 纯日语温和点拨，最多 2 句，严禁中文）、teacherTipTranslationZh（准确译文）、meaningJa（纯日语一句话核心含义）、structureJa（纯日语接续公式）、pitfallZh（中文一句避坑红线）、pitfallJa（纯日语一句避坑提醒，严禁中文）、ruleCards（最多 4 张接续卡片，含 posJa/posZh/ruleJa/ruleZh/highlight，*Ja 字段严禁夹带中文简化字）、examples（2 组不同人物/时态/场景的短例句）、comparisons（2 组骨架严格对齐的最小对比）。',
    'vocabCollocations 为 coreVocabIds 中每个词提供地道 2–3 词助词搭配块。',
    '只返回纯 JSON 对象：{"title":"","sceneZh":"","complicationTurnIndex":3,"lines":[{"speaker":"","role":"A","ja":"","kana":"","zh":"","grammarNote":"","patternBadge":""}],"writtenNote":{"labelZh":"","ja":"","zh":"","registerTipZh":"","registerTipJa":"","paragraphs":[{"ja":"","zh":"","focusNoteZh":"","focusNoteJa":""}]},"grammarGuides":[{"id":"","teacherTipZh":"","teacherTipJa":"","teacherTipTranslationZh":"","meaningJa":"","structureJa":"","pitfallZh":"","pitfallJa":"","ruleCards":[{"posJa":"","posZh":"","ruleJa":"","ruleZh":"","highlight":false}],"examples":[{"ja":"","zh":""}],"comparisons":[]}],"vocabCollocations":[{"id":"","ja":"","kana":"","zh":""}]}',
  ]
    .filter(Boolean)
    .join('\n');
}

function activitiesSystemPrompt(partition: UnitPartitionPlan): string {
  const beginnerRule = beginnerOnboardingGuardrails(partition);
  const isBeginner = isBeginnerGrammarLevel(partition.level);
  return [
    `你是 ${partition.level} 级日语课的出题与情景编排老师。只输出 {"items":[...]}。每个任务按 slots 中的 n 原样返回一次，不得合并。`,
    beginnerRule,
    '严格遵循 storyWorld、encounterPlan 和 discourse，但例句不得照搬课文或语法示例原句。STRICT i+1：除目标词/语法与 allowedStoryNounsJa 外，只用本级及以下基础词。',
    ...(isBeginner
      ? [
          '【N0–N4 整句选择优先规范】凡 slot 标注 fullSentenceChoice=true 时，必须设置 "fullSentenceChoice":true，"ja" 填唯一符合本题情境的完整日语句子，"wrong" 填 1–2 个在另一场景下完全自然的完整日语干扰句，同时填 "decisiveClueZh" 说明决定答案的条件。' +
            fullSentenceQuestionInstructions,
          '【渐进无选项填空 · progressive_fill】不要输出 wrong 数组！用 markedJa 精确标出挖空处，同时提供 shortMarkedJa 作为卡壳时缩短空格的脚手架；长空题请挖空句尾或否定谓语，轮换挖空位置。',
        ]
      : []),
    '【重要结构升级 · 方括号精确挖空】普通 gap、repair、word 题一律优先使用 markedJa 字段，用一对英文方括号 [...] 精确包住要挖空的那唯一一处目标词块（例如："日曜日に友達と公園[に]行きます。" 或 "この機械が[動かない]んです。"）！即使句中别处也出现「に/で/は」，只要用方括号标出就不会歧义！',
    'word（无选项回忆填空）：目标词在句中可用词典原形，也可用该词的自然活用形（如 動かない / 買った）。同时写 say（不泄露目标词/读音的日语线索）、zh（线索中文译文）、why（中文搭配解释）。禁止写 wrong 或选择指令！',
    'gap / repair（选择题）：同时给 wrong（2–3 个同粒度、真实存在但本语境不成立的干扰项）。' +
      questionInstructions,
    'listen（跨轮听辨推理题）：给出 evidenceLines（1-based 行号数组，如 [2,4]），优先考查中段阻碍、改口、说话人意图与最终解决办法（而非机械翻译单句！）。错误选项禁止直接复制同一说话人在其他台词中说过的真实陈述！',
    'role（六轮共 12 项）：两项为一轮（第一项对方开口，第二项自然追问/条件变更）。第 4 轮必须引入突发条件变更，第 6 轮必须撤掉模板迁移到 transferSettingZh！每项含 partnerJa、partnerZh、zh、ja、why。',
    'open 和 role 可附 detail 对象 {"kana":"","translation":"","chunks":[{"ja":"","noteJa":"","zh":""}],"pointZh":"","pointJa":"","variation":{"ja":"","noteJa":"","zh":""}}。所有日语字段禁止夹杂简化字。每题必须有 why 和 whyJa。',
    'exit（独立测验）不得在 zh/hint 中泄露目标语法名或答案。',
  ].join('\n');
}

function defaultBlueprintFallback(partition: UnitPartitionPlan): LessonBlueprint {
  const firstG = partition.grammarTargets[0];
  return {
    goalZh: `课末不看提示，能用日语运用「${partition.grammarTargets.map((g) => g.title).join('・')}」在真实场景中说明情况并回应追问。`,
    openingJa: 'こんにちは。今日もいっしょに練習しましょう。まず、知っている言葉で一文言ってみてください。',
    openingZh: '你好，今天一起练习。先试着用你会的日语说一句话。',
    closeJa: '今日の表現を、自分の生活でも使ってみましょう。',
    closeZh: '试着把今天学到的表达用在自己的生活场景里。',
    coreVocabIds: partition.coreVocab.map((v) => v.id),
    outOfScopeZh: ['不展开超出本课级别的完整活用表或敬语体系。'],
    storyWorld: {
      settingZh: `围绕「${partition.theme}」的真实生活沟通场景`,
      roleA: '林',
      roleB: '佐藤',
      initialGoalZh: `表达「${firstG?.meaningZh || partition.theme}」并完成交流`,
      complicationZh: '中途时间或条件发生变化，需要双方核对并调整方案。',
      resolutionZh: '双方重新确认细节并达成一致。',
      transferSettingZh: `换一个新地点与人物，独立运用「${firstG?.title || partition.theme}」完成沟通`,
      allowedStoryNounsJa: [],
    },
    encounterPlan: partition.grammarTargets.map((g) => ({
      itemId: g.id,
      itemKind: 'grammar' as const,
      label: g.title,
      noticingFocusZh: `在对话与最小对比中感知「${g.title}」的语用差异`,
      controlledFocusZh: `完成「${g.structure}」的精确接续填空与词类变换`,
      interleavedTrapZh: `辨析「${g.pitfallZh || g.usageNoteZh}」`,
      transferTaskZh: `在新情境中无提示独立使用「${g.title}」`,
    })),
  };
}

function parseRawDiscourse(raw: unknown, partition: UnitPartitionPlan): AnchorDiscourse {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawLines = Array.isArray(obj.lines) ? obj.lines : [];
  const lines: AnchorDiscourse['lines'] = [];
  for (let i = 0; i < rawLines.length && lines.length < 12; i++) {
    const l = rawLines[i] as Record<string, unknown>;
    if (!l || typeof l.ja !== 'string' || typeof l.zh !== 'string') continue;
    const role: 'A' | 'B' =
      typeof l.role === 'string' && l.role.toUpperCase() === 'B'
        ? 'B'
        : typeof l.role === 'string' && l.role.toUpperCase() === 'A'
          ? 'A'
          : i % 2 === 0
            ? 'A'
            : 'B';
    const badge = typeof l.patternBadge === 'string' && l.patternBadge.trim() ? l.patternBadge.trim() : undefined;
    const matched = badge
      ? partition.grammarTargets.find(
          (g) =>
            badge.includes(g.title.replace(/[〜～~（）()]/gu, '')) ||
            g.title.includes(badge.replace(/[〜～~（）()]/gu, '')),
        )
      : undefined;
    lines.push({
      speaker: typeof l.speaker === 'string' && l.speaker.trim() ? l.speaker.trim() : role === 'A' ? '林' : '佐藤',
      role,
      ja: l.ja.trim().slice(0, 220),
      ...(typeof l.kana === 'string' && l.kana.trim() ? { kana: l.kana.trim().slice(0, 300) } : {}),
      zh: l.zh.trim().slice(0, 260),
      grammarNote:
        typeof l.grammarNote === 'string' && l.grammarNote.trim().length >= 2
          ? l.grammarNote.trim().slice(0, 320)
          : '日常自然衔接与礼貌表达。',
      ...(badge ? { patternBadge: badge.slice(0, 60) } : {}),
      ...(matched ? { itemId: matched.id } : {}),
    });
  }
  const rawGuides = Array.isArray(obj.grammarGuides)
    ? obj.grammarGuides
    : Array.isArray(obj.grammarTips)
      ? obj.grammarTips
      : [];
  const cleanJaField = (val: unknown, maxLen: number): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    if (!trimmed || !isCleanJapaneseScript(trimmed) || CLEAN_JA_LEAK_RE.test(trimmed)) return undefined;
    return trimmed.slice(0, maxLen);
  };
  const grammarGuides: AnchorDiscourse['grammarGuides'] = partition.grammarTargets.map((g) => {
    const match = rawGuides.find((x) => (x as { id?: unknown } | null)?.id === g.id) as
      | Record<string, unknown>
      | undefined;
    const examples = Array.isArray(match?.examples)
      ? match.examples
          .filter(
            (e): e is { ja: string; zh: string } =>
              Boolean(e) &&
              typeof e === 'object' &&
              typeof (e as { ja?: unknown }).ja === 'string' &&
              typeof (e as { zh?: unknown }).zh === 'string' &&
              isCleanJapaneseScript((e as { ja: string }).ja),
          )
          .slice(0, 3)
      : [];
    const pairs = parseContrasts(match?.comparisons, g.title);
    const tipJa = cleanJaField(match?.teacherTipJa, 320);
    const meaningJa = cleanJaField(match?.meaningJa, 180);
    const structureJa = cleanJaField(match?.structureJa, 180);
    const pitfallJa = cleanJaField(match?.pitfallJa, 240);
    const pitfallZh =
      typeof match?.pitfallZh === 'string' && match.pitfallZh.trim()
        ? match.pitfallZh.trim().slice(0, 240)
        : undefined;
    const ruleCards = Array.isArray(match?.ruleCards)
      ? match.ruleCards
          .flatMap((rc) => {
            const rec = rc as Record<string, unknown> | null;
            if (!rec || typeof rec !== 'object') return [];
            const posJa = cleanJaField(rec.posJa, 60);
            const ruleJa = cleanJaField(rec.ruleJa, 160);
            const posZh = typeof rec.posZh === 'string' ? rec.posZh.trim().slice(0, 60) : '';
            const ruleZh = typeof rec.ruleZh === 'string' ? rec.ruleZh.trim().slice(0, 160) : '';
            if (!posJa || !ruleJa || !posZh || !ruleZh) return [];
            return [
              {
                posJa,
                posZh,
                ruleJa,
                ruleZh,
                ...(typeof rec.highlight === 'boolean' ? { highlight: rec.highlight } : {}),
              },
            ];
          })
          .slice(0, 4)
      : undefined;
    return {
      id: g.id,
      teacherTipZh:
        typeof match?.teacherTipZh === 'string' && match.teacherTipZh.trim().length >= 2
          ? match.teacherTipZh.trim().slice(0, 420)
          : g.usageNoteZh || g.explanationZh,
      ...(tipJa ? { teacherTipJa: tipJa } : {}),
      ...(typeof match?.teacherTipTranslationZh === 'string' && match.teacherTipTranslationZh.trim()
        ? { teacherTipTranslationZh: match.teacherTipTranslationZh.trim().slice(0, 420) }
        : {}),
      ...(meaningJa ? { meaningJa } : {}),
      ...(structureJa ? { structureJa } : {}),
      ...(pitfallZh ? { pitfallZh } : {}),
      ...(pitfallJa ? { pitfallJa } : {}),
      ...(ruleCards && ruleCards.length > 0 ? { ruleCards } : {}),
      examples: examples.length ? examples : [{ ja: g.exampleJa, zh: g.exampleZh }],
      minimalPairs: pairs,
    };
  });

  const rawColl = Array.isArray(obj.vocabCollocations) ? obj.vocabCollocations : [];
  const vocabCollocations: AnchorDiscourse['vocabCollocations'] = rawColl.flatMap((c) => {
    const rec = c as Record<string, unknown>;
    if (
      !rec ||
      typeof rec.id !== 'string' ||
      typeof rec.ja !== 'string' ||
      typeof rec.zh !== 'string' ||
      !isCleanJapaneseScript(rec.ja)
    )
      return [];
    return [
      {
        id: rec.id.trim(),
        ja: rec.ja.trim().slice(0, 60),
        ...(typeof rec.kana === 'string' && rec.kana.trim() ? { kana: rec.kana.trim().slice(0, 80) } : {}),
        zh: rec.zh.trim().slice(0, 80),
      },
    ];
  });

  const wn = obj.writtenNote as Record<string, unknown> | undefined;
  let writtenNote: AnchorDiscourse['writtenNote'];
  if (
    wn &&
    typeof wn.labelZh === 'string' &&
    typeof wn.ja === 'string' &&
    typeof wn.zh === 'string' &&
    isCleanJapaneseScript(wn.ja)
  ) {
    const rawParas = Array.isArray(wn.paragraphs) ? wn.paragraphs : [];
    const paragraphs = rawParas
      .flatMap((p) => {
        const rec = p as Record<string, unknown>;
        if (
          !rec ||
          typeof rec.ja !== 'string' ||
          typeof rec.zh !== 'string' ||
          !isCleanJapaneseScript(rec.ja)
        )
          return [];
        const focusNoteJa = cleanJaField(rec.focusNoteJa, 200);
        return [
          {
            ja: rec.ja.trim().slice(0, 260),
            zh: rec.zh.trim().slice(0, 280),
            ...(typeof rec.focusNoteZh === 'string' && rec.focusNoteZh.trim()
              ? { focusNoteZh: rec.focusNoteZh.trim().slice(0, 200) }
              : {}),
            ...(focusNoteJa ? { focusNoteJa } : {}),
          },
        ];
      })
      .slice(0, 4);
    const registerTipJa = cleanJaField(wn.registerTipJa, 240);
    writtenNote = {
      labelZh: wn.labelZh.trim().slice(0, 80),
      ja: wn.ja.trim().slice(0, 480),
      zh: wn.zh.trim().slice(0, 520),
      ...(paragraphs.length ? { paragraphs } : {}),
      ...(typeof wn.registerTipZh === 'string' && wn.registerTipZh.trim()
        ? { registerTipZh: wn.registerTipZh.trim().slice(0, 240) }
        : {}),
      ...(registerTipJa ? { registerTipJa } : {}),
    };
  } else if (ARCHETYPE_META[partition.archetype].needsWrittenNote && partition.grammarTargets[0]) {
    const fg = partition.grammarTargets[0];
    writtenNote = {
      labelZh: partition.archetype === 'discourse_pragmatics' ? '正式评述节选' : '书面通知摘录',
      ja: fg.exampleJa,
      zh: fg.exampleZh,
      paragraphs: [
        {
          ja: fg.exampleJa,
          zh: fg.exampleZh,
          focusNoteZh: `关注「${fg.title}」在书面语体中的接续与语气。`,
        },
      ],
      registerTipZh: '请对比这段书面表达与下方口头对话的用词与正式度差异。',
    };
  }

  const complicationTurnIndex = Math.max(
    1,
    Math.min(Math.max(1, lines.length), Number(obj.complicationTurnIndex) || Math.ceil(lines.length / 2)),
  );

  return anchorDiscourseSchema.parse({
    title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 120) : partition.theme,
    sceneZh:
      typeof obj.sceneZh === 'string' && obj.sceneZh.trim().length >= 2
        ? obj.sceneZh.trim().slice(0, 320)
        : `围绕「${partition.theme}」的互动场景。`,
    complicationTurnIndex,
    lines,
    ...(writtenNote ? { writtenNote } : {}),
    grammarGuides,
    vocabCollocations,
  });
}

function validateAndBuildActivity(
  course: LectureCourse,
  unit: WorkspaceUnitFile,
  slot: TeachingSlot,
  raw: unknown,
  used: Set<string>,
  curriculumRoot: string,
  allowedWords: Set<string>,
  provenance: HarnessActivity['provenance'],
): { activity: HarnessActivity } | { error: string; draft: RawActivityDraft | unknown } {
  const parsed = rawActivityDraftSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      error: `[Gate A] 字段格式不完整：${parsed.error.issues[0]?.path.join('.') || 'root'}`,
      draft: raw,
    };
  }
  const a = parsed.data;
  if (a.n !== slot.n) return { error: '[Gate A] 任务编号 n 不匹配。', draft: raw };
  const d = slot.drill;
  const vocabItem = unit.vocab.find((v) => v.id === d.itemId);

  const out: LectureDrill = {
    id: d.id,
    itemId: d.itemId,
    itemKind: d.itemKind,
    term: d.term,
    round: d.round,
    meaningZh: d.meaningZh,
    reading: d.reading,
    category: 'connection',
    ai: true,
    reasonJa: a.whyJa && cleanJa(a.whyJa) ? a.whyJa : undefined,
    accept: [],
    prompt: { ja: '', zh: a.zh },
    explanation: a.why,
    expectedSeconds: d.expectedSeconds,
    instructionJa: a.say && cleanJa(a.say) ? a.say : undefined,
    hintZh: d.round === 'exit' ? undefined : a.hint || undefined,
    drillStage: d.drillStage,
    fullSentenceChoice: d.fullSentenceChoice,
    contrastGroupId: a.contrastGroupId || d.contrastGroupId,
    contrastDirection: a.contrastDirection || d.contrastDirection,
    decisiveClueZh: a.decisiveClueZh || d.decisiveClueZh,
    requiresReadAloud: d.requiresReadAloud,
    crossLessonRetest: d.crossLessonRetest,
  };

  let evidenceLines: number[] | undefined;
  let requiresCrossTurnInference = false;
  const jaForLexicalCheck: string[] = [];

  if (slot.kind === 'listen') {
    const ev = (
      a.evidenceLines?.length
        ? [...new Set(a.evidenceLines)]
        : a.line
          ? [a.line]
          : []
    ).sort((x, y) => x - y);
    const key = (a.key ?? '').trim();
    const wrong = a.wrong ?? [];
    const mcq = auditJapaneseMcqHeuristics({
      stemJa: '',
      promptZh: a.zh,
      key,
      wrong,
      isJapaneseChoices: false,
      dialogueLines: course.dialogue.lines,
      evidenceLines: ev,
    });
    if (!mcq.ok) return { error: `[Gate A] ${mcq.reasons.join('；')}`, draft: raw };
    if (a.quote) {
      const joined = ev.map((idx) => norm(course.dialogue.lines[idx - 1]?.ja || '')).join('');
      if (norm(a.quote).length >= 2 && !joined.includes(norm(a.quote))) {
        return { error: '[Gate A] quote 与 evidenceLines 指向的台词不一致。', draft: raw };
      }
    }
    evidenceLines = ev;
    requiresCrossTurnInference = ev.length >= 2;
    out.listening = true;
    out.focusLine = ev[0] - 1;
    out.accept = [key];
    out.choices = sampler(215 + a.n)([key, ...wrong.slice(0, 3)]);
    const lineRef =
      ev.length > 1 ? `第 ${ev.join('、')} 句` : `第 ${ev[0]} 句`;
    const quoteSample = course.dialogue.lines[ev[0] - 1]?.ja || '';
    out.explanation = `${lineRef}「${quoteSample}」${a.why}`;
  } else if (slot.kind === 'open' || slot.kind === 'role') {
    const ja = (a.ja ?? a.markedJa?.replace(/[[\]［］]/gu, '') ?? '').trim();
    if (!cleanJa(ja) || ja.length > (course.level === 'N5' ? 56 : course.level === 'N4' ? 84 : 150)) {
      return { error: '[Gate A] 请使用适合当前级别的简短完整日语回答范例。', draft: raw };
    }
    if (used.has(norm(ja))) {
      return { error: '[Gate A] 与课文、示范或其他题重复，请换新情境。', draft: raw };
    }
    out.open = true;
    if (a.detail && validDetail(a.detail, ja)) out.answerGuide = a.detail;
    out.accept = [ja];
    jaForLexicalCheck.push(ja);

    if (slot.kind === 'role') {
      if (
        !a.partnerJa ||
        !cleanJa(a.partnerJa) ||
        !a.partnerZh ||
        a.partnerJa === ja ||
        used.has('partner:' + norm(a.partnerJa))
      ) {
        return { error: '[Gate A] 情景对话需要不同的 partnerJa 与中文翻译 partnerZh。', draft: raw };
      }
      out.partner = { ja: a.partnerJa, zh: a.partnerZh };
      jaForLexicalCheck.push(a.partnerJa);
    } else if (d.round === 'guided' && !hitsGrammarTerm(d.term, ja)) {
      return { error: `[Gate A] 参考回答未包含目标语法「${d.term}」。`, draft: raw };
    }
    } else if (d.fullSentenceChoice || a.fullSentenceChoice) {
      const correctJa = (a.ja ?? a.markedJa?.replace(/[[\]［］]/gu, '') ?? '').trim();
      const wrong = (a.wrong ?? []).map((w) => w.trim()).filter(Boolean);
      if (!cleanJa(correctJa) || correctJa.length > (course.level === 'N5' ? 68 : course.level === 'N4' ? 96 : 150)) {
        return { error: '[Gate A] 整句选择题正确句须为适合当前级别的完整自然日语句子。', draft: raw };
      }
      if (wrong.length < 1 || !wrong.every(cleanJa)) {
        return { error: '[Gate A] 整句选择题至少需要 1–2 个完整的自然日语干扰句。', draft: raw };
      }
      if (used.has(norm(correctJa))) {
        return { error: '[Gate A] 与课文、示范或其他题重复，请换新情境。', draft: raw };
      }
      const mcq = auditJapaneseMcqHeuristics({
        stemJa: '',
        promptZh: a.zh,
        key: correctJa,
        wrong,
        isJapaneseChoices: true,
      });
      const filteredReasons =
        wrong.length === 1
          ? mcq.reasons.filter((r) => !r.includes('至少需要 2 个'))
          : mcq.reasons;
      if (filteredReasons.length) {
        return { error: `[Gate A] ${filteredReasons.join('；')}`, draft: raw };
      }
      out.fullSentenceChoice = true;
      out.japaneseChoices = true;
      out.requiresReadAloud = true;
      out.choices = sampler(a.n * 37 + 5)([correctJa, ...wrong.slice(0, 2)]);
      out.accept = [correctJa];
      out.prompt.ja = '';
      out.explanation = `${correctJa} ${a.why}`;
      jaForLexicalCheck.push(correctJa, ...wrong);
    } else {
    const extracted = extractTargetBlank({
      markedJa: a.markedJa,
      ja: a.ja,
      key: a.key,
      occurrence: a.occurrence,
    });
    if ('error' in extracted) return { error: `[Gate A] ${extracted.error}`, draft: raw };
    const { fullJa, maskedJa, key } = extracted;
    if (!cleanJa(fullJa) || fullJa.length > (course.level === 'N5' ? 56 : course.level === 'N4' ? 84 : 150)) {
      return { error: '[Gate A] 日文原句长度超出本级范围或含非法字符。', draft: raw };
    }
    if (!jpOption(key)) return { error: '[Gate A] 挖空目标必须为纯日文词块。', draft: raw };
    if (used.has(norm(fullJa))) {
      return { error: '[Gate A] 与课文、示范或其他题重复，请换新情境。', draft: raw };
    }
    jaForLexicalCheck.push(fullJa);

    if (slot.kind === 'word') {
      const okLemma = matchesVocabLemma(key, d.term, d.reading || d.term, vocabItem?.forms);
      if (!okLemma) {
        return {
          error: `[Gate A] 单词填空目标「${key}」不是「${d.term}（${d.reading || ''}）」的原形或合法活用形。`,
          draft: raw,
        };
      }
      const surfaceForms = [...generateInflectedSurfaceForms(d.term, d.reading || d.term, vocabItem?.forms)];
      out.prompt.ja = maskedJa;
      out.prompt.zh = recallInstruction;
      out.accept = [...new Set([key, d.term, ...(d.reading ? [d.reading] : []), ...surfaceForms.slice(0, 4)])].slice(0, 8);
      out.explanation = `「${fullJa}」${a.why}`;
      if (out.instructionJa) {
        if (
          !wordClueOK(out.instructionJa, d.term, d.reading) ||
          !wordClueOK(out.instructionJa, key) ||
          /选出|选择|选项/u.test(a.zh) ||
          a.zh.includes(d.term) ||
          a.zh.includes(key) ||
          (d.reading && a.zh.includes(d.reading))
        ) {
          return { error: '[Gate A] 词汇线索泄露了目标词、活用形或读音，或出现“选择”字样。', draft: raw };
        }
        out.wordClue = { ja: out.instructionJa, zh: a.zh };
        jaForLexicalCheck.push(out.instructionJa);
      }
      out.instructionJa = undefined;
      out.hintZh = d.meaningZh;
    } else {
      if (!hitsGrammarTerm(d.term, fullJa, key)) {
        return { error: `[Gate A] 挖空位置未准确考查目标语法「${d.term}」。`, draft: raw };
      }
      const wrong = a.wrong ?? [];
      const isProgressiveFill = d.drillStage === 'progressive_fill';
      if (wrong.length && !isProgressiveFill) {
        if (!wrong.every(jpOption) || wrong.some((w) => a.alt?.includes(w))) {
          return { error: '[Gate A] 干扰项必须为纯日文且不可与可接受答案重合。', draft: raw };
        }
        const mcq = auditJapaneseMcqHeuristics({
          stemJa: maskedJa,
          promptZh: a.zh,
          key,
          wrong,
          isJapaneseChoices: true,
        });
        if (!mcq.ok) return { error: `[Gate A] ${mcq.reasons.join('；')}`, draft: raw };
        out.choices = sampler(a.n * 37 + 2)([key, ...wrong.slice(0, 3)]);
        out.japaneseChoices = true;
      } else if (!isProgressiveFill && (d.round !== 'exit' || slot.backup)) {
        return { error: '[Gate A] 随堂与备用选择题缺少干扰项 wrong。', draft: raw };
      }
      if (isProgressiveFill && a.shortMarkedJa) {
        const sb = extractTargetBlank({ markedJa: a.shortMarkedJa });
        if (!('error' in sb)) {
          out.shortBlank = {
            promptJa: sb.maskedJa,
            accept: [sb.key],
            hintZh: a.hint || undefined,
          };
        }
      }
      out.prompt.ja = maskedJa;
      out.accept = wrong.length && !isProgressiveFill ? [key] : [key, ...(a.alt ?? []).filter(jpOption)];
      out.explanation = `「${fullJa}」${a.why}`;
    }
  }

  if (out.instructionJa) jaForLexicalCheck.push(out.instructionJa);
  if (out.reasonJa) {
    const reasonCheck = auditLexicalCompliance(
      [out.reasonJa],
      course.level,
      curriculumRoot,
      allowedWords,
    );
    if (reasonCheck.dirtyScriptLines.length) {
      out.reasonJa = undefined;
    }
  }

  // Gate B: Morphological i+1 Lexical, Script Compliance & N0 Unlocked-Form Locks
  const onboardingViolations = auditOnboardingFormLocks(jaForLexicalCheck, unit.onboarding);
  if (onboardingViolations.length) {
    return { error: `[Gate A] ${onboardingViolations[0]}`, draft: raw };
  }
  const lexical = auditLexicalCompliance(
    jaForLexicalCheck,
    course.level,
    curriculumRoot,
    allowedWords,
  );
  if (lexical.dirtyScriptLines.length) {
    return { error: '[Gate B] 日语字段混入非法简化字或占位符。', draft: raw };
  }
  if (lexical.outOfLevelTokens.length) {
    const desc = lexical.outOfLevelTokens
      .slice(0, 4)
      .map((t) => `${t.token}(${t.detectedLevel})`)
      .join('、');
    return { error: `[Gate B] 出现超纲词汇（${desc}），请改用 ${course.level} 及以下基础词。`, draft: raw };
  }

  if (used.has('q:' + norm(out.prompt.zh + out.prompt.ja))) {
    return { error: '[Gate A] 与另一道题题干完全重复。', draft: raw };
  }

  return {
    activity: {
      slotId: d.id,
      phase: phaseForDrill(d),
      kind: kindForSlot(slot),
      itemId: d.itemId,
      term: d.term,
      ...(slot.backup ? { isBackup: true } : {}),
      provenance,
      ...(evidenceLines ? { evidenceLines } : {}),
      requiresCrossTurnInference,
      gateNotes: [],
      drill: out,
    },
  };
}

function asItemArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
    return (raw as { items: unknown[] }).items;
  }
  return [];
}

export async function runJapaneseLessonHarness(opts: {
  unit: WorkspaceUnitFile;
  part: number;
  catalog: WorkspaceUnitSummary[];
  prevUnit?: WorkspaceUnitFile | null;
  baseCourse: LectureCourse;
  guideOutlineText?: string;
  dueReviews?: DueReviewHint[];
  focus?: string;
  curriculumRoot: string;
  caller: HarnessModelCaller;
  signal: AbortSignal;
  report?: (message: string) => void;
  resumeCheckpoints?: boolean;
  dataDir?: string;
}): Promise<{ artifact: JapaneseLessonArtifact; course: LectureCourse }> {
  const {
    unit,
    part,
    catalog,
    prevUnit,
    baseCourse,
    guideOutlineText,
    dueReviews = [],
    focus = '',
    curriculumRoot,
    caller,
    signal,
    report = () => {},
    resumeCheckpoints = false,
    dataDir,
  } = opts;

  const signature = partitionSignature(baseCourse);
  const saveStage = (name: string, payload: unknown) =>
    writeStageCheckpoint(unit.unit_id, part, name, payload, dataDir);

  // Stage 0: Partition & Archetype Selection
  report('Stage 0 · 词性均衡分课与课型拓扑选择');
  const partition = buildUnitPartitionPlan(unit, part, catalog, prevUnit, dueReviews);
  await saveStage('0_partition.json', partition);

  // Stage 1: Lesson Blueprint & Story World
  let blueprint = resumeCheckpoints
    ? await readStageCheckpoint(unit.unit_id, part, '1_blueprint.json', lessonBlueprintSchema, dataDir)
    : null;
  if (!blueprint) {
    report(`Stage 1 · 设计「${ARCHETYPE_META[partition.archetype].labelZh}」故事蓝图与接触矩阵`);
    signal.throwIfAborted();
    try {
      const rawBp = await caller({
        stageName: 'blueprint',
        system: blueprintSystemPrompt(partition),
        input: {
          partition,
          focus,
          guideOutline: guideOutlineText?.slice(0, 1800),
        },
      });
      const parsed = lessonBlueprintSchema.safeParse(rawBp);
      if (parsed.success) {
        const validVocabIds = new Set(unit.vocab.map((v) => v.id));
        const core = [...new Set(parsed.data.coreVocabIds)].filter((id) => validVocabIds.has(id)).slice(0, 10);
        blueprint = {
          ...parsed.data,
          coreVocabIds: core.length ? core : partition.coreVocab.map((v) => v.id),
        };
      }
    } catch {
      signal.throwIfAborted();
    }
    if (!blueprint) blueprint = defaultBlueprintFallback(partition);
    await saveStage('1_blueprint.json', blueprint);
  }

  const allowedWords = new Set<string>([
    ...unit.vocab.flatMap((v) => [v.word, v.reading]),
    ...partition.spiralAnchors.map((a) => a.label),
    ...blueprint.storyWorld.allowedStoryNounsJa,
  ]);

  // Stage 2: Anchor Discourse & Minimal Contrast Pairs
  let discourse = resumeCheckpoints
    ? await readStageCheckpoint(unit.unit_id, part, '2_discourse.json', anchorDiscourseSchema, dataDir)
    : null;
  if (!discourse) {
    report('Stage 2 · 编写主语篇（含中段转折）与骨架对齐易混对比板书');
    signal.throwIfAborted();
    const rawDiscourse = await caller({
      stageName: 'discourse',
      system: discourseSystemPrompt(partition),
      input: { partition, blueprint, focus },
    });
    discourse = parseRawDiscourse(rawDiscourse, partition);

    // Check Gate B & minimal pair completeness; perform 1 targeted Stage-2 refinement if needed.
    const missingPairs = discourse.grammarGuides.filter((g) => g.minimalPairs.length < 2);
    const lexCheck = auditLexicalCompliance(
      [
        ...discourse.lines.map((l) => l.ja),
        ...discourse.grammarGuides.flatMap((g) => [g.meaningJa, g.pitfallJa].filter((s): s is string => Boolean(s))),
        ...(discourse.writtenNote?.paragraphs ?? [])
          .map((p) => p.focusNoteJa)
          .filter((s): s is string => Boolean(s)),
      ],
      unit.level,
      curriculumRoot,
      allowedWords,
    );
    if (missingPairs.length || lexCheck.outOfLevelTokens.length) {
      report('Stage 2 · 补写缺失对比例句并校准 i+1 词表');
      try {
        const refined = await caller({
          stageName: 'discourse-refine',
          system:
            pairInstructions +
            ' 只输出 {"items":[{"id":"原始语法ID","comparisons":[两组对比]}]}。严格遵守 i+1 词汇范围。',
          input: {
            level: unit.level,
            scene: discourse.sceneZh,
            outOfLevelTokens: lexCheck.outOfLevelTokens.slice(0, 6),
            points: missingPairs.map((mg) => {
              const target = partition.grammarTargets.find((g) => g.id === mg.id)!;
              return {
                id: mg.id,
                term: target.title,
                meaning: target.meaningZh,
                structure: target.structure,
                trap: target.pitfallZh,
                missing: 2 - mg.minimalPairs.length,
              };
            }),
          },
        });
        const items = asItemArray(refined);
        discourse = {
          ...discourse,
          grammarGuides: discourse.grammarGuides.map((gg) => {
            if (gg.minimalPairs.length >= 2) return gg;
            const row = items.find((r) => (r as { id?: unknown } | null)?.id === gg.id) as
              | { comparisons?: unknown[] }
              | undefined;
            if (!Array.isArray(row?.comparisons)) return gg;
            const target = partition.grammarTargets.find((t) => t.id === gg.id);
            const merged = parseContrasts(
              [...gg.minimalPairs, ...row.comparisons],
              target?.title || '',
            );
            return { ...gg, minimalPairs: merged };
          }),
        };
      } catch {
        signal.throwIfAborted();
      }
    }
    await saveStage('2_discourse.json', discourse);
  }

  // Enrich base course with Stage 1+2 and compile archetype-specific dynamic topology & 3 waves
  const stage2Course = buildEnrichedCourseFromDiscourse(baseCourse, {
    archetype: partition.archetype,
    blueprint,
    discourse,
  });
  const topologyPlan = buildArchetypeTopologyPlan({
    partition,
    blueprint,
    discourse,
    stage2Course,
  });
  const allSlots = topologyPlan.allSlots;

  // Stage 3: Sequential 3-Wave Context-Threaded Drafting (wave-level checkpoints)
  const waveCheckpointSchema = z.object({
    completedWaves: z.array(z.number().int().min(1).max(3)).default([]),
    drafts: z.record(z.string(), z.unknown()).default({}),
  });
  const flatDraftMapSchema = z.record(z.string(), z.unknown());

  let completedWaves = new Set<number>();
  let rawDraftMap: Record<string, unknown> = {};
  if (resumeCheckpoints) {
    const ck = await readStageCheckpoint(
      unit.unit_id,
      part,
      '3_activities.json',
      waveCheckpointSchema,
      dataDir,
    );
    if (ck && (ck.completedWaves.length > 0 || Object.keys(ck.drafts).length > 0)) {
      completedWaves = new Set(ck.completedWaves);
      rawDraftMap = { ...ck.drafts };
    } else {
      const legacyFlat = await readStageCheckpoint(
        unit.unit_id,
        part,
        '3_activities.json',
        flatDraftMapSchema,
        dataDir,
      );
      if (legacyFlat) {
        rawDraftMap = { ...legacyFlat };
        completedWaves = new Set([1, 2, 3]);
      }
    }
  }

  const persistWaveState = () =>
    saveStage('3_activities.json', {
      completedWaves: [...completedWaves].sort((a, b) => a - b),
      drafts: rawDraftMap,
    });

  const baseDraftContext = {
    course: [unit.unit_id, part, unit.level, unit.title],
    archetype: partition.archetype,
    registerMode: partition.registerMode,
    storyWorld: blueprint.storyWorld,
    encounterPlan: blueprint.encounterPlan,
    spiralAnchors: partition.spiralAnchors,
    contrastCompanions: partition.contrastCompanions,
    focus,
    periods: isBeginnerGrammarLevel(unit.level) ? beginnerPeriods : periods,
    vocab: partition.coreVocab.map((v) => v.word),
    grammar: partition.grammarTargets.map((g) => ({
      title: g.title,
      structure: g.structure,
      meaning: g.meaningZh,
      pitfall: g.pitfallZh,
      register: g.register,
    })),
    dialogue: discourse.lines.map((l, idx) => ({
      line: idx + 1,
      speaker: l.speaker,
      ja: l.ja,
      zh: l.zh,
    })),
    ...(discourse.writtenNote ? { writtenNote: discourse.writtenNote } : {}),
  };

  const extractWaveContext = (waveNum: 1 | 2) => {
    const waveSlots = topologyPlan.waves.find((w) => w.wave === waveNum)?.slots ?? [];
    const pickText = (rec: unknown) => {
      const r = rec as Record<string, unknown> | undefined;
      if (!r) return '';
      if (typeof r.markedJa === 'string') return r.markedJa.replace(/[[\]［］]/gu, '');
      if (typeof r.ja === 'string') return r.ja;
      return '';
    };
    if (waveNum === 1) {
      return {
        vocabSentences: waveSlots
          .filter((s) => s.kind === 'word')
          .map((s) => ({ word: s.drill.term, ja: pickText(rawDraftMap[String(s.n)]) }))
          .filter((x) => x.ja),
        guidedGrammarSentences: waveSlots
          .filter((s) => s.drill.round === 'guided')
          .map((s) => ({ target: s.drill.term, ja: pickText(rawDraftMap[String(s.n)]) }))
          .filter((x) => x.ja),
      };
    }
    return {
      repairedTraps: waveSlots
        .filter((s) => s.kind === 'repair')
        .map((s) => {
          const rec = rawDraftMap[String(s.n)] as Record<string, unknown> | undefined;
          return {
            target: s.drill.term,
            ja: pickText(rec),
            key: typeof rec?.key === 'string' ? rec.key : '',
          };
        })
        .filter((x) => x.ja || x.key),
      listeningFocus: waveSlots
        .filter((s) => s.kind === 'listen')
        .map((s) => {
          const rec = rawDraftMap[String(s.n)] as Record<string, unknown> | undefined;
          return {
            id: s.drill.id,
            promptZh: typeof rec?.zh === 'string' ? rec.zh : s.drill.prompt.zh,
            key: typeof rec?.key === 'string' ? rec.key : '',
          };
        })
        .filter((x) => x.key || x.promptZh),
    };
  };

  for (const wave of topologyPlan.waves) {
    if (completedWaves.has(wave.wave)) continue;
    signal.throwIfAborted();
    report(`Stage 3 · 波次 ${wave.wave}/3：编写「${wave.label}」（${wave.slots.length} 项）`);
    const priorWaveContext =
      wave.wave === 1
        ? undefined
        : wave.wave === 2
          ? extractWaveContext(1)
          : { ...extractWaveContext(1), ...extractWaveContext(2) };
    const waveGuidance =
      wave.wave === 1
        ? '本波负责导入诊断、核心词块提取与受控句型操练；请写出地道、短小、覆盖本讲核心词的日语例句，供后续波次复现。'
        : wave.wave === 2
          ? '本波负责交错纠错与 3 遍递进听辨。请尽量把 priorWaveContext.vocabSentences 中的核心词复现进 error_repair 题干；3 遍听辨必须层层推进（初始目的 → 中段转折/书面对照 → 最终共识）。'
          : '本波负责 6 轮递进对话、冷迁移统考与备用回练。请承接 priorWaveContext.repairedTraps 与 listeningFocus，在对话第 3–4 轮嵌入突发条件变更或语体切换，第 5–6 轮撤除提示并迁移至 transferSettingZh，exit 题必须回收核心词且不泄题！';
    try {
      const BATCH_SIZE = 12;
      for (let offset = 0; offset < wave.slots.length; offset += BATCH_SIZE) {
        const chunk = wave.slots.slice(offset, offset + BATCH_SIZE);
        const res = await caller({
          stageName: `activities-wave-${wave.wave}`,
          system: activitiesSystemPrompt(partition),
          input: {
            ...baseDraftContext,
            wave: wave.wave,
            phase: wave.label,
            waveGuidance,
            ...(priorWaveContext ? { priorWaveContext } : {}),
            slots: chunk.map(({ n, kind, goal, drill }) => ({
              n,
              kind,
              goal,
              target: drill.term,
              meaning: drill.meaningZh,
              round: drill.round,
              ...(drill.drillStage ? { drillStage: drill.drillStage } : {}),
              ...(drill.fullSentenceChoice ? { fullSentenceChoice: true } : {}),
              ...(drill.contrastDirection ? { contrastDirection: drill.contrastDirection } : {}),
              ...(kind === 'listen' ? { listenFocus: drill.focusLine } : {}),
            })),
          },
        });
        for (const row of asItemArray(res)) {
          const n = Number((row as { n?: unknown } | null)?.n);
          if (Number.isInteger(n) && n > 0) rawDraftMap[String(n)] = row;
        }
      }
      completedWaves.add(wave.wave);
      await persistWaveState();
    } catch {
      signal.throwIfAborted();
    }
  }

  // Stage 4: 3-Tier Verification (Gate A + Gate B + Gate C) & Up to 2 Surgical Repair Passes
  const used = new Set<string>(
    [
      ...stage2Course.grammar.points.flatMap((g) => g.examples.map((e) => e.ja)),
      ...stage2Course.dialogue.lines.map((l) => l.ja),
      ...discourse.grammarGuides.flatMap((gg) =>
        gg.minimalPairs.flatMap((p) => [p.left.ja, p.right.ja]),
      ),
    ].map(norm),
  );

  const accepted = new Map<number, HarnessActivity>();
  const failures = new Map<number, { error: string; previousDraft: unknown }>();
  const grammarSlotSet = new Set(
    allSlots.filter((s) => s.kind === 'gap' || s.kind === 'repair').map((s) => s.n),
  );
  let mcqFirstPassApproved = 0;
  let mcqTotalAttempted = 0;

  const commitAccepted = (slot: TeachingSlot, act: HarnessActivity) => {
    const d = act.drill;
    if (d.partner) used.add('partner:' + norm(d.partner.ja));
    if (!d.listening) {
      const full = d.open
        ? d.accept[0]
        : d.prompt.ja.replace('（　）', d.accept[0]);
      used.add(norm(full));
    }
    used.add('q:' + norm(d.prompt.zh + d.prompt.ja));
    accepted.set(slot.n, act);
    failures.delete(slot.n);
  };

  const evaluatePending = async (slotsToEval: TeachingSlot[], pass: number) => {
    const provenance: HarnessActivity['provenance'] = pass === 0 ? 'ai_verified' : 'ai_repaired';
    for (const slot of slotsToEval) {
      if (accepted.has(slot.n)) continue;
      const raw = rawDraftMap?.[String(slot.n)];
      if (!raw) {
        failures.set(slot.n, { error: '[Gate A] 模型未返回该题编号内容。', previousDraft: null });
        continue;
      }
      const res = validateAndBuildActivity(
        stage2Course,
        unit,
        slot,
        raw,
        used,
        curriculumRoot,
        allowedWords,
        provenance,
      );
      if ('error' in res) {
        failures.set(slot.n, { error: res.error, previousDraft: res.draft });
      } else {
        commitAccepted(slot, res.activity);
      }
    }

    // Gate C: Blind-LLM Solver audit on grammar MCQs not yet choiceNotes-approved
    const candidates = slotsToEval.flatMap((slot) => {
      const act = accepted.get(slot.n);
      if (
        !act ||
        !grammarSlotSet.has(slot.n) ||
        !act.drill.choices ||
        act.drill.choiceNotes?.length
      )
        return [];
      return [{ n: slot.n, question: act.drill }];
    });
    if (candidates.length) {
      report(`Stage 4 · Gate C 独立盲测审题（${candidates.length} 道语法选择题）`);
      if (pass === 0) mcqTotalAttempted = candidates.length;
      const reviews = await auditChoices(
        candidates,
        async ({ system, input }) => asItemArray(await caller({ stageName: 'gate-c-audit', system, input })),
        signal,
      );
      for (const { n, question: q } of candidates) {
        const verdict = reviews.get(n);
        if (!verdict || typeof verdict === 'string') {
          const prev = accepted.get(n)!;
          if (!q.open && q.prompt.ja.includes('（　）')) {
            used.delete(norm(q.prompt.ja.replace('（　）', q.accept[0])));
          }
          used.delete('q:' + norm(q.prompt.zh + q.prompt.ja));
          accepted.delete(n);
          failures.set(n, {
            error: `[Gate C] ${typeof verdict === 'string' ? verdict : '盲测审题未通过'}`,
            previousDraft: rawDraftMap?.[String(n)],
          });
          void prev;
        } else {
          q.choiceNotes = verdict;
          if (pass === 0) mcqFirstPassApproved++;
        }
      }
    }
  };

  report('Stage 4 · 执行三级门禁校验（Gate A 结构 / Gate B i+1 / Gate C 盲测）');
  await evaluatePending(allSlots, 0);

  for (let repairPass = 1; repairPass <= 2; repairPass++) {
    const failedSlots = allSlots.filter((s) => !accepted.has(s.n) && failures.has(s.n));
    if (!failedSlots.length) break;
    report(`Stage 4 · 定向修复第 ${repairPass} 轮（${failedSlots.length} 项）`);
    for (let i = 0; i < failedSlots.length; i += 10) {
      const chunk = failedSlots.slice(i, i + 10);
      try {
        const res = await caller({
          stageName: `repair-${repairPass}`,
          system: activitiesSystemPrompt(partition),
          input: {
            level: unit.level,
            storyWorld: blueprint.storyWorld,
            dialogue: discourse.lines.map((l, idx) => ({
              line: idx + 1,
              speaker: l.speaker,
              ja: l.ja,
              zh: l.zh,
            })),
            instruction: '只修复指定编号的任务。严格依据 reason 中的 [Gate A/B/C] 错误提示重写，禁止原样退回。',
            slots: chunk.map((s) => ({
              n: s.n,
              kind: s.kind,
              goal: s.goal,
              target: s.drill.term,
              meaning: s.drill.meaningZh,
              reason: failures.get(s.n)?.error,
              previousDraft: failures.get(s.n)?.previousDraft,
            })),
          },
        });
        for (const row of asItemArray(res)) {
          const n = Number((row as { n?: unknown } | null)?.n);
          if (Number.isInteger(n) && chunk.some((s) => s.n === n)) {
            rawDraftMap[String(n)] = row;
          }
        }
      } catch {
        signal.throwIfAborted();
      }
    }
    await evaluatePending(failedSlots, repairPass);
  }

  // Finalize activities: keep roleplay pairs intact; for failed full-sentence choices,
  // prefer vetted local/minimal-pair full-sentence contrast drills before quarantining to open production.
  const beginnerPack = isBeginnerGrammarLevel(unit.level)
    ? buildBeginnerGrammarPack(unit, part, stage2Course.grammar.points)
    : null;
  const localChoiceFallbackPool: LectureDrill[] = beginnerPack
    ? [...beginnerPack.guided, ...beginnerPack.mixed, ...Object.values(beginnerPack.backupByItem).flat()].filter(
        (d) => d.fullSentenceChoice && Boolean(d.choices?.length),
      )
    : [];
  const usedLocalFallbackIds = new Set<string>();

  const finalizedActivities: HarnessActivity[] = [];
  const roleSlots = allSlots.filter((s) => s.kind === 'role');
  for (const slot of allSlots) {
    let act = accepted.get(slot.n);
    if (act && slot.kind === 'role') {
      const idx = roleSlots.indexOf(slot);
      const mate = roleSlots[idx % 2 === 0 ? idx + 1 : idx - 1];
      if (!mate || !accepted.has(mate.n)) act = undefined;
    }
    if (act) {
      finalizedActivities.push(act);
    } else {
      const point = stage2Course.grammar.points.find((g) => g.id === slot.drill.itemId);
      let choiceReplacement: LectureDrill | undefined;
      if (slot.drill.fullSentenceChoice && localChoiceFallbackPool.length) {
        choiceReplacement = localChoiceFallbackPool.find(
          (cand) => cand.itemId === slot.drill.itemId && !usedLocalFallbackIds.has(cand.id),
        );
        if (!choiceReplacement) {
          const guide = discourse.grammarGuides.find((gg) => gg.id === slot.drill.itemId);
          const pair = guide?.minimalPairs?.[0];
          if (pair) {
            const pickRight = slot.drill.contrastDirection === 'counterpart';
            const correct = pickRight ? pair.right : pair.left;
            const wrong = pickRight ? pair.left : pair.right;
            choiceReplacement = {
              ...slot.drill,
              prompt: { ja: '', zh: `情境判断：${correct.zh}。选出合适的一句并完整朗读。` },
              choices: sampler(slot.n * 19 + 3)([correct.ja, wrong.ja]),
              accept: [correct.ja],
              japaneseChoices: true,
              fullSentenceChoice: true,
              requiresReadAloud: true,
              explanation: `${correct.ja} ${pair.differenceZh}`,
              reasonJa: pair.differenceJa,
            };
          }
        } else {
          usedLocalFallbackIds.add(choiceReplacement.id);
          choiceReplacement = {
            ...choiceReplacement,
            id: slot.drill.id,
            round: slot.backup ? 'retry' : slot.drill.round,
          };
        }
      }
      if (choiceReplacement) {
        finalizedActivities.push({
          slotId: slot.drill.id,
          phase: phaseForDrill(slot.drill),
          kind: kindForSlot(slot),
          itemId: slot.drill.itemId,
          term: slot.drill.term,
          ...(slot.backup ? { isBackup: true } : {}),
          provenance: 'ai_repaired',
          gateNotes: [failures.get(slot.n)?.error ?? '[Gate C] 已从已审整句对比池替补。'],
          drill: choiceReplacement,
        });
      } else {
        const fallbackDrill =
          point && !slot.drill.listening && slot.kind !== 'word' && slot.kind !== 'role'
            ? productionInstead(point, { ...slot.drill, round: slot.backup ? 'retry' : slot.drill.round })
            : slot.drill;
        finalizedActivities.push({
          slotId: slot.drill.id,
          phase: phaseForDrill(slot.drill),
          kind: kindForSlot(slot),
          itemId: slot.drill.itemId,
          term: slot.drill.term,
          ...(slot.backup ? { isBackup: true } : {}),
          provenance: 'quarantined_fallback',
          gateNotes: [failures.get(slot.n)?.error ?? '[Gate A] 缺失或成对不完整，已隔离为开放改写/本地回退。'],
          drill: fallbackDrill,
        });
      }
    }
  }

  // Include pre-built deterministic JLPT ★ scrambles anchored on Stage 2 sentences
  for (const sc of topologyPlan.preBuiltScrambles) {
    finalizedActivities.push({
      slotId: sc.id,
      phase: 'drill',
      kind: 'star_scramble',
      itemId: sc.itemId,
      term: sc.term,
      provenance: 'ai_verified',
      requiresCrossTurnInference: false,
      gateNotes: [],
      drill: sc,
    });
  }

  // Regulate mandatory core track into 45–58 min active pacing budget (excess items marked bonus: true)
  const buildDraftSlides = (acts: HarnessActivity[]) => {
    const tempScorecard: HarnessScorecard = {
      archetype: partition.archetype,
      archetypeLabelZh: ARCHETYPE_META[partition.archetype].labelZh,
      storyWorldSummaryZh: blueprint.storyWorld.settingZh,
      encounterChainCoverage: 1,
      coreGrammarCovered: partition.grammarTargets.length,
      coreGrammarTotal: partition.grammarTargets.length,
      coreVocabCovered: partition.coreVocab.length,
      coreVocabTotal: partition.coreVocab.length,
      i1LexicalComplianceRate: 1,
      outOfLevelTokens: [],
      mcqFirstPassRate: 1,
      mcqFinalPassRate: 1,
      multiTurnListeningRatio: 1,
      minimalPairCount: 0,
      crossPhaseBindingRate: 0,
      pacing: {
        teacherTtsMinutes: 0,
        studentActiveMinutes: 0,
        totalEstimatedMinutes: 0,
        extensionBufferMinutes: 0,
        activeStudentRatio: 0,
        withinBudget: true,
      },
      provenance: { aiVerified: acts.length, aiRepaired: 0, quarantinedFallback: 0 },
      missingEncounters: [],
      missingMandatoryEncounters: [],
      choiceFallbackGaps: [],
      deferredGrammarTitles: [],
      grammarTargetAudits: [],
      overallScore: 0,
    };
    const tempArtifact: JapaneseLessonArtifact = {
      schemaVersion: 1,
      signature,
      generatedAt: new Date().toISOString(),
      unitId: unit.unit_id,
      part,
      partCount: partition.partCount,
      level: unit.level,
      archetype: partition.archetype,
      focus,
      partition,
      blueprint,
      discourse,
      activities: acts,
      scorecard: tempScorecard,
    };
    return buildLectureSlides(
      compileArtifactToLectureCourse(tempArtifact, baseCourse, topologyPlan.topology),
    );
  };

  const isBeginner = isBeginnerGrammarLevel(unit.level);
  const regulatedActivities = regulateCorePacingBudget({
    activities: finalizedActivities,
    buildSlidesForActivities: buildDraftSlides,
    targetMaxMinutes: isBeginner ? 88 : 56,
    targetMinMinutes: isBeginner ? 68 : 45,
    level: unit.level,
  });

  // Compute full scorecard
  const encounter = evaluateEncounterCoverage(partition, discourse, regulatedActivities);
  const crossPhaseBindingRate = evaluateCrossPhaseBinding(partition, regulatedActivities);
  const jaTexts = [
    ...discourse.lines.map((l) => l.ja),
    ...discourse.grammarGuides.flatMap((g) => [
      ...g.examples.map((e) => e.ja),
      ...g.minimalPairs.flatMap((p) => [p.left.ja, p.right.ja]),
    ]),
    ...regulatedActivities
      .filter((a) => a.provenance !== 'quarantined_fallback' && !a.drill.listening)
      .map((a) =>
        a.drill.open
          ? a.drill.accept[0]
          : a.drill.prompt.ja.includes('（　）')
            ? a.drill.prompt.ja.replace('（　）', a.drill.accept[0])
            : a.drill.prompt.ja,
      ),
  ];
  const lexical = auditLexicalCompliance(jaTexts, unit.level, curriculumRoot, allowedWords);

  const listenActs = regulatedActivities.filter(
    (a) => a.kind === 'multi_turn_listen' && a.provenance !== 'quarantined_fallback',
  );
  const multiTurnListenCount = listenActs.filter((a) => a.requiresCrossTurnInference).length;
  const multiTurnListeningRatio =
    listenActs.length === 0
      ? 0
      : Number(
          (
            (multiTurnListenCount + (listenActs.length - multiTurnListenCount) * 0.5) /
            Math.max(1, allSlots.filter((s) => s.kind === 'listen').length)
          ).toFixed(3),
        );

  const grammarMcqTotal = allSlots.filter((s) => grammarSlotSet.has(s.n)).length;
  const grammarMcqFinal = regulatedActivities.filter(
    (a) =>
      grammarSlotSet.has(
        allSlots.find((s) => s.drill.id === a.slotId && !!s.backup === !!a.isBackup)?.n ?? -1,
      ) &&
      a.provenance !== 'quarantined_fallback' &&
      Boolean(a.drill.choiceNotes?.length),
  ).length;
  const mcqFirstPassRate =
    grammarMcqTotal === 0
      ? 1
      : Number((mcqFirstPassApproved / Math.max(1, mcqTotalAttempted || grammarMcqTotal)).toFixed(3));
  const mcqFinalPassRate =
    grammarMcqTotal === 0 ? 1 : Number((grammarMcqFinal / grammarMcqTotal).toFixed(3));

  const provenance = {
    aiVerified: regulatedActivities.filter((a) => a.provenance === 'ai_verified').length,
    aiRepaired: regulatedActivities.filter((a) => a.provenance === 'ai_repaired').length,
    quarantinedFallback: regulatedActivities.filter((a) => a.provenance === 'quarantined_fallback').length,
  };
  const minimalPairCount = discourse.grammarGuides.reduce((n, g) => n + g.minimalPairs.length, 0);

  const draftArtifact: JapaneseLessonArtifact = {
    schemaVersion: 1,
    signature,
    generatedAt: new Date().toISOString(),
    unitId: unit.unit_id,
    part,
    partCount: partition.partCount,
    level: unit.level,
    archetype: partition.archetype,
    focus,
    partition,
    blueprint,
    discourse,
    activities: regulatedActivities,
    scorecard: {
      archetype: partition.archetype,
      archetypeLabelZh: ARCHETYPE_META[partition.archetype].labelZh,
      storyWorldSummaryZh: `${blueprint.storyWorld.settingZh}｜阻碍：${blueprint.storyWorld.complicationZh}｜结果：${blueprint.storyWorld.resolutionZh}`,
      ...encounter,
      i1LexicalComplianceRate: lexical.complianceRate,
      outOfLevelTokens: lexical.outOfLevelTokens,
      mcqFirstPassRate,
      mcqFinalPassRate,
      multiTurnListeningRatio,
      minimalPairCount,
      crossPhaseBindingRate,
      pacing: {
        teacherTtsMinutes: 0,
        studentActiveMinutes: 0,
        totalEstimatedMinutes: 0,
        extensionBufferMinutes: 0,
        activeStudentRatio: 0,
        withinBudget: true,
      },
      provenance,
      overallScore: 0,
    },
  };

  // Compute exact 60-min pacing from compiled dynamic-topology LectureSlide deck
  const preliminaryCourse = compileArtifactToLectureCourse(
    draftArtifact,
    baseCourse,
    topologyPlan.topology,
  );
  const pacing = simulateLessonPacing(buildLectureSlides(preliminaryCourse), 1.0, unit.level);
  const overallScore = computeOverallScore({
    encounterChainCoverage: encounter.encounterChainCoverage,
    i1LexicalComplianceRate: lexical.complianceRate,
    mcqFinalPassRate,
    multiTurnListeningRatio,
    activeStudentRatio: pacing.activeStudentRatio,
    minimalPairCount,
    grammarTotal: partition.grammarTargets.length,
    quarantinedFallback: provenance.quarantinedFallback,
    totalActivities: Math.max(1, regulatedActivities.length),
    crossPhaseBindingRate,
    withinBudget: pacing.withinBudget,
  });

  const scorecard: HarnessScorecard = {
    ...draftArtifact.scorecard,
    pacing,
    overallScore,
  };
  const finalArtifact: JapaneseLessonArtifact = { ...draftArtifact, scorecard };
  const persisted = await writeHarnessArtifact(finalArtifact, signature, dataDir);
  const compiledCourse = compileArtifactToLectureCourse(
    persisted,
    baseCourse,
    topologyPlan.topology,
  );
  report(
    `备课完成 · 综合评分 ${scorecard.overallScore}/100 · 核心 ${pacing.totalEstimatedMinutes}m (+拓展 ${pacing.extensionBufferMinutes}m) · 复现 ${Math.round(crossPhaseBindingRate * 100)}%`,
  );
  return { artifact: persisted, course: compiledCourse };
}
