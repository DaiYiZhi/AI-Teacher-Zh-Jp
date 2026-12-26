import { z } from 'zod';
import { englishSpeech } from '@/lib/audio/classroom-speech';
import {
  answerKey,
  dataTable,
  itemSchema,
  levels,
  packSchema,
  type Lesson,
  type Pack,
  type Track,
} from './course';
import {
  check,
  diagnoseObjectiveAttempt,
  gapInSource,
  localPart,
  words,
} from './practice';
import { auditMcqQuality, auditPackDifficulty, shouldRequireEnglishChoices } from './mcq-quality';
import { material, removeTerm } from './tutorial';
import { themes, type Line } from './themes';
import {
  buildChunkPuzzle,
  confusableEnglishOptions,
  seededShuffle,
} from './confusables';
import {
  LISTENING_GENRE_LABELS,
  scenariosForBand,
  type ListeningGenre,
} from './listening-bank';

export const LIVE_PHASE_KEYS = [
  'warmup',
  'vocab',
  'grammar',
  'listening',
  'reading',
  'roleplay',
  'exit',
] as const;

export type LivePhaseKey = (typeof LIVE_PHASE_KEYS)[number];

export const LIVE_PHASE_NAMES: Record<LivePhaseKey, string> = {
  warmup: '热身破冰',
  vocab: '表达精练',
  grammar: '句法排雷',
  listening: '长听实战',
  reading: '阅读理解',
  roleplay: '一对一实战',
  exit: '总结放行',
};

export const bilingualEnSegmentSchema = z.object({
  en: z.string().trim().min(1).max(260),
  zh: z.string().trim().min(1).max(320),
});

export const englishFocusCardSchema = z.object({
  kind: z.enum(['warmup', 'vocab', 'board', 'listening', 'reading', 'roleplay', 'exit']),
  title: z.string().trim().min(1).max(140),
  word: z.string().trim().max(100).optional(),
  collocation: z.string().trim().max(160).optional(),
  en: z.string().trim().max(480).optional(),
  zh: z.string().trim().max(420).optional(),
  tip: z.string().trim().max(320).optional(),
  passage: z.string().trim().max(9000).optional(),
  audioText: z.string().trim().max(9000).optional(),
  hideTranscript: z.boolean().optional(),
  roleBadge: z.string().trim().max(100).optional(),
  partnerLine: z.string().trim().max(480).optional(),
  item: itemSchema.optional(),
  questionIndex: z.number().int().nonnegative().optional(),
  questionTotal: z.number().int().positive().optional(),
  genreTag: z.string().trim().max(80).optional(),
});

export type EnglishFocusCard = z.infer<typeof englishFocusCardSchema>;
export type BilingualEnSegment = z.infer<typeof bilingualEnSegmentSchema>;

export const liveTutorReplySchema = z.object({
  en: z.preprocess(
    (v) => (v == null ? '' : typeof v === 'string' ? v.trim().slice(0, 520) : v),
    z.string().max(520),
  ),
  zh: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 650) : v),
    z.string().min(1).max(650),
  ),
  segments: z
    .preprocess((v) => {
      if (!Array.isArray(v)) return undefined;
      const cleaned = v
        .filter(
          (s): s is { en: string; zh: string } =>
            Boolean(s) &&
            typeof s === 'object' &&
            typeof (s as Record<string, unknown>).en === 'string' &&
            typeof (s as Record<string, unknown>).zh === 'string' &&
            Boolean(((s as Record<string, unknown>).en as string).trim()) &&
            Boolean(((s as Record<string, unknown>).zh as string).trim()),
        )
        .slice(0, 7);
      return cleaned.length ? cleaned : undefined;
    }, z.array(bilingualEnSegmentSchema).max(7).optional()),
  correction: z.preprocess(
    (v) => (v == null ? '' : typeof v === 'string' ? v.trim().slice(0, 420) : v),
    z.string().max(420).default(''),
  ),
  nativeUpgrade: z.preprocess(
    (v) => (v == null ? '' : typeof v === 'string' ? v.trim().slice(0, 360) : v),
    z.string().max(360).default(''),
  ),
  hint: z.preprocess(
    (v) => (v == null ? undefined : typeof v === 'string' ? v.trim().slice(0, 280) : v),
    z.string().max(280).optional(),
  ),
  wildExpression: z
    .object({
      term: z.string().trim().min(1).max(80),
      meaning: z.string().trim().min(1).max(120),
      example: z.string().trim().min(3).max(220),
    })
    .optional(),
  studentIntent: z
    .enum(['answer', 'question', 'roleplay', 'stuck', 'smalltalk', 'off_topic'])
    .optional(),
  masterySignal: z.enum(['not_yet', 'progressing', 'passed']).optional(),
  warmupComplete: z.boolean().optional(),
  speakOrder: z.enum(['zh_first', 'en_first']).optional(),
});

export type LiveTutorReply = z.infer<typeof liveTutorReplySchema>;

export const liveTurnHistorySchema = z.object({
  phase: z.enum(LIVE_PHASE_KEYS),
  student: z.string().max(4000),
  teacher: liveTutorReplySchema,
});
export type LiveTurnHistory = z.infer<typeof liveTurnHistorySchema>;

export const liveSessionContextSchema = z.object({
  today: z.string().max(20).optional(),
  timeOfDay: z.enum(['morning', 'noon', 'afternoon', 'evening', 'late_night']).optional(),
  isFirstClassToday: z.boolean().optional(),
  dailyWarmupDone: z.boolean().optional(),
  elapsedSeconds: z.number().int().nonnegative().optional(),
});
export type LiveSessionContext = z.infer<typeof liveSessionContextSchema>;

function optField<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess(
    (v) => (v === null || v === '' || (Array.isArray(v) && v.length === 0) ? undefined : v),
    schema.optional(),
  );
}

export const liveGeneratedVocabSchema = z.object({
  term: z.string().trim().min(1).max(80),
  gloss: z.string().trim().min(1).max(120),
  sentence: z.string().trim().min(4).max(280),
  translation: z.string().trim().min(2).max(280),
  distractors: optField(
    z.preprocess(
      (v) => (Array.isArray(v) ? v.slice(0, 3) : v),
      z.array(z.string().trim().min(1).max(80)).min(3).max(3),
    ),
  ),
});

export const liveGeneratedRoleTurnSchema = z.object({
  partnerEn: z.string().trim().min(4).max(420),
  taskZh: z.string().trim().min(4).max(220),
  sampleEn: z.string().trim().min(4).max(420),
});

// A short optional instruction can use the syllabus fallback. The passage,
// questions and answers still have to pass the normal pack checks.
const livePackSchema = z.preprocess((value) => {
  if (!value || typeof value !== 'object' || !('task' in value)) return value;
  const { task, ...pack } = value;
  return task == null || (typeof task === 'string' && task.trim().length < 10) ? pack : value;
}, packSchema);

export const liveGeneratedBundleSchema = z.object({
  topicTitle: z.string().trim().min(2).max(140),
  genreLabel: z.string().trim().min(2).max(80),
  scenarioZh: optField(z.string().trim().max(320)),
  primaryPack: optField(livePackSchema),
  secondaryPack: optField(livePackSchema),
  vocabCards: optField(
    z.preprocess(
      (v) => (Array.isArray(v) ? v.slice(0, 4) : v),
      z.array(liveGeneratedVocabSchema).max(4),
    ),
  ),
  roleplayTurns: optField(z.array(liveGeneratedRoleTurnSchema).min(3).max(5)),
  grammarTrap: optField(itemSchema),
  chunkSentence: optField(
    z.object({
      en: z.string().trim().min(6).max(220),
      zh: z.string().trim().min(2).max(220),
    }),
  ),
  shadowLine: optField(z.string().trim().max(260)),
  exitItem: optField(itemSchema),
});

