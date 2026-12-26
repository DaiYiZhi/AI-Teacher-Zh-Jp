import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReadingToken } from './reading';
import {
  resolveCurriculumWorkspaceRoot,
  type WorkspaceUnitFile,
  type WorkspaceVocabForms,
} from './workspace-bridge';

const HAN_RE = /[\p{Script=Han}々〆]/u;
const KANA_CHAR_RE = /[ぁ-ゖァ-ヶー]/u;

const toHiragana = (value: string): string =>
  value
    .normalize('NFKC')
    .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));

function stripAnnotations(raw: string): string {
  return (raw || '').replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
}

function deriveInflectedReadings(
  word: string,
  reading: string,
  forms: WorkspaceVocabForms,
): [string, string][] {
  const out: [string, string][] = [];
  const cleanWord = stripAnnotations(word);
  const cleanReading = toHiragana(stripAnnotations(reading));
  if (!cleanWord || !cleanReading || !HAN_RE.test(cleanWord)) return out;

  // Find shared kana suffix between cleanWord and cleanReading to extract Kanji stem + stem reading
  let wIdx = cleanWord.length - 1;
  let rIdx = cleanReading.length - 1;
  while (
    wIdx >= 0 &&
    rIdx >= 0 &&
    toHiragana(cleanWord[wIdx]) === cleanReading[rIdx] &&
    !HAN_RE.test(cleanWord[wIdx])
  ) {
    wIdx--;
    rIdx--;
  }
  const kanjiPrefix = cleanWord.slice(0, wIdx + 1);
  const kanaPrefix = cleanReading.slice(0, rIdx + 1);
  if (!kanjiPrefix || !kanaPrefix) return out;

  for (const rawForm of [forms.polite, forms.te, forms.ta, forms.nai]) {
    const surface = stripAnnotations(rawForm);
    if (surface && surface.startsWith(kanjiPrefix)) {
      const tail = toHiragana(surface.slice(kanjiPrefix.length));
      if (/^[ぁ-ゖー]*$/u.test(tail)) {
        out.push([surface, kanaPrefix + tail]);
      }
    }
  }
  return out;
}

/**
 * High-frequency classroom meta-language, names, numbers & conjugated expressions
 * used across Big-Screen slides, dialogues, and teacher instructions.
 */
