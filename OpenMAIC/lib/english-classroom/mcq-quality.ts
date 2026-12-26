import type { Item, Level } from './course';
import { levels } from './course';
import { letters, multipleKey, selectedLetters } from './ielts';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'for', 'of', 'in', 'on', 'at', 'to',
  'by', 'up', 'as', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'he',
  'she', 'we', 'they', 'them', 'their', 'our', 'his', 'her', 'you', 'your', 'me', 'my', 'who',
  'whom', 'whose', 'which', 'what', 'that', 'this', 'these', 'those', 'from', 'with', 'into',
  'over', 'than', 'then', 'when', 'where', 'how', 'why', 'if', 'do', 'does', 'did', 'has', 'have',
  'had', 'will', 'would', 'can', 'could', 'may', 'might', 'shall', 'should', 'must', 'about',
  'not', 'no', 'also', 'very', 'more', 'most', 'less', 'some', 'any', 'both', 'each', 'such',
  'only', 'just', 'even', 'still', 'too', 'here', 'there', 'after', 'before', 'during', 'between',
]);

const ABSURD_ZH_PATTERN =
  /彻底推翻|彻底失效|彻底作废|彻底消除|彻底否定|彻底忘记|彻底消失|彻底改变.*无关|完全推翻|完全无关|毫无意义|毫无影响|虚构故事|拒绝配合|纯属误传|纯属虚构|百分之百保证|注定彻底|冷漠敷衍|盲目乐观|极端悲观|无关紧要|无限期暂停|立即废止|根本不值得|绝无可能|一律作废|全部失灵|没有任何参考意义|无论.{0,8}都不会|任何.{0,8}都注定|什么都不用带|故意虚报|只适用于虚构|已彻底废止|全员放弃|完全不讨论/;

const ABSURD_EN_PATTERN =
  /\b(completely irrelevant|totally fabricated|entirely fictional|purely fictional|utterly useless|guaranteed to succeed|100% certain|nationwide ban on|should be completely banned|always fails completely|never exists anywhere|proves universally|retract every figure|eliminate all problems forever|no effect whatsoever|abandon the entire|impossible in every case|always completely wrong|all participants refused)\b/i;

const EXTREME_EN_MODIFIER =
  /\b(never|always|every|none|completely|totally|entirely|exclusively|impossible|guaranteed|permanently|forever|definitely|must always|without exception)\b/i;

const EXTREME_ZH_MODIFIER =
  /(彻底|完全|绝对|从未|全部|所有|一律|永远|毫无|注定|百分百|百分之百|绝不|必然|根本不)/;

function tokenizeRaw(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      .match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []
  );
}

function lightStem(word: string): string {
  if (word.length <= 4) return word;
  return word
    .replace(/(ingly|edly|ation|ition|ment|ness|ence|ance|able|ible|less|ious|eous)$/, '')
    .replace(/ies$/, 'y')
    .replace(/(ing|ed|es|ly|er|s)$/, '');
}

function contentStems(text: string): string[] {
  return tokenizeRaw(text)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    .map(lightStem);
}

