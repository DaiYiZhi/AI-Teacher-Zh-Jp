import type { FocusCard, Section } from './lesson';

const JA_PUNCT_SPACE_RE = /[\s。、！？!?「」『』（）()・·,.\-—～〜]+/gu;
const HAS_KANA_RE = /[\u3040-\u30ff]/u;
const HAS_JA_OR_KANJI_RE = /[\u3040-\u30ff\u4e00-\u9fff]/u;
const QUOTED_JA_RE = /「([^」]{1,60})」/gu;
const SHADOW_PROMPT_HINT_RE =
  /(読んで|言って|発音|繰り返|リピート|まねして|声に出して|跟读|读一遍|念一遍|说一遍|试着读)/u;

export function normalizeJaForMatch(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .normalize('NFKC')
    .replace(/([\u4e00-\u9fff々〆ヵヶ\u3040-\u30ffー]+)[（(][\u3040-\u30ffー・\s]+[）)]/gu, '$1')
    .replace(JA_PUNCT_SPACE_RE, '')
    .trim();
}

/**
 * Extract the Japanese target phrase quoted inside 「...」 from a teacher's utterance
 * (e.g. `次は「水を飲みます」と言ってみましょう。` -> `水を飲みます`).
 */
export function extractPrimaryQuotedJa(
  text: string | undefined | null,
  options?: { allowKanjiOnly?: boolean },
): string | null {
  if (!text) return null;
  const allowKanjiOnly = Boolean(options?.allowKanjiOnly);
  const matches: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(QUOTED_JA_RE.source, 'gu');
  while ((m = re.exec(text)) !== null) {
    const inner = m[1].trim();
    const validScript = allowKanjiOnly ? HAS_JA_OR_KANJI_RE.test(inner) : HAS_KANA_RE.test(inner);
    if (inner.length >= 1 && inner.length <= 50 && validScript) {
      matches.push(inner);
    }
  }
  if (matches.length === 0) return null;
  // Prefer the last quoted Japanese phrase (teachers usually introduce context then quote the target to repeat)
  return matches[matches.length - 1];
}

export function defaultFocusCardForSection(sec: Section, exampleIdx = 0): FocusCard {
  const safeIdx = sec.examples.length
    ? Math.min(Math.max(0, exampleIdx), sec.examples.length - 1)
    : 0;
  const ex = sec.examples[safeIdx] ?? sec.examples[0];
  if (sec.phase === 'warmup') return { kind: 'board', title: sec.title, ...sec.question };
  if (sec.exercises) return { kind: 'quiz', title: sec.title, ...sec.question };
  if (sec.phase === 'roleplay') return {
    kind: 'roleplay', title: sec.title, ...sec.question, tip: ex?.zh || sec.goal,
  };
  if (sec.phase === 'grammar' && ex) return {
    kind: 'board', title: ex.speaker || sec.title, ja: ex.ja,
    kana: ex.kana === ex.ja ? undefined : ex.kana,
    zh: ex.zh, tip: ex.cue || sec.goal, exampleIndex: safeIdx,
  };
  if (sec.kind === 'intro' && ex && ex.speaker === '核心词') {
    return {
      kind: 'vocab',
      title: `核心词汇精讲 · 第 ${safeIdx + 1}/${sec.examples.length} 词`,
      word: ex.ja,
      ja: ex.ja,
      kana: ex.kana,
      zh: ex.zh,
      tip: ex.cue || '先听准读音、跟我读一遍，再试着用最简单的词做个小搭配。',
      exampleIndex: safeIdx,
    };
  }
  if (sec.kind === 'practice') {
    if (ex) {
      return {
        kind: 'shadow',
        title: `点名跟读 · 第 ${safeIdx + 1}/${sec.examples.length} 句`,
        ja: ex.ja,
        kana: ex.kana,
        zh: ex.zh,
        tip: '先听示范，再按住空格或点麦克风跟读，老师会当场点评。',
        exampleIndex: safeIdx,
      };
    }
    if (sec.check) {
      return {
        kind: 'quiz',
        title: '随堂小测',
        ja: sec.question.ja,
        zh: sec.question.zh,
      };
    }
  }
  if (sec.kind === 'review') {
    return {
      kind: 'roleplay',
      title: sec.title,
      ja: sec.question.ja,
      zh: sec.question.zh,
      tip: '直接按住空格键或点麦克风用日语对话，卡壳随时用中文问老师。',
    };
  }
  if (ex) {
    return {
      kind: sec.kind === 'model' ? 'shadow' : 'board',
      title: sec.title,
      ja: ex.ja,
      kana: ex.kana,
      zh: ex.zh,
      tip:
        sec.kind === 'model'
          ? '听完示范可直接跟读，或直接开口仿说。'
          : sec.goal || '听老师讲完后直接开口回应。',
      exampleIndex: safeIdx,
    };
  }
  return {
    kind: 'board',
    title: sec.title,
    ja: sec.question.ja,
    zh: sec.question.zh,
    tip: sec.goal,
  };
}

