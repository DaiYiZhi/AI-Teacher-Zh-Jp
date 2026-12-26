import { plainSpeech } from '@/lib/audio/classroom-speech';
import { readingSource } from './reading';

export type SpokenLine = {
  text: string;
  lang: 'ja' | 'zh';
  segmentIndex?: number;
  /** Physical silence pause (ms) inserted AFTER this utterance finishes playing */
  pauseAfterMs?: number;
  /** Prevent merging this short utterance into neighboring chunks so TTS breathes between forms */
  noMerge?: boolean;
  /** Optional relative speed multiplier for deliberate pedagogical articulation (e.g. 0.9) */
  rateScale?: number;
  /** Optional dialogue speaker role ('A' | 'B' | 'teacher') for dual-voice & pre-baked audio lookup */
  voiceRole?: 'teacher' | 'A' | 'B';
};

/**
 * Split a vocabulary inflection row (headword + ます / て / た / ない) into 5 distinct TTS utterances
 * separated by real 540–620ms physical silence pauses and slightly calmer 0.9x speed so neural TTS
 * engines never rattle off all forms as a blurred enumeration list.
 */
export function buildInflectionSpeechLines(forms: {
  word: string;
  polite: string;
  te: string;
  ta: string;
  nai: string;
}): SpokenLine[] {
  const sequence = [
    { text: forms.word, pauseAfterMs: 620 },
    { text: forms.polite, pauseAfterMs: 540 },
    { text: forms.te, pauseAfterMs: 540 },
    { text: forms.ta, pauseAfterMs: 540 },
    { text: forms.nai, pauseAfterMs: 360 },
  ].filter((item) => Boolean(item.text?.trim()));
  return sequence.map((item) => ({
    lang: 'ja',
    text: `${item.text.trim().replace(/[。、，,]+$/u, '')}。`,
    noMerge: true,
    rateScale: 0.9,
    pauseAfterMs: item.pauseAfterMs,
  }));
}

/**
 * Build paced TTS lines for a vocabulary headword followed by its particle-bound collocation
 * so students hear a clean 480ms beat between the isolated word and the collocation chunk.
 */
export function buildVocabCollocationSpeechLines(
  word: string,
  collocationJa: string,
  trailingPauseMs = 420,
): SpokenLine[] {
  const out: SpokenLine[] = [];
  const w = word.trim().replace(/[。、，,]+$/u, '');
  const c = collocationJa.trim().replace(/[。、，,]+$/u, '');
  if (w) {
    out.push({ lang: 'ja', text: `${w}。`, noMerge: true, pauseAfterMs: 480 });
  }
  if (c && c !== w) {
    out.push({ lang: 'ja', text: `${c}。`, noMerge: true, pauseAfterMs: trailingPauseMs });
  }
  return out;
}

export function isolatedSound({ text, lang }: SpokenLine) {
  const letters = text.replace(/[\p{P}\p{Z}\s]/gu, '');
  return lang === 'ja' ? /^[ぁ-ゖァ-ヶ]$/u.test(letters) : /^\p{Script=Han}$/u.test(letters);
}

// A generous upper bound, not a target rate. Allow extra time for kanji,
// dates and abbreviations. An isolated mora should never take several seconds.
export function maxSpeechSeconds(line: SpokenLine, rate = 1) {
  const speed = Math.min(1.35, Math.max(0.75, rate || 1));
  if (isolatedSound(line)) return 1.9 / speed;
  let seconds = 1.6;
  for (const c of line.text) {
    if (/\p{Script=Han}/u.test(c)) seconds += line.lang === 'ja' ? 1 : 0.55;
    else if (/[ぁ-ヿ]/u.test(c)) seconds += 0.4;
    else if (/[\p{L}\p{N}]/u.test(c)) seconds += 0.65;
  }
  return seconds / speed;
}

/** Resolve only the annotated word. A greedy kana+kanji match also consumes preceding particles. */
export function resolveReadings(text: string) {
  const source = readingSource(text);
  let result = '';
  let offset = 0;
  for (const [start, part] of source.explicit) {
    result += source.text.slice(offset, start) + part.ruby;
    offset = start + part.text.length;
  }
  return result + source.text.slice(offset);
}

