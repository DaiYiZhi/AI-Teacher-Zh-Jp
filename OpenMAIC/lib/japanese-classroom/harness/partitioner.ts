import { readFileSync } from 'node:fs';
import path from 'node:path';
import { partCount, splitUnit } from '../hour-lesson';
import type { DueReviewHint } from '../lesson';
import type {
  WorkspaceGrammarItem,
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
  WorkspaceVocabItem,
} from '../workspace-bridge';
import type {
  ContrastCompanion,
  CourseArchetype,
  GrammarRegister,
  RegisterMode,
  UnitPartitionPlan,
} from './schema';

export function selectCourseArchetype(level: string): CourseArchetype {
  const upper = level.trim().toUpperCase();
  if (upper === 'N0') return 'beginner_onboarding';
  if (upper === 'N5' || upper === 'N4') return 'transactional_survival';
  if (upper === 'N3') return 'register_bridge';
  return 'discourse_pragmatics';
}

export function classifyGrammarRegister(
  g: Pick<WorkspaceGrammarItem, 'title' | 'explanation_zh' | 'usage_note_zh' | 'common_mistake_zh'>,
  _level?: string,
): GrammarRegister {
  const note = `${g.explanation_zh || ''} ${g.usage_note_zh || ''} ${g.common_mistake_zh || ''}`;
  if (
    /正式场合不使用|不要对上级|口语感强|口语中的|口语里常|亲密关系|粗鲁|终助词|俗语|朋友之间|随便使用/u.test(
      note,
    )
  ) {
    return 'casual_spoken';
  }
  if (
    /论文|报道|书面|公文|演讲|制度说明|正式语境|正式判断|更正式|生硬|文语|评述|社论/u.test(note)
  ) {
    return 'formal_written';
  }
  return 'neutral_polite';
}

function coarsePos(v: WorkspaceVocabItem): 'verb' | 'adj' | 'noun' | 'other' {
  const badge = v.pos_badge_zh || v.cluster || '';
  const tags = (v.pos || []).map((p) => p.toLowerCase());
  if (badge.includes('动词') || tags.some((t) => t.startsWith('v'))) return 'verb';
  if (badge.includes('形容词') || tags.some((t) => t.startsWith('adj'))) return 'adj';
  if (badge.includes('名词') || tags.includes('n')) return 'noun';
  return 'other';
}

function cleanMeaning(v: WorkspaceVocabItem): string {
  const raw = (v.meaning_zh || v.meanings_en?.[0] || '')
    .replace(/【[^】]+】/gu, '')
    .replace(
      /^(名词?|动[123]|自动[123]?|他动[123]?|自他动[123]?|形容动词|形容词|形[12]|副词?|连[接]?词?|专有词|专|代词|接续词|惯用语|熟语|感叹词)\s*/u,
      '',
    )
    .split(/[;；]/u)[0]
    .trim();
  return raw || v.word || v.reading;
}

function vocabSummary(v: WorkspaceVocabItem) {
  return {
    id: v.id,
    word: v.word || v.reading,
    reading: v.reading || v.word,
    posBadgeZh: v.pos_badge_zh || v.cluster || '词汇',
    cluster: v.cluster || '核心词',
    meaningZh: cleanMeaning(v),
    collocationJa: v.clean_collocation?.ja || v.word || v.reading,
  };
}

function synergyScore(v: WorkspaceVocabItem, grammarText: string): number {
  let score = 0;
  const word = v.word || '';
  if (word.length >= 1 && grammarText.includes(word)) score += 12;
  if (v.forms) score += 3;
  const pos = coarsePos(v);
  if (pos === 'verb') score += 4;
  else if (pos === 'adj') score += 2;
  else if (pos === 'noun') score += 2;
  if (v.clean_collocation?.ja && v.clean_collocation.ja !== word) score += 2;
  return score;
}

const PINNED_N4_01_CORE = [
  ['機械', '動く', '切符', '故障', '初めて', '場所', '道に迷う', '案内所', '案内', '急ぐ'],
  ['駅', 'なくす', '探す', '乗り換える', '注意', '教える', '調べる', '手伝う', '待つ', '助かる'],
];