/**
 * Single source of truth for the exact Japanese text that both the card's
 * Play button and the Shadowing pronunciation scorer will target.
 */
export function getShadowTarget(card: FocusCard, sec: Section): string {
  if (card.kind === 'vocab') {
    const primary = (card.word || card.ja || '').trim();
    if (primary) return primary;
  } else {
    const primary = (card.ja || card.word || '').trim();
    if (primary) return primary;
  }
  if (typeof card.exampleIndex === 'number' && sec.examples[card.exampleIndex]?.ja) {
    return sec.examples[card.exampleIndex].ja.trim();
  }
  return (sec.examples[0]?.ja || sec.question.ja || '').trim();
}

/**
 * Match a FocusCard to its exact index in `sec.examples` strictly by text match
 * (never blindly trusting a stale LLM `exampleIndex: 0` when the card text is a different sentence).
 */
export function findMatchingExampleIndex(card: FocusCard, sec: Section): number {
  const targetNorm = normalizeJaForMatch(getShadowTarget(card, sec));
  if (!targetNorm) return -1;

  if (typeof card.exampleIndex === 'number' && sec.examples[card.exampleIndex]) {
    if (normalizeJaForMatch(sec.examples[card.exampleIndex].ja) === targetNorm) {
      return card.exampleIndex;
    }
  }
  return sec.examples.findIndex((e) => normalizeJaForMatch(e.ja) === targetNorm);
}

/**
 * Reconcile an LLM-returned FocusCard with the teacher's actual spoken utterance and current section:
 *  1. Never grafts `sec.examples[0]`'s kana/zh onto a DIFFERENT word/sentence!
 *  2. Keeps `vocab` cards' `ja` aligned with `word` (not overwritten by `collocationJa`) so play & shadow match 100%.
 *  3. If the teacher explicitly asks to shadow/read a quoted Japanese sentence 「...」 that disagrees with a stale
 *     or missing card, aligns the shadow card to that exact quoted sentence so top subtitle & bottom card match.
 *  4. Strips mismatched `exampleIndex` values so scores are never saved to the wrong example slot.
 */
