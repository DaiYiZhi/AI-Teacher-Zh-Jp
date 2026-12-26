/** Display only. Keep speech, scoring, selection values and notebook text unmodified. */
export type ReadingToken = { text: string; kana?: string; particle?: boolean; suffix?: boolean };
export type ReadingPart = { text: string; ruby?: string };
export type ReadingWord = { parts: ReadingPart[]; romaji: string; word: boolean };

const han = /[\p{Script=Han}々〆]/u;
const isWord = /[\p{Script=Han}ぁ-ゖァ-ヶー々〆]/u;
const hira = (value: string) =>
  value.normalize('NFKC').replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));

const syllables: Record<string, string> = {};
for (const row of [
  'あいうえお a i u e o',
  'かきくけこ ka ki ku ke ko',
  'さしすせそ sa shi su se so',
  'たちつてと ta chi tsu te to',
  'なにぬねの na ni nu ne no',
  'はひふへほ ha hi fu he ho',
  'まみむめも ma mi mu me mo',
  'やゆよ ya yu yo',
  'らりるれろ ra ri ru re ro',
  'わゐゑをん wa i e o n',
  'がぎぐげご ga gi gu ge go',
  'ざじずぜぞ za ji zu ze zo',
  'だぢづでど da ji zu de do',
  'ばびぶべぼ ba bi bu be bo',
  'ぱぴぷぺぽ pa pi pu pe po',
  'ぁぃぅぇぉ a i u e o',
  'ゃゅょゎゔ ya yu yo wa vu',
]) {
  const [letters, ...latin] = row.split(' ');
  [...letters].forEach((ch, i) => {
    syllables[ch] = latin[i];
  });
}
for (const ch of 'きぎしじちぢにひびぴみり') {
  const stem = syllables[ch].slice(0, -1);
  for (const small of 'ゃゅょ') {
    syllables[ch + small] =
      stem + (/^(sh|ch|j)$/.test(stem) ? '' : 'y') + syllables[small].slice(-1);
  }
}
Object.assign(syllables, {
  ふぁ: 'fa',
  ふぃ: 'fi',
  ふぇ: 'fe',
  ふぉ: 'fo',
  てぃ: 'ti',
  でぃ: 'di',
  とぅ: 'tu',
  どぅ: 'du',
  うぃ: 'wi',
  うぇ: 'we',
  うぉ: 'wo',
  しぇ: 'she',
  じぇ: 'je',
  ちぇ: 'che',
  いぇ: 'ye',
  ゔぁ: 'va',
  ゔぃ: 'vi',
  ゔぇ: 've',
  ゔぉ: 'vo',
  でゅ: 'dyu',
  てゅ: 'tyu',
  ふゅ: 'fyu',
  つぁ: 'tsa',
  つぃ: 'tsi',
  つぇ: 'tse',
  つぉ: 'tso',
});

export function kanaRomaji(value: string, particle = false) {
  if (han.test(value)) return '';
  const kana = hira(value).replace(/[〜～~・.．\s]/gu, '');
  if (!kana) return '';
  if (particle && kana === 'は') return 'wa';
  if (particle && kana === 'へ') return 'e';
  if (kana === 'こんにちは') return 'konnichiwa';
  if (kana === 'こんばんは') return 'konbanwa';
  let result = '';
  let geminate = false;
  for (let i = 0; i < kana.length; i++) {
    const ch = kana[i];
    if (ch === 'っ') {
      geminate = true;
      continue;
    }
    if (ch === 'ー') {
      if (/[aeiou]$/.test(result)) result += result.slice(-1);
      continue;
    }
    if (/[0-9]/u.test(ch)) {
      geminate = false;
      result += ch;
      continue;
    }
    const combo = i + 1 < kana.length ? syllables[kana.slice(i, i + 2)] : undefined;
    const syllable = combo || syllables[ch];
    if (!syllable) return '';
    if (combo) i++;
    if (geminate && /^[bcdfghjkmprstz]/.test(syllable))
      result += syllable.startsWith('ch') ? 't' : syllable[0];
    geminate = false;
    result += ch === 'ん' && /[あいうえおやゆよ]/u.test(kana[i + 1] || '') ? "n'" : syllable;
  }
  return result;
}

// Anchor runs of kanji to the unchanged kana around them, excluding okurigana.
// Reject a mismatched hint instead of guessing the reading of an individual character.
function align(text: string, kana?: string): ReadingPart[] {
  if (!kana || !han.test(text) || han.test(kana)) return [{ text }];
  const reading = hira(kana).replace(/\s/gu, '');
  const pieces = text.match(/[\p{Script=Han}々〆]+|[^\p{Script=Han}々〆]+/gu) || [];
  const parts: ReadingPart[] = [];
  let offset = 0;
  for (let i = 0; i < pieces.length; i++) {
    const surface = pieces[i];
    if (!han.test(surface)) {
      const literal = hira(surface).replace(/\s/gu, '');
      if (!reading.startsWith(literal, offset)) return [{ text }];
      offset += literal.length;
      parts.push({ text: surface });
      continue;
    }
    const anchor = hira(pieces[i + 1] || '').replace(/\s/gu, '');
    const end = !anchor
      ? reading.length
      : i + 2 === pieces.length
        ? reading.length - anchor.length
        : reading.indexOf(anchor, offset + 1);
    const ruby = reading.slice(offset, end);
    if (end <= offset || !/^[ぁ-ゖー]+$/u.test(ruby)) return [{ text }];
    parts.push({ text: surface, ruby });
    offset = end;
  }
  return offset === reading.length ? parts : [{ text }];
}

