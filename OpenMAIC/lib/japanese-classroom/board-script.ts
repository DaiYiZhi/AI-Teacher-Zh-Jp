import type { LectureKanjiCard } from './lecture-course';
import { cue, ja, zh, type LectureCue, type LectureLine } from './lecture-narration';
import type { WorkspaceUnitContrastRow } from './workspace-bridge';

/** Simplified Chinese glyphs that must never leak into `ja_only` speech or Japanese labels. */
export const CLEAN_JA_LEAK_RE = /[词动义语译讲题课这们吗呢宾场]/u;

export interface ConnectionCardInput {
  pos: string;
  rule: string;
  highlight: boolean;
  posJa?: string;
  ruleJa?: string;
}

export interface FormattedConnectionCard {
  posZh: string;
  ruleZh: string;
  posJa: string;
  ruleJa: string;
  spokenJa: string;
  highlight: boolean;
}

const SIMPLIFIED_CHAR_FALLBACK_RE = /[词动义语译讲题课这们吗呢宾场]/gu;

/**
 * Convert mixed Mandarin/Japanese grammar labels into clean, readable Japanese terminology
 * suitable for full-Japanese (`ja_only`) boards and TTS narration.
 */
export function toPureJaTerm(raw: string): string {
  const src = (raw || '').trim();
  if (!src) return '基本の形';

  let mapped = src
    .replace(/一[类類]\s*[（(]五段[）)]/gu, '1グループ（五段）')
    .replace(/二[类類]\s*[（(]一段[）)]/gu, '2グループ（一段）')
    .replace(/三[类類]\s*[（(]不[规規][则則][）)]/gu, '3グループ（不規則）')
    .replace(/一[类類][动動][词詞]|一[类類]/gu, '1グループ')
    .replace(/二[类類][动動][词詞]|二[类類]/gu, '2グループ')
    .replace(/三[类類][动動][词詞]|三[类類]/gu, '3グループ')
    .replace(/不[规規][则則]/gu, '不規則')
    .replace(/サ[变変]/gu, 'サ行変格')
    .replace(/カ[变変]/gu, 'カ行変格')
    .replace(/[标標]准接[续續]/gu, '接続の形')
    .replace(/避坑要[点點]|使用要[点點]|特[别別]注意|避坑[红紅][线線]/gu, '注意点')
    .replace(/修[饰飾]名[词詞]/gu, '名詞の前')
    .replace(/[礼禮]貌否定/gu, '丁寧な否定')
    .replace(/日常否定/gu, '普通形の否定')
    .replace(/[礼禮]貌肯定/gu, '丁寧な肯定')
    .replace(/去\s*ます/gu, 'ますを取って')
    .replace(/去\s*い(?![段形容])/gu, 'いを取って')
    .replace(/去\s*る/gu, 'るを取って')
    .replace(/い段\s*[→➔=>]\s*う段/gu, 'い段からう段')
    .replace(/う段\s*[→➔=>]\s*あ段/gu, 'う段からあ段')
    .replace(/い段\s*[→➔=>]\s*え段/gu, 'い段からえ段')
    .replace(/动词使役て形/gu, '動詞の使役て形')
    .replace(/动词て形/gu, '動詞のて形')
    .replace(/动词た形/gu, '動詞のた形')
    .replace(/动词ない形/gu, '動詞のない形')
    .replace(/动词ます形/gu, '動詞のます形')
    .replace(/动词辞书形|动词辞書形|动词原形/gu, '動詞の辞書形')
    .replace(/动词/gu, '動詞')
    .replace(/い形容词/gu, 'い形容詞')
    .replace(/な形容词/gu, 'な形容詞')
    .replace(/形容词/gu, '形容詞')
    .replace(/方位名词|时间名词|地点名词|场所名词|数量名词|名词/gu, '名詞')
    .replace(/疑问词/gu, '疑問詞')
    .replace(/副词/gu, '副詞')
    .replace(/宾语|主语/gu, '名詞')
    .replace(/场所|地点/gu, '場所')
    .replace(/手段|方法|工具/gu, '手段')
    .replace(/时间/gu, '時間')
    .replace(/人物/gu, '人')
    .replace(/对象/gu, '対象')
    .replace(/原因|理由/gu, '理由')
    .replace(/数量|数词/gu, '数')
    .replace(/连用形/gu, 'ます形')
    .replace(/辞书形|原形/gu, '辞書形')
    .replace(/礼貌形|礼貌体/gu, '丁寧形')
    .replace(/普通形|简体/gu, '普通形')
    .replace(/词干/gu, '語幹')
    .replace(/小句|句子/gu, '文')
    .replace(/接[续續]/gu, '接続')
    .replace(/[变変]形/gu, '変化')
    .replace(/规[则則]/gu, '規則')
    .replace(/过[去]/gu, '過去')
    .replace(/现[在]/gu, '現在')
    .replace(/或/gu, '、または、')
    .replace(/\+/gu, '、')
    .replace(/[／/]/gu, '、');

  mapped = mapped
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
    .replace(SIMPLIFIED_CHAR_FALLBACK_RE, '');

  const cleaned = mapped
    .replace(/[^\p{Script=Han}ぁ-ゖァ-ヶー0-9A-Za-z、。：；「」『』（）()\s→〜～・]/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/^[、：\s]+|[、：\s]+$/gu, '')
    .trim();

  return cleaned && !CLEAN_JA_LEAK_RE.test(cleaned) ? cleaned : '基本の形';
}

