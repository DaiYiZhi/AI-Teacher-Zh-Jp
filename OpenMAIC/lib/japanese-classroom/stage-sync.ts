import type { FocusCard, Reply, Section } from './lesson';

const JA_PUNCT_SPACE_RE = /[\s。、！？!?「」『』（）()・·,.\-—～〜]+/gu;
const HAS_KANA_RE = /[\u3040-\u30ff]/u;
const HAS_JA_OR_KANJI_RE = /[\u3040-\u30ff\u4e00-\u9fff]/u;
const QUOTED_JA_RE = /[「『“"]([^」』”"\n]{1,240})[」』”"]/gu;
const SHADOW_PROMPT_HINT_RE =
  /(読んで|読みましょう|言って|発音して|繰り返|リピート|まねして|声に出して|跟读|读一遍|念一遍|说一遍|试着读)/u;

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
    if (inner.length >= 1 && validScript) {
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
  if (sec.phase === 'roleplay')
    return {
      kind: 'roleplay',
      title: sec.title,
      ...sec.question,
      tip: ex?.zh || sec.goal,
    };
  if (sec.phase === 'grammar' && ex)
    return {
      kind: 'board',
      title: ex.speaker || sec.title,
      ja: ex.ja,
      kana: ex.kana === ex.ja ? undefined : ex.kana,
      zh: ex.zh,
      tip: ex.cue || sec.goal,
      exampleIndex: safeIdx,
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
  return '';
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
  const asksToShadow = requestsRepetition(replyJa, replyZh);

  if (
    quotedJa &&
    asksToShadow &&
    !advancedFromPreviousStep &&
    !section.exercises &&
    (card?.kind !== 'vocab' ||
      normalizeJaForMatch(card.collocationJa) !== normalizeJaForMatch(quotedJa)) &&
    (!card ||
      !['vocab', 'shadow'].includes(card.kind) ||
      normalizeJaForMatch(getShadowTarget(card, section)) !== normalizeJaForMatch(quotedJa))
  ) {
    const i = section.examples.findIndex(
      (v) => normalizeJaForMatch(v.ja) === normalizeJaForMatch(quotedJa),
    );
    const ex = section.examples[i];
    return {
      kind: 'shadow',
      title: '点名跟读',
      ja: quotedJa,
      kana: ex?.kana,
      zh: ex?.zh,
      exampleIndex: i < 0 ? undefined : i,
    };
  }

  // Case 1: LLM omitted focusCard entirely
  if (!card) {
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
  const rawCardPrimary =
    (card.kind === 'vocab' ? card.word || card.ja : card.ja || card.word) || '';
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

    const word = (
      card.word ||
      card.ja ||
      matchedEx?.ja ||
      quotedJa ||
      section.examples[0]?.ja ||
      ''
    ).trim();
    const finalWordNorm = normalizeJaForMatch(word);
    const exactEx =
      matchedEx && normalizeJaForMatch(matchedEx.ja) === finalWordNorm
        ? matchedEx
        : section.examples.find((e) => normalizeJaForMatch(e.ja) === finalWordNorm);
    const exactIdx = exactEx ? section.examples.indexOf(exactEx) : -1;

    return {
      ...card,
      title: card.title || '核心词汇精讲',
      word,
      ja: word,
      kana: (exactEx?.kana !== word && exactEx?.kana) || card.kana,
      zh: card.zh || exactEx?.zh,
      exampleIndex: exactIdx >= 0 ? exactIdx : undefined,
    };
  }

  // Case 5: Shadow card — verify spoken utterance vs card consistency!
  if (card.kind === 'shadow') {
    let targetJa = (card.ja || card.word || '').trim();
    // If card had no Japanese text at all, prefer the quoted phrase in the teacher's speech before section default
    if (!targetJa) {
      targetJa = quotedJa || matchedEx?.ja || section.examples[0]?.ja || section.question.ja;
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
      kana:
        (finalEx?.kana !== targetJa && finalEx?.kana) ||
        (sameAsOriginalCard ? card.kana : undefined),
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
  const finalJa = (
    card.ja ||
    matchedEx?.ja ||
    (card.kind === 'roleplay' ? section.question.ja : '')
  ).trim();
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

export function requestsRepetition(ja = '', zh = '') {
  // A substitution or a question about a sound is a response, not mimicry.
  if (/造句|替换|换成|填空|回答|答えて|入れ替え|文を作|どう言いますか|跟读完|跟读得/u.test(ja + zh))
    return false;
  return SHADOW_PROMPT_HINT_RE.test(ja) || SHADOW_PROMPT_HINT_RE.test(zh);
}

export function canShadow(card: FocusCard) {
  return (
    (card.kind === 'shadow' || card.kind === 'vocab') && !!(card.ja?.trim() || card.word?.trim())
  );
}

export function suggestedMode(
  card: FocusCard,
  utterance: { ja: string; zh: string; responseMode?: Reply['responseMode'] } | null,
) {
  if (!canShadow(card)) return 'chat';
  if (requestsRepetition(utterance?.ja, utterance?.zh)) return 'shadow';
  const request = (utterance?.ja ?? '') + (utterance?.zh ?? '');
  if (/造句|替换|换成|填空|回答|答えて|入れ替え|文を作/u.test(request)) return 'chat';
  if (utterance?.responseMode) return utterance.responseMode;
  if (/[？?]/u.test(request)) return 'chat';
  return card.kind === 'shadow' ? 'shadow' : 'chat';
}

function boardPrompt(section: Section, index: number): Reply & { focusCard: FocusCard } {
  const focusCard = defaultFocusCardForSection(section, index);
  const text = getShadowTarget(focusCard, section);
  if (canShadow(focusCard)) {
    const identify = section.examples[index]?.cue?.startsWith('辨认词');
    return {
      ja: identify
        ? '「' + text + '」はどんな意味ですか。'
        : '「' + text + '」を読んでみましょう。',
      zh: identify ? '请说出「' + text + '」的意思。' : '请跟读「' + text + '」。',
      responseMode: identify ? 'chat' : 'shadow',
      focusCard,
      correction: '',
    };
  }
  if (section.phase === 'grammar' && text) {
    return {
      ja: '「' + text + '」はどういう意味ですか。',
      zh: '请说说「' + text + '」的意思和用法。',
      focusCard,
      responseMode: 'chat',
      correction: '',
    };
  }
  return { ...section.question, focusCard, responseMode: 'chat', correction: '' };
}

/** Resolve speech, display, and the scoring target together after local task credit is known. */
export function resolveTeachingTurn(
  response: Reply,
  section: Section,
  index: number,
  event?: string,
  advanced = false,
): Reply & { focusCard: FocusCard } {
  const same = (a?: string, b?: string) => normalizeJaForMatch(a) === normalizeJaForMatch(b);
  const segments = response.segments;
  const aligned =
    !segments ||
    (same(segments.map((s) => s.ja).join(''), response.ja) &&
      same(segments.map((s) => s.zh).join(''), response.zh));
  const guided = !!section.phase;
  const reply = {
    ...response,
    segments: aligned ? segments : undefined,
    ...(guided && { readyForNext: false, advanceStep: false }),
  };
  const help = event === 'hint_request' || event === 'explain_unknown_words';
  const target = section.examples[index];
  const card = reconcileFocusCard({
    card: reply.focusCard,
    section,
    replyJa: reply.ja,
    replyZh: reply.zh,
    advancedFromPreviousStep: advanced,
  });
  const repeat = requestsRepetition(reply.ja, reply.zh);
  const spoken =
    extractPrimaryQuotedJa(reply.ja, { allowKanjiOnly: true }) || extractPrimaryQuotedJa(reply.zh);
  const primary = getShadowTarget(card, section);
  const returnToTask = () => {
    const prompt = boardPrompt(section, index);
    return {
      ...reply,
      ...prompt,
      segments: undefined,
      hint: undefined,
      correction: reply.correction,
    };
  };
  if (
    guided &&
    section.phase !== 'warmup' &&
    (reply.studentIntent === 'off_topic' || reply.studentIntent === 'smalltalk')
  ) {
    return { ...returnToTask(), masterySignal: 'not_yet', srsSignals: [], correction: '' };
  }
  if (
    section.phase === 'listen' &&
    index >= section.examples.length &&
    event === 'pronunciation_result'
  ) {
    const message = {
      ja: 'ここまでです。次は会話の練習です。',
      zh: '这组听读已经练完。准备好后进入情景对话。',
    };
    return {
      ...reply,
      ...message,
      focusCard: { kind: 'board', title: '听读完成', zh: message.zh },
      responseMode: 'chat',
      segments: undefined,
      hint: undefined,
    };
  }
  if (guided && !help && target && (section.phase === 'listen' || section.phase === 'vocab')) {
    const collocation =
      section.phase === 'vocab' &&
      card.kind === 'shadow' &&
      normalizeJaForMatch(primary).includes(normalizeJaForMatch(target.ja));
    const inSpeech =
      normalizeJaForMatch(reply.ja).includes(normalizeJaForMatch(primary)) ||
      normalizeJaForMatch(reply.ja).includes(normalizeJaForMatch(target.kana)) ||
      (!repeat && normalizeJaForMatch(reply.zh).includes(normalizeJaForMatch(primary)));
    if (
      section.phase === 'vocab' &&
      card.kind === 'board' &&
      !repeat &&
      normalizeJaForMatch(reply.ja + reply.zh).includes(normalizeJaForMatch(target.ja))
    ) {
      return {
        ...reply,
        responseMode: 'chat',
        focusCard: {
          ...defaultFocusCardForSection(section, index),
          tip: reply.hint || reply.zh,
        },
      };
    }
    if (
      (!same(primary, target.ja) && !collocation) ||
      !inSpeech ||
      !canShadow(card) ||
      (section.phase === 'listen' && !repeat && reply.responseMode === 'chat')
    ) {
      return returnToTask();
    }
  }
  if (guided && !help && section.phase === 'grammar' && target && card.kind === 'warmup') {
    return returnToTask();
  }
  if (guided && section.phase === 'roleplay' && !help) {
    return {
      ...reply,
      responseMode: 'chat',
      focusCard: {
        kind: 'roleplay',
        title: section.title,
        ja: reply.ja,
        zh: reply.zh,
        tip: target?.zh,
      },
    };
  }
  if (
    guided &&
    !repeat &&
    !help &&
    section.phase === 'grammar' &&
    (!reply.focusCard ||
      !primary ||
      !normalizeJaForMatch(reply.ja + reply.zh).includes(normalizeJaForMatch(primary)) ||
      (spoken &&
        !same(spoken, primary) &&
        !normalizeJaForMatch(primary).includes(normalizeJaForMatch(spoken))))
  ) {
    return {
      ...reply,
      responseMode: 'chat',
      focusCard: {
        kind: 'board',
        title: section.title,
        ja: reply.ja,
        zh: reply.zh,
        tip: reply.hint,
      },
    };
  }
  if (repeat && spoken && canShadow(card)) reply.responseMode = 'shadow';
  return { ...reply, focusCard: card };
}