const CLASSROOM_BASE_LEXICON: [string, string][] = [
  ['皆さん', 'みなさん'],
  ['先生', 'せんせい'],
  ['学生', 'がくせい'],
  ['生徒', 'せいと'],
  ['佐藤', 'さとう'],
  ['田中', 'たなか'],
  ['鈴木', 'すずき'],
  ['高橋', 'たかはし'],
  ['山田', 'やまだ'],
  ['林', 'はやし'],
  ['私', 'わたし'],
  ['僕', 'ぼく'],
  ['今日', 'きょう'],
  ['明日', 'あした'],
  ['昨日', 'きのう'],
  ['毎日', 'まいにち'],
  ['毎回', 'まいかい'],
  ['今回', 'こんかい'],
  ['次回', 'じかい'],
  ['前回', 'ぜんかい'],
  ['一回目', 'いっかいめ'],
  ['二回目', 'にかいめ'],
  ['第1回', 'だいいっかい'],
  ['第2回', 'だいにかい'],
  ['第3回', 'だいさんかい'],
  ['第1問', 'だいいちもん'],
  ['第2問', 'だいにもん'],
  ['第3問', 'だいさんもん'],
  ['第4問', 'だいよんもん'],
  ['第5問', 'だいごもん'],
  ['第6問', 'だいろくもん'],
  ['1番', 'いちばん'],
  ['2番', 'にばん'],
  ['3番', 'さんばん'],
  ['4番', 'よんばん'],
  ['1つ目', 'ひとつめ'],
  ['2つ目', 'ふたつめ'],
  ['3つ目', 'みっつめ'],
  ['4つ目', 'よっつめ'],
  ['一つ', 'ひとつ'],
  ['二つ', 'ふたつ'],
  ['三つ', 'みっつ'],
  ['四つ', 'よっつ'],
  ['一枚', 'いちまい'],
  ['二枚', 'にまい'],
  ['三枚', 'さんまい'],
  ['東京', 'とうきょう'],
  ['大阪', 'おおさか'],
  ['京都', 'きょうと'],
  ['日本', 'にほん'],
  ['日本語', 'にほんご'],
  ['中国', 'ちゅうごく'],
  ['中国語', 'ちゅうごくご'],
  ['英語', 'えいご'],
  ['学校', 'がっこう'],
  ['大学', 'だいがく'],
  ['教室', 'きょうしつ'],
  ['会社', 'かいしゃ'],
  ['会社員', 'かいしゃいん'],
  ['駅', 'えき'],
  ['駅員', 'えきいん'],
  ['電車', 'でんしゃ'],
  ['地下鉄', 'ちかてつ'],
  ['切符', 'きっぷ'],
  ['切手', 'きって'],
  ['機械', 'きかい'],
  ['故障', 'こしょう'],
  ['遅れた', 'おくれた'],
  ['遅れて', 'おくれて'],
  ['遅れます', 'おくれます'],
  ['遅れる', 'おくれる'],
  ['動かない', 'うごかない'],
  ['動きます', 'うごきます'],
  ['動く', 'うごく'],
  ['初めて', 'はじめて'],
  ['始めます', 'はじめます'],
  ['始めましょう', 'はじめましょう'],
  ['始まる', 'はじまる'],
  ['始まります', 'はじまります'],
  ['授業', 'じゅぎょう'],
  ['学習', 'がくしゅう'],
  ['勉強', 'べんきょう'],
  ['復習', 'ふくしゅう'],
  ['予習', 'よしゅう'],
  ['練習', 'れんしゅう'],
  ['練習問題', 'れんしゅうもんだい'],
  ['確認問題', 'かくにんもんだい'],
  ['並べ替え', 'ならべかえ'],
  ['並べ替え問題', 'ならべかえもんだい'],
  ['基本練習', 'きほんれんしゅう'],
  ['問題', 'もんだい'],
  ['質問', 'しつもん'],
  ['正解', 'せいかい'],
  ['答え', 'こたえ'],
  ['答えて', 'こたえて'],
  ['時間', 'じかん'],
  ['黒板', 'こくばん'],
  ['文型', 'ぶんけい'],
  ['例文', 'れいぶん'],
  ['代表文', 'だいひょうぶん'],
  ['会話', 'かいわ'],
  ['言葉', 'ことば'],
  ['漢字', 'かんじ'],
  ['読み方', 'よみかた'],
  ['使い方', 'つかいかた'],
  ['接続', 'せつぞく'],
  ['基本', 'きほん'],
  ['形', 'かたち'],
  ['動詞', 'どうし'],
  ['自動詞', 'じどうし'],
  ['他動詞', 'たどうし'],
  ['形容詞', 'けいようし'],
  ['名詞', 'めいし'],
  ['副詞', 'ふくし'],
  ['助詞', 'じょし'],
  ['辞書形', 'じしょけい'],
  ['普通形', 'ふつうけい'],
  ['丁寧形', 'ていねいけい'],
  ['使役', 'しえき'],
  ['語幹', 'ごかん'],
  ['前', 'まえ'],
  ['後', 'あと'],
  ['次', 'つぎ'],
  ['今', 'いま'],
  ['最後', 'さいご'],
  ['大切', 'たいせつ'],
  ['特別', 'とくべつ'],
  ['正しい', 'ただしい'],
  ['新しい', 'あたらしい'],
  ['少し', 'すこし'],
  ['相談', 'そうだん'],
  ['確認', 'かくにん'],
  ['整理', 'せいり'],
  ['表現', 'ひょうげん'],
  ['場面', 'ばめん'],
  ['違い', 'ちがい'],
  ['意味', 'いみ'],
  ['解説', 'かいせつ'],
  ['文字', 'もじ'],
  ['耳', 'みみ'],
  ['声', 'こえ'],
  ['星', 'ほし'],
  ['場所', 'ばしょ'],
  ['番号', 'ばんごう'],
  ['一文', 'いちぶん'],
  ['一言', 'ひとこと'],
  ['大丈夫', 'だいじょうぶ'],
  ['元気', 'げんき'],
  ['天気', 'てんき'],
  ['仕事', 'しごと'],
  ['電話', 'でんわ'],
  ['部屋', 'へや'],
  ['友達', 'ともだち'],
  ['家族', 'かぞく'],
  ['病院', 'びょういん'],
  ['銀行', 'ぎんこう'],
  ['図書館', 'としょかん'],
  ['買い物', 'かいもの'],
  ['食事', 'しょくじ'],
  ['料理', 'りょうり'],
  ['写真', 'しゃしん'],
  ['映画', 'えいが'],
  ['音楽', 'おんがく'],
  ['旅行', 'りょこう'],
  ['宿題', 'しゅくだい'],
  ['試験', 'しけん'],
  ['辞書', 'じしょ'],
  ['新聞', 'しんぶん'],
  ['雑誌', 'ざっし'],
  ['出して', 'だして'],
  ['出します', 'だします'],
  ['読んで', 'よんで'],
  ['読みます', 'よみます'],
  ['読みましょう', 'よみましょう'],
  ['読む', 'よむ'],
  ['聞いて', 'きいて'],
  ['聞きます', 'ききます'],
  ['聞きましょう', 'ききましょう'],
  ['聞く', 'きく'],
  ['見て', 'みて'],
  ['見ないで', 'みないで'],
  ['見ながら', 'みながら'],
  ['見ます', 'みます'],
  ['見る', 'みる'],
  ['書いて', 'かいて'],
  ['書きます', 'かきます'],
  ['書く', 'かく'],
  ['話して', 'はなして'],
  ['話します', 'はなします'],
  ['話す', 'はなす'],
  ['言って', 'いって'],
  ['言います', 'いいます'],
  ['言う', 'いう'],
  ['行って', 'いって'],
  ['行きます', 'いきます'],
  ['行く', 'いく'],
  ['来て', 'きて'],
  ['来ます', 'きます'],
  ['来る', 'くる'],
  ['食べて', 'たべて'],
  ['食べます', 'たべます'],
  ['食べる', 'たべる'],
  ['飲んで', 'のんで'],
  ['飲みます', 'のみます'],
  ['飲む', 'のむ'],
  ['買って', 'かって'],
  ['買います', 'かいます'],
  ['買う', 'かう'],
  ['使って', 'つかって'],
  ['使います', 'つかいます'],
  ['使う', 'つかう'],
  ['作って', 'つくって'],
  ['作ります', 'つくります'],
  ['作る', 'つくる'],
  ['待って', 'まって'],
  ['待ちます', 'まちます'],
  ['待つ', 'まつ'],
  ['持って', 'もって'],
  ['持ちます', 'もちます'],
  ['持つ', 'もつ'],
  ['帰って', 'かえって'],
  ['帰ります', 'かえります'],
  ['帰る', 'かえる'],
  ['考えて', 'かんがえて'],
  ['考えながら', 'かんがえながら'],
  ['考えます', 'かんがえます'],
  ['覚えて', 'おぼえて'],
  ['覚えます', 'おぼえます'],
  ['比べて', 'くらべて'],
  ['比べましょう', 'くらべましょう'],
  ['選んで', 'えらんで'],
  ['並べて', 'ならべて'],
  ['入って', 'はいって'],
  ['入る', 'はいる'],
  ['気をつけて', 'きをつけて'],
  ['繰り返して', 'くりかえして'],
  ['教えて', 'おしえて'],
  ['詳しく', 'くわしく'],
  ['助かりました', 'たすかりました'],
  ['頑張りました', 'がんばりました'],
  ['頑張りましょう', 'がんばりましょう'],
  ['お疲れ様でした', 'おつかれさまでした'],
  ['何々', 'なになに'],
  ['何', 'なに'],
  ['誰', 'だれ'],
  ['方', 'かた'],
  ['件', 'けん'],
  ['点', 'てん'],
  ['表', 'ひょう'],
  ['文', 'ぶん'],
];