/** Return the first concise sentence of a Chinese note, soft-truncated to `maxChars`. */
export function conciseZh(text: string, maxChars = 48): string {
  const normalized = (text || '').replace(/\s+/gu, ' ').trim();
  if (!normalized) return '';
  const first =
    normalized
      .split(/(?<=[。；！!；;])/u)
      .map((s) => s.trim())
      .find(Boolean) ?? normalized;
  if (first.length <= maxChars) return first;
  const head = first.slice(0, maxChars);
  const breakAt = Math.max(head.lastIndexOf('，'), head.lastIndexOf('、'), head.lastIndexOf(' '));
  const clipped = breakAt >= Math.floor(maxChars * 0.65) ? head.slice(0, breakAt) : head;
  return `${clipped.replace(/[，、；：,\s]+$/u, '')}…`;
}

function extractTransformPairs(text: string): [string, string][] {
  const pairs: [string, string][] = [];
  const re = /([\p{Script=Han}ぁ-ゖァ-ヶー]+)\s*[→➔=>]\s*([\p{Script=Han}ぁ-ゖァ-ヶー]+)/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const left = m[1].trim();
    const right = m[2].trim();
    if (!left || !right || CLEAN_JA_LEAK_RE.test(left) || CLEAN_JA_LEAK_RE.test(right)) continue;
    pairs.push([left, right]);
    if (pairs.length >= 3) break;
  }
  return pairs;
}

/** Format a connection matrix card for both big-screen display and 1:1 spoken cues. */
export function formatConnectionCardForBoard(card: ConnectionCardInput): FormattedConnectionCard {
  const posZh = (card.pos || '').trim();
  const ruleZh = (card.rule || '').trim();
  const posJa =
    card.posJa && !CLEAN_JA_LEAK_RE.test(card.posJa.trim())
      ? card.posJa.trim()
      : toPureJaTerm(posZh);
  const ruleJa =
    card.ruleJa && !CLEAN_JA_LEAK_RE.test(card.ruleJa.trim())
      ? card.ruleJa.trim()
      : toPureJaTerm(ruleZh);

  const pairs = extractTransformPairs(ruleZh);
  let spokenJa: string;
  if (pairs.length > 0) {
    const list = pairs.map(([from, to]) => `「${from}」は「${to}」`).join('、');
    spokenJa = `${posJa}の例です。${list}、になります。`;
  } else {
    const cleanRuleForSpeech = ruleJa
      .replace(/[→➔=>]/gu, 'から')
      .replace(/[。]+$/u, '')
      .trim();
    spokenJa = `${posJa}は、${cleanRuleForSpeech || '黒板の形'}です。`;
  }
  if (CLEAN_JA_LEAK_RE.test(spokenJa)) {
    spokenJa = `${toPureJaTerm(posJa)}の形を確認しましょう。`;
  }

  return {
    posZh,
    ruleZh,
    posJa,
    ruleJa,
    spokenJa,
    highlight: Boolean(card.highlight),
  };
}