// Normalize display variants before language detection. Keep 「」 until Japanese
// quotations in Mandarin explanations have been assigned their own voice.
export function cleanForSpeech(raw: string, calmTone = true, lang?: 'ja' | 'zh'): string {
  let out = plainSpeech(raw)
    .replace(/<ruby(?:\s[^>]*)?>(.*?)<\/ruby>/giu, (_, content: string) =>
      content
        .replace(/<rp>.*?<\/rp>|<\/?rb>/giu, '')
        .replace(/<rt>([ぁ-ゖァ-ヶー]+)<\/rt>/giu, '（$1）'),
    )
    .replace(/\[([\p{Script=Han}々]+[ぁ-ゖ]*)\]\(([ぁ-ゖァ-ヶー]+)\)/gu, '$1（$2）')
    .replace(/([\p{Script=Han}々]+[ぁ-ゖ]*)\[([ぁ-ゖァ-ヶー]+)\]/gu, '$1（$2）')
    .replace(
      /^ *(?:【(?:先生|老师|教师|日语|日文|中文|例句|示范|例文)】|(?:先生|老師|老师|教师|日语|日文|中文|例句|示范|例文|翻译|日本語|駅員|店員|生徒|学生|教師|ja|zh|AI|Teacher)\s*[:：])\s*/gimu,
      '',
    )
    .replace(
      /[（(【\[](?:笑|微笑|轻笑|哈哈|叹气|兴奋|开心|大笑|停顿|稍停|慢速|ゆっくり|間を置く|笑顔|笑い|pause)[）)】\]]/giu,
      '',
    )
    .replace(/[①②③④⑤⑥⑦⑧⑨⑩]/g, (ch) => String('①②③④⑤⑥⑦⑧⑨⑩'.indexOf(ch) + 1))
    .replace(/[→⇒➜]+/gu, '，')
    .replace(/[～〜~]+/gu, ' ')
    .replace(/(?:[（(]\s*[_＿]*\s*[）)]|[_＿]{2,}|…+|\.{3,})/gu, '，')
    .replace(/[\n]+/g, '，')
    .replace(/[，,]+\s*(?=[。，、！？!?])/gu, '')
    .replace(/([「『“])\s*[，,]+/gu, '$1');

  if (lang === 'ja') {
    // JLPT pronunciation rows contain Japanese | reading | Chinese gloss.
    const row = /^([^|｜\n]+)[|｜]\s*([ぁ-ゖァ-ヶー、。？！\s]+)\s*[|｜][^|｜]+$/u.exec(out);
    if (row) out = row[2].trim();
    out = out
      .replace(/(?<=[ぁ-ゖァ-ヶー」』）)])[（(][a-zāēīōūâêîôû' -]+[）)]/gu, '')
      .replace(/[（(](?:中文|意思|翻译|意为)\s*[:：][^()（）]*[）)]/gu, '')
      .replace(/([ぁ-ゖァ-ヶ])\1{3,}/gu, '$1$1')
      .replace(/ー{2,}/gu, 'ー');
  }
  if (lang === 'zh') {
    out = out
      .replace(/【(?:他动|自动|形动|动|名|形|副|助|接续|连体|感叹|代|量|数|接尾|接头)\d*】/gu, '')
      .replace(/\s*[·•]\s*[A-Za-z][A-Za-z0-9\s,'"’.;:!?()\-]{4,}$/u, '')
      .replace(
        /(促音|拨音|撥音|长音|長音)\s*(?:[「『“][っッんンー][」』”]|[っッんンー](?![ぁ-ヿ]))/gu,
        '$1',
      )
      .replace(/「[っッ]」/gu, '促音')
      .replace(/「ー」/gu, '长音');
  }
  if (calmTone) {
    out = out
      .replace(/[！!]+[？?]+|[？?]+[！!]+/gu, '？')
      .replace(/[！!]+/gu, '。')
      .replace(/[？?]{2,}/gu, '？')
      .replace(/。{2,}/gu, '。');
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function spokenPiece(text: string, lang: 'ja' | 'zh') {
  if (lang === 'ja') {
    text = resolveReadings(text)
      // Quoted examples often contain their own final stop. Do not start
      // another synthesis request with the particle that follows the quote.
      .replace(/[。！？!?]+([」』”"])\s*(?=[ぁ-ゖァ-ヶ、。！？!?])/gu, '$1')
      .replace(/[「『“"][っッ][」』”"]/gu, 'ちいさいつ')
      .replace(/[「『“"]ー[」』”"]/gu, 'ちょうおん')
      .replace(/[「『“"]([ぁ-ゖァ-ヶ])[」』”"]/gu, '、$1、')
      .replace(/[「」『』“”"]/gu, '')
      .replace(/\s*[，,：:＋+／/｜|、]+\s*/gu, '、')
      .replace(/([ぁ-ゖァ-ヶー]+)[（(]\1[）)]/gu, '$1')
      .replace(/(?<=[ぁ-ゖァ-ヶー\p{Script=Han}])\s+(?=[ぁ-ゖァ-ヶー\p{Script=Han}])/gu, '');
    if (/^[っッ][。！？!?]*$/u.test(text)) return 'ちいさいつ';
    if (/^ー+[。！？!?]*$/u.test(text)) return 'ちょうおん';
  }
  return text
    .replace(/[，,、]+\s*(?=[。！？!?])/gu, '')
    .replace(/([，、])\1+/gu, '$1')
    .replace(/^[\s：:、，,。・｜|]+|[\s：:、，,・｜|]+$/gu, '')
    .trim();
}