export function reconcileFocusCard(params: {
  card: FocusCard | null | undefined;
  section: Section;
  replyJa?: string;
  replyZh?: string;
  advancedFromPreviousStep?: boolean;
}): FocusCard {
  const { card, section, replyJa, replyZh, advancedFromPreviousStep } = params;
  const quotedJa =
    extractPrimaryQuotedJa(replyJa, { allowKanjiOnly: true }) ||
    extractPrimaryQuotedJa(replyZh, { allowKanjiOnly: false });
  const asksToShadow =
    SHADOW_PROMPT_HINT_RE.test(replyJa || '') || SHADOW_PROMPT_HINT_RE.test(replyZh || '');

  // Case 1: LLM omitted focusCard entirely
  if (!card) {
    if (!advancedFromPreviousStep && quotedJa && asksToShadow) {
      const matched = section.examples.findIndex(
        (e) => normalizeJaForMatch(e.ja) === normalizeJaForMatch(quotedJa),
      );
      if (matched >= 0) {
        return defaultFocusCardForSection(section, matched);
      }
      return {
        kind: 'shadow',
        title: '点名跟读',
        ja: quotedJa,
        tip: '先听示范，再按住空格或点麦克风跟读。',
      };
    }
    return defaultFocusCardForSection(section);
  }

  // Case 2: Invalid quiz card on a section without a quiz
  if (card.kind === 'quiz' && !section.check && !section.exercises) {
    return defaultFocusCardForSection(section);
  }

  // Case 3: Warmup card
  if (card.kind === 'warmup') {
    return {
      ...card,
      title: card.title || '今日开场 · 轻松聊一句日常',
      tip: card.tip || '用中文聊聊今天的小事，老师顺手教你 1–2 个实用的日常日语表达。',
      exampleIndex: undefined,
    };
  }

  // Helper: find an example ONLY when its Japanese text genuinely matches (or card provided NO text at all)
  const rawCardPrimary = (card.kind === 'vocab' ? card.word || card.ja : card.ja || card.word) || '';
  const rawNorm = normalizeJaForMatch(rawCardPrimary);

  let matchedIdx = -1;
  if (rawNorm) {
    if (
      typeof card.exampleIndex === 'number' &&
      section.examples[card.exampleIndex] &&
      normalizeJaForMatch(section.examples[card.exampleIndex].ja) === rawNorm
    ) {
      matchedIdx = card.exampleIndex;
    } else {
      matchedIdx = section.examples.findIndex((e) => normalizeJaForMatch(e.ja) === rawNorm);
    }
  } else if (typeof card.exampleIndex === 'number' && section.examples[card.exampleIndex]) {
    matchedIdx = card.exampleIndex;
  } else if (quotedJa) {
    matchedIdx = section.examples.findIndex(
      (e) => normalizeJaForMatch(e.ja) === normalizeJaForMatch(quotedJa),
    );
  }
  const matchedEx = matchedIdx >= 0 ? section.examples[matchedIdx] : undefined;

  // Case 4: Vocab spotlight card — keep `ja` aligned with what the teacher actually asked to practice!
  if (card.kind === 'vocab') {
    const replyCombinedNorm = normalizeJaForMatch(`${replyJa || ''} ${replyZh || ''}`);
    // If the teacher specifically asked the student to shadow the collocation phrase (e.g. 「りんごを切ります」),
    // promote directly to a shadow card targeting that exact collocation so audio/card/scorer match 100%.
    if (
      asksToShadow &&
      quotedJa &&
      card.collocationJa &&
      normalizeJaForMatch(quotedJa) === normalizeJaForMatch(card.collocationJa)
    ) {
      return {
        kind: 'shadow',
        title: card.title || '搭配跟读',
        ja: card.collocationJa.trim(),
        kana: card.collocationKana,
        zh: card.collocationZh || card.zh,
        tip: card.tip || '先听示范，再按住空格或点麦克风跟读这句搭配。',
        exampleIndex: undefined,
      };
    }

    let word = (card.word || card.ja || matchedEx?.ja || quotedJa || section.examples[0]?.ja || '').trim();
    const wordNorm = normalizeJaForMatch(word);
    const collNorm = normalizeJaForMatch(card.collocationJa);
    // If neither the card's word nor collocation appears in the teacher's speech at all,
    // and the teacher explicitly quoted a different Japanese target to practice, align to the teacher's quote.
    if (
      asksToShadow &&
      quotedJa &&
      wordNorm &&
      replyCombinedNorm &&
      !replyCombinedNorm.includes(wordNorm) &&
      (!collNorm || !replyCombinedNorm.includes(collNorm))
    ) {
      const qNorm = normalizeJaForMatch(quotedJa);
      const qExIdx = section.examples.findIndex((e) => normalizeJaForMatch(e.ja) === qNorm);
      if (qExIdx >= 0) {
        return defaultFocusCardForSection(section, qExIdx);
      }
      if (quotedJa.length <= 16) {
        word = quotedJa;
      } else {
        return {
          kind: 'shadow',
          title: '点名跟读',
          ja: quotedJa,
          tip: '先听示范，再按住空格或点麦克风跟读。',
          exampleIndex: undefined,
        };
      }
    }

    const finalWordNorm = normalizeJaForMatch(word);
    const exactEx =
      matchedEx && normalizeJaForMatch(matchedEx.ja) === finalWordNorm
        ? matchedEx
        : section.examples.find((e) => normalizeJaForMatch(e.ja) === finalWordNorm);
    const exactIdx = exactEx ? section.examples.indexOf(exactEx) : -1;
    const sameWord = finalWordNorm === wordNorm;

    return {
      ...card,
      title: card.title || '核心词汇精讲',
      word,
      ja: word,
      kana: (exactEx?.kana !== word && exactEx?.kana) || (sameWord ? card.kana : undefined),
      zh: (sameWord ? card.zh : undefined) || exactEx?.zh,
      exampleIndex: exactIdx >= 0 ? exactIdx : undefined,
    };
  }

  // Case 5: Shadow card — verify spoken utterance vs card consistency!
  if (card.kind === 'shadow') {
    let targetJa = (card.ja || card.word || '').trim();
    // If card had no Japanese text at all, prefer the quoted phrase in the teacher's speech before section default
    if (!targetJa) {
      targetJa = quotedJa || matchedEx?.ja || section.examples[0]?.ja || section.question.ja;
    } else if (
      asksToShadow &&
      quotedJa &&
      HAS_JA_OR_KANJI_RE.test(quotedJa) &&
      normalizeJaForMatch(quotedJa) !== normalizeJaForMatch(targetJa)
    ) {
      // Check whether the card looks like a stale/accidental mismatch:
      // If `targetJa` doesn't even appear anywhere in `replyJa`, while `quotedJa` is explicitly what
      // the teacher asked the student to repeat, trust what the teacher actually just spoke!
      const replyNorm = normalizeJaForMatch(replyJa);
      const cardInReply = replyNorm.includes(normalizeJaForMatch(targetJa));
      if (!cardInReply) {
        targetJa = quotedJa;
      }
    }

    const finalNorm = normalizeJaForMatch(targetJa);
    const finalExIdx = section.examples.findIndex((e) => normalizeJaForMatch(e.ja) === finalNorm);
    const finalEx = finalExIdx >= 0 ? section.examples[finalExIdx] : undefined;
    const sameAsOriginalCard = normalizeJaForMatch(card.ja || card.word) === finalNorm;

    return {
      ...card,
      title:
        card.title ||
        (finalExIdx >= 0
          ? `点名跟读 · 第 ${finalExIdx + 1}/${section.examples.length} 句`
          : '点名跟读'),
      ja: targetJa,
      kana: (finalEx?.kana !== targetJa && finalEx?.kana) || (sameAsOriginalCard ? card.kana : undefined),
      zh: (sameAsOriginalCard ? card.zh : undefined) || finalEx?.zh,
      exampleIndex: finalExIdx >= 0 ? finalExIdx : undefined,
    };
  }

  // Case 6: Quiz card (section.check is guaranteed present here)
  if (card.kind === 'quiz') {
    return {
      ...card,
      title: card.title || '随堂小测',
      ja: card.ja || section.question.ja,
      zh: card.zh || section.question.zh,
      exampleIndex: undefined,
    };
  }

  // Case 7: Board / Roleplay card — only enrich kana/zh if matchedEx actually matches card.ja
  const finalJa = (card.ja || matchedEx?.ja || (card.kind === 'roleplay' ? section.question.ja : '')).trim();
  const finalNorm = normalizeJaForMatch(finalJa);
  const exactIdx = finalNorm
    ? section.examples.findIndex((e) => normalizeJaForMatch(e.ja) === finalNorm)
    : -1;
  const exactEx = exactIdx >= 0 ? section.examples[exactIdx] : undefined;

  return {
    ...card,
    title: card.title || section.title,
    ja: finalJa || undefined,
    kana: card.kana || exactEx?.kana,
    zh: card.zh || exactEx?.zh || (card.kind === 'roleplay' ? section.question.zh : undefined),
    exampleIndex: exactIdx >= 0 ? exactIdx : undefined,
  };
}