export type LiveGeneratedBundle = z.infer<typeof liveGeneratedBundleSchema>;

export function minimumReadingWords(level: Lesson['level']) {
  return [30, 55, 85, 120, 160, 195, 220][levels.indexOf(level)]!;
}

export function validateLiveGeneratedBundle(
  unit: Lesson,
  track: Track,
  avoidTopics: string[] = [],
) {
  const avoided = new Set(avoidTopics.map((t) => answerKey(t)).filter(Boolean));

  // The retry prompt uses these issues. Point to the actual failing field or
  // question so the model can correct it without guessing which rule failed.
  return liveGeneratedBundleSchema.superRefine((b, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (avoided.has(answerKey(b.topicTitle))) {
      issue(['topicTitle'], '题材与最近的课程重复，请换一个新场景和标题。');
    }

    if (unit.skill === 'speaking') {
      if (!b.roleplayTurns) issue(['roleplayTurns'], '请提供三至五轮口语对话。');
      b.roleplayTurns?.forEach((turn, index) => {
        if (/\p{Script=Han}/u.test(turn.partnerEn))
          issue(['roleplayTurns', index, 'partnerEn'], '对话搭档的台词只能用英文。');
      });
      if ((b.vocabCards?.length ?? 0) < 2) issue(['vocabCards'], '口语课至少需要两个词块。');
      return;
    }

    if (!b.primaryPack) return issue(['primaryPack'], '请提供本课材料和题目。');
    if (unit.skill === 'writing') {
      if (
        unit.exam === 'Writing Task 1' &&
        track === 'Academic' &&
        unit.minWords &&
        !dataTable(b.primaryPack.source)
      ) {
        issue(
          ['primaryPack', 'source'],
          '首行写图表标题，后面写表头和数据行。用 | 分隔各列，行首行尾不要加 |。',
        );
      }
      if (
        b.grammarTrap &&
        (b.grammarTrap.kind !== 'choice' ||
          (b.grammarTrap.choices?.length ?? 0) < 4 ||
          !auditMcqQuality('', b.grammarTrap).ok)
      ) {
        issue(['grammarTrap'], '请提供四个长度相近、干扰项合理的语法选项。');
      }
      if (
        b.chunkSentence &&
        (words(b.chunkSentence.en).length < 4 || /\p{Script=Han}/u.test(b.chunkSentence.en))
      )
        issue(['chunkSentence', 'en'], '语序练习需要至少四个词的英文句子。');
      return;
    }

    const mode = unit.skill;
    const reading = mode === 'reading';
    const minWords = reading ? minimumReadingWords(unit.level) : 25;
    const minItems = reading ? 4 : 3;
    const requireEnglishChoices = shouldRequireEnglishChoices(unit.level);
    const checkPack = (key: 'primaryPack' | 'secondaryPack', pack: Pack) => {
      if (/\p{Script=Han}/u.test(pack.source) || words(pack.source).length < minWords)
        issue([key, 'source'], `请提供至少 ${minWords} 词的纯英文材料。`);
      if (
        reading &&
        requireEnglishChoices &&
        pack.source.split(/\n\s*\n/).filter((x) => x.trim()).length < 2
      )
        issue([key, 'source'], '阅读材料至少分两段，段落之间留一个空行。');
      if (pack.items.length < minItems) issue([key, 'items'], `至少需要 ${minItems} 道题。`);
      pack.items.forEach((q, index) => {
        const path = [key, 'items', index];
        if (q.kind === 'gap' && !gapInSource(pack.source, q.answer))
          issue([...path, 'answer'], '填空答案必须能在对应的英文原文中找到。');
        const audit = auditPackDifficulty(pack.source, [q], {
          requireEnglishChoices,
          checkParaphrase: reading,
          fieldLabel:
            pack.exercise?.question === 'form' ||
            pack.exercise?.question === 'notes' ||
            (!reading && pack.exercise?.question === 'mixed'),
          level: unit.level,
          mode,
        });
        if (!audit.ok) {
          if (audit.reasons.includes('choices_must_be_english'))
            issue([...path, 'choices'], '选项必须全部用英文。');
          else if (
            audit.reasons.includes('verbatim_gap_prompt') ||
            audit.reasons.includes('literal_tfng_lookup')
          )
            issue([...path, 'prompt'], '题干与原文过于相似，请同义改写。');
          else issue(path, '请同义改写正确选项，避免照搬原文，让干扰项长度和语气与其相近。');
        }
      });
    };
    checkPack('primaryPack', b.primaryPack);
    if (!reading && b.secondaryPack) {
      if (answerKey(b.primaryPack.source) === answerKey(b.secondaryPack.source))
        issue(['secondaryPack', 'source'], '第二段听力不能与第一段相同。');
      checkPack('secondaryPack', b.secondaryPack);
    }
  });
}

export interface LivePhaseSpec {
  key: LivePhaseKey;
  label: string;
  minutes: number;
}

export interface LiveTaskNode {
  id: string;
  phase: LivePhaseKey;
  phaseIndex: number;
  title: string;
  goal: string;
  teacherIntroZh: string;
  teacherIntroEn: string;
  card: EnglishFocusCard;
  wordLine?: Line;
  remediationDimension?: 'structure' | 'comprehension' | 'output';
}

export interface LiveLessonPlan {
  unitId: string;
  skill: Lesson['skill'];
  track: Track;
  variant: number;
  activePhases: LivePhaseSpec[];
  phaseMinutes: number[];
  lines: Line[];
  tasks: LiveTaskNode[];
  situation: string;
  listenPack?: Pack;
  readPack?: Pack;
}

function pickExtraListeningPack(
  unit: Lesson,
  excludeSource: string,
  variant: number,
  preferredGenre?: ListeningGenre,
): Pack {
  const pool = scenariosForBand(unit.level);
  const filtered = preferredGenre
    ? pool.filter((s) => s.genre === preferredGenre && s.source !== excludeSource)
    : pool.filter((s) => s.source !== excludeSource);
  const candidates = filtered.length ? filtered : pool.filter((s) => s.source !== excludeSource);
  const chosen = candidates[(unit.number + variant) % candidates.length] ?? pool[0]!;
  return {
    task: `【拓展换体裁 · ${LISTENING_GENRE_LABELS[chosen.genre]}】${chosen.task}`,
    source: chosen.source,
    items: chosen.items,
  };
}

const themeMap = new Map(Object.values(themes).flat().map((t) => [t[0], t]));

/**
 * Builds a skill-dedicated Scheme A 1-on-1 Live Classroom plan:
 * - Reading lessons go straight into Reading Comprehension (zero forced listening/vocab warmup!)
 * - Listening lessons go straight into Multi-Genre Long Listening (two distinct genres, zero forced reading/grammar!)
 * - Speaking lessons go straight into Warm-up + High-value Spoken Collocations + Live 1-on-1 Roleplay / IELTS Examiner!
 * - Writing lessons go straight into Grammar/Chinglish Pitfall Check + Interactive Tile Assembly + Outline & Timed Writing!
 */