function longestVerbatimRun(sourceTokens: string[], optionTokens: string[]): number {
  if (!sourceTokens.length || !optionTokens.length) return 0;
  // Compare raw sequences so copying a 5-word passage clause verbatim is detected precisely.
  const sourceIndex = new Map<string, number[]>();
  sourceTokens.forEach((tok, idx) => {
    const list = sourceIndex.get(tok);
    if (list) list.push(idx);
    else sourceIndex.set(tok, [idx]);
  });

  let best = 0;
  for (let i = 0; i < optionTokens.length; i++) {
    const starts = sourceIndex.get(optionTokens[i]!);
    if (!starts) continue;
    for (const s of starts) {
      let run = 0;
      while (
        s + run < sourceTokens.length &&
        i + run < optionTokens.length &&
        sourceTokens[s + run] === optionTokens[i + run]
      ) {
        run++;
      }
      if (run > best) best = run;
    }
  }
  return best;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function isJudgementItem(item: Item): boolean {
  return (
    item.kind === 'choice' &&
    Boolean(item.choices?.includes('NOT GIVEN')) &&
    Boolean(item.choices?.includes('TRUE') || item.choices?.includes('YES'))
  );
}

export function isAdvancedLevel(level?: Level): boolean {
  return Boolean(level && ['B2', 'C1', 'C2'].includes(level));
}

function contentOverlapRatio(sourceStemSet: Set<string>, text: string): number {
  const stems = contentStems(text);
  if (!stems.length) return 0;
  const hits = stems.filter((s) => sourceStemSet.has(s)).length;
  return hits / stems.length;
}

export interface McqAuditOptions {
  /** Rejects Chinese text inside MCQ choices (used for AI generalized sets at A2+). */
  requireEnglishChoices?: boolean;
  /** Enables strict anti-keyword-spotting check against the English passage. */
  checkParaphrase?: boolean;
  /** Minimum CEFR level for language/length strictness. */
  level?: Level;
}

export interface McqAuditResult {
  ok: boolean;
  reasons: string[];
}

/**
 * Audits a single MCQ choice or TRUE/FALSE/NOT GIVEN item for real-exam quality:
 * - Zero cartoon/absurd throwaway distractors
 * - Zero asymmetric extreme-modifier giveaways (all 3 distractors absolute vs hedged answer)
 * - Zero glaring answer-length giveaway
 * - Zero verbatim keyword-spotting giveaway on reading/listening comprehension
 * - At B2/C1/C2: stricter paraphrase requirement (no 4+ word verbatim answer copies,
 *   no dominating lexical overlap, and no literal-copy TRUE/YES judgement statements!)
 */
export function auditMcqQuality(
  source: string,
  item: Item,
  options: McqAuditOptions = {},
): McqAuditResult {
  if (item.kind === 'multi') {
    if (item.choices?.length !== 5 || !multipleKey(item.answer))
      return { ok: false, reasons: ['invalid_multi'] };
    const correct = selectedLetters(item.answer);
    const distractors = item.choices.filter((_, i) => !correct.includes(letters[i]));
    const reasons = correct.flatMap((key) => {
      const answer = item.choices![letters.indexOf(key)];
      return auditMcqQuality(
        source,
        { ...item, kind: 'choice', answer, choices: [answer, ...distractors] },
        options,
      ).reasons;
    });
    return { ok: !reasons.length, reasons: [...new Set(reasons)] };
  }
  if (item.kind !== 'choice' || !item.choices) {
    return { ok: true, reasons: [] };
  }

  const reasons: string[] = [];
  const advanced = isAdvancedLevel(options.level);

  // At B2+, TRUE/YES judgement statements must paraphrase the text rather than copy it verbatim.
  if (isJudgementItem(item)) {
    if (options.checkParaphrase && advanced && source.trim()) {
      const ans = item.answer.toUpperCase();
      if (ans === 'TRUE' || ans === 'YES') {
        const sourceRaw = tokenizeRaw(source);
        if (sourceRaw.length >= 55) {
          const promptText = item.prompt.replace(
            /^do the following statements agree with the passage\??\s*/i,
            '',
          );
          const promptRaw = tokenizeRaw(promptText);
          if (promptRaw.length >= 5 && !/\p{Script=Han}/u.test(promptText)) {
            const sourceStemSet = new Set(contentStems(source));
            const run = longestVerbatimRun(sourceRaw, promptRaw);
            const overlap = contentOverlapRatio(sourceStemSet, promptText);
            if (run >= 5 || overlap >= 0.78) {
              reasons.push('literal_tfng_lookup');
            }
          }
        }
      }
    }
    return { ok: reasons.length === 0, reasons };
  }

  if (item.choices.length < 4) {
    return { ok: true, reasons: [] };
  }

  const answer = item.answer;
  const distractors = item.choices.filter((c) => c !== answer);

  if (options.requireEnglishChoices && item.choices.some((c) => /\p{Script=Han}/u.test(c))) {
    reasons.push('choices_must_be_english');
  }

  // 1. Absurd cartoon distractors (never acceptable in distractors)
  for (const d of distractors) {
    if (ABSURD_ZH_PATTERN.test(d) || ABSURD_EN_PATTERN.test(d)) {
      reasons.push('absurd_distractor');
      break;
    }
  }

  // A shared list includes valid answers for the other paragraphs. Compare the
  // title with the text itself, not with the lexical overlap of those answers.
  if (item.bank) {
    if (
      advanced &&
      options.checkParaphrase &&
      longestVerbatimRun(tokenizeRaw(source), tokenizeRaw(answer)) >= 4
    )
      reasons.push('verbatim_clause_giveaway');
    return { ok: !reasons.length, reasons };
  }

  // 2. Asymmetric extreme-modifier giveaway (all 3 distractors extreme while answer is hedged)
  if (distractors.length >= 3) {
    const answerIsEnExtreme = EXTREME_EN_MODIFIER.test(answer);
    const extremeEnDists = distractors.filter((d) => EXTREME_EN_MODIFIER.test(d)).length;
    if (!answerIsEnExtreme && extremeEnDists === distractors.length) {
      reasons.push('asymmetric_extreme_modifiers_en');
    }

    const answerIsZhExtreme = EXTREME_ZH_MODIFIER.test(answer);
    const extremeZhDists = distractors.filter((d) => EXTREME_ZH_MODIFIER.test(d)).length;
    if (!answerIsZhExtreme && extremeZhDists === distractors.length) {
      reasons.push('asymmetric_extreme_modifiers_zh');
    }
  }

  // 3. Glaring length giveaway (correct answer disproportionately longer than distractors)
  const answerHasHan = /\p{Script=Han}/u.test(answer);
  if (answerHasHan) {
    const ansLen = answer.replace(/\s+/g, '').length;
    const medDist = median(distractors.map((d) => d.replace(/\s+/g, '').length));
    if (medDist >= 4 && ansLen - medDist >= 16 && ansLen > medDist * 1.9) {
      reasons.push('length_giveaway_zh');
    }
  } else {
    const ansWords = tokenizeRaw(answer).length;
    const medDistWords = median(distractors.map((d) => tokenizeRaw(d).length));
    if (medDistWords >= 2 && ansWords - medDistWords >= 6 && ansWords > medDistWords * 1.85) {
      reasons.push('length_giveaway_en');
    }
  }

  // 4. Anti-keyword-spotting / paraphrase discipline for multi-word English comprehension choices
  if (options.checkParaphrase && source.trim()) {
    const sourceRaw = tokenizeRaw(source);
    const choiceWordCounts = item.choices.map((c) => tokenizeRaw(c).length);
    const isMultiWordEnglish =
      sourceRaw.length >= 55 && !answerHasHan && choiceWordCounts.every((n) => n >= 4);

    if (isMultiWordEnglish) {
      const sourceStemSet = new Set(contentStems(source));
      const ansOverlap = contentOverlapRatio(sourceStemSet, answer);
      const distOverlaps = distractors.map((d) => contentOverlapRatio(sourceStemSet, d));
      const maxDistOverlap = Math.max(...distOverlaps);
      const avgDistOverlap =
        distOverlaps.reduce((sum, v) => sum + v, 0) / Math.max(1, distOverlaps.length);

      const ansRun = longestVerbatimRun(sourceRaw, tokenizeRaw(answer));
      const maxDistRun = Math.max(
        ...distractors.map((d) => longestVerbatimRun(sourceRaw, tokenizeRaw(d))),
      );

      // Stricter anti-direct-lookup ceilings at B2/C1/C2:
      const runLimit = advanced ? 4 : 5;
      if (ansRun >= runLimit && ansRun > maxDistRun) {
        reasons.push('verbatim_clause_giveaway');
      }

      if (
        advanced
          ? ansOverlap >= 0.55 && ansOverlap >= maxDistOverlap + 0.15
          : ansOverlap >= 0.65 && ansOverlap >= maxDistOverlap + 0.25 && avgDistOverlap < 0.4
      ) {
        reasons.push('keyword_spotting_giveaway');
      }
    }
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Audits gap / summary-completion prompts at B2/C1/C2 so learners cannot just Ctrl+F
 * a verbatim passage sentence with one blanked-out word.
 */
interface GapAuditOptions {
  level?: Level;
  mode?: 'reading' | 'listening';
  fieldLabel?: boolean;
}

export function auditGapQuality(
  source: string,
  item: Item,
  options: GapAuditOptions = {},
): McqAuditResult {
  if (item.kind !== 'gap' || !isAdvancedLevel(options.level) || !source.trim()) {
    return { ok: true, reasons: [] };
  }
  const sourceRaw = tokenizeRaw(source);
  if (sourceRaw.length < 60) return { ok: true, reasons: [] };

  // Strip instruction notes like "(ONE WORD)" before measuring overlap with the passage.
  const stem = item.prompt
    .replace(/\([^)]*\)/g, ' ')
    .replace(/___+/g, ' ')
    .trim();
  if (!stem || /\p{Script=Han}/u.test(stem)) {
    return { ok: true, reasons: [] };
  }

  const stemRaw = tokenizeRaw(stem);
  if (stemRaw.length < 5) return { ok: true, reasons: [] };

  const reasons: string[] = [];
  const sourceStemSet = new Set(contentStems(source));
  const run = longestVerbatimRun(sourceRaw, stemRaw);
  const overlap = contentOverlapRatio(sourceStemSet, stem);
  const runLimit = options.mode === 'listening' ? 5 : 4;
  const overlapLimit = options.mode === 'listening' ? 0.78 : 0.65;

  // A note like "Equity issue: farms appear in ___ areas" has two short
  // fragments. Keep the verbatim-copy check, but don't score a field label
  // and its value together as a prose sentence.
  const fields = options.fieldLabel ? stem.split(':') : [];
  const shortField = fields.length === 2 && fields.every((part) => tokenizeRaw(part).length < 5);
  if (run >= runLimit || (!shortField && overlap >= overlapLimit)) {
    reasons.push('verbatim_gap_prompt');
  }

  return { ok: reasons.length === 0, reasons };
}

export function shouldRequireEnglishChoices(level: Level): boolean {
  return levels.indexOf(level) >= levels.indexOf('A2');
}

export function auditPackMcqs(
  source: string,
  items: Item[],
  options: McqAuditOptions = {},
): McqAuditResult {
  const allReasons: string[] = [];
  for (const item of items) {
    const res = auditMcqQuality(source, item, options);
    if (!res.ok) allReasons.push(...res.reasons);
  }
  return { ok: allReasons.length === 0, reasons: [...new Set(allReasons)] };
}

export function auditPackDifficulty(
  source: string,
  items: Item[],
  options: McqAuditOptions & GapAuditOptions = {},
): McqAuditResult {
  const allReasons: string[] = [];
  for (const item of items) {
    const mcqRes = auditMcqQuality(source, item, options);
    if (!mcqRes.ok) allReasons.push(...mcqRes.reasons);
    const gapRes = auditGapQuality(source, item, options);
    if (!gapRes.ok) allReasons.push(...gapRes.reasons);
  }
  return { ok: allReasons.length === 0, reasons: [...new Set(allReasons)] };
}
