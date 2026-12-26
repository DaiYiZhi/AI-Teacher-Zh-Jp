import { describe, expect, it } from 'vitest';
import { readingWords, readingSource, kanaRomaji } from '@/lib/japanese-classroom/reading';
import {
  convertKanjiToKanaOffline,
  tokenizeJapaneseOffline,
} from '@/lib/japanese-classroom/server-ja-tokenizer';

describe('Japanese classroom reading aids', () => {
  it('handles contracted syllables, double consonants, long vowels and particles', () => {
    for (const [kana, latin] of Object.entries({
      かいしゃいん: 'kaishain',
      きっぷ: 'kippu',
      しんよう: "shin'you",
      がっこう: 'gakkou',
      ちょっと: 'chotto',
      まっちゃ: 'matcha',
      こんにちは: 'konnichiwa',
      しゅっちょう: 'shutchou',
      じゅぎょう: 'jugyou',
      コーヒー: 'koohii',
      ティッシュ: 'tisshu',
      へや: 'heya',
      はな: 'hana',
    }))
      expect(kanaRomaji(kana), kana).toBe(latin);
    expect(kanaRomaji('は')).toBe('ha');
    expect(kanaRomaji('は', true)).toBe('wa');
    expect(kanaRomaji('へ', true)).toBe('e');
    expect(kanaRomaji('を', true)).toBe('o');
  });
  it('keeps dictionary boundaries, groups inflections and puts ruby on kanji only', () => {
    const text = '私は学校へ行きます。';
    const words = readingWords(readingSource(text), 'わたしは がっこうへ いきます。', [
      { text: '私', kana: 'わたし' },
      { text: 'は', particle: true },
      { text: '学校', kana: 'がっこう' },
      { text: 'へ', particle: true },
      { text: '行き', kana: 'いき' },
      { text: 'ます', suffix: true },
      { text: '。' },
    ]);
    expect(words.map((w) => w.romaji)).toEqual(['watashi', 'wa', 'gakkou', 'e', 'ikimasu', '']);
    const parts = words.flatMap((w) => w.parts);
    expect(parts.map((p) => p.text).join('')).toBe(text);
    expect(parts.filter((p) => p.ruby)).toEqual([
      { text: '私', ruby: 'わたし' },
      { text: '学校', ruby: 'がっこう' },
      { text: '行', ruby: 'い' },
    ]);
    const compound = readingWords(readingSource('日本語学校'), 'にほんごがっこう', [
      { text: '日本語', kana: 'にほんご' },
      { text: '学校', kana: 'がっこう' },
    ]);
    expect(compound.map((w) => w.romaji)).toEqual(['nihongo', 'gakkou']);
  });
  it('respects supplied and inline readings over ambiguous dictionary entries', () => {
    const parts = readingWords(readingSource('今日'), 'きょう', [
      { text: '今日', kana: 'こんにち' },
    ]);
    expect(parts[0].romaji).toBe('kyou');
    const mixed = readingSource('初（はじ）めて、{切符|きっぷ}を買う（かう）。');
    expect(mixed.text).toBe('初めて、切符を買う。');
    expect(
      readingWords(mixed)
        .flatMap((w) => w.parts)
        .filter((p) => p.ruby)
        .map((p) => p.ruby),
    ).toEqual(['はじ', 'きっぷ', 'か']);
  });
  it('preserves spaces, sentence punctuation and blanks when only a lesson reading is available', () => {
    const raw = '東京は 初めて（　）です。';
    const words = readingWords(readingSource(raw), 'とうきょうは はじめて（　）です。', [
      { text: 'wrong' },
    ]);
    const parts = words.flatMap((w) => w.parts);
    expect(parts.map((p) => p.text).join('')).toBe(raw);
    expect(parts.filter((p) => p.ruby).map((p) => p.ruby)).toEqual(['とうきょう', 'はじ']);
    expect(readingWords(readingSource('駅'), '名词 + に')[0].romaji).toBe('');
    expect(readingWords(readingSource('故障'), '故障')[0].romaji).toBe('');
  });

  it('produces romaji for grammar wave-prefixes, okurigana dots, counters, and kana tails even before dictionary load', () => {
    expect(kanaRomaji('〜んです')).toBe('ndesu');
    expect(kanaRomaji('い.く')).toBe('iku');
    expect(kanaRomaji('2まい')).toBe('2mai');

    // Before dictionary resolves, pure-kana segments & okurigana still render romaji immediately
    const preDict = readingWords(readingSource('今日電車が遅れたんです。'));
    expect(preDict.some((w) => w.romaji.includes('ndesu') || w.romaji === 'ga')).toBe(true);
  });

  it('annotates Kanji furigana and Romaji offline via the JLPT curriculum + classroom tokenizer when speech daemon is offline', () => {
    const sentence = 'すみません、今日電車が遅れたんです。切手を二枚ください。';
    const tokens = tokenizeJapaneseOffline(sentence);
    expect(tokens.map((t) => t.text).join('')).toBe(sentence);
    const words = readingWords(readingSource(sentence), undefined, tokens);
    const rubies = words.flatMap((w) => w.parts).filter((p) => p.ruby);
    expect(rubies).toEqual(
      expect.arrayContaining([
        { text: '今日', ruby: 'きょう' },
        { text: '電車', ruby: 'でんしゃ' },
        { text: '遅', ruby: 'おく' },
        { text: '切手', ruby: 'きって' },
        { text: '二枚', ruby: 'にまい' },
      ]),
    );
    expect(words.map((w) => w.romaji).filter(Boolean)).toEqual([
      'sumimasen',
      'kyou',
      'densha',
      'ga',
      'okureta',
      'ndesu',
      'kitte',
      'o',
      'nimai',
      'kudasai',
    ]);
    expect(convertKanjiToKanaOffline('東京は初めて（　）です。')).toBe('とうきょうははじめて（　）です。');
  });
});