export function buildLiveLessonPlan(
  unit: Lesson,
  track: Track,
  variant = 0,
  customPack?: Pack,
  preferredGenre?: ListeningGenre,
  aiBundle?: LiveGeneratedBundle,
): LiveLessonPlan {
  const seed = `${unit.id}-${track}-${variant}-${aiBundle?.topicTitle ?? ''}`;
  const {
    lines,
    expressions,
    reason,
    setting,
    stem,
    correct,
    distractors,
    distractorNotes,
    model,
  } = material(unit, track);
  const aiVocabLines: Line[] =
    aiBundle?.vocabCards
      ?.filter((c) => c.sentence.toLowerCase().includes(c.term.toLowerCase()))
      .map((c) => [c.sentence, c.term, c.gloss, c.translation]) ?? [];
  const activeLines = aiVocabLines.length >= 2 ? aiVocabLines : lines;
  const allLines = aiVocabLines.length ? [...aiVocabLines, ...lines, ...expressions] : [...lines, ...expressions];
  const basic = ['Pre-A1', 'A1', 'A2'].includes(unit.level);
  const primaryPack = aiBundle?.primaryPack ?? customPack ?? localPart(unit, variant).pack;
  const altPack =
    unit.packs.length > 1
      ? localPart(unit, variant + 1).pack
      : primaryPack;
  const activeSetting = aiBundle?.scenarioZh?.trim() || setting;
  const lessonBannerTitle = (aiBundle?.topicTitle ?? unit.title).slice(0, 110);

  const tasks: LiveTaskNode[] = [];
  let activePhases: LivePhaseSpec[] = [];
  let listenPack: Pack | undefined;
  let readPack: Pack | undefined;

  // =========================================================================
  // 1) READING LESSON: Straight into Reading Comprehension -> Context Deep-Dive -> Synthesis
  // =========================================================================
  if (unit.skill === 'reading') {
    readPack = primaryPack;
    activePhases = [
      { key: 'reading', label: '精读实战', minutes: 18 },
      { key: 'vocab', label: '语境词块与长难句', minutes: 8 },
      { key: 'exit', label: '读后概括放行', minutes: 4 },
    ];

    const mainItems = primaryPack.items;
    mainItems.forEach((item, idx) => {
      tasks.push({
        id: `${seed}-read-${idx}`,
        phase: 'reading',
        phaseIndex: 0,
        title: `阅读理解 (${idx + 1}/${mainItems.length})`,
        goal: '精读文章，完成主旨、同义定位、态度推理与证据核查。',
        teacherIntroZh:
          idx === 0
            ? (primaryPack.exercise && primaryPack.task) ||
              '先通读文章，抓每段首句和转折词，再看第 1 题。'
            : `继续同一篇阅读理解的第 ${idx + 1} 题。留意题干同义替换，警惕绝对化与偷换范围干扰项。`,
        teacherIntroEn:
          idx === 0
            ? `Let's jump straight into today's reading passage. Scan each paragraph's main role before answering Question 1.`
            : `Question ${idx + 1}: locate the exact supporting sentence in the passage.`,
        card: {
          kind: 'reading',
          title: `${lessonBannerTitle} · 阅读理解 (${idx + 1}/${mainItems.length})`,
          passage: primaryPack.source,
          zh: primaryPack.task ?? unit.task,
          tip: '遇到长难句或生词随时点「拆解生词/长难句」；本课已自动存入「本地记录」，也可点顶部现做全新一课。',
          item,
          questionIndex: idx + 1,
          questionTotal: mainItems.length,
        },
      });
    });

    // Stage 2: 2 targeted contextual collocation/grammar checks tied directly to reading comprehension
    const focusVocab =
      aiBundle?.vocabCards && aiBundle.vocabCards.length >= 2
        ? aiBundle.vocabCards.slice(0, 2)
        : seededShuffle(lines, seed + '-rv')
            .slice(0, 2)
            .map(([sentence, term, gloss, translation]) => ({
              term,
              gloss,
              sentence,
              translation,
              distractors: undefined,
            }));

    focusVocab.forEach((vc, idx) => {
      const lineTuple: Line = [vc.sentence, vc.term, vc.gloss, vc.translation];
      const escaped = vc.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const blanked = new RegExp('\\b' + escaped + '\\b', 'i').test(vc.sentence)
        ? vc.sentence.replace(new RegExp('\\b' + escaped + '\\b', 'i'), '___')
        : `${vc.sentence} (target: ___)`;
      const rawDists =
        vc.distractors?.filter((d) => answerKey(d) !== answerKey(vc.term)) ?? [];
      const finalDists =
        rawDists.length >= 3
          ? rawDists.slice(0, 3)
          : confusableEnglishOptions(lineTuple, unit.level, `${seed}-rvc-${idx}`);
      tasks.push({
        id: `${seed}-rvocab-${idx}`,
        phase: 'vocab',
        phaseIndex: 1,
        title: `读后语境词块 (${idx + 1}/${focusVocab.length}) · ${vc.term}`,
        goal: `吃透本篇阅读中出现的「${vc.term}」（${vc.gloss}）搭配与同词性易混词。`,
        teacherIntroZh: `趁热把刚才这篇文章里的核心表达「${vc.term}」吃透：在四个同词性混淆词里精准辨析它的用法。`,
        teacherIntroEn: `Let's lock in "${vc.term}" in context: ${vc.sentence}`,
        wordLine: lineTuple,
        card: {
          kind: 'vocab',
          title: `本篇阅读核心词块 (${idx + 1}/${focusVocab.length})`,
          word: vc.term,
          en: vc.sentence,
          zh: `${vc.gloss} · ${vc.translation}`,
          item: {
            kind: 'choice',
            prompt: `从四个同词性混淆词中选出最贴合句意的一项：\n${vc.translation}\n${blanked}`,
            answer: vc.term,
            choices: seededShuffle([vc.term, ...finalDists], `${seed}-rvcs-${idx}`),
            why: `${vc.sentence}\n此处填 ${vc.term}（“${vc.gloss}”）。`,
          },
        },
      });
    });

    // Stage 3: Concise Reading Synthesis Output
    tasks.push({
      id: `${seed}-read-exit`,
      phase: 'exit',
      phaseIndex: 2,
      title: '读后同义概括输出',
      goal: '用 2–3 句自己的英语概括文章核心观点与限定边界。',
      teacherIntroZh: `最后一步：不照抄原句，用 2–3 句你自己的英语概括刚才这篇阅读的核心发现或提醒，我帮你点评同义转述地道度。`,
      teacherIntroEn: `To wrap up this reading session, summarise the passage's main takeaway in 2–3 sentences of your own words.`,
      card: {
        kind: 'exit',
        title: `${lessonBannerTitle} · 读后同义概括`,
        passage: primaryPack.source,
        zh: '用自己的话转述核心事实与边界条件，检验是否真正读懂。',
        item: aiBundle?.exitItem ?? {
          kind: 'open',
          prompt: basic
            ? '用 2 句简单的英语说说刚才这篇文章主要交代了哪两条重要信息：'
            : '用 2–3 句你自己的英语概括这篇文章的核心要点以及文中提到的一个限制/例外条件：',
          answer: `${unit.demo} ${unit.contrast}`,
          why: '核对是否抓准文章主旨并保留了原文限定条件，避免照抄整段。',
        },
      },
    });
  }

  // =========================================================================
  // 2) LISTENING LESSON: Straight into Long Listening -> Second Different Genre -> Shadow & Recap
  // =========================================================================
  else if (unit.skill === 'listening') {
    listenPack = primaryPack;
    const secondPack =
      aiBundle?.secondaryPack ??
      pickExtraListeningPack(unit, primaryPack.source, variant, preferredGenre);
    activePhases = [
      { key: 'listening', label: '主听力精听', minutes: 14 },
      { key: 'roleplay', label: '换场景拓展听力', minutes: 12 },
      { key: 'exit', label: '关键句跟读复述', minutes: 5 },
    ];

    primaryPack.items.forEach((item, idx) => {
      const isLast = idx === primaryPack.items.length - 1;
      tasks.push({
        id: `${seed}-listen1-${idx}`,
        phase: 'listening',
        phaseIndex: 0,
        title: `主听力精听 (${idx + 1}/${primaryPack.items.length})`,
        goal: '在盲听状态下按录音顺序捕捉主旨、口语改口与细节笔记。',
        teacherIntroZh:
          idx === 0
            ? (primaryPack.exercise && primaryPack.task) ||
              '点击「播放本段长听力」，听清录音后回答第 1 题。'
            : `继续同一段长听力的第 ${idx + 1} 题（按录音顺序推进）。需要重听细节可随时点播放。`,
        teacherIntroEn:
          idx === 0
            ? 'Play the recording and listen for the details you need to answer the questions.'
            : `Question ${idx + 1} on this recording—listen carefully for the confirmed detail.`,
        card: {
          kind: 'listening',
          title: `${lessonBannerTitle} · 第 ${idx + 1} / ${primaryPack.items.length} 题`,
          audioText: primaryPack.source,
          hideTranscript: !isLast,
          zh: primaryPack.task ?? unit.task,
          tip: '真考盲听保护中；答完本段最后一题自动解锁完整原文。选择材料和题型后，点「AI 现做全新一课」切换练习。',
          item,
          questionIndex: idx + 1,
          questionTotal: primaryPack.items.length,
        },
      });
    });

    // Stage 2: Second completely different listening genre!
    const secondItems = secondPack.items.slice(0, 4);
    secondItems.forEach((item, idx) => {
      const isLast = idx === secondItems.length - 1;
      tasks.push({
        id: `${seed}-listen2-${idx}`,
        phase: 'roleplay',
        phaseIndex: 1,
        title: `拓展体裁听力 (${idx + 1}/${secondItems.length})`,
        goal: '根据第二段新录音完成拓展练习。',
        teacherIntroZh:
          idx === 0
            ? '现在换一段新录音，先看作答要求，再听细节。'
            : `拓展长听力第 ${idx + 1} 题：抓住关键信号词和具体数字/条件。`,
        teacherIntroEn:
          idx === 0
            ? "Now let's listen to a new recording."
            : `Follow-up listening question ${idx + 1}.`,
        card: {
          kind: 'listening',
          title: `拓展体裁长听力 · 第 ${idx + 1} / ${secondItems.length} 题`,
          audioText: secondPack.source,
          hideTranscript: !isLast,
          zh: secondPack.task,
          tip: '答完本段最后一题后，可对照原文复盘。',
          item,
          questionIndex: idx + 1,
          questionTotal: secondItems.length,
        },
      });
    });

    // Stage 3: Key Line Shadowing & Oral Recap
    const keyLine =
      englishSpeech(aiBundle?.shadowLine ?? '').replace(/^[A-Z]:\s*/, '').trim() ||
      englishSpeech(primaryPack.source)
        .split('\n')
        .map((l) => l.replace(/^[A-Z]:\s*/, '').trim())
        .find((l) => l.length >= 25 && l.length <= 140) ||
      unit.demo;

    tasks.push({
      id: `${seed}-listen-exit`,
      phase: 'exit',
      phaseIndex: 2,
      title: '听力关键句跟读与口头复盘',
      goal: '跟读核心转折句并用 2 句英语复述录音最终确认的结果。',
      teacherIntroZh: `最后一步：先点「跟读对比」模仿录音里的关键句节奏，再用 1–2 句英语口头或打字复述刚才录音里最终敲定的核心信息。`,
      teacherIntroEn: `Shadow this key line from the audio, then briefly summarise the final confirmed outcome in your own words.`,
      card: {
        kind: 'vocab',
        title: '听后精模仿与口头复盘',
        word: 'Shadow & Recap',
        en: keyLine,
        zh: '先听标准音并跟读，再用自己的英语概括录音最终确认的核心信息。',
        item: aiBundle?.exitItem ?? {
          kind: 'open',
          prompt: '用 1–2 句英语概括刚才录音中最终确认的关键安排或结论（可语音口述）：',
          answer: keyLine,
          why: '核对是否抓准了录音中最终确认而非被否定的信息。',
        },
      },
    });
  }

  // =========================================================================
  // 3) SPEAKING LESSON: Icebreaker -> 2 Spoken Collocations + Shadow -> Live 1-on-1 Roleplay -> Long Turn
  // =========================================================================
  else if (unit.skill === 'speaking') {
    activePhases = [
      { key: 'warmup', label: '破冰寒暄', minutes: 4 },
      { key: 'vocab', label: '口语词块跟读', minutes: 8 },
      { key: 'roleplay', label: '一对一连麦对练', minutes: 14 },
      { key: 'exit', label: '脱稿综合陈述', minutes: 6 },
    ];

    tasks.push({
      id: `${seed}-warmup-0`,
      phase: 'warmup',
      phaseIndex: 0,
      title: '日常破冰与话题切入',
      goal: '用 1–2 轮自然寒暄热身，提炼 1 个贴合生活的地道口语词块。',
      teacherIntroZh: `欢迎来到一对一口语连麦课，本节现编主题为「${lessonBannerTitle}」。先轻松聊一句：今天过得怎么样，或者你平时有没有遇到过类似场景？中英文随便聊，也可以点「直接进正课」。`,
      teacherIntroEn: `Hi! Welcome to your live speaking session on "${lessonBannerTitle}". How's your day going so far?`,
      card: {
        kind: 'warmup',
        title: `口语破冰 · ${lessonBannerTitle}`,
        en: aiBundle?.vocabCards?.[0]?.sentence ?? unit.demo,
        zh: `本节场景：${activeSetting}`,
        tip: '语音或文字随便聊一句日常，外教会顺手教你地道英文表达。',
      },
    });

    const spokenVocab: Line[] =
      aiBundle?.vocabCards && aiBundle.vocabCards.length >= 2
        ? aiBundle.vocabCards
            .slice(0, 2)
            .map((c) => [c.sentence, c.term, c.gloss, c.translation])
        : seededShuffle(activeLines, seed + '-sv').slice(0, 2);

    spokenVocab.forEach((line, idx) => {
      const [sentence, term, gloss, translation] = line;
      tasks.push({
        id: `${seed}-svocab-${idx}`,
        phase: 'vocab',
        phaseIndex: 1,
        title: `高频口语词块 (${idx + 1}/${spokenVocab.length}) · ${term}`,
        goal: `通过跟读模仿和个人生活替换，把「${term}」变成能脱口而出的活表达。`,
        teacherIntroZh: `热身完我们先装两个本场景最实用的口语词块。第 ${idx + 1} 个是「${term}」（${gloss}）。先听示范跟读一遍，再换成你自己的真实情况说一句给我听。`,
        teacherIntroEn: `Useful expression: "${term}". Listen and repeat: ${sentence}`,
        wordLine: line,
        card: {
          kind: 'vocab',
          title: `口语表达精练 (${idx + 1}/${spokenVocab.length})`,
          word: term,
          en: sentence,
          zh: `${gloss} · ${translation}`,
          tip: '先点「跟读对比」检查连读与词尾，再用麦克风造一句属于你自己的话。',
          item: {
            kind: 'open',
            prompt: `请用“${term}”（${gloss}）结合你的真实生活说或写 1–2 句自然英语：`,
            answer: sentence,
            why: `自然用上 ${term} 并保持口语流畅度。`,
          },
        },
      });
    });

    const corePrompt = primaryPack.items[0]?.prompt ?? unit.task;
    const roleTurns = aiBundle?.roleplayTurns?.length
      ? aiBundle.roleplayTurns.map((t, idx) => ({
          partner: t.partnerEn,
          taskZh: `第 ${idx + 1} 轮：${t.taskZh}`,
          sample: t.sampleEn,
        }))
      : basic
        ? [
            {
              partner:
                unit.id === 'first-hello'
                  ? 'Good morning! Welcome to our class. I’m Ana—what’s your name?'
                  : corePrompt,
              taskZh: '第 1 轮（自然开场回应）：直接听外教开口，用 1–2 句英语自然接话。',
              sample: primaryPack.items[0]?.answer ?? unit.demo,
            },
            {
              partner: `That's helpful! Could you add one specific detail—for instance, using "${spokenVocab[0]?.[1] ?? lines[0]![1]}"?`,
              taskZh: `第 2 轮（细节展开）：顺着上一句补充具体细节，自然用上刚才练的「${spokenVocab[0]?.[1] ?? lines[0]![1]}」。`,
              sample: spokenVocab[0]?.[0] ?? lines[0]![0],
            },
            {
              partner: `Wait a moment—there’s a small change on our side, so the original plan won’t work today. What would you suggest instead?`,
              taskZh: '第 3 轮（应对突发变化）：对方提出临时变故，礼貌澄清并提出替代建议。',
              sample: unit.contrast,
            },
            {
              partner: `Sounds good to me. Before we finish, is there one question you'd like to check with me?`,
              taskZh: '第 4 轮（主动反问核实）：用一句完整英文问句向对方确认关键细节并礼貌收尾。',
              sample: 'Just to check, could you confirm the exact time and place? Thanks!',
            },
          ]
        : [
            {
              partner: corePrompt,
              taskZh: '第 1 轮（直接回应 · IELTS Part 1/2）：正面给出核心回答并补充第一层理由或经历。',
              sample: primaryPack.items[0]?.answer ?? unit.demo,
            },
            {
              partner: `Interesting—could you walk me through a specific real-life example that illustrates your point?`,
              taskZh: '第 2 轮（考官追问例证）：举出一个具体案例或亲身经历来撑起刚才的观点。',
              sample: spokenVocab[0]?.[0] ?? lines[0]![0],
            },
            {
              partner: `Some people would strongly disagree with that, arguing the drawbacks outweigh the benefits for certain groups. How would you respond?`,
              taskZh: '第 3 轮（考官反方质疑 · Part 3）：先适度让步承认对方合理顾虑，再限定你观点的成立条件。',
              sample: unit.contrast,
            },
            {
              partner: `Finally, under what specific condition would you change your mind or modify that view?`,
              taskZh: '第 4 轮（条件限定与高分收束）：用精确的条件句与平衡语气给出总结。',
              sample: model,
            },
          ];

    roleTurns.forEach((rt, idx) => {
      tasks.push({
        id: `${seed}-speak-rp-${idx}`,
        phase: 'roleplay',
        phaseIndex: 2,
        title: `一对一连麦 (${idx + 1}/${roleTurns.length})`,
        goal: '实时听懂对手/考官追问并自然接话，吸收外教的 Native Upgrade 地道升级。',
        teacherIntroZh: rt.taskZh,
        teacherIntroEn: rt.partner,
        card: {
          kind: 'roleplay',
          title: basic
            ? `${lessonBannerTitle} · 情景对话 (${idx + 1}/${roleTurns.length})`
            : `${lessonBannerTitle} · 考官连麦 (${idx + 1}/${roleTurns.length})`,
          roleBadge: basic ? 'Live Role-play' : 'IELTS Examiner Live',
          partnerLine: rt.partner,
          en: rt.partner,
          zh: `${activeSetting}\n${rt.taskZh}`,
          tip: '强烈建议点麦克风直接开口！每轮外教都会针对你说的内容实时接话并给地道升级句。',
          item: {
            kind: 'open',
            prompt: `${rt.partner}\n（${rt.taskZh}）`,
            answer: rt.sample,
            why: unit.note,
          },
          questionIndex: idx + 1,
          questionTotal: roleTurns.length,
        },
      });
    });

    tasks.push({
      id: `${seed}-speak-exit`,
      phase: 'exit',
      phaseIndex: 3,
      title: '脱稿完整陈述与放行',
      goal: '不看模板，围绕新场景独立说一段连贯完整的英语。',
      teacherIntroZh: `最后一步脱稿实战：面对这个全新收束问题，不看前面范例，一气呵成说或写一段完整回应，我将为你做放行评定。`,
      teacherIntroEn: `Final independent turn: respond to this fresh prompt in your own words without notes.`,
      card: {
        kind: 'exit',
        title: `${lessonBannerTitle} · 口语脱稿输出`,
        zh: activeSetting,
        item:
          aiBundle?.exitItem ??
          altPack.items[0] ?? {
            kind: 'open',
            prompt: `围绕“${activeSetting}”，完全脱稿说出 3 句自然连贯的英语：`,
            answer: `${unit.demo} ${unit.contrast}`,
            why: unit.note,
          },
      },
    });
  }

  // =========================================================================
  // 4) WRITING LESSON: Grammar & Chinglish Traps -> Interactive Tile Assembly -> Outline & Timed Writing
  // =========================================================================
  else {
    const fullWriting = Boolean(unit.minWords);
    activePhases = fullWriting
      ? [
          { key: 'grammar', label: '句法与避坑热身', minutes: 8 },
          { key: 'roleplay', label: '审题构思与全文写作', minutes: unit.minWords === 250 ? 40 : 24 },
          { key: 'exit', label: '终稿升级复盘', minutes: 6 },
        ]
      : [
          { key: 'grammar', label: '完形与句法排雷', minutes: 12 },
          { key: 'roleplay', label: '句型迁移与段落实战', minutes: 14 },
          { key: 'exit', label: '独立写作检验', minutes: 6 },
        ];

    const activeGrammarItem: Lesson['packs'][number]['items'][number] =
      aiBundle?.grammarTrap ?? {
        kind: 'choice',
        prompt: `选出语法与书面语境完全准确的一项：\n${stem}`,
        answer: correct,
        choices: seededShuffle([correct, ...distractors], seed + '-wgr'),
        why: `${model}\n${reason}`,
        ...(distractorNotes ? { distractorNotes } : {}),
      };

    // Stage 1: Core Grammar 4-option trap + Interactive Tile Assembly with trap tile
    tasks.push({
      id: `${seed}-write-gr0`,
      phase: 'grammar',
      phaseIndex: 0,
      title: '写作核心句法避坑（四选一）',
      goal: `动笔前先扫清本课最高频语法与中式英语扣分点。`,
      teacherIntroZh: `这是一节写作专项课（${lessonBannerTitle}）。动笔前我们先花 2 分钟扫清最容易扣分的语法陷阱，从四个混淆项中选出唯一准确的一项。`,
      teacherIntroEn: `Before writing, let's clear up a key grammar trap for today's topic.`,
      card: {
        kind: 'board',
        title: `${lessonBannerTitle} · 句法高混淆四选一`,
        en: aiBundle?.chunkSentence?.en ?? unit.demo,
        zh: unit.method,
        item: activeGrammarItem,
      },
    });

    const fallbackPuzzleLine =
      lines.find((l) => l[0].split(/\s+/).length >= 4 && l[0].length <= 85) ?? lines[0]!;
    const targetPuzzleEn = aiBundle?.chunkSentence?.en ?? fallbackPuzzleLine[0];
    const targetPuzzleZh = aiBundle?.chunkSentence?.zh ?? fallbackPuzzleLine[3];
    const puzzle = buildChunkPuzzle(targetPuzzleEn, seed + '-wtile');
    tasks.push({
      id: `${seed}-write-gr1`,
      phase: 'grammar',
      phaseIndex: 0,
      title: '语序排雷 · 点击词块拼装地道句',
      goal: '主动识别并剔除多余语法干扰词块，打牢书面语语序。',
      teacherIntroZh: `练完辨析再练造句语序：下面词块里故意藏了 1 个冗余中式语法干扰块，请点击词块拼出地道英文原句。`,
      teacherIntroEn: `Assemble the natural sentence below and leave out the extra trap chunk.`,
      wordLine: aiBundle?.chunkSentence
        ? [targetPuzzleEn, words(targetPuzzleEn)[0] ?? 'word', targetPuzzleZh, targetPuzzleZh]
        : fallbackPuzzleLine,
      card: {
        kind: 'board',
        title: '书面语词块排雷拼句',
        zh: `目标句意：${targetPuzzleZh}`,
        tip: puzzle.trapNote,
        item: {
          kind: 'gap',
          prompt: `点击下方词块拼出完整英文句子（剔除多余干扰块）：\n${targetPuzzleZh}`,
          tiles: puzzle.tiles,
          answer: puzzle.answer,
          why: `标准原句：${puzzle.answer}\n${puzzle.trapNote}`,
        },
      },
    });

    // Stage 2: Actual Writing Task (Outline + Full Essay for 150/250w, or Direct Guided Writing for short writing)
    if (fullWriting) {
      const wItem = primaryPack.items[0]!;
      tasks.push({
        id: `${seed}-write-outline`,
        phase: 'roleplay',
        phaseIndex: 1,
        title: '第一步 · 审题与提纲骨架',
        goal: '用 2–3 句英文确立核心总览/立场与分段逻辑，防止跑题。',
        teacherIntroZh: `现在进入 ${unit.minWords} 词限时写作第一关：先用 2–3 句英文写出你的核心总览（Overview / 立场）和分段要点，我帮你把关逻辑后再写全文。`,
        teacherIntroEn: `Step 1: write a 2–3 sentence outline stating your overview or thesis and key supporting points.`,
        card: {
          kind: 'roleplay',
          title: `${unit.exam ?? '考试写作'} · 提纲构思`,
          roleBadge: '写作私教审题',
          passage: primaryPack.source || undefined,
          zh: primaryPack.task ?? unit.task,
          item: {
            kind: 'open',
            prompt: `【提纲阶段】针对下方题目，先用 2–3 句英语列出你的核心观点与分段要点：\n${wItem.prompt}`,
            answer: wItem.answer,
            why: wItem.why,
          },
        },
      });
      tasks.push({
        id: `${seed}-write-essay`,
        phase: 'roleplay',
        phaseIndex: 1,
        title: `第二步 · 限时完成 ${unit.minWords}+ 词正文`,
        goal: '完成符合考场评分标准的完整作文，获取逐维点评与 Native Upgrade。',
        teacherIntroZh: `骨架很清晰！现在打开计时器，完成至少 ${unit.minWords} 词的完整正文，交给我后我会从任务覆盖、衔接、词汇搭配与句法为你逐维精批。`,
        teacherIntroEn: `Now write your full response of at least ${unit.minWords} words.`,
        card: {
          kind: 'roleplay',
          title: `${unit.exam ?? '考试写作'} · 正文实战（≥${unit.minWords} 词）`,
          roleBadge: `${unit.exam ?? 'Writing'} 精批`,
          passage: primaryPack.source || undefined,
          zh: unit.method,
          item: wItem,
        },
      });
    } else {
      // Short writing / Use-of-English writing lesson: run the lesson's own items directly!
      primaryPack.items.forEach((item, idx) => {
        tasks.push({
          id: `${seed}-write-core-${idx}`,
          phase: 'roleplay',
          phaseIndex: 1,
          title: `写作实战 (${idx + 1}/${primaryPack.items.length})`,
          goal: '完成本课目标书面表达训练并吸收地道改写示范。',
          teacherIntroZh:
            idx === 0
              ? `现在直接进入本课的核心书面实战，按题目要求作答，我会针对你的用词和结构给出精简可操作的升级建议。`
              : `继续写作实战第 ${idx + 1} 项：注意主谓时态、衔接词与语气分寸。`,
          teacherIntroEn: `Writing task ${idx + 1}: focus on accuracy and natural phrasing.`,
          card: {
            kind: 'roleplay',
            title: `${unit.title} · 书面实战 (${idx + 1}/${primaryPack.items.length})`,
            roleBadge: '写作精练',
            passage: primaryPack.source || undefined,
            zh: primaryPack.task ?? unit.task,
            item,
            questionIndex: idx + 1,
            questionTotal: primaryPack.items.length,
          },
        });
      });
    }

    // Stage 3: Independent Transfer / Polish Check
    const exitItem =
      aiBundle?.exitItem ??
      (!fullWriting && altPack.items[0]?.kind === 'open'
        ? altPack.items[0]
        : {
            kind: 'open' as const,
            prompt: `【句式升格复盘】把刚才写作或示范里最关键的一句论点，换一种更地道的英文句式重写（例如用让步/对比/条件限定结构）：`,
            answer: aiBundle?.chunkSentence?.en ?? unit.contrast,
            why: unit.note,
          });
    tasks.push({
      id: `${seed}-write-exit`,
      phase: 'exit',
      phaseIndex: 2,
      title: '书面升级检验与放行',
      goal: '脱稿写出 1 句高分升级表达并完成本课放行。',
      teacherIntroZh: `最后一关：用更精准地道的书面语重写一句核心表达，完成后为你评定本节放行结果。`,
      teacherIntroEn: `Final polish check: rewrite one key point using a stronger, more precise structure.`,
      card: {
        kind: 'exit',
        title: `${lessonBannerTitle} · 写作升级检验`,
        en: aiBundle?.chunkSentence?.en ?? unit.demo,
        zh: unit.note,
        item: exitItem,
      },
    });
  }

  return {
    unitId: unit.id,
    skill: unit.skill,
    track,
    variant,
    activePhases,
    phaseMinutes: activePhases.map((p) => p.minutes),
    lines: allLines,
    tasks,
    situation: activeSetting,
    listenPack,
    readPack,
  };
}