interface LexiconCache {
  entries: Map<string, string>;
  maxKeyLen: number;
}

let cachedLexicon: LexiconCache | null = null;

function getLexicon(): LexiconCache {
  if (cachedLexicon) return cachedLexicon;
  const entries = new Map<string, string>();
  let maxKeyLen = 1;

  const register = (surfaceRaw: string, readingRaw: string, overwrite = false) => {
    const surface = stripAnnotations(surfaceRaw);
    const reading = toHiragana(stripAnnotations(readingRaw)).replace(/\s+/gu, '');
    if (!surface || !reading || !HAN_RE.test(surface) || HAN_RE.test(reading)) return;
    if (!/^[ぁ-ゖー0-9]+$/u.test(reading)) return;
    if (!overwrite && entries.has(surface)) return;
    entries.set(surface, reading);
    if (surface.length > maxKeyLen) maxKeyLen = surface.length;
  };

  // 1. Load all JLPT N5 -> N1 curriculum vocabulary + verified inflections + single-kanji fallbacks
  const wsRoot = resolveCurriculumWorkspaceRoot();
  if (wsRoot) {
    for (const lvl of ['N5', 'N4', 'N3', 'N2', 'N1']) {
      const dir = path.join(wsRoot, 'curriculum', lvl);
      if (!existsSync(dir)) continue;
      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort();
      for (const file of files) {
        try {
          const unit = JSON.parse(readFileSync(path.join(dir, file), 'utf-8')) as WorkspaceUnitFile;
          for (const v of unit.vocab || []) {
            if (!v.word || !v.reading) continue;
            register(v.word, v.reading);
            if (v.forms) {
              for (const [fSurf, fKana] of deriveInflectedReadings(v.word, v.reading, v.forms)) {
                register(fSurf, fKana);
              }
            }
          }
          for (const k of unit.kanji || []) {
            for (const w of k.words || []) {
              const m = /^([\p{Script=Han}々〆]+[ぁ-ゖ]*)[（(]([ぁ-ゖァ-ヶー]+)[）)]$/u.exec(w.trim());
              if (m) register(m[1], m[2]);
            }
            if (k.character && !entries.has(k.character)) {
              const kunClean = k.kunyomi?.[0]?.replace(/[.．-].*$/u, '') || '';
              const onClean = k.onyomi?.[0] || '';
              const fallbackKana = toHiragana(kunClean || onClean);
              if (fallbackKana) register(k.character, fallbackKana);
            }
          }
        } catch {
          /* Skip malformed file cleanly */
        }
      }
    }
  }

  // 2. Classroom base lexicon overrides ambiguous single-kanji defaults (e.g. 今日 -> きょう, 私 -> わたし)
  for (const [surf, kana] of CLASSROOM_BASE_LEXICON) {
    register(surf, kana, true);
  }

  cachedLexicon = { entries, maxKeyLen: Math.min(maxKeyLen, 16) };
  return cachedLexicon;
}