let segmenter: Intl.Segmenter | undefined;
function localWords(text: string): ReadingToken[] {
  const rawSegments =
    'Segmenter' in Intl
      ? Array.from((segmenter ??= new Intl.Segmenter('ja', { granularity: 'word' })).segment(text), (s) => ({
          segment: s.segment,
          index: s.index,
        }))
      : [{ segment: text, index: 0 }];

  const out: ReadingToken[] = [];
  for (const { segment, index } of rawSegments) {
    // Split mixed Kanji+Kana segments (e.g. 遅れた -> 遅 + れた) when no dictionary reading is loaded yet,
    // so every Kana syllable still gets instant Romaji while waiting for Kanji furigana tokens.
    if (han.test(segment) && /[ぁ-ゖァ-ヶー]/u.test(segment)) {
      const subPieces = segment.match(/[\p{Script=Han}々〆]+|[^\p{Script=Han}々〆]+/gu) || [segment];
      let subOffset = index;
      for (const piece of subPieces) {
        out.push({
          text: piece,
          particle: subOffset > 0 && /^(は|へ|を)$/u.test(piece),
          suffix: /^(ます|まし|ませ|ない|たい|た|だっ|さん|かった|ましょ|しょう|う)$/u.test(piece),
        });
        subOffset += piece.length;
      }
      continue;
    }
    out.push({
      text: segment,
      particle: index > 0 && /^(は|へ|を)$/u.test(segment),
      suffix: /^(ます|まし|ませ|ない|たい|た|だっ|さん|かった|ましょ|しょう|う)$/u.test(segment),
    });
  }
  return out;
}

export function readingSource(raw: string) {
  const explicit = new Map<number, ReadingPart>();
  // Short authored readings take priority over dictionary readings, including names.
  let text = '';
  let start = 0;
  for (const match of raw.matchAll(
    /\{([\p{Script=Han}々]+)\|([ぁ-ゖァ-ヶー]+)\}|([\p{Script=Han}々]+)([ぁ-ゖ]*)[（(]([ぁ-ゖァ-ヶー]+)[）)]/gu,
  )) {
    const kanji = match[1] || match[3],
      tail = match[4] || '',
      reading = hira(match[2] || match[5]);
    if (!reading.endsWith(tail) || reading.length <= tail.length) continue;
    text += raw.slice(start, match.index);
    explicit.set(text.length, {
      text: kanji,
      ruby: reading.slice(0, reading.length - tail.length),
    });
    text += kanji + tail;
    start = match.index! + match[0].length;
  }
  return { text: text + raw.slice(start), explicit };
}

export function readingWords(
  source: ReturnType<typeof readingSource>,
  kana?: string,
  dictionary?: ReadingToken[],
): ReadingWord[] {
  const { text, explicit } = source;
  const tokens = dictionary?.map((t) => t.text).join('') === text ? dictionary : localWords(text);
  const hints = new Map<number, ReadingPart>();
  let offset = 0;
  for (const part of align(text, kana)) {
    if (part.ruby) hints.set(offset, part);
    offset += part.text.length;
  }
  for (const [i, part] of explicit) hints.set(i, part);

  const words: ReadingWord[] = [];
  offset = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let surface = token.text;
    let hint = hints.get(offset);
    if (hint && surface.length < hint.text.length && token.kana) {
      // Keep distinct words (日本語 / 学校) when their combined reading agrees with the lesson.
      let combined = surface;
      let combinedKana = token.kana;
      for (let j = i + 1; combined.length < hint.text.length && tokens[j]?.kana; j++) {
        combined += tokens[j].text;
        combinedKana += tokens[j].kana;
      }
      if (combined === hint.text && combinedKana === hint.ruby) {
        hints.delete(offset);
        hint = undefined;
      }
    }
    // A supplied compound reading can span more than one dictionary token.
    while (hint && surface.length < hint.text.length && i + 1 < tokens.length)
      surface += tokens[++i].text;
    const pieces = align(surface, token.kana);
    const parts: ReadingPart[] = [];
    let start = 0;
    for (let j = 0; j < surface.length; j++) {
      const a = hints.get(offset + j);
      if (!a || !surface.startsWith(a.text, j)) continue;
      if (j > start) parts.push({ text: surface.slice(start, j) });
      parts.push(a);
      j += a.text.length - 1;
      start = j + 1;
    }
    if (start < surface.length && parts.length) parts.push({ text: surface.slice(start) });
    if (!parts.length) parts.push(...pieces);
    offset += surface.length;
    const previous = words[words.length - 1];
    const attach =
      previous?.word &&
      ((token.suffix &&
        !tokens[i - 1]?.particle &&
        !/^(です|でし|だ|な|だっ|でしょ)$/u.test(surface)) ||
        /^[っッ]/u.test(surface) ||
        (isWord.test(surface) && /[っッ]$/u.test(previous.parts.at(-1)?.text || '')));
    if (attach) {
      previous.parts.push(...parts);
      previous.romaji = kanaRomaji(previous.parts.map((p) => p.ruby || p.text).join(''));
    } else {
      const spelling = parts.map((p) => p.ruby || p.text).join('');
      words.push({
        parts,
        word: isWord.test(surface),
        romaji: kanaRomaji(spelling, token.particle),
      });
    }
  }
  return words;
}