export type TaskOutcome = 'first_try_pass' | 'repaired_pass' | 'missed' | 'open_pass' | 'open_review';

export interface EnglishGateDecision {
  decision: 'PASS' | 'CONDITIONAL_PASS' | 'HOLD';
  unlockExercises: boolean;
  remediationRoundUsed: number;
  dimensions: {
    coreStructure: { score: number; status: 'pass' | 'borderline' | 'fail' };
    comprehensionEvidence: { score: number; status: 'pass' | 'borderline' | 'fail' };
    communicativeOutput: { score: number; status: 'pass' | 'borderline' | 'fail' };
  };
  weakestDimension: 'structure' | 'comprehension' | 'output';
  summaryZh: string;
}

export function evaluateEnglishGate(
  plan: LiveLessonPlan,
  outcomes: Record<string, TaskOutcome>,
  remediationRoundUsed: number,
  maxRemediationRounds = 2,
): EnglishGateDecision {
  const scoreFor = (nodes: LiveTaskNode[]) => {
    if (!nodes.length) return 100;
    let points = 0;
    for (const n of nodes) {
      const o = outcomes[n.id];
      if (o === 'first_try_pass' || o === 'open_pass') points += 1;
      else if (o === 'repaired_pass') points += 0.75;
      else if (o === 'open_review') points += 0.55;
    }
    return Math.round((points / nodes.length) * 100);
  };

  const structureNodes = plan.tasks.filter(
    (t) =>
      t.phase === 'vocab' ||
      t.phase === 'grammar' ||
      (t.card.item?.kind !== 'open' && t.phase !== 'listening' && t.phase !== 'reading'),
  );
  const compNodes = plan.tasks.filter(
    (t) =>
      t.phase === 'listening' ||
      t.phase === 'reading' ||
      t.card.kind === 'listening' ||
      t.card.kind === 'reading',
  );
  const outputNodes = plan.tasks.filter(
    (t) =>
      (t.phase === 'roleplay' && t.card.kind !== 'listening') ||
      t.card.item?.kind === 'open',
  );

  const sScore = scoreFor(structureNodes);
  const cScore = scoreFor(compNodes);
  const oScore = scoreFor(outputNodes);

  const band = (n: number): 'pass' | 'borderline' | 'fail' =>
    n >= 75 ? 'pass' : n >= 55 ? 'borderline' : 'fail';

  const sStatus = band(sScore);
  const cStatus = band(cScore);
  const oStatus = band(oScore);

  const weakestDimension: 'structure' | 'comprehension' | 'output' =
    sScore <= cScore && sScore <= oScore
      ? 'structure'
      : cScore <= oScore
        ? 'comprehension'
        : 'output';

  const allPass = sStatus === 'pass' && cStatus === 'pass' && oStatus === 'pass';
  const anyFail = sStatus === 'fail' || cStatus === 'fail' || oStatus === 'fail';

  if (allPass) {
    return {
      decision: 'PASS',
      unlockExercises: true,
      remediationRoundUsed,
      dimensions: {
        coreStructure: { score: sScore, status: sStatus },
        comprehensionEvidence: { score: cScore, status: cStatus },
        communicativeOutput: { score: oScore, status: oStatus },
      },
      weakestDimension,
      summaryZh: `本节专项达标放行（核心准确度 ${sScore}% · 听读证据 ${cScore}% · 独立输出 ${oScore}%）。可前往「习题与试卷」挑战更多真题或进入下一课。`,
    };
  }

  if (anyFail && remediationRoundUsed < maxRemediationRounds) {
    const dimLabel =
      weakestDimension === 'structure'
        ? '词汇与句法准确度'
        : weakestDimension === 'comprehension'
          ? '听读信息定位'
          : '独立表达输出';
    return {
      decision: 'HOLD',
      unlockExercises: false,
      remediationRoundUsed,
      dimensions: {
        coreStructure: { score: sScore, status: sStatus },
        comprehensionEvidence: { score: cScore, status: cStatus },
        communicativeOutput: { score: oScore, status: oStatus },
      },
      weakestDimension,
      summaryZh: `当前「${dimLabel}」维度尚未过线（准确度 ${sScore}% · 听读 ${cScore}% · 输出 ${oScore}%）。先做 1 轮两分钟靶向微补救再放行。`,
    };
  }

  return {
    decision: 'CONDITIONAL_PASS',
    unlockExercises: true,
    remediationRoundUsed,
    dimensions: {
      coreStructure: { score: sScore, status: sStatus },
      comprehensionEvidence: { score: cScore, status: cStatus },
      communicativeOutput: { score: oScore, status: oStatus },
    },
    weakestDimension,
    summaryZh: `主体练习已完成（准确度 ${sScore}% · 听读 ${cScore}% · 输出 ${oScore}%），给予带靶向提示软放行。`,
  };
}