export function buildUnitPartitionPlan(
  unit: WorkspaceUnitFile,
  part: number,
  _catalog: WorkspaceUnitSummary[],
  prevUnit?: WorkspaceUnitFile | null,
  dueReviews: DueReviewHint[] = [],
): UnitPartitionPlan {
  const totalParts = partCount(unit.counts);
  const scope = splitUnit(unit, part);
  const archetype = selectCourseArchetype(unit.level);

  const grammarText = scope.grammar
    .map((g) => `${g.title} ${g.structure} ${g.example_jp} ${g.example_zh}`)
    .join(' ');

  const posCounts = { totalInPart: scope.vocab.length, verbs: 0, adjectives: 0, nouns: 0, others: 0 };
  for (const v of scope.vocab) {
    const p = coarsePos(v);
    if (p === 'verb') posCounts.verbs++;
    else if (p === 'adj') posCounts.adjectives++;
    else if (p === 'noun') posCounts.nouns++;
    else posCounts.others++;
  }

  const pinned = unit.unit_id === 'N4-01' ? (PINNED_N4_01_CORE[part - 1] ?? []) : [];
  const ranked = [...scope.vocab].sort((a, b) => {
    const pa = pinned.indexOf(a.word);
    const pb = pinned.indexOf(b.word);
    if (pa >= 0 || pb >= 0) {
      if (pa >= 0 && pb >= 0) return pa - pb;
      return pa >= 0 ? -1 : 1;
    }
    return synergyScore(b, grammarText) - synergyScore(a, grammarText);
  });

  // Select up to 10 core vocab items, ensuring balanced verb + noun coverage whenever available.
  const targetCoreSize = Math.min(10, ranked.length);
  const chosen: WorkspaceVocabItem[] = [];
  const chosenIds = new Set<string>();
  const pick = (v: WorkspaceVocabItem) => {
    if (chosen.length >= targetCoreSize || chosenIds.has(v.id)) return;
    chosen.push(v);
    chosenIds.add(v.id);
  };

  if (pinned.length) {
    for (const v of ranked) pick(v);
  } else {
    for (const v of ranked.filter((x) => coarsePos(x) === 'verb').slice(0, 2)) pick(v);
    for (const v of ranked.filter((x) => coarsePos(x) === 'noun').slice(0, 3)) pick(v);
    for (const v of ranked) pick(v);
  }

  const coreVocab = chosen.map(vocabSummary);
  const ambientVocab = scope.vocab.filter((v) => !chosenIds.has(v.id)).map(vocabSummary);

  const spiralAnchors: UnitPartitionPlan['spiralAnchors'] = [];
  const seenAnchor = new Set<string>();
  const addAnchor = (a: UnitPartitionPlan['spiralAnchors'][number]) => {
    if (seenAnchor.has(a.id) || spiralAnchors.length >= 8) return;
    seenAnchor.add(a.id);
    spiralAnchors.push(a);
  };

  if (part > 1) {
    for (const g of splitUnit(unit, part - 1).grammar.slice(0, 3)) {
      addAnchor({
        id: g.id,
        kind: 'grammar',
        label: g.title,
        reading: g.structure,
        meaningZh: g.meaning_zh,
        sourceUnit: `${unit.unit_id}-P${part - 1}`,
      });
    }
  } else if (prevUnit && prevUnit.order > 0) {
    const prevLastPart = partCount(prevUnit.counts);
    for (const g of splitUnit(prevUnit, prevLastPart).grammar.slice(0, 2)) {
      addAnchor({
        id: g.id,
        kind: 'grammar',
        label: g.title,
        reading: g.structure,
        meaningZh: g.meaning_zh,
        sourceUnit: `${prevUnit.unit_id}-P${prevLastPart}`,
      });
    }
  }
  for (const r of dueReviews.slice(0, 6)) {
    if (r.kind === 'kanji') continue;
    addAnchor({
      id: r.id,
      kind: r.kind,
      label: r.label,
      reading: r.reading,
      meaningZh: r.meaningZh,
      sourceUnit: r.unit || 'SRS',
      isWeak: r.weak,
    });
  }

  const grammarWithRegister = scope.grammar.map((g) => ({
    raw: g,
    register: classifyGrammarRegister(g, unit.level),
  }));
  const registerSet = new Set(grammarWithRegister.map((x) => x.register));
  let registerMode: RegisterMode = 'unified_spoken';
  if (archetype === 'register_bridge') {
    registerMode = 'dual_register_container';
  } else if (registerSet.has('formal_written') && registerSet.has('casual_spoken')) {
    registerMode = 'dual_register_container';
  } else if (archetype === 'discourse_pragmatics') {
    registerMode = registerSet.has('casual_spoken')
      ? 'dual_register_container'
      : 'formal_discourse_and_discussion';
  }

  const contrastCompanions: ContrastCompanion[] = [];
  if (scope.grammar.length === 1 || registerMode === 'dual_register_container') {
    const scopeGrammarIds = new Set(scope.grammar.map((g) => g.id));
    const seenComp = new Set<string>();
    const pushComp = (c: ContrastCompanion) => {
      const key = `${c.id}:${c.title}`;
      if (contrastCompanions.length >= 2 || seenComp.has(key) || scopeGrammarIds.has(c.id)) return;
      if (scope.grammar.some((g) => g.title === c.title)) return;
      seenComp.add(key);
      contrastCompanions.push(c);
    };

    for (const row of unit.contrasts?.rows ?? []) {
      if (scopeGrammarIds.has(row.id)) continue;
      pushComp({
        id: row.id,
        title: row.pattern,
        structure: row.structure,
        meaningZh: row.meaning_zh,
        nuanceZh: row.nuance_zh || row.caution_zh || '同单元对照表达',
        exampleJa: row.example_jp,
        exampleZh: row.example_zh,
        relationZh: '同单元语体/用法对照',
      });
    }

    for (const sib of unit.grammar) {
      if (scopeGrammarIds.has(sib.id)) continue;
      pushComp({
        id: sib.id,
        title: sib.title,
        structure: sib.structure,
        meaningZh: sib.meaning_zh,
        nuanceZh: sib.usage_note_zh || sib.common_mistake_zh || sib.explanation_zh,
        exampleJa: sib.example_jp,
        exampleZh: sib.example_zh,
        relationZh: '同单元姐妹语法对照',
      });
    }

    for (const g of scope.grammar) {
      const hintText = `${g.common_mistake_zh || ''} ${g.usage_note_zh || ''}`;
      const m = hintText.match(
        /口语中?(?:可以|可|常)?(?:说|用)「([^」]{1,16})」|书面(?:语)?中?(?:常用|可用)「([^」]{1,16})」/u,
      );
      const matchedTerm = (m?.[1] || m?.[2] || '').trim();
      if (matchedTerm) {
        pushComp({
          id: `companion-spoken-${g.id}`,
          title: matchedTerm,
          structure: '普通形 / 小句衔接',
          meaningZh: g.meaning_zh,
          nuanceZh: g.common_mistake_zh || g.usage_note_zh,
          exampleJa: g.example_jp,
          exampleZh: g.example_zh,
          relationZh: '口语与书面语体同义对照',
        });
      }
    }

    if (contrastCompanions.length < 1 && prevUnit && prevUnit.order > 0) {
      const prevLastPart = partCount(prevUnit.counts);
      for (const pg of splitUnit(prevUnit, prevLastPart).grammar.slice(0, 2)) {
        pushComp({
          id: pg.id,
          title: pg.title,
          structure: pg.structure,
          meaningZh: pg.meaning_zh,
          nuanceZh: pg.usage_note_zh || pg.explanation_zh,
          exampleJa: pg.example_jp,
          exampleZh: pg.example_zh,
          relationZh: `衔接前课 ${prevUnit.unit_id}-P${prevLastPart}`,
        });
      }
    }
  }

  const isBeginner =
    archetype === 'beginner_onboarding' || archetype === 'transactional_survival';
  const primaryGrammarIds: string[] = [];
  const recognitionGrammarIds: string[] = [];
  const deferredGrammarIds: string[] = [];
  if (isBeginner) {
    grammarWithRegister.forEach(({ raw: g }, idx) => {
      if (idx < 2) primaryGrammarIds.push(g.id);
      else if (idx < 4) recognitionGrammarIds.push(g.id);
      else deferredGrammarIds.push(g.id);
    });
  } else {
    grammarWithRegister.forEach(({ raw: g }) => primaryGrammarIds.push(g.id));
  }

  return {
    unitId: unit.unit_id,
    level: unit.level,
    part,
    partCount: totalParts,
    archetype,
    theme: unit.theme,
    unitTitle: unit.title,
    moduleTitle: unit.module_title || unit.module?.title || `${unit.level} 模块`,
    grammarTargets: grammarWithRegister.map(({ raw: g, register }) => ({
      id: g.id,
      title: g.title,
      structure: g.structure,
      meaningZh: g.meaning_zh,
      explanationZh: g.explanation_zh,
      usageNoteZh: g.usage_note_zh,
      pitfallZh: g.common_mistake_zh,
      exampleJa: g.example_jp,
      exampleZh: g.example_zh,
      register,
    })),
    focusAllocation: {
      primaryGrammarIds,
      recognitionGrammarIds,
      deferredGrammarIds,
    },
    coreVocab,
    ambientVocab,
    spiralAnchors,
    registerMode,
    contrastCompanions,
    ...(unit.onboarding
      ? {
          onboarding: {
            stageIndex: unit.onboarding.stage_index,
            whyLearnZh: unit.onboarding.why_learn_zh,
            mentalModelZh: unit.onboarding.mental_model_zh,
            unlockedForms: unit.onboarding.unlocked_forms,
            unlockedScopeZh: unit.onboarding.unlocked_scope_zh,
            forbiddenPatternsZh: unit.onboarding.forbidden_patterns_zh,
            pronunciationFocusZh: unit.onboarding.pronunciation_focus_zh,
            showFullInflectionBoard: Boolean(unit.onboarding.show_full_inflection_board),
            warmupExamples: unit.onboarding.warmup_examples.map((ex) => ({
              ja: ex.ja,
              zh: ex.zh,
              ...(ex.focus_note_zh ? { focusNoteZh: ex.focus_note_zh } : {}),
            })),
          },
        }
      : {}),
    posBalance: posCounts,
  };
}