const SUFFIX_RE = /^(?:ます|ました|ません|ましょう|ない|なかった|たい|た|て|だ|です|でした|でしょ|でしょう)/u;

/**
 * Pure Node.js offline Japanese tokenizer & Kanji->Hiragana converter backed by the
 * full 11,149-item JLPT curriculum + conjugated verb/adjective forms + classroom lexicon.
 * Guarantees furigana (`<rt>`) and Romaji work even when Python speech server (18765) is offline.
 */
export function tokenizeJapaneseOffline(text: string): ReadingToken[] {
  if (!text) return [];
  const { entries, maxKeyLen } = getLexicon();
  const tokens: ReadingToken[] = [];
  let idx = 0;

  while (idx < text.length) {
    const ch = text[idx];

    // Preserve quiz blanks verbatim so fill-in-the-blank stems stay intact
    if ((ch === '（' || ch === '(') && /^[（(][\s　_＿]*[）)]/u.test(text.slice(idx))) {
      const m = /^[（(][\s　_＿]*[）)]/u.exec(text.slice(idx))!;
      tokens.push({ text: m[0] });
      idx += m[0].length;
      continue;
    }

    // Try longest dictionary match starting at idx when a Kanji or digit+counter starts here
    if (HAN_RE.test(ch) || (/[0-9]/u.test(ch) && idx + 1 < text.length && HAN_RE.test(text[idx + 1]))) {
      let matchedLen = 0;
      let matchedKana = '';
      const upper = Math.min(maxKeyLen, text.length - idx);
      for (let len = upper; len >= 1; len--) {
        const cand = text.slice(idx, idx + len);
        const hit = entries.get(cand);
        if (hit) {
          matchedLen = len;
          matchedKana = hit;
          break;
        }
      }
      if (matchedLen > 0) {
        tokens.push({ text: text.slice(idx, idx + matchedLen), kana: matchedKana });
        idx += matchedLen;
        continue;
      }
      // Single unresolved Kanji character fallback
      tokens.push({ text: ch });
      idx += 1;
      continue;
    }

    // Particles は / へ / を (when preceded by a word character)
    if (idx > 0 && (ch === 'は' || ch === 'へ' || ch === 'を')) {
      const prev = text[idx - 1];
      const next = text[idx + 1] || '';
      // Treat standalone particle (not the start of はじめて / へん / はい)
      if (
        ch === 'を' ||
        HAN_RE.test(prev) ||
        (KANA_CHAR_RE.test(prev) && !/^(?:じめ|い|や|な|し|っきり)/u.test(text.slice(idx + 1)))
      ) {
        if (!(ch === 'は' && idx === 0) && !(ch === 'は' && /[、。「『\s]/u.test(prev) && KANA_CHAR_RE.test(next))) {
          tokens.push({ text: ch, particle: true });
          idx += 1;
          continue;
        }
      }
    }

    // Pure Kana runs (splitting out grammatical suffixes after a Kanji token for clean word grouping)
    if (KANA_CHAR_RE.test(ch)) {
      if (tokens.length > 0 && HAN_RE.test(tokens[tokens.length - 1].text)) {
        const suf = SUFFIX_RE.exec(text.slice(idx));
        if (suf) {
          tokens.push({ text: suf[0], suffix: true });
          idx += suf[0].length;
          continue;
        }
      }
      let end = idx + 1;
      while (end < text.length && KANA_CHAR_RE.test(text[end]) && !/^[はへを]$/u.test(text[end])) {
        end++;
      }
      tokens.push({ text: text.slice(idx, end) });
      idx = end;
      continue;
    }

    // Punctuation, whitespace, Latin, digits
    let end = idx + 1;
    while (
      end < text.length &&
      !HAN_RE.test(text[end]) &&
      !KANA_CHAR_RE.test(text[end])
    ) {
      end++;
    }
    tokens.push({ text: text.slice(idx, end) });
    idx = end;
  }

  return tokens;
}

export function convertKanjiToKanaOffline(text: string): string {
  return tokenizeJapaneseOffline(text)
    .map((t) => t.kana || t.text)
    .join('');
}
