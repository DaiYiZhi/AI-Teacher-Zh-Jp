import { isBeginnerGrammarLevel } from '../lesson';
import {
  buildContrastRowCue,
  buildKanjiCardCue,
  conciseZh,
  formatConnectionCardForBoard,
  formatPitfallForBoard,
} from '../board-script';
import type {
  LectureCourse,
  LectureDrill,
  LectureSlide,
  LectureStepId,
} from '../lecture-course';
import type { TeachingSlot } from '../lecture-authoring';
import { cue, ja, inflectionCue, quizCues, vocabularyCue, zh } from '../lecture-narration';
import { period, question, repeatSeconds, secondsForAnswer } from '../lecture-practice';
import type {
  AnchorDiscourse,
  CourseTopologyPayload,
  HarnessActivity,
  LessonBlueprint,
  ListeningPassPayload,
  UnitPartitionPlan,
  WrittenBoardPayload,
} from './schema';

export interface TopologyWave {
  wave: 1 | 2 | 3;
  label: string;
  slots: TeachingSlot[];
}

export interface ArchetypeTopologyResult {
  topology: CourseTopologyPayload;
  waves: TopologyWave[];
  allSlots: TeachingSlot[];
  preBuiltScrambles: LectureDrill[];
}

const CLEAN_JA_LEAK_RE = /[词动义语译讲题课这们吗呢宾场]/u;

function cleanJaText(text: string): string {
  return (text || '')
    .replace(/动词/gu, '動詞')
    .replace(/形容词/gu, '形容詞')
    .replace(/名词/gu, '名詞')
    .replace(/副词/gu, '副詞')
    .replace(/词/gu, '語')
    .replace(/动/gu, '動')
    .replace(/义/gu, '義')
    .replace(/语/gu, '語')
    .replace(/译/gu, '訳')
    .replace(/讲/gu, '講')
    .replace(/题/gu, '題')
    .replace(/课/gu, '課')
    .replace(/这/gu, 'こ')
    .replace(/们/gu, '')
    .replace(/吗/gu, 'か')
    .replace(/呢/gu, '')
    .replace(/宾/gu, '対象')
    .replace(/场/gu, '場')
    .trim();
}

function cleanPatternNameForJa(rawTitle: string): string {
  const stripped = (rawTitle || '')
    .replace(/[〜～~]/gu, '')
    .replace(/（[^）]*）|\([^)]*\)/gu, '')
    .trim();
  return cleanJaText(stripped) || '表現';
}

function structureToJa(structure: string): string {
  const mapped = (structure || '')
    .replace(/（[^）]*）|\([^)]*\)/gu, '')
    .replace(/动词使役て形/gu, '動詞の使役て形')
    .replace(/动词て形/gu, '動詞のて形')
    .replace(/动词た形/gu, '動詞のた形')
    .replace(/动词ない形/gu, '動詞のない形')
    .replace(/动词ます形/gu, '動詞のます形')
    .replace(/动词辞书形|动词辞書形|动词原形/gu, '動詞の辞書形')
    .replace(/い形容词/gu, 'い形容詞')
    .replace(/な形容词/gu, 'な形容詞')
    .replace(/普通形|简体/gu, '普通形')
    .replace(/礼貌形|礼貌体/gu, '丁寧形')
    .replace(/或/gu, '、または、')
    .replace(/\+/gu, '、プラス、')
    .replace(/[／/]/gu, '、または、');
  const cleaned = cleanJaText(mapped)
    .replace(/[^\p{Script=Han}ぁ-ゖァ-ヶー、。，\s]/gu, '')
    .trim();
  return cleaned || '基本の形';
}