/** Extract a safe pure-Japanese pitfall prompt paired with the original Chinese red-line tip. */
export function formatPitfallForBoard(pt: {
  title: string;
  pitfallZh: string;
  pitfallJa?: string;
}): { pitfallJa: string; pitfallZh: string } {
  const pitfallZh = (pt.pitfallZh || '').trim();
  if (pt.pitfallJa && pt.pitfallJa.trim() && !CLEAN_JA_LEAK_RE.test(pt.pitfallJa.trim())) {
    return { pitfallJa: pt.pitfallJa.trim(), pitfallZh };
  }

  const quotedSpans: string[] = [];
  const quoteRe = /「([^」]{1,24})」/gu;
  let m: RegExpExecArray | null;
  while ((m = quoteRe.exec(pitfallZh)) !== null) {
    const span = m[1].trim();
    if (span && /[\p{Script=Han}ぁ-ゖァ-ヶー]/u.test(span) && !CLEAN_JA_LEAK_RE.test(span)) {
      if (!quotedSpans.includes(span)) quotedSpans.push(span);
    }
    if (quotedSpans.length >= 2) break;
  }

  const isConfusion = /误|混淆|不要|不能|不可|错|别/u.test(pitfallZh);
  let pitfallJa: string;
  if (isConfusion && quotedSpans.length >= 2) {
    pitfallJa = `「${quotedSpans[0]}」と「${quotedSpans[1]}」の使い分けに気をつけてください。`;
  } else if (quotedSpans.length >= 1) {
    pitfallJa = `特に「${quotedSpans[0]}」の形に気をつけてください。`;
  } else {
    const cleanTitle = toPureJaTerm((pt.title || '').replace(/[〜～~]/gu, ''));
    pitfallJa = `「${cleanTitle}」の接続と使い方に気をつけてください。`;
  }

  return { pitfallJa, pitfallZh };
}

function stripParens(raw: string): string {
  return (raw || '').replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
}

/** Build a spotlighted spoken cue for one kanji card on `kanji_board`. */
export function buildKanjiCardCue(card: LectureKanjiCard, focusIndex: number): LectureCue {
  const on = card.onyomi.slice(0, 2).map(stripParens).filter(Boolean);
  const kun = card.kunyomi.slice(0, 2).map(stripParens).filter(Boolean);
  const words = card.lessonWords.slice(0, 2).map(stripParens).filter(Boolean);

  const readingJaParts: string[] = [];
  const readingZhParts: string[] = [];
  if (on.length) {
    readingJaParts.push(`音読みは${on.join('、')}`);
    readingZhParts.push(`音读 ${on.join(' / ')}`);
  }
  if (kun.length) {
    readingJaParts.push(`訓読みは${kun.join('、')}`);
    readingZhParts.push(`训读 ${kun.join(' / ')}`);
  }

  const leadJa =
    readingJaParts.length > 0
      ? `「${card.character}」。${readingJaParts.join('。')}。`
      : `「${card.character}」の読み方を確認しましょう。`;
  const leadZh =
    readingZhParts.length > 0
      ? `汉字「${card.character}」：${readingZhParts.join('，')}。`
      : `确认汉字「${card.character}」的读音。`;

  const jaLines = [ja(leadJa, leadZh, 260)];
  const biLines: LectureLine[] = [
    zh(`${leadZh}${words.length ? ` 例词：${words.join('、')}。` : ''}`, 240),
  ];

  if (words.length > 0) {
    const wordsJa = `言葉の例は、${words.map((w) => `「${w}」`).join('、')}です。`;
    const wordsZh = `本课例词：${words.join('、')}。`;
    jaLines.push(ja(wordsJa, wordsZh, 220));
    biLines.push(ja(words.join('、'), wordsZh, 220));
  }

  return cue(jaLines, biLines, { focusIndex, pauseKind: 'repeat' });
}

/** Build a spotlighted spoken cue for one row on `contrast_board`. */
export function buildContrastRowCue(row: WorkspaceUnitContrastRow, focusIndex: number): LectureCue {
  const patJa = toPureJaTerm(row.pattern.replace(/[〜～~]/gu, '')) || '文型';
  const structJa = toPureJaTerm(row.structure);
  const exJa = (row.example_jp || '').trim();
  const exZh = (row.example_zh || '').trim() || row.meaning_zh;

  const introJa = `「${patJa}」は、${structJa}の形です。`;
  const introZh = `「${row.pattern}」，接续：${row.structure}。${conciseZh(row.meaning_zh || row.nuance_zh, 40)}`;

  const jaLines = [ja(introJa, introZh, 260)];
  const biLines: LectureLine[] = [zh(introZh, 240)];

  if (exJa) {
    jaLines.push(ja(exJa, exZh, 220));
    biLines.push(ja(exJa, exZh, 220));
  }

  return cue(jaLines, biLines, { focusIndex, pauseKind: 'repeat' });
}