export function buildRemediationTasks(
  unit: Lesson,
  plan: LiveLessonPlan,
  weakest: 'structure' | 'comprehension' | 'output',
  roundNumber: number,
): LiveTaskNode[] {
  const rSeed = `${plan.unitId}-rem-${roundNumber}`;
  if (weakest === 'comprehension' && (plan.readPack || plan.listenPack)) {
    const pack = plan.readPack ?? plan.listenPack!;
    const q = pack.items.find((i) => i.kind === 'choice') ?? pack.items[0]!;
    return [
      {
        id: `${rSeed}-0`,
        phase: 'exit',
        phaseIndex: plan.activePhases.length - 1,
        remediationDimension: 'comprehension',
        title: `靶向微补救 (${roundNumber}/2) · 证据重定位`,
        goal: '重新锁定材料证据句，排除干扰项。',
        teacherIntroZh: `微补救第 ${roundNumber} 轮：回到本课材料，重新核对这道关键理解题。`,
        teacherIntroEn: `Let's revisit this key comprehension check together.`,
        card: plan.readPack
          ? {
              kind: 'reading',
              title: '两分钟定向补救 · 阅读证据重定位',
              passage: pack.source,
              item: q,
            }
          : {
              kind: 'listening',
              title: '两分钟定向补救 · 听力关键细节复听',
              audioText: pack.source,
              hideTranscript: false,
              item: q,
            },
      },
    ];
  }
  if (weakest === 'structure') {
    const line = plan.lines[roundNumber % plan.lines.length]!;
    return [
      {
        id: `${rSeed}-0`,
        phase: 'exit',
        phaseIndex: plan.activePhases.length - 1,
        remediationDimension: 'structure',
        title: `靶向微补救 (${roundNumber}/2) · 核心表达加固`,
        goal: '巩固本课核心词块与词形准确度。',
        teacherIntroZh: `微补救第 ${roundNumber} 轮：把本课核心表达「${line[1]}」放回语境再确认一次。`,
        teacherIntroEn: `Quick check on "${line[1]}": ${line[0]}`,
        wordLine: line,
        card: {
          kind: 'board',
          title: '两分钟定向补救 · 语境填空',
          zh: line[3],
          tip: `首字母提示：${line[1][0]}（共 ${words(line[1]).length} 词）`,
          item: {
            kind: 'gap',
            prompt: `${line[3]}\n${removeTerm(line)}`,
            answer: line[1],
            why: `${line[0]}（${line[1]}：${line[2]}）`,
          },
        },
      },
    ];
  }
  return [
    {
      id: `${rSeed}-0`,
      phase: 'exit',
      phaseIndex: plan.activePhases.length - 1,
      remediationDimension: 'output',
      title: `靶向微补救 (${roundNumber}/2) · 半句脚手架输出`,
      goal: '借用半句开头独立说出一句完整回应。',
      teacherIntroZh: `微补救第 ${roundNumber} 轮：借用这个开头补全一句贴合「${unit.title}」的完整英文。`,
      teacherIntroEn: `Start with "${unit.demo.split(' ').slice(0, 3).join(' ')}..." and finish the sentence.`,
      card: {
        kind: 'roleplay',
        title: '两分钟定向补救 · 半句脚手架输出',
        en: unit.demo,
        zh: plan.situation,
        tip: `参考开头：${unit.demo.split(' ').slice(0, 3).join(' ')} ...`,
        item: {
          kind: 'open',
          prompt: `围绕“${plan.situation}”，借用示范句写出或说出 2 句完整英文：`,
          answer: unit.demo,
          why: unit.note,
        },
      },
    },
  ];
}