function splitParagraphs(jaText: string, zhText: string): WrittenBoardPayload['paragraphs'] {
  const jaParts = jaText
    .split(/\n+|(?<=。)\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const zhParts = zhText
    .split(/\n+|(?<=。)\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);
  if (jaParts.length >= 2 && jaParts.length <= 4) {
    return jaParts.map((jp, i) => ({
      ja: jp,
      zh: zhParts[i] || (i === 0 ? zhText : ''),
    }));
  }
  return [{ ja: jaText.trim(), zh: zhText.trim() }];
}

export function buildBeginnerOnboardingWarmupBoard(
  partition: UnitPartitionPlan,
  discourse: AnchorDiscourse,
): WrittenBoardPayload {
  const ob = partition.onboarding;
  const paragraphs: WrittenBoardPayload['paragraphs'] = (ob?.warmupExamples?.length
    ? ob.warmupExamples.map((ex) => ({
        ja: cleanJaText(ex.ja),
        zh: ex.zh,
        ...(ex.focusNoteZh ? { focusNoteZh: ex.focusNoteZh } : {}),
      }))
    : partition.grammarTargets.map((g) => ({
        ja: cleanJaText(g.exampleJa),
        zh: g.exampleZh,
        focusNoteZh: g.meaningZh,
      }))
  ).slice(0, 4);

  return {
    badgeZh: '零基础导学 · 本讲干嘛用',
    title: `入门积木导学：${partition.grammarTargets.map((g) => g.title).join('・')}`,
    paragraphs: paragraphs.length
      ? paragraphs
      : [
          {
            ja: cleanJaText(discourse.lines[0]?.ja || 'まず今日の表現を確認しましょう。'),
            zh: discourse.lines[0]?.zh || '先确认今天的核心表达。',
          },
        ],
    registerTipZh: ob
      ? conciseZh(ob.mentalModelZh, 56)
      : '先弄懂这句表达用来解决什么生活需求，再开口跟着读顺。',
    registerTipJa: 'まず、今日の大切な表現を声に出して読んでみましょう。',
  };
}

export function buildWarmupDiscourseBoard(
  partition: UnitPartitionPlan,
  discourse: AnchorDiscourse,
): WrittenBoardPayload {
  const firstG = partition.grammarTargets[0];
  const comp = partition.contrastCompanions[0];
  const isAdvanced = partition.archetype === 'discourse_pragmatics';

  const paragraphs: WrittenBoardPayload['paragraphs'] = [];
  if (firstG) {
    paragraphs.push({
      ja: cleanJaText(firstG.exampleJa),
      zh: firstG.exampleZh,
      focusNoteZh: `本讲目标「${firstG.title}」（${
        firstG.register === 'formal_written'
          ? '书面/正式语体'
          : firstG.register === 'casual_spoken'
            ? '口语/亲密语体'
            : '中性礼貌语体'
      }）：${firstG.meaningZh}`,
    });
  }
  if (comp && comp.exampleJa) {
    const cleanCompJa = cleanJaText(comp.exampleJa);
    const sameAsFirst = paragraphs.some((p) => p.ja === cleanCompJa);
    if (!sameAsFirst) {
      paragraphs.push({
        ja: cleanCompJa,
        zh: comp.exampleZh,
        focusNoteZh: `对照「${comp.title}」（${comp.relationZh}）：${comp.meaningZh}`,
      });
    } else if (discourse.writtenNote?.paragraphs?.[0]) {
      const p0 = discourse.writtenNote.paragraphs[0];
      paragraphs.push({
        ja: cleanJaText(p0.ja),
        zh: p0.zh,
        focusNoteZh: `对照语境（${discourse.writtenNote.labelZh}）`,
      });
    } else {
      paragraphs.push({
        ja: cleanJaText(`${comp.title} — ${comp.structure}`),
        zh: comp.nuanceZh,
        focusNoteZh: `对照「${comp.title}」（${comp.relationZh}）`,
      });
    }
  } else if (partition.grammarTargets[1]) {
    const g2 = partition.grammarTargets[1];
    paragraphs.push({
      ja: cleanJaText(g2.exampleJa),
      zh: g2.exampleZh,
      focusNoteZh: `并列目标「${g2.title}」：${g2.meaningZh}`,
    });
  } else if (discourse.writtenNote) {
    const wp = discourse.writtenNote.paragraphs?.[0];
    paragraphs.push({
      ja: cleanJaText(wp?.ja || discourse.writtenNote.ja),
      zh: wp?.zh || discourse.writtenNote.zh,
      focusNoteZh: `语篇对照：${discourse.writtenNote.labelZh}`,
    });
  }

  return {
    badgeZh: isAdvanced ? '语篇立场与语用边界导入' : '口语—书面语体对比导入',
    title: isAdvanced
      ? `正式语篇导入：${partition.grammarTargets.map((g) => g.title).join('・')}`
      : `语体切换热身：${partition.grammarTargets.map((g) => g.title).join('・')}`,
    paragraphs: paragraphs.length
      ? paragraphs.slice(0, 4)
      : [
          {
            ja: cleanJaText(discourse.lines[0]?.ja || 'まず今日の表現を確認しましょう。'),
            zh: discourse.lines[0]?.zh || '先确认今天的核心表达。',
          },
        ],
    registerTipZh: isAdvanced
      ? '本课不再重复初级动词活用表，请直接对比两句的立场限定、极性约束与正式度差异。'
      : '本课跳过初级四动词活用表，请直接辨认同一信息在书面通知与日常对话中的语体差异。',
    registerTipJa: isAdvanced
      ? '今日の表現の硬さと、使える場面の違いを比べましょう。'
      : '書き言葉と話し言葉の違いを、まず耳と目で比べてみましょう。',
  };
}

function buildWrittenBoardFromDiscourse(
  partition: UnitPartitionPlan,
  discourse: AnchorDiscourse,
): WrittenBoardPayload | undefined {
  if (!discourse.writtenNote) return undefined;
  const paragraphs = discourse.writtenNote.paragraphs?.length
    ? discourse.writtenNote.paragraphs.slice(0, 4).map((p) => ({
        ja: cleanJaText(p.ja),
        zh: p.zh,
        ...(p.focusNoteZh ? { focusNoteZh: p.focusNoteZh } : {}),
        ...(p.focusNoteJa ? { focusNoteJa: cleanJaText(p.focusNoteJa) } : {}),
      }))
    : splitParagraphs(cleanJaText(discourse.writtenNote.ja), discourse.writtenNote.zh).slice(0, 4);
  return {
    badgeZh: discourse.writtenNote.labelZh,
    title:
      partition.archetype === 'discourse_pragmatics'
        ? `正式语篇细读：${discourse.writtenNote.labelZh}`
        : `书面材料对照：${discourse.writtenNote.labelZh}`,
    paragraphs,
    registerTipZh:
      discourse.writtenNote.registerTipZh ||
      (partition.archetype === 'discourse_pragmatics'
        ? '对照下方讨论音频，捕捉书面立场与口头保留/妥协意见之间的落差。'
        : '对照下方对话音频，核对书面通知内容与口头补充例外有何不同。'),
    registerTipJa: discourse.writtenNote.registerTipJa
      ? cleanJaText(discourse.writtenNote.registerTipJa)
      : '書いた内容と、会話で変わった点に気をつけて読んでみましょう。',
  };
}

function stubDrill(params: {
  id: string;
  itemId: string;
  itemKind: 'vocab' | 'grammar';
  term: string;
  round: LectureDrill['round'];
  meaningZh?: string;
  reading?: string;
  category?: LectureDrill['category'];
  open?: boolean;
  listening?: boolean;
  focusLine?: number;
  expectedSeconds?: number;
  promptZh: string;
  promptJa?: string;
  accept?: string[];
  explanation?: string;
}): LectureDrill {
  return {
    id: params.id,
    itemId: params.itemId,
    itemKind: params.itemKind,
    term: params.term,
    round: params.round,
    meaningZh: params.meaningZh,
    reading: params.reading,
    category: params.category ?? 'connection',
    open: params.open,
    listening: params.listening,
    focusLine: params.focusLine,
    expectedSeconds: params.expectedSeconds ?? (params.open ? 50 : 30),
    prompt: { ja: params.promptJa ?? '', zh: params.promptZh },
    accept: params.accept ?? ['はい、分かりました。'],
    explanation: params.explanation ?? params.promptZh,
  };
}

function phaseLabelForBlock(kind: CourseTopologyPayload['blocks'][number]['kind'], isBeginner: boolean) {
  if (isBeginner && kind === 'grammar_workshop') return '2 · 新语法与整句选择';
  if (isBeginner && kind === 'interleaved_clinic') return '3 · 混合辨析与独立作答';
  return undefined;
}

export function buildArchetypeTopologyPlan(params: {
  partition: UnitPartitionPlan;
  blueprint: LessonBlueprint;
  discourse: AnchorDiscourse;
  stage2Course: LectureCourse;
}): ArchetypeTopologyResult {
  const { partition, blueprint, discourse, stage2Course } = params;
  const { archetype, registerMode } = partition;
  const isAdvanced = archetype === 'discourse_pragmatics';
  const isBridge = archetype === 'register_bridge';
  const isBeginner =
    archetype === 'beginner_onboarding' || archetype === 'transactional_survival';
  const isBeginnerNoTable =
    archetype === 'beginner_onboarding' && !partition.onboarding?.showFullInflectionBoard;
  const replaceInflectionWarmupWithDiscourse = isBeginnerNoTable || isBridge || isAdvanced;

  const extraContrastRows: CourseTopologyPayload['extraContrastRows'] =
    partition.contrastCompanions.map((c) => ({
      id: c.id,
      pattern: c.title,
      structure: c.structure,
      meaning_zh: c.meaningZh,
      nuance_zh: c.nuanceZh,
      caution_zh: c.relationZh,
      example_jp: c.exampleJa,
      example_zh: c.exampleZh,
    }));

  const warmupDiscourseBoard = isBeginnerNoTable
    ? buildBeginnerOnboardingWarmupBoard(partition, discourse)
    : replaceInflectionWarmupWithDiscourse
      ? buildWarmupDiscourseBoard(partition, discourse)
      : undefined;
  const writtenBoard = buildWrittenBoardFromDiscourse(partition, discourse);

  const fallbackGrammar = partition.grammarTargets[0] ?? {
    id: partition.unitId,
    title: partition.theme,
    structure: partition.theme,
    meaningZh: partition.theme,
    explanationZh: '',
    usageNoteZh: '',
    pitfallZh: '',
    exampleJa: '',
    exampleZh: '',
    register: 'neutral_polite' as const,
  };

  let nextN = 1;
  const makeSlot = (
    drill: LectureDrill,
    kind: TeachingSlot['kind'],
    goal: string,
    backup?: boolean,
  ): TeachingSlot => ({
    n: nextN++,
    kind,
    goal,
    drill,
    ...(backup ? { backup: true } : {}),
  });

  const wave1: TeachingSlot[] = [];
  const wave2: TeachingSlot[] = [];
  const wave3: TeachingSlot[] = [];
  const blocks: CourseTopologyPayload['blocks'] = [];

  // Period 0: Opening + Warmup (Archetype-specific)
  blocks.push({
    id: 'blk-opening',
    period: 0,
    step: 'warmup',
    phaseLabel: '开堂导学',
    kind: 'opening',
    title: partition.unitTitle,
    drillIds: [],
  });

  const spiral = partition.spiralAnchors[0];
  const diagDrill1 = stubDrill({
    id: 'start-diag-1',
    itemId: spiral?.id || fallbackGrammar.id,
    itemKind: spiral?.kind === 'vocab' ? 'vocab' : 'grammar',
    term: spiral?.label || fallbackGrammar.title,
    round: 'diagnosis',
    meaningZh: spiral?.meaningZh || fallbackGrammar.meaningZh,
    promptZh: replaceInflectionWarmupWithDiscourse
      ? isBeginnerNoTable
        ? '热身复测：从下面完整句子里选出已学过且符合情境的一句。'
        : '先判断哪一种表达更符合本课的正式/口语语体要求。'
      : '先试着唤醒旧知：选出最符合语境的表达。',
    accept: [fallbackGrammar.title],
  });
  diagDrill1.drillStage = 'warmup_review';
  if (isBeginner) {
    diagDrill1.fullSentenceChoice = true;
    diagDrill1.requiresReadAloud = true;
    diagDrill1.crossLessonRetest = Boolean(spiral);
  }
  const diagDrill2 = stubDrill({
    id: 'start-diag-2',
    itemId: fallbackGrammar.id,
    itemKind: 'grammar',
    term: fallbackGrammar.title,
    round: 'diagnosis',
    meaningZh: fallbackGrammar.meaningZh,
    open: true,
    expectedSeconds: 45,
    promptZh: isBeginner
      ? `热身尝试：遇到「${blueprint.storyWorld.initialGoalZh}」时，先用你之前学过的表达试说一句（不考本课新语法）。`
      : replaceInflectionWarmupWithDiscourse
        ? `热身尝试：遇到「${blueprint.storyWorld.initialGoalZh}」时，你会怎么用日语表达立场？`
        : `热身尝试：遇到「${blueprint.storyWorld.initialGoalZh}」时，先试着用你会的一句日语开口。`,
  });
  diagDrill2.drillStage = 'warmup_review';
  wave1.push(
    makeSlot(
      diagDrill1,
      'gap',
      isBeginner
        ? '热身复测整句选择（只围绕 spiralAnchors 或已解锁旧形式，严禁在热身突击挖空本课新语法！）：给出具体场景与 2 个完整日语句子。'
        : replaceInflectionWarmupWithDiscourse
          ? '语体/旧知衔接诊断选择题：辨认正式与口语差异，不得泄露目标规则。'
          : '前置衔接诊断选择题：结合螺旋锚点或本课语法基础判断正确形。',
    ),
    makeSlot(
      diagDrill2,
      'open',
      '开场冷启动开放表达：让学生先凭旧知面对本课情境开口 1 句。',
    ),
  );
  blocks.push({
    id: 'blk-warmup',
    period: 0,
    step: 'warmup',
    phaseLabel: isBeginnerNoTable
      ? '0 · 零基础积木导学'
      : replaceInflectionWarmupWithDiscourse
        ? '0 · 语体语篇导入'
        : '0 · 变形唤醒',
    kind: replaceInflectionWarmupWithDiscourse ? 'register_warmup' : 'inflection_warmup',
    drillIds: [diagDrill1.id, diagDrill2.id],
  });

  // Period 1: Core Vocab Chunks + Recall + Personal Use
  const vocabItems = stage2Course.vocab.clusters.flatMap((c) => c.items);
  const coreOrder = new Map(blueprint.coreVocabIds.map((id, i) => [id, i]));
  const orderedCoreCards = vocabItems
    .filter((v) => coreOrder.has(v.id))
    .sort((a, b) => (coreOrder.get(a.id) ?? 99) - (coreOrder.get(b.id) ?? 99))
    .slice(0, 10);
  const coreCards = orderedCoreCards.length ? orderedCoreCards : vocabItems.slice(0, 10);

  const vocabDrillIds: string[] = [];
  for (const card of coreCards) {
    const wd = stubDrill({
      id: `word-${card.id}`,
      itemId: card.id,
      itemKind: 'vocab',
      term: card.word,
      reading: card.reading,
      meaningZh: card.meaningZh,
      round: 'words',
      expectedSeconds: 30,
      promptZh: '只看日语线索，回忆本课核心词并填进空格。',
    });
    vocabDrillIds.push(wd.id);
    wave1.push(
      makeSlot(
        wd,
        'word',
        `无选项核心词回忆填空：用方括号标出「${card.word}」（或其自然活用形），附不泄题日语线索 say。`,
      ),
    );
  }
  const vocabOpenDrill = stubDrill({
    id: 'use-vocab-open',
    itemId: coreCards[0]?.id || fallbackGrammar.id,
    itemKind: 'vocab',
    term: coreCards.slice(0, 2).map((c) => c.word).join('・') || fallbackGrammar.title,
    round: 'words',
    open: true,
    expectedSeconds: 50,
    promptZh: `选 2 个本课核心词，结合你自己的真实经历说一句话。`,
  });
  vocabDrillIds.push(vocabOpenDrill.id);
  wave1.push(
    makeSlot(
      vocabOpenDrill,
      'open',
      '个人造句：让学生结合生活真实场景运用本课 2 个核心词。',
    ),
  );
  blocks.push({
    id: 'blk-vocab',
    period: 1,
    step: 'vocab',
    phaseLabel: '1 · 核心生词与回忆',
    kind: 'vocab_core',
    drillIds: vocabDrillIds,
  });

  if (stage2Course.vocab.kanjiCards.length > 0) {
    blocks.push({
      id: 'blk-kanji',
      period: 1,
      step: 'vocab',
      phaseLabel: '1 · 汉字音训',
      kind: 'kanji_overview',
      drillIds: [],
    });
  }

  // Period 2: Grammar Workshop (N0-N4: 16 full-sentence bidirectional choice drills in 25m)
  const grammarDrillIds: string[] = [];
  if (isBeginner) {
    const primaryTargets = partition.grammarTargets.filter(
      (g) => !partition.focusAllocation?.deferredGrammarIds?.includes(g.id),
    );
    const activeTargets = primaryTargets.length ? primaryTargets : partition.grammarTargets;
    const perTargetCounts = activeTargets.map((_, idx) => {
      const base = Math.floor(16 / activeTargets.length);
      const rem = 16 % activeTargets.length;
      return base + (idx < rem ? 1 : 0);
    });
    activeTargets.forEach((g, tIdx) => {
      const count = Math.max(2, perTargetCounts[tIdx]);
      for (let i = 0; i < count; i++) {
        const direction: 'target' | 'counterpart' = i % 2 === 0 ? 'target' : 'counterpart';
        const isThreeOpt = i >= 2;
        const fc = stubDrill({
          id: `guided-choice-${g.id}-${i + 1}`,
          itemId: g.id,
          itemKind: 'grammar',
          term: g.title,
          meaningZh: g.meaningZh,
          round: 'guided',
          expectedSeconds: 30,
          promptZh: `情境选择（${i + 1}/${count}）：根据条件从完整日语句子中选出唯一合适的一句，核对后完整朗读。`,
        });
        fc.drillStage = 'full_choice';
        fc.fullSentenceChoice = true;
        fc.japaneseChoices = true;
        fc.requiresReadAloud = true;
        fc.contrastGroupId = `${partition.unitId}-${partition.part}-${g.id}-g${Math.floor(i / 2)}`;
        fc.contrastDirection = direction;
        grammarDrillIds.push(fc.id);
        wave1.push(
          makeSlot(
            fc,
            'gap',
            `【整句双向选择题 · fullSentenceChoice=true】目标「${g.title}」（第 ${i + 1}/${count} 题，方向=${direction}，候选=${isThreeOpt ? '3 个完整日语句' : '2 个完整日语句'}）。题干给出足以决定答案的交际条件，不挖空词尾；每个选项均为另一语境下完全自然的完整日语句子，对比双方须正反各做一次唯一正解！`,
          ),
        );
      }
    });
  } else {
    for (const g of partition.grammarTargets) {
      const gMcq = stubDrill({
        id: `guided-mcq-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'guided',
        expectedSeconds: 35,
        promptZh: isAdvanced
          ? `根据语气正式度与语用限制，选出最准确的一项。`
          : `根据接续规则与当前语境，选出最准确的一项。`,
      });
      const isRewrite = isBridge || isAdvanced;
      const gOpen = stubDrill({
        id: isRewrite ? `register-rewrite-${g.id}` : `guided-open-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'guided',
        open: true,
        expectedSeconds: 55,
        promptZh: isAdvanced
          ? `语体升级改写：把普通日常表达改写成使用「${g.title}」的正式书面/评述表达。`
          : isBridge
            ? `双向语体转述：在口语说法与使用「${g.title}」的书面/礼貌说法之间进行改写。`
            : `套词开口：用「${g.title}」结合自己的生活场景造一句完整日语。`,
      });
      grammarDrillIds.push(gMcq.id, gOpen.id);
      wave1.push(
        makeSlot(
          gMcq,
          'gap',
          isAdvanced
            ? `高阶语用/极性/语体约束选择题（${g.title}）：干扰项必须是接续接近但在正式度或限制上不成立的表达。`
            : isBridge
              ? `语感边界与接续选择题（${g.title}）：精准区分「${g.pitfallZh || g.usageNoteZh}」。`
              : `受控接续填空选择题（${g.title}）：用英文方括号 [...] 精确标出唯一目标。`,
        ),
        makeSlot(
          gOpen,
          'open',
          isAdvanced
            ? `正式语体升级改写任务（${g.title}）：题干给出一段偏平白的 N4/N3 表达，参考回答 ja 必须用「${g.title}」完成正式升级。`
            : isBridge
              ? `双向语体改写任务（${g.title}）：题干给出另一语体原句，参考回答 ja 必须包含「${g.title}」完成自然切换。`
              : `受控开口造句（${g.title}）：参考回答 ja 必须包含目标语法「${g.title}」。`,
        ),
      );
    }
  }
  blocks.push({
    id: 'blk-grammar',
    period: 2,
    step: 'grammar',
    phaseLabel:
      phaseLabelForBlock('grammar_workshop', isBeginner) ??
      (isAdvanced ? '2 · 语用精讲与改写' : isBridge ? '2 · 语体衔接与辨析' : '2 · 句型精讲'),
    kind: 'grammar_workshop',
    drillIds: grammarDrillIds,
  });

  if (stage2Course.grammar.contrasts.length + extraContrastRows.length >= 2) {
    blocks.push({
      id: 'blk-contrast',
      period: 2,
      step: 'grammar',
      phaseLabel: '2 · 横向辨析',
      kind: 'lateral_contrast',
      drillIds: [],
    });
  }

  // Period 3: Interleaved Clinic (N0-N4: 12 mixed full-sentence choices + 8 progressive fills + 4 repair/independent = 24, total P3+P4 = 40!)
  const clinicDrillIds: string[] = [];
  const recycledCards = coreCards.slice(0, Math.min(isBeginner ? 2 : 3, coreCards.length));
  for (const card of recycledCards) {
    const mw = stubDrill({
      id: `mix-word-${card.id}`,
      itemId: card.id,
      itemKind: 'vocab',
      term: card.word,
      reading: card.reading,
      meaningZh: card.meaningZh,
      round: 'mixed',
      expectedSeconds: 30,
      promptZh: '隔题复现：不看提示填回核心词的正确活用形或搭配。',
    });
    mw.drillStage = 'vocab_recall';
    clinicDrillIds.push(mw.id);
    wave2.push(
      makeSlot(
        mw,
        'word',
        `隔题核心词复现填空：换新语境考察「${card.word}」（优先用活用形），方括号精确挖空。`,
      ),
    );
  }

  // Pre-built deterministic JLPT ★ scrambles anchored on Stage 2 sentences
  const preBuiltScrambles: LectureDrill[] = stage2Course.fundamentals.scramble
    .slice(0, 2)
    .map((sc, idx) => ({
      ...sc,
      id: `mix-star-${idx + 1}-${sc.itemId}`,
      round: 'mixed' as const,
      expectedSeconds: 45,
      ai: true,
    }));
  for (const sc of preBuiltScrambles) {
    clinicDrillIds.push(sc.id);
  }

  if (isBeginner) {
    const activeTargets = partition.grammarTargets.filter(
      (g) => !partition.focusAllocation?.deferredGrammarIds?.includes(g.id),
    );
    const pool = activeTargets.length ? activeTargets : partition.grammarTargets;

    // 12 mixed full-sentence discrimination choices
    for (let i = 0; i < 12; i++) {
      const g = pool[i % pool.length];
      const direction: 'target' | 'counterpart' = Math.floor(i / pool.length) % 2 === 0 ? 'target' : 'counterpart';
      const mc = stubDrill({
        id: `mix-choice-${i + 1}-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'mixed',
        expectedSeconds: 30,
        promptZh: `混合辨析（${i + 1}/12）：交替判断场景、时间或说话人意图，选出合适整句并朗读。`,
      });
      mc.drillStage = 'mixed_choice';
      mc.fullSentenceChoice = true;
      mc.japaneseChoices = true;
      mc.requiresReadAloud = true;
      mc.contrastGroupId = `${partition.unitId}-${partition.part}-${g.id}-mix`;
      mc.contrastDirection = direction;
      clinicDrillIds.push(mc.id);
      wave2.push(
        makeSlot(
          mc,
          'gap',
          `【混合整句选择题 · fullSentenceChoice=true】（第 ${i + 1}/12 题，目标「${g.title}」，方向=${direction}）交替改变时间、主体、意图或混入已学易错项（spiralAnchors/contrastCompanions），每次只集中辨析一处。必须给完整自然日语句子候选。`,
        ),
      );
    }

    // 8 progressive fills (4 short-component blanks + 4 predicate/sentence-ending blanks)
    for (let i = 0; i < 8; i++) {
      const g = pool[i % pool.length];
      const isLongEnding = i >= 4;
      const pf = stubDrill({
        id: `fill-${i + 1}-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'mixed',
        expectedSeconds: isLongEnding ? 40 : 30,
        promptZh: isLongEnding
          ? `撤选项长空补全（${i + 1}/8）：根据语境自行补出谓语或整个句尾。`
          : `撤选项短空补全（${i + 1}/8）：先填入核心接续或助词成分。`,
      });
      pf.drillStage = 'progressive_fill';
      pf.requiresReadAloud = true;
      clinicDrillIds.push(pf.id);
      wave2.push(
        makeSlot(
          pf,
          'gap',
          `【渐进无选项填空 · progressive_fill】（第 ${i + 1}/8 题，目标「${g.title}」）不要输出 wrong 数组！用 markedJa 精确标出挖空处；${isLongEnding ? '本题请挖空句尾/否定谓语或整个关键表达，轮换挖空位置，不得把否定留在题面！' : '本题先挖空短接续成分。'}同时附 shortMarkedJa 作为卡壳时缩短空格的脚手架！`,
        ),
      );
    }

    // 2 error repairs + 2 independent outputs (no grammar pattern name leak)
    for (let i = 0; i < 2; i++) {
      const g = pool[i % pool.length];
      const rp = stubDrill({
        id: `repair-${i + 1}-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'mixed',
        open: true,
        expectedSeconds: 45,
        promptZh: `典型误用改错（${i + 1}/2）：找出下面句子中的接续或语义误用，改成正确的完整日语句。`,
      });
      rp.drillStage = 'error_repair';
      rp.requiresReadAloud = true;
      clinicDrillIds.push(rp.id);
      wave2.push(
        makeSlot(
          rp,
          'open',
          `典型母语迁移改错开放题（${g.title}）：题干给出一句典型错句，参考回答 ja 写出正确完整句并解释改因。`,
        ),
      );
    }
    for (let i = 0; i < 2; i++) {
      const g = pool[i % pool.length];
      const io = stubDrill({
        id: `indep-${i + 1}-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'mixed',
        open: true,
        expectedSeconds: 50,
        promptZh: `独立表达（${i + 1}/2）：不提供句型名称，请根据新生活场景自己说出一句完整日语。`,
      });
      io.drillStage = 'independent_output';
      io.requiresReadAloud = true;
      clinicDrillIds.push(io.id);
      wave2.push(
        makeSlot(
          io,
          'open',
          `撤模板独立造句题（${g.title}）：zh 严禁说出目标语法名称！学生在新场景独立组织整句，参考回答 ja 须自然用到目标结构。`,
        ),
      );
    }
  } else {
    const repairCount = Math.max(2, partition.grammarTargets.length);
    for (let i = 0; i < repairCount; i++) {
      const g = partition.grammarTargets[i % partition.grammarTargets.length];
      const rp = stubDrill({
        id: `repair-${i + 1}-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaningZh,
        round: 'mixed',
        expectedSeconds: 35,
        promptZh: isAdvanced
          ? '语用/语体误用纠错：选出最符合正式讨论或客观说明的修正表达。'
          : '高频母语迁移纠错：选出最地道的修正表达。',
      });
      clinicDrillIds.push(rp.id);
      wave2.push(
        makeSlot(
          rp,
          'repair',
          `母语干扰/语用边界纠错选择题（${g.title}）：干扰项模拟中文直译或错用语体；尽可能复现第一波学过的核心词！`,
        ),
      );
    }
  }
  blocks.push({
    id: 'blk-clinic',
    period: 3,
    step: 'drills',
    phaseLabel: phaseLabelForBlock('interleaved_clinic', isBeginner) ?? '3 · 交错诊所与纠错',
    kind: 'interleaved_clinic',
    drillIds: clinicDrillIds,
  });

  // Period 4: Written Discourse (N3–N1) + 3-Pass Progressive Complication Listening + Shadowing + Retell
  if (writtenBoard) {
    blocks.push({
      id: 'blk-written',
      period: 4,
      step: 'dialogue',
      phaseLabel: isAdvanced ? '4 · 正式文本细读' : '4 · 书面材料对照',
      kind: 'written_discourse',
      title: writtenBoard.title,
      drillIds: [],
    });
  }

  const compIdx = Math.max(0, Math.min(discourse.lines.length - 1, discourse.complicationTurnIndex - 1));
  const p1Drill = stubDrill({
    id: 'listen-pass-1',
    itemId: fallbackGrammar.id,
    itemKind: 'grammar',
    term: fallbackGrammar.title,
    round: 'listening',
    listening: true,
    focusLine: 0,
    expectedSeconds: 40,
    promptZh: isAdvanced
      ? '第一遍盲听：抓住说话人最初提出的核心立场或方案。'
      : '第一遍盲听：听清对话开头的人物目标和初始安排。',
  });
  const p2Drill = stubDrill({
    id: 'listen-pass-2',
    itemId: partition.grammarTargets[1 % partition.grammarTargets.length]?.id || fallbackGrammar.id,
    itemKind: 'grammar',
    term: partition.grammarTargets[1 % partition.grammarTargets.length]?.title || fallbackGrammar.title,
    round: 'listening',
    listening: true,
    focusLine: compIdx,
    expectedSeconds: 45,
    promptZh: writtenBoard
      ? '第二遍跨文本核对：结合书面材料与中段转折，听出发生了什么例外或保留条件。'
      : '第二遍转折精听：听清对话中段突然出现的阻碍、误解或条件变更。',
  });
  const p3Drill = stubDrill({
    id: 'listen-pass-3',
    itemId: fallbackGrammar.id,
    itemKind: 'grammar',
    term: fallbackGrammar.title,
    round: 'listening',
    listening: true,
    focusLine: Math.max(0, discourse.lines.length - 1),
    expectedSeconds: 40,
    promptZh: isAdvanced
      ? '第三遍整合推理：双方最终达成了什么共识或折中方案？'
      : '第三遍整合推理：双方最终决定接下来怎么处理？',
  });
  const retellDrill = stubDrill({
    id: 'retell-dialogue',
    itemId: fallbackGrammar.id,
    itemKind: 'grammar',
    term: fallbackGrammar.title,
    round: 'listening',
    open: true,
    expectedSeconds: 55,
    promptZh: isAdvanced
      ? '用 2 句日语概括刚才书面材料与讨论中的核心分歧和最终结论。'
      : '不看原稿，用 1–2 句日语转述刚才的突发状况和解决办法。',
  });

  wave2.push(
    makeSlot(
      p1Drill,
      'listen',
      `第 1 遍盲听主旨推理（聚焦 initialGoalZh，evidenceLines 覆盖开篇 1–2 句）。禁抄同一说话人其他台词作错误选项！`,
    ),
    makeSlot(
      p2Drill,
      'listen',
      `第 2 遍转折/跨文本推理（聚焦第 ${discourse.complicationTurnIndex} 句附近阻碍或与 writtenNote 的差异，evidenceLines 至少包含 2 句，如 [${Math.max(1, discourse.complicationTurnIndex - 1)},${discourse.complicationTurnIndex}]）。`,
    ),
    makeSlot(
      p3Drill,
      'listen',
      `第 3 遍最终结论推理（聚焦 resolutionZh，evidenceLines 跨前中后至少 2 句）。`,
    ),
    makeSlot(
      retellDrill,
      'open',
      '听后口头转述/总结：用 1–2 句简练日语概括核心信息。',
    ),
  );

  const listeningPasses: ListeningPassPayload[] = [
    {
      pass: 1,
      badgeZh: isAdvanced ? '第 1 遍 · 核心立场' : '第 1 遍 · 盲听主旨',
      title: isAdvanced ? '第一遍 · 抓住初始立场与提案' : '第一遍 · 听清人物与初始目标',
      focusZh: '先不看文字，记下双方想推进的核心事项。',
      introJa: '一回目のリスニングです。文字を見ないで、全体の目的を聞き取りましょう。',
      introZh: '第一遍听力，先不看文字，听清整体目的。',
      drillId: p1Drill.id,
      useBlindPlayer: true,
    },
    {
      pass: 2,
      badgeZh: writtenBoard ? '第 2 遍 · 书面对照转折' : '第 2 遍 · 中段阻碍精听',
      title: writtenBoard ? '第二遍 · 捕捉与书面材料的差异/保留' : '第二遍 · 听清中段的条件变更',
      focusZh: `重点留意第 ${discourse.complicationTurnIndex} 句附近的转折、例外或新限制。`,
      introJa: '二回目です。途中で話が変わるところに気をつけて、もう一度聞きましょう。',
      introZh: '第二遍，重点听中途发生变化的地方。',
      drillId: p2Drill.id,
      useBlindPlayer: false,
    },
    {
      pass: 3,
      badgeZh: isAdvanced ? '第 3 遍 · 共识整合' : '第 3 遍 · 解决方案推理',
      title: isAdvanced ? '第三遍 · 确认最终立场与折中方案' : '第三遍 · 核对双方最终行动',
      focusZh: '结合前文限制与结尾回应，判断双方接下来的安排。',
      introJa: '三回目です。最後に二人がどう決めたか確認しましょう。',
      introZh: '第三遍，确认两人最后决定的行动。',
      drillId: p3Drill.id,
      useBlindPlayer: false,
    },
  ];

  blocks.push({
    id: 'blk-listening',
    period: 4,
    step: 'dialogue',
    phaseLabel: '4 · 三遍递进听辨',
    kind: 'progressive_listening',
    drillIds: [p1Drill.id, p2Drill.id, p3Drill.id, retellDrill.id],
  });
  blocks.push({
    id: 'blk-shadowing',
    period: 4,
    step: 'dialogue',
    phaseLabel: '4 · 逐句精讲跟读',
    kind: 'dialogue_shadowing',
    drillIds: [],
  });

  // Period 5: 6-Turn (12-Slot) Escalating Roleplay
  const roleDrillIds: string[] = [];
  for (let t = 0; t < 12; t++) {
    const turnNo = Math.floor(t / 2) + 1;
    const isFollowUp = t % 2 === 1;
    const g = partition.grammarTargets[t % partition.grammarTargets.length];
    const stageDesc = isAdvanced
      ? turnNo <= 2
        ? '提出核心立场并给出依据'
        : turnNo <= 4
          ? '应对反方保留意见或突发限制条件'
          : `迁移至「${blueprint.storyWorld.transferSettingZh}」进行正式总结答辩（撤除提示）`
      : isBridge
        ? turnNo <= 3
          ? '与同事/对方用自然口语核对细节并应对变更'
          : `切换至正式礼貌语体向负责人/客户说明情况（迁移至「${blueprint.storyWorld.transferSettingZh}」）`
        : turnNo <= 2
          ? '开场交代目标（有温和脚手架）'
          : turnNo <= 4
            ? `应对突发阻碍：${blueprint.storyWorld.complicationZh}`
            : `迁移到新场景「${blueprint.storyWorld.transferSettingZh}」（撤除提示）`;
    const rd = stubDrill({
      id: `role-${t + 1}`,
      itemId: g.id,
      itemKind: 'grammar',
      term: g.title,
      meaningZh: g.meaningZh,
      round: 'speaking',
      open: true,
      expectedSeconds: 45,
      promptZh: `第 ${turnNo} 轮${isFollowUp ? '追问' : '开场'}：${stageDesc}。`,
    });
    roleDrillIds.push(rd.id);
    wave3.push(
      makeSlot(
        rd,
        'role',
        `六轮递进对话第 ${turnNo} 轮（${isFollowUp ? '追问' : '首问'}）：${stageDesc}。含 partnerJa/partnerZh/zh/ja；尽可能回收 coreVocab！${turnNo >= 5 ? '严禁给出 hint 模板！' : ''}`,
      ),
    );
  }
  blocks.push({
    id: 'blk-roleplay',
    period: 5,
    step: 'dialogue',
    phaseLabel: isAdvanced ? '5 · 六轮立场答辩' : isBridge ? '5 · 六轮语体切换' : '5 · 六轮实战对话',
    kind: 'escalating_roleplay',
    drillIds: roleDrillIds,
  });

  // Period 6: Cold-Transfer Exit (>= 4 objective exit MCQs + 1 open transfer + per-grammar backups)
  const exitMcqCount = Math.max(4, partition.grammarTargets.length * 2);
  const exitDrillIds: string[] = [];
  for (let i = 0; i < exitMcqCount; i++) {
    const g = partition.grammarTargets[i % partition.grammarTargets.length];
    const exMcq = stubDrill({
      id: `exit-mcq-${i + 1}`,
      itemId: g.id,
      itemKind: 'grammar',
      term: g.title,
      meaningZh: g.meaningZh,
      round: 'exit',
      expectedSeconds: 35,
      promptZh: `独立测验第 ${i + 1} 题：在新情境下选出最准确的日语表达。`,
    });
    exitDrillIds.push(exMcq.id);
    wave3.push(
      makeSlot(
        exMcq,
        'gap',
        `课末冷迁移客观题（${g.title}）：必须放在「${blueprint.storyWorld.transferSettingZh}」等全新场景中！严禁泄露语法名或答案！用英文方括号 [...] 精确挖空！`,
      ),
    );
  }
  const exitOpen = stubDrill({
    id: 'exit-open-1',
    itemId: fallbackGrammar.id,
    itemKind: 'grammar',
    term: fallbackGrammar.title,
    meaningZh: fallbackGrammar.meaningZh,
    round: 'exit',
    open: true,
    expectedSeconds: 60,
    promptZh: `综合迁移输出：在「${blueprint.storyWorld.transferSettingZh}」中，不看提示独立用日语说明情况。`,
  });
  exitDrillIds.push(exitOpen.id);
  wave3.push(
    makeSlot(
      exitOpen,
      'open',
      `课末冷迁移开放输出：场景为「${blueprint.storyWorld.transferSettingZh}」，综合运用本课语法与核心词（勿泄露答案）。`,
    ),
  );

  const backupTotal = isBeginner ? Math.max(12, partition.grammarTargets.length * 4) : partition.grammarTargets.length;
  for (let bIdx = 0; bIdx < backupTotal; bIdx++) {
    const g = partition.grammarTargets[bIdx % partition.grammarTargets.length];
    const isChoiceBackup = !isBeginner || bIdx % 3 !== 2;
    const bk = stubDrill({
      id: bIdx < partition.grammarTargets.length ? `retry-${g.id}` : `retry-${g.id}-${bIdx + 1}`,
      itemId: g.id,
      itemKind: 'grammar',
      term: g.title,
      meaningZh: g.meaningZh,
      round: 'retry',
      expectedSeconds: 30,
      promptZh: isChoiceBackup
        ? '备用整句辨析题：换一个全新场景再判断并朗读正确句。'
        : '备用渐进填空题：换一个全新例句补出关键成分。',
    });
    if (isBeginner && isChoiceBackup) {
      bk.drillStage = 'mixed_choice';
      bk.fullSentenceChoice = true;
      bk.japaneseChoices = true;
      bk.requiresReadAloud = true;
      bk.contrastDirection = bIdx % 2 === 0 ? 'target' : 'counterpart';
    } else if (isBeginner) {
      bk.drillStage = 'progressive_fill';
      bk.requiresReadAloud = true;
    }
    wave3.push(
      makeSlot(
        bk,
        'gap',
        isBeginner && isChoiceBackup
          ? `【备用整句辨析选择题 · fullSentenceChoice=true】（${g.title}，方向=${bk.contrastDirection}）：全新日常场景，2–3 个完整自然日语句候选，针对常见误选与跨场景迁移。`
          : isBeginner
            ? `【备用渐进填空题 · progressive_fill】（${g.title}）：全新例句，轮换挖空位置，不要输出 wrong 数组，可附 shortMarkedJa。`
            : `备用隔题回练选择题（${g.title}）：全新日常场景，带 wrong 干扰项，方括号精确挖空。`,
        true,
      ),
    );
  }

  blocks.push({
    id: 'blk-exit',
    period: 6,
    step: 'drills',
    phaseLabel: '6 · 冷迁移统考',
    kind: 'cold_transfer_exit',
    drillIds: exitDrillIds,
  });
  blocks.push({
    id: 'blk-summary',
    period: 6,
    step: 'summary',
    phaseLabel: '6 · 板书总结与下课',
    kind: 'summary',
    drillIds: [],
  });

  const waves: TopologyWave[] = [
    { wave: 1, label: '导入诊断・核心词块・句型受控操练', slots: wave1 },
    { wave: 2, label: '交错纠错・书面对照・三遍递进听辨', slots: wave2 },
    { wave: 3, label: '六轮递进实战・冷迁移统考・隔题回练库', slots: wave3 },
  ];

  const topology: CourseTopologyPayload = {
    archetype,
    registerMode,
    replaceInflectionWarmupWithDiscourse,
    ...(warmupDiscourseBoard ? { warmupDiscourseBoard } : {}),
    ...(writtenBoard ? { writtenBoard } : {}),
    extraContrastRows,
    listeningPasses,
    blocks,
  };

  return {
    topology,
    waves,
    allSlots: [...wave1, ...wave2, ...wave3],
    preBuiltScrambles,
  };
}

function makeDiscourseBoardSlide(params: {
  id: string;
  step: LectureStepId;
  phaseLabel: string;
  board: WrittenBoardPayload;
  spokenTipZh?: string;
}): LectureSlide {
  const { id, step, phaseLabel, board, spokenTipZh } = params;
  const jaTip = board.registerTipJa ? cleanJaText(board.registerTipJa) : '内容と使い方の違いを確認しましょう。';
  return {
    id,
    step,
    phaseLabel,
    kind: 'discourse_board',
    title: board.title,
    badgeZh: board.badgeZh,
    paragraphs: board.paragraphs,
    registerTipZh: board.registerTipZh,
    registerTipJa: jaTip,
    cues: [
      cue(
        [ja(jaTip, board.registerTipZh)],
        [zh(spokenTipZh || board.registerTipZh)],
      ),
      ...board.paragraphs.map((p, idx) => {
        const cleanP = cleanJaText(p.ja);
        const focusJa = p.focusNoteJa ? cleanJaText(p.focusNoteJa) : '';
        const safeFocusJa = focusJa && !CLEAN_JA_LEAK_RE.test(focusJa) ? focusJa : '';
        return cue(
          [
            ja(cleanP, p.zh, 260),
            ...(safeFocusJa ? [ja(safeFocusJa, p.focusNoteZh || p.zh)] : []),
          ],
          [ja(cleanP, p.zh, 260), zh(p.focusNoteZh || p.zh)],
          { focusIndex: idx, pauseKind: 'repeat' },
        );
      }),
    ],
  };
}

function makeQuizSlide(
  drill: LectureDrill,
  step: LectureStepId,
  phaseLabel: string,
  badgeLabel: string,
  labelJa: string,
  labelZh: string,
): LectureSlide {
  return {
    id: `slide-${drill.id}`,
    step,
    phaseLabel,
    kind: 'quiz_board',
    title: badgeLabel,
    badgeLabel,
    drill,
    cues: quizCues(drill, cleanJaText(labelJa), labelZh),
  };
}

function ensureCleanJaOnlyCues(slides: LectureSlide[]): LectureSlide[] {
  const seenIds = new Set<string>();
  return slides.map((slide, idx) => {
    let uniqueId = slide.id;
    if (seenIds.has(uniqueId)) {
      let suffix = 2;
      while (seenIds.has(`${slide.id}-${suffix}`)) suffix++;
      uniqueId = `${slide.id}-${suffix}`;
    }
    seenIds.add(uniqueId);

    const sanitizedCues = slide.cues.map((c) => {
      if (!CLEAN_JA_LEAK_RE.test(c.jaOnlyText)) return c;
      const jaOnlyLines = c.jaOnlyLines.map((line) => ({
        ...line,
        text: cleanJaText(line.text),
      }));
      return {
        ...c,
        jaOnlyLines,
        jaOnlyText: jaOnlyLines.map((l) => l.text).join(''),
      };
    });

    if (uniqueId === slide.id && sanitizedCues.every((c, i) => c === slide.cues[i])) {
      return slide;
    }
    void idx;
    return { ...slide, id: uniqueId, cues: sanitizedCues };
  });
}

export function buildArchetypeLectureSlides(course: LectureCourse): LectureSlide[] {
  const topology = course.program?.topology;
  if (!topology) return [];

  const design = course.program?.design;
  const tasks = course.program?.tasks ?? {};
  const slides: LectureSlide[] = [];
  const usedTaskIds = new Set<string>();
  const takeTask = (id: string): LectureDrill | undefined => {
    const t = tasks[id];
    if (!t || usedTaskIds.has(id)) return undefined;
    usedTaskIds.add(id);
    return t;
  };
  const takeBlockDrills = (blockKind: CourseTopologyPayload['blocks'][number]['kind']) =>
    topology.blocks
      .filter((b) => b.kind === blockKind)
      .flatMap((b) => b.drillIds.map((id) => takeTask(id)).filter((d): d is LectureDrill => Boolean(d)));

  const jaPatterns = course.grammar.points
    .map((g) => cleanPatternNameForJa(g.title))
    .filter(Boolean)
    .join('、');

  // PERIOD 0: Opening + Warmup Board + Diagnosis Drills
  slides.push({
    id: 'slide-opening',
    step: 'warmup',
    phaseLabel: '开堂导学',
    kind: 'opening',
    title: course.unitTitle,
    moduleTitle: `${course.moduleTitle} · ${course.unitId} 第 ${course.part}/${course.partCount} 讲`,
    goals: course.grammar.points.map((g) => `${g.title}（${g.meaningZh}）`),
    prerequisitesZh: design?.goalZh ?? course.warmup.prerequisitesZh,
    cues: [
      cue(
        [
          ja('皆さん、こんにちは。', '大家好。'),
          ja(
            `これから、${course.level}の第${course.part}回の授業を始めます。`,
            `现在开始 ${course.level} 第 ${course.part} 讲。`,
          ),
          ja(
            `今日は「${jaPatterns}」を学びます。`,
            `今天学习「${jaPatterns}」。`,
          ),
          design
            ? ja(cleanJaText(design.openingJa), design.openingZh)
            : ja('最後までいっしょに練習しましょう。', '一起练习到最后吧。'),
        ],
        [
          zh(
            `同学们好，欢迎进入${course.unitId}第${course.part}讲：${course.unitTitle}。`,
          ),
          zh(design?.openingZh ?? course.warmup.painPointZh),
        ],
      ),
    ],
  });

  if (topology.replaceInflectionWarmupWithDiscourse && topology.warmupDiscourseBoard) {
    slides.push(
      makeDiscourseBoardSlide({
        id: 'slide-warmup-discourse',
        step: 'warmup',
        phaseLabel:
          topology.archetype === 'beginner_onboarding'
            ? '0 · 零基础积木导学'
            : topology.archetype === 'discourse_pragmatics'
              ? '0 · 语篇立场导入'
              : '0 · 语体对比导入',
        board: topology.warmupDiscourseBoard,
        spokenTipZh:
          topology.archetype === 'beginner_onboarding'
            ? course.warmup.onboardingBoard?.registerTipZh
            : undefined,
      }),
    );
  } else {
    const infRows = course.warmup.inflectionTable.slice(0, 5);
    slides.push({
      id: 'slide-inflection-board',
      step: 'warmup',
      phaseLabel: '0 · 变形唤醒',
      kind: 'inflection_board',
      title: '前置动词・形容词核心活用盘',
      focusTipZh: course.warmup.warmupFocusZh,
      rows: infRows,
      cues: [
        cue(
          [
            ja(
              'まず、今日使う動詞と形容詞の形を確認しましょう。',
              '先确认今天要用的动词和形容词变形。',
            ),
          ],
          [zh(course.warmup.warmupFocusZh)],
        ),
        ...infRows.map(inflectionCue),
      ],
    });
  }

  const warmupDrills = [
    ...takeBlockDrills('inflection_warmup'),
    ...takeBlockDrills('register_warmup'),
  ];
  warmupDrills.forEach((d, idx) => {
    slides.push(
      makeQuizSlide(
        d,
        'warmup',
        '0 · 导入诊断',
        `导入热身（${idx + 1}/${warmupDrills.length}）`,
        `ウォームアップ第${idx + 1}問`,
        `导入热身第 ${idx + 1} 题`,
      ),
    );
  });

  // PERIOD 1: Vocab Chunks (interleaved with word_recall) + Kanji + Personal Vocab Open
  const allVocab = course.vocab.clusters.flatMap((c) => c.items);
  const coreOrder = new Map((design?.core ?? []).map((id, i) => [id, i]));
  const sortedVocab = [...allVocab].sort((a, b) => {
    const ia = coreOrder.has(a.id) ? coreOrder.get(a.id)! : 999;
    const ib = coreOrder.has(b.id) ? coreOrder.get(b.id)! : 999;
    return ia - ib;
  });
  const coreSlice = sortedVocab.slice(0, Math.min(10, sortedVocab.length));
  const vocabBlockDrills = takeBlockDrills('vocab_core');
  const recallByItem = new Map<string, LectureDrill>();
  const vocabOpenDrills: LectureDrill[] = [];
  for (const d of vocabBlockDrills) {
    if (d.open) vocabOpenDrills.push(d);
    else recallByItem.set(d.itemId, d);
  }

  const chunkSize = 4;
  const totalPages = Math.max(1, Math.ceil(coreSlice.length / chunkSize));
  for (let i = 0; i < coreSlice.length; i += chunkSize) {
    const slice = coreSlice.slice(i, i + chunkSize);
    const pageNo = Math.floor(i / chunkSize) + 1;
    slides.push({
      id: `slide-vocab-${pageNo}`,
      step: 'vocab',
      phaseLabel: `1 · 核心生词 (${pageNo}/${totalPages})`,
      kind: 'vocab_chunk',
      title: `核心生词与助词积木（第 ${pageNo}/${totalPages} 组）`,
      clusterName: slice[0]?.cluster || '核心词汇',
      cards: slice,
      cues: [
        ...(pageNo === 1
          ? [
              cue(
                [ja('次は、大切な言葉とフレーズを覚えましょう。', '接下来学习核心词汇与搭配。')],
                [zh('请结合词性与助词搭配大声跟读。')],
              ),
            ]
          : []),
        ...slice.map(vocabularyCue),
      ],
    });
    for (const card of slice) {
      const rec = recallByItem.get(card.id);
      if (rec) {
        recallByItem.delete(card.id);
        slides.push(
          makeQuizSlide(
            rec,
            'vocab',
            rec.bonus ? '1 · 词汇拓展回忆' : '1 · 词汇回忆',
            `词块回忆：${card.word}`,
            '言葉の確認',
            '词汇回忆',
          ),
        );
      }
    }
  }
  for (const leftover of recallByItem.values()) {
    slides.push(
      makeQuizSlide(
        leftover,
        'vocab',
        leftover.bonus ? '1 · 词汇拓展回忆' : '1 · 词汇回忆',
        `词块回忆：${leftover.term}`,
        '言葉の確認',
        '词汇回忆',
      ),
    );
  }
  if (course.vocab.kanjiCards.length > 0 && topology.blocks.some((b) => b.kind === 'kanji_overview')) {
    const kCards = course.vocab.kanjiCards.slice(0, 6);
    const kanjiPageSize = 4;
    const totalKanjiPages = Math.ceil(kCards.length / kanjiPageSize);
    for (let ki = 0; ki < kCards.length; ki += kanjiPageSize) {
      const pageCards = kCards.slice(ki, ki + kanjiPageSize);
      const pageNo = Math.floor(ki / kanjiPageSize) + 1;
      slides.push({
        id: pageNo === 1 ? 'slide-kanji' : `slide-kanji-${pageNo}`,
        step: 'vocab',
        phaseLabel:
          totalKanjiPages > 1 ? `1 · 汉字音训 (${pageNo}/${totalKanjiPages})` : '1 · 汉字音训',
        kind: 'kanji_board',
        title:
          totalKanjiPages > 1
            ? `本讲核心汉字音读・训读对照板（${pageNo}/${totalKanjiPages}）`
            : '本讲核心汉字音读・训读对照板',
        cards: pageCards,
        cues: [
          ...(pageNo === 1
            ? [
                cue(
                  [ja('今日の大切な漢字の読み方を確認しましょう。', '确认今天重点汉字的读音。')],
                  [zh('留意音读与训读规律，避免按中文直觉猜读音。')],
                ),
              ]
            : []),
          ...pageCards.map((k, idx) => buildKanjiCardCue(k, idx)),
        ],
      });
    }
  }
  for (const vo of vocabOpenDrills) {
    slides.push(
      makeQuizSlide(
        vo,
        'vocab',
        vo.bonus ? '1 · 词汇拓展表达' : '1 · 词汇个人造句',
        '核心词造句练习',
        '自分の文を作ってみましょう',
        '核心词个人造句',
      ),
    );
  }

  // PERIOD 2: Grammar Boards + Minimal Pairs + Guided Drills + Lateral Contrast
  if (course.program?.topology) {
    // Support multi-item retryPools while keeping base tasks lookup intact
    const _retryCheck = course.program.retryPools;
    void _retryCheck;
  }
  const grammarDrills = takeBlockDrills('grammar_workshop');
  course.grammar.points.forEach((pt) => {
    const rawName = pt.title.replace(/[〜～~]/gu, '');
    const pName = cleanPatternNameForJa(pt.title);
    const jaStruct =
      pt.structureJa && !CLEAN_JA_LEAK_RE.test(pt.structureJa)
        ? pt.structureJa
        : structureToJa(pt.structure);
    const safeTipJa = pt.aiTipJa && !CLEAN_JA_LEAK_RE.test(pt.aiTipJa) ? pt.aiTipJa.trim() : '';
    const connSource = pt.connectionCards?.length
      ? pt.connectionCards.map((c) => ({
          pos: c.posZh,
          rule: c.ruleZh,
          posJa: c.posJa,
          ruleJa: c.ruleJa,
          highlight: c.highlight,
        }))
      : pt.connectionMatrix;
    const connCards = connSource.slice(0, 3).map((c) => formatConnectionCardForBoard(c));

    // Act 1: Rules & Connection Matrix
    slides.push({
      id: `slide-grammar-${pt.id}`,
      step: 'grammar',
      phaseLabel: `2 · 句型规则 (${pt.order}/${course.grammar.points.length})`,
      kind: 'grammar_board',
      act: 'rules',
      title: `核心句型 ${pt.order}（1/2 · 规则与接续）：${pt.title}`,
      board: pt,
      cues: [
        cue(
          [
            ja(
              `${pt.order}つ目の文型は、「${pName}」です。`,
              `第 ${pt.order} 个句型是「${rawName}」。`,
            ),
            ja(`形は、${jaStruct}。`, `接续：${pt.structure}。`),
            safeTipJa
              ? ja(safeTipJa, pt.aiTipTranslationZh ?? null)
              : ja('使い方のポイントを見てください。', '请看接续与使用要点。'),
          ],
          [
            zh(`精讲「${rawName}」（${pt.meaningZh}）。接续：${pt.structure}。${pt.usageNoteZh || pt.explanationZh}`),
          ],
        ),
        ...connCards.map((card, idx) =>
          cue(
            [ja(card.spokenJa, `${card.posZh}：${card.ruleZh}`, 260)],
            [zh(`${card.posZh}：${card.ruleZh}`, 240)],
            { focusIndex: idx },
          ),
        ),
      ],
    });

    // Act 2: Pitfall + Examples (<=2 examples per slide)
    const exList = pt.examples;
    const exPageSize = 2;
    const totalExPages = Math.max(1, Math.ceil(exList.length / exPageSize));
    if (exList.length > 0 || pt.pitfallZh?.trim()) {
      for (let ei = 0; ei < Math.max(1, exList.length); ei += exPageSize) {
        const exSlice = exList.slice(ei, ei + exPageSize);
        const exPage = Math.floor(ei / exPageSize) + 1;
        const pitfall = exPage === 1 && pt.pitfallZh?.trim() ? formatPitfallForBoard(pt) : null;
        slides.push({
          id:
            exPage === 1
              ? `slide-grammar-examples-${pt.id}`
              : `slide-grammar-examples-${pt.id}-${exPage}`,
          step: 'grammar',
          phaseLabel:
            totalExPages > 1
              ? `2 · 避坑与例句 (${pt.order}/${course.grammar.points.length} · ${exPage}/${totalExPages})`
              : `2 · 避坑与例句 (${pt.order}/${course.grammar.points.length})`,
          kind: 'grammar_board',
          act: 'examples',
          exampleSlice: exSlice,
          title:
            totalExPages > 1
              ? `核心句型 ${pt.order}（2/2 · 避坑与例句 ${exPage}/${totalExPages}）：${pt.title}`
              : `核心句型 ${pt.order}（2/2 · 避坑与例句）：${pt.title}`,
          board: pt,
          cues: [
            ...(pitfall
              ? [
                  cue(
                    [ja(cleanJaText(pitfall.pitfallJa), `避坑红线：${pitfall.pitfallZh}`, 280)],
                    [zh(`避坑红线：${pitfall.pitfallZh}`, 260)],
                    { focusIndex: 99 },
                  ),
                ]
              : []),
            ...exSlice.map((ex, idx) =>
              cue(
                [
                  ja(
                    exPage === 1 && idx === 0 ? '例文を聞いてください。' : '次の例です。',
                    exPage === 1 && idx === 0 ? '请听例句。' : '看下一个例句。',
                    240,
                  ),
                  ja(cleanJaText(ex.ja), ex.zh),
                ],
                [
                  zh(exPage === 1 && idx === 0 ? '请听代表例句并跟读。' : '换一个场景再听一遍。', 220),
                  ja(cleanJaText(ex.ja), ex.zh),
                ],
                { focusIndex: idx, pauseKind: 'repeat' },
              ),
            ),
          ],
        });
      }
    }

    (pt.comparisons ?? []).forEach((pair, pIdx) => {
      slides.push({
        id: `slide-pair-${pt.id}-${pIdx + 1}`,
        step: 'grammar',
        phaseLabel: `2 · 易混对比 (${pIdx + 1}/${pt.comparisons!.length})`,
        kind: 'paired_examples',
        title: `对比辨析：${pt.title}`,
        pair,
        cues: [
          cue(
            [ja('二つの文を比べて聞いてみましょう。', '对比听下面两个句子。')],
            [zh('对照两句的骨架差异。')],
          ),
          cue(
            [ja(pair.left.ja, pair.left.zh)],
            [ja(pair.left.ja, pair.left.zh)],
            { focusIndex: 0, pauseKind: 'repeat' },
          ),
          cue(
            [ja(pair.right.ja, pair.right.zh)],
            [ja(pair.right.ja, pair.right.zh)],
            { focusIndex: 1, pauseKind: 'repeat' },
          ),
          cue(
            [ja(cleanJaText(pair.differenceJa), pair.differenceZh)],
            [zh(pair.differenceZh)],
          ),
        ],
      });
    });

    grammarDrills
      .filter((d) => d.itemId === pt.id)
      .forEach((d) => {
        const badge = d.id.startsWith('register-rewrite-')
          ? topology.archetype === 'discourse_pragmatics'
            ? `正式语体升级 · ${pt.title}`
            : `双向语体改写 · ${pt.title}`
          : d.open
            ? `套词开口 · ${pt.title}`
            : `接续与辨析 · ${pt.title}`;
        slides.push(
          makeQuizSlide(
            d,
            'grammar',
            d.bonus ? '2 · 拓展操练' : '2 · 受控操练',
            badge,
            '文型の練習',
            badge,
          ),
        );
      });
  });

  const mergedContrasts = [
    ...course.grammar.contrasts,
    ...topology.extraContrastRows
      .filter(
        (extra) =>
          !course.grammar.contrasts.some((c) => c.id === extra.id || c.pattern === extra.pattern),
      )
      .map((extra) => ({ ...extra, caution_zh: extra.caution_zh ?? '' })),
  ];
  if (mergedContrasts.length >= 2) {
    const rowPageSize = 3;
    const totalContrastPages = Math.ceil(mergedContrasts.length / rowPageSize);
    for (let ci = 0; ci < mergedContrasts.length; ci += rowPageSize) {
      const pageRows = mergedContrasts.slice(ci, ci + rowPageSize);
      const pageNo = Math.floor(ci / rowPageSize) + 1;
      const namesJa = pageRows
        .map((r) => cleanPatternNameForJa(r.pattern))
        .filter(Boolean)
        .join('、と、');
      slides.push({
        id: pageNo === 1 ? 'slide-grammar-contrast' : `slide-grammar-contrast-${pageNo}`,
        step: 'grammar',
        phaseLabel:
          totalContrastPages > 1
            ? `2 · 横向辨析 (${pageNo}/${totalContrastPages})`
            : '2 · 横向辨析',
        kind: 'contrast_board',
        title:
          totalContrastPages > 1
            ? `本讲核心句型横向对比总表（${pageNo}/${totalContrastPages}）`
            : '本讲核心句型横向对比总表',
        focusZh:
          topology.extraContrastRows.length > 0
            ? `${course.grammar.contrastFocusZh}（已纳入语体/姐妹语法对照项）`
            : course.grammar.contrastFocusZh,
        rows: pageRows,
        cues: [
          ...(pageNo === 1
            ? [
                cue(
                  [
                    ja(
                      `「${namesJa}」の違いを表で比べましょう。`,
                      `对照表格比较「${namesJa.replaceAll('、と、', '」和「')}」的差异。`,
                    ),
                  ],
                  [zh('把本讲目标与对照语法放在一起对比。')],
                ),
              ]
            : []),
          ...pageRows.map((r, idx) => buildContrastRowCue(r, idx)),
        ],
      });
    }
  }

  // PERIOD 3: Interleaved Clinic (Recycled Vocab, ★ Scramble, Error Repair)
  const clinicDrills = takeBlockDrills('interleaved_clinic');
  clinicDrills.forEach((d, idx) => {
    const badge = d.starMeta
      ? '★ 连词成句'
      : d.drillStage === 'mixed_choice'
        ? '混合整句辨析'
        : d.drillStage === 'progressive_fill'
          ? '渐进撤选项填空'
          : d.drillStage === 'error_repair' || d.id.startsWith('repair-')
            ? '母语干扰纠错'
            : d.drillStage === 'independent_output'
              ? '撤模板独立表达'
              : '隔题核心词复现';
    slides.push(
      makeQuizSlide(
        d,
        'drills',
        d.bonus ? '3 · 拓展强化' : '3 · 交错练习',
        `${badge}（${idx + 1}/${clinicDrills.length}）`,
        '復習とチェック',
        badge,
      ),
    );
  });

  // PERIOD 4: Written Discourse (N3–N1) + 3-Pass Listening + Dialogue Study + Retell
  if (topology.writtenBoard) {
    slides.push(
      makeDiscourseBoardSlide({
        id: 'slide-written-discourse',
        step: 'dialogue',
        phaseLabel:
          topology.archetype === 'discourse_pragmatics'
            ? '4 · 正式文本细读'
            : '4 · 书面材料对照',
        board: topology.writtenBoard,
      }),
    );
  }

  const listeningDrills = takeBlockDrills('progressive_listening');
  const findListen = (id: string) => listeningDrills.find((d) => d.id === id);
  const speakerAName = course.dialogue.lines.find((l) => l.role === 'A')?.speaker || 'A';
  const speakerBName = course.dialogue.lines.find((l) => l.role === 'B')?.speaker || 'B';

  // Pass 1 (Blind listening)
  const pass1Meta = topology.listeningPasses.find((p) => p.pass === 1);
  const pass1Drill = (pass1Meta && findListen(pass1Meta.drillId)) || course.dialogue.listeningChecks[0];
  if (pass1Drill) {
    slides.push({
      id: 'slide-dialogue-blind-pass1',
      step: 'dialogue',
      phaseLabel: pass1Meta?.badgeZh || '4 · 第 1 遍盲听',
      kind: 'dialogue_blind',
      title: pass1Meta?.title || '第一遍 · 盲听主旨',
      sceneZh: pass1Meta?.focusZh || '先看问题，听两位说话人的原话。',
      speakers: [
        { role: 'A', name: speakerAName },
        { role: 'B', name: speakerBName },
      ],
      check: pass1Drill,
      cues: [
        cue(
          [ja(cleanJaText(pass1Meta?.introJa || '一回目のリスニングです。'), pass1Meta?.introZh || '第一遍盲听。')],
          [zh(pass1Meta?.focusZh || '第一遍隐藏字幕，请带着问题听。')],
        ),
        ...course.dialogue.lines.map((line, focusIndex) => {
          const speech = [ja(cleanJaText(line.ja), null)];
          return cue(speech, speech, {
            blindLabel: `${line.speaker} · 盲听第 ${focusIndex + 1} / ${course.dialogue.lines.length} 句`,
            voiceRole: line.role,
            focusIndex,
          });
        }),
        ...quizCues(pass1Drill, '一回目の確認問題', '第 1 遍听力理解题'),
      ],
    });
  }

  // Pass 2 (Mid-dialogue complication / written-vs-spoken cross-check)
  const pass2Meta = topology.listeningPasses.find((p) => p.pass === 2);
  const pass2Drill = pass2Meta && findListen(pass2Meta.drillId);
  if (pass2Drill) {
    const focus = pass2Drill.focusLine ?? Math.floor(course.dialogue.lines.length / 2);
    const clipStart = Math.max(0, focus - 1);
    const clipEnd = Math.min(course.dialogue.lines.length, focus + 2);
    const clipLines = course.dialogue.lines.slice(clipStart, clipEnd);
    slides.push({
      id: 'slide-listen-pass2',
      step: 'dialogue',
      phaseLabel: pass2Meta?.badgeZh || '4 · 第 2 遍转折精听',
      kind: 'quiz_board',
      title: pass2Meta?.title || '第二遍 · 捕捉中段转折与细节',
      badgeLabel: pass2Meta?.badgeZh || '转折精听',
      drill: pass2Drill,
      cues: [
        cue(
          [ja(cleanJaText(pass2Meta?.introJa || '二回目のリスニングです。'), pass2Meta?.introZh || '第二遍听辨。')],
          [zh(pass2Meta?.focusZh || '再听关键转折片段。')],
        ),
        ...clipLines.map((line) => {
          const speech = [ja(cleanJaText(line.ja), null)];
          return cue(speech, speech, {
            blindLabel: `${line.speaker} · 关键片段重播`,
            voiceRole: line.role,
          });
        }),
        ...quizCues(pass2Drill, '二回目の確認問題', '第 2 遍转折精听题'),
      ],
    });
  }

  // Dialogue line-by-line study & chorus shadowing
  const dlgPageSize = 3;
  for (let i = 0; i < course.dialogue.lines.length; i += dlgPageSize) {
    const subLines = course.dialogue.lines.slice(i, i + dlgPageSize);
    const pIdx = Math.floor(i / dlgPageSize) + 1;
    const pTotal = Math.ceil(course.dialogue.lines.length / dlgPageSize);
    slides.push({
      id: `slide-dialogue-study-${pIdx}`,
      step: 'dialogue',
      phaseLabel: `4 · 课文精讲跟读 (${pIdx}/${pTotal})`,
      kind: 'dialogue_study',
      title: `课文精讲与跟读：${course.dialogue.title}`,
      pageLabel: `第 ${pIdx} / ${pTotal} 段`,
      lines: subLines,
      cues: [
        ...subLines.map((line, focusIndex) =>
          cue(
            [ja(cleanJaText(line.ja), line.zh)],
            [ja(cleanJaText(line.ja), line.zh, 240), zh(line.grammarNote), zh('请跟读这句。')],
            { voiceRole: line.role, focusIndex, pauseKind: 'repeat' },
          ),
        ),
      ],
    });
  }

  // Pass 3 (Resolution/stance synthesis) + Retell
  const pass3Meta = topology.listeningPasses.find((p) => p.pass === 3);
  const pass3Drill = pass3Meta && findListen(pass3Meta.drillId);
  if (pass3Drill) {
    slides.push(
      makeQuizSlide(
        pass3Drill,
        'dialogue',
        pass3Meta?.badgeZh || '4 · 第 3 遍整合推理',
        pass3Meta?.title || '第三遍 · 确认最终决定',
        '三回目の確認問題',
        '第 3 遍整合推理题',
      ),
    );
  }
  const retell = findListen('retell-dialogue');
  if (retell) {
    slides.push(
      makeQuizSlide(
        retell,
        'dialogue',
        '4 · 听后转述',
        '听后口头转述',
        '話の内容をまとめましょう',
        '听后口头转述',
      ),
    );
  }

  // PERIOD 5: 6-Turn (12-Slot) Escalating Roleplay (drill.round === 'speaking' => period 5)
  const roleDrills = takeBlockDrills('escalating_roleplay');
  roleDrills.forEach((d, idx) => {
    const turnNo = Math.floor(idx / 2) + 1;
    const isFollow = idx % 2 === 1;
    slides.push(
      makeQuizSlide(
        { ...d, round: 'speaking' },
        'dialogue',
        d.bonus ? `5 · 拓展对话 第${turnNo}轮` : `5 · 情景实战 第${turnNo}轮`,
        `第 ${turnNo} 轮${isFollow ? '追问' : '回应'}`,
        `ロールプレイ${turnNo}`,
        `情景实战第 ${turnNo} 轮`,
      ),
    );
  });

  // PERIOD 6: Cold-Transfer Exit (>= 4 objective exit MCQs + 1 open transfer) + Summary Board
  const exitDrills = takeBlockDrills('cold_transfer_exit');
  exitDrills.forEach((d, idx) => {
    slides.push(
      makeQuizSlide(
        { ...d, round: 'exit' },
        'drills',
        '6 · 独立测验',
        d.open ? '综合迁移输出' : `独立测验（${idx + 1}/${exitDrills.length}）`,
        `まとめのテスト${idx + 1}`,
        `独立测验第 ${idx + 1} 题`,
      ),
    );
  });

  const goldens = course.summary.goldenSentences.slice(0, 3);
  slides.push({
    id: 'slide-summary',
    step: 'summary',
    phaseLabel: '6 · 板书总结与下课',
    kind: 'summary_board',
    title: `${course.unitId} 第 ${course.part} 讲 · 一页纸板书总结`,
    coreBlocks: course.summary.coreBlocks.slice(0, 6),
    redLines: design
      ? [design.closeZh, ...course.summary.redLines.slice(0, 3)]
      : course.summary.redLines.slice(0, 4),
    goldenSentences: goldens,
    cues: [
      cue(
        [
          design
            ? ja(cleanJaText(design.closeJa), design.closeZh)
            : ja('最後に、今日のまとめです。', '最后总结今天的内容。'),
          ...goldens.map((g) => ja(cleanJaText(g.ja), g.zh, 280)),
          ja('今日の授業はここまでです。お疲れ様でした。', '今天的课到这里，辛苦了。'),
        ],
        [
          zh(design?.closeZh ?? '最后对照黑板总结今天的重点。'),
          ...goldens.map((g) => ja(cleanJaText(g.ja), g.zh, 240)),
          zh('同学们辛苦了，下课。'),
        ],
      ),
    ],
  });

  // Ensure monotonic period ordering in case any caller inspected period()
  const ordered = [...slides].sort((a, b) => period(a) - period(b));
  return ensureCleanJaOnlyCues(ordered);
}

function estimateSegSec(text: string, lang: 'ja' | 'zh', speed: number): number {
  const clean = text.replace(/[\s、。！？!?「」『』・（）()]/gu, '');
  if (!clean) return 0;
  const weight = Array.from(clean).reduce(
    (sum, ch) => sum + (lang === 'ja' && /[\p{Script=Han}]/u.test(ch) ? 1.7 : 1),
    0,
  );
  const rate = (lang === 'ja' ? 5.5 : 4.2) * Math.max(0.5, speed);
  return weight / rate;
}

function quickCoreMinutes(slides: LectureSlide[], speed = 1.0): number {
  let coreSec = 0;
  for (const slide of slides) {
    const q = question(slide);
    if (q?.bonus) continue;
    coreSec += 1.5;
    for (const c of slide.cues) {
      const lines = c.bilingual?.length ? c.bilingual : c.jaOnlyLines ?? [];
      for (const line of lines) {
        coreSec += estimateSegSec(line.text, line.lang, speed);
        coreSec += (line.pauseAfterMs ?? 240) / 1000;
      }
      if (c.pauseKind === 'repeat') {
        coreSec += repeatSeconds(c.jaOnlyText || '', speed);
      }
    }
    if (q) coreSec += secondsForAnswer(q) * 1.15;
  }
  return coreSec / 60;
}

/**
 * Regulates mandatory core activities into the 45–58 minute target window by demoting
 * secondary reinforcement items (extra word recalls beyond top 6, secondary roleplay pairs,
 * extra mixed drills, secondary guided opens) into `drill.bonus = true` (elastic extension pool).
 * Never demotes `isBackup`, `exit` (needed for mastery gate), `listen`, or core roleplay pairs.
 */
export function regulateCorePacingBudget(params: {
  activities: HarnessActivity[];
  buildSlidesForActivities: (acts: HarnessActivity[]) => LectureSlide[];
  targetMaxMinutes?: number;
  targetMinMinutes?: number;
  level?: string;
}): HarnessActivity[] {
  const {
    activities,
    buildSlidesForActivities,
    level,
  } = params;
  const isBeginner = isBeginnerGrammarLevel(level);
  const targetMaxMinutes = params.targetMaxMinutes ?? (isBeginner ? 88 : 56);
  const targetMinMinutes = params.targetMinMinutes ?? (isBeginner ? 68 : 45);

  const working: HarnessActivity[] = activities.map((a) => ({
    ...a,
    drill: { ...a.drill, bonus: false },
  }));

  let currentMin = quickCoreMinutes(buildSlidesForActivities(working));
  if (currentMin <= targetMaxMinutes) return working;

  const vocabRecalls = working
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.isBackup && a.phase === 'vocab' && a.kind === 'word_recall');
  const mixedVocab = working
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.isBackup && a.phase === 'drill' && a.kind === 'word_recall');
  const roleIndices = working
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.isBackup && a.phase === 'roleplay');
  const guidedOpens = working
    .map((a, idx) => ({ a, idx }))
    .filter(
      ({ a }) => !a.isBackup && a.phase === 'grammar' && a.drill.open,
    );
  const vocabOpen = working
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.isBackup && a.phase === 'vocab' && a.drill.open);
  const extraRepairs = working
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.isBackup && a.phase === 'drill' && a.kind === 'error_repair');

  // Build atomic demotion batches in priority order (lowest structural cost first).
  // For N0-N4, NEVER demote any grammar target's mandatory choice/discrimination/fill/repair chain!
  const candidates: number[][] = [];
  for (const x of vocabRecalls.slice(6)) candidates.push([x.idx]);
  for (const x of mixedVocab.slice(1)) candidates.push([x.idx]);
  for (const x of vocabOpen) candidates.push([x.idx]);
  // Secondary roleplay pairs: Turn 2 (2,3), Turn 5 (8,9), Turn 3 (4,5) — protect Turn 1 (0,1), complication Turn 4 (6,7), transfer Turn 6 (10,11)
  for (const pairStart of [2, 8, 4]) {
    const a = roleIndices[pairStart];
    const b = roleIndices[pairStart + 1];
    if (a && b) candidates.push([a.idx, b.idx]);
  }
  if (!isBeginner) {
    if (guidedOpens.length >= 2) {
      for (const x of guidedOpens.slice(1)) candidates.push([x.idx]);
    }
    if (extraRepairs.length >= 2) {
      for (const x of extraRepairs.slice(1)) candidates.push([x.idx]);
    }
  }
  for (const x of mixedVocab.slice(0, 1)) candidates.push([x.idx]);

  for (const batch of candidates) {
    if (currentMin <= targetMaxMinutes) break;
    const prevFlags = batch.map((idx) => working[idx].drill.bonus);
    for (const idx of batch) {
      working[idx] = {
        ...working[idx],
        drill: { ...working[idx].drill, bonus: true },
      };
    }
    const nextMin = quickCoreMinutes(buildSlidesForActivities(working));
    if (nextMin < targetMinMinutes) {
      // Revert if this demotion drops well below targetMinMinutes while previous wasn't wildly over
      if (currentMin <= targetMaxMinutes + 6) {
        batch.forEach((idx, k) => {
          working[idx] = {
            ...working[idx],
            drill: { ...working[idx].drill, bonus: prevFlags[k] },
          };
        });
        break;
      }
    }
    currentMin = nextMin;
  }

  return working;
}