export interface PartitionAuditLevelSummary {
  level: string;
  units: number;
  parts: number;
  archetype: CourseArchetype;
  zeroVerbPartsInMultiVerbUnits: number;
  zeroNounPartsInMultiNounUnits: number;
  singleGrammarParts: number;
  dualRegisterParts: number;
  avgVerbsPerPart: number;
  avgVocabPerPart: number;
  brokenParts: string[];
}

export function auditCatalogPartitions(curriculumRoot: string) {
  const indexPath = path.join(curriculumRoot, 'curriculum', 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
    units: WorkspaceUnitSummary[];
  };
  const regular = index.units.filter((u) => u.order > 0);
  const byLevel = new Map<string, PartitionAuditLevelSummary>();
  const brokenPartsAll: string[] = [];
  let totalParts = 0;

  for (const meta of regular) {
    const unit = JSON.parse(
      readFileSync(path.join(curriculumRoot, meta.file), 'utf8'),
    ) as WorkspaceUnitFile;
    const parts = partCount(unit.counts);
    const totalUnitVerbs = unit.vocab.filter((v) => coarsePos(v) === 'verb').length;
    const totalUnitNouns = unit.vocab.filter((v) => coarsePos(v) === 'noun').length;

    let levelStat = byLevel.get(unit.level);
    if (!levelStat) {
      levelStat = {
        level: unit.level,
        units: 0,
        parts: 0,
        archetype: selectCourseArchetype(unit.level),
        zeroVerbPartsInMultiVerbUnits: 0,
        zeroNounPartsInMultiNounUnits: 0,
        singleGrammarParts: 0,
        dualRegisterParts: 0,
        avgVerbsPerPart: 0,
        avgVocabPerPart: 0,
        brokenParts: [],
      };
      byLevel.set(unit.level, levelStat);
    }
    levelStat.units++;

    for (let p = 1; p <= parts; p++) {
      totalParts++;
      levelStat.parts++;
      const scope = splitUnit(unit, p);
      const verbs = scope.vocab.filter((v) => coarsePos(v) === 'verb').length;
      const nouns = scope.vocab.filter((v) => coarsePos(v) === 'noun').length;
      levelStat.avgVerbsPerPart += verbs;
      levelStat.avgVocabPerPart += scope.vocab.length;
      if (totalUnitVerbs >= parts && verbs === 0) {
        const tag = `${unit.unit_id}-P${p}(0 verbs of ${totalUnitVerbs})`;
        levelStat.zeroVerbPartsInMultiVerbUnits++;
        levelStat.brokenParts.push(tag);
        brokenPartsAll.push(tag);
      }
      if (totalUnitNouns >= parts && nouns === 0) {
        levelStat.zeroNounPartsInMultiNounUnits++;
      }
      if (scope.grammar.length === 1) {
        levelStat.singleGrammarParts++;
      }
      const partRegs = new Set(scope.grammar.map((g) => classifyGrammarRegister(g, unit.level)));
      if (
        levelStat.archetype === 'register_bridge' ||
        (partRegs.has('formal_written') && partRegs.has('casual_spoken')) ||
        (levelStat.archetype === 'discourse_pragmatics' && partRegs.has('casual_spoken'))
      ) {
        levelStat.dualRegisterParts++;
      }
    }
  }

  const levels = [...byLevel.values()].map((s) => ({
    ...s,
    avgVerbsPerPart: Number((s.avgVerbsPerPart / Math.max(1, s.parts)).toFixed(2)),
    avgVocabPerPart: Number((s.avgVocabPerPart / Math.max(1, s.parts)).toFixed(1)),
  }));

  return {
    totalUnits: regular.length,
    totalParts,
    totalZeroVerbPartsInMultiVerbUnits: brokenPartsAll.length,
    brokenParts: brokenPartsAll,
    levels,
  };
}