export function buildLocalTutorReply(
  unit: Lesson,
  task: LiveTaskNode,
  studentInput: string,
  attemptCount: number,
  eventType:
    | 'start_task'
    | 'student_answer'
    | 'hint_request'
    | 'explain_words'
    | 'shadow_result',
): { reply: LiveTutorReply; shouldAdvance: boolean; outcome?: TaskOutcome } {
  const item = task.card.item;

  if (eventType === 'start_task') {
    return {
      reply: {
        en: task.teacherIntroEn,
        zh: task.teacherIntroZh,
        correction: '',
        nativeUpgrade: '',
        speakOrder: 'zh_first',
      },
      shouldAdvance: false,
    };
  }

  if (eventType === 'hint_request') {
    const starter = item
      ? item.kind === 'gap'
        ? `首字母「${item.answer[0]}」，共 ${words(item.answer).length} 个英文词。`
        : item.kind === 'open'
          ? `可以这样起头：「${item.answer.split(/\s+/).slice(0, 3).join(' ')} ...」`
          : '先排除含有极端绝对词或被说话人改口否定的选项。'
      : '用一两句简单英语直接回应即可。';
    return {
      reply: {
        en: item?.kind === 'open' ? item.answer.split(/\s+/).slice(0, 4).join(' ') + '...' : '',
        zh: `给你半句提示：${starter} ${unit.method}`,
        correction: '',
        nativeUpgrade: '',
        hint: starter,
        masterySignal: 'not_yet',
        speakOrder: 'zh_first',
      },
      shouldAdvance: false,
    };
  }

  if (eventType === 'explain_words') {
    const tipText = task.wordLine
      ? `重点词拆解：「${task.wordLine[1]}」表示“${task.wordLine[2]}”，例句：${task.wordLine[0]}（${task.wordLine[3]}）。`
      : `核心结构拆解：示范句「${unit.demo}」（${unit.meaning}）；注意：${unit.note}`;
    return {
      reply: {
        en: task.wordLine ? task.wordLine[0] : unit.demo,
        zh: tipText,
        correction: '',
        nativeUpgrade: '',
        masterySignal: 'not_yet',
        speakOrder: 'zh_first',
      },
      shouldAdvance: false,
    };
  }

  if (eventType === 'shadow_result') {
    return {
      reply: {
        en: task.card.en || unit.demo,
        zh: studentInput,
        correction: '',
        nativeUpgrade: '',
        masterySignal: 'progressing',
        speakOrder: 'zh_first',
      },
      shouldAdvance: false,
    };
  }

  if (task.phase === 'warmup' && !item) {
    return {
      reply: {
        en: `Thanks for sharing! A useful expression today is: "${unit.demo}"`,
        zh: `聊得很好。顺手看一眼本课核心地道表达：「${unit.demo}」（${unit.meaning}）。我们马上进入正课。`,
        correction: '',
        nativeUpgrade: unit.demo,
        warmupComplete: true,
        masterySignal: 'passed',
        speakOrder: 'zh_first',
      },
      shouldAdvance: true,
      outcome: 'open_pass',
    };
  }

  if (item && item.kind !== 'open') {
    const ok = check(item, studentInput);
    if (ok) {
      return {
        reply: {
          en: item.kind === 'gap' && item.answer.split(/\s+/).length >= 3 ? item.answer : '',
          zh: attemptCount === 0 ? `回答准确。${item.why}` : `第二次自主修正到位！${item.why}`,
          correction: '',
          nativeUpgrade: '',
          masterySignal: 'passed',
          speakOrder: 'zh_first',
        },
        shouldAdvance: true,
        outcome: attemptCount === 0 ? 'first_try_pass' : 'repaired_pass',
      };
    }

    if (attemptCount === 0 && task.phase !== 'exit') {
      const diag = diagnoseObjectiveAttempt(item, studentInput);
      return {
        reply: {
          en: '',
          zh: diag.socraticHint,
          correction: '',
          nativeUpgrade: '',
          hint: diag.socraticHint,
          masterySignal: 'not_yet',
          speakOrder: 'zh_first',
        },
        shouldAdvance: false,
      };
    }

    return {
      reply: {
        en: item.answer,
        zh: `标准答案是「${item.answer}」。解析：${item.why}`,
        correction: `参考答案：${item.answer}`,
        nativeUpgrade: '',
        masterySignal: 'not_yet',
        speakOrder: 'zh_first',
      },
      shouldAdvance: true,
      outcome: 'missed',
    };
  }

  const wc = words(studentInput).length;
  const hasEnglish = /[A-Za-z]{2,}/.test(studentInput);
  const minReq =
    unit.minWords && task.id.endsWith('-essay')
      ? unit.minWords
      : ['Pre-A1', 'A1'].includes(unit.level)
        ? 2
        : 5;

  if (!hasEnglish || wc < minReq) {
    const gapWords = minReq - wc;
    if (attemptCount === 0) {
      return {
        reply: {
          en: item?.answer ?? unit.demo,
          zh: !hasEnglish
            ? `请试着用英文开口或输入。可以参考示范：「${item?.answer ?? unit.demo}」。`
            : `目前写了 ${wc} 个英文词，还差约 ${gapWords} 词。试着补上一句原因、具体例子或限定条件再发给我。`,
          correction: '',
          nativeUpgrade: item?.answer ?? unit.demo,
          masterySignal: 'not_yet',
          speakOrder: 'zh_first',
        },
        shouldAdvance: false,
      };
    }
    return {
      reply: {
        en: item?.answer ?? unit.demo,
        zh: `先记下这条地道参考表达：「${item?.answer ?? unit.demo}」。要点提示：${item?.why ?? unit.note}`,
        correction: '表达偏短，建议后续结合示范句展开细节。',
        nativeUpgrade: item?.answer ?? unit.demo,
        masterySignal: 'progressing',
        speakOrder: 'zh_first',
      },
      shouldAdvance: true,
      outcome: 'open_review',
    };
  }

  const capWarning = /^[a-z]/.test(studentInput.trim()) ? '注意英文句首首字母需大写。' : '';
  return {
    reply: {
      en: item?.answer ?? unit.contrast,
      zh: `表达很完整！${capWarning}${item?.why ?? unit.note} 对照一下地道升级示范，我们进入下一步。`,
      correction: capWarning,
      nativeUpgrade: item?.answer ?? unit.contrast,
      masterySignal: 'passed',
      speakOrder: 'zh_first',
    },
    shouldAdvance: true,
    outcome: 'open_pass',
  };
}

export { themeMap };
