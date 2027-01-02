import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isCleanJapaneseScript } from '../lecture-course';
import type { WorkspaceVocabForms } from '../workspace-bridge';

const LEVEL_RANK: Record<string, number> = {
  N0: 1,
  N5: 2,
  N4: 3,
  N3: 4,
  N2: 5,
  N1: 6,
};

const RANK_TO_LEVEL: Record<number, string> = {
  1: 'N0',
  2: 'N5',
  3: 'N4',
  4: 'N3',
  5: 'N2',
  6: 'N1',
};

const FOUNDATIONAL_ALLOWLIST = new Set([
  // Pronouns, demonstratives, interrogatives, basic classroom greetings
  '私', 'わたし', '僕', 'ぼく', 'あなた', '彼', '彼女', '私たち', 'みんな', '皆さん', 'みなさん',
  'これ', 'それ', 'あれ', 'どれ', 'この', 'その', 'あの', 'どの', 'ここ', 'そこ', 'あそこ', 'どこ',
  'こちら', 'そちら', 'あちら', 'どちら', '何', 'なに', 'なん', '誰', 'だれ', 'いつ', 'どう', 'どうして', 'なぜ', 'いくら', 'いくつ',
  'はい', 'いいえ', 'ええ', 'そう', 'じゃあ', 'では', 'でも', 'しかし', 'そして', 'それから', 'また', 'まだ', 'もう', 'すぐ', 'ちょっと', '少し', 'とても', 'よく', 'いつも', '毎日', '時々',
  'すみません', 'ありがとう', 'ありがとうございます', 'お願いします', 'おねがいします', 'こんにちは', 'こんばんは', 'おはよう', '失礼', 'どうぞ', '大丈夫', '分かりました', 'わかりました', 'お疲れ様', 'はじめまして', '初めまして',
  // Common people, places, time, everyday nouns (N5 core)
  '人', 'ひと', '方', 'かた', '友達', '友だち', 'ともだち', '先生', 'せんせい', '学生', 'がくせい', '家族', 'かぞく', '父', '母', '兄', '姉', '弟', '妹', '子供', '子ども', '男', '女', '会社員', '留学生', '客', 'お客様', '駅員', '店員',
  '林', '佐藤', '田中', '鈴木', '高橋', '山田', '森', '李', '王', '東京', 'とうきょう', '大阪', '京都', '日本', 'にほん', '中国', 'ちゅうごく', '日本語', 'にほんご', '中国語', '英語',
  '今日', 'きょう', '明日', 'あした', '昨日', 'きのう', '今朝', '今夜', '朝', '昼', '夜', '晩', '今', 'いま', '毎日', '毎週', '毎月', '毎年', '今週', '来週', '先週', '今年', '来年', '去年', '時間', 'じかん', '分', '時', '日', '月', '年', '週', '曜日', '月曜', '火曜', '水曜', '木曜', '金曜', '土曜', '日曜',
  '家', 'いえ', 'うち', '部屋', 'へや', '学校', 'がっこう', '大学', 'だいがく', '教室', 'きょうしつ', '図書館', 'としょかん', '会社', 'かいしゃ', '駅', 'えき', '空港', '店', 'みせ', '喫茶店', '病院', '公園', 'こうえん', '道', 'みち', '町', '国', '所', 'ところ', '場所', 'ばしょ', '窓口', '入口', '出口', '前', '後', '上', '下', '中', '外', '右', '左', '隣', '近く',
  '電車', 'でんしゃ', '地下鉄', 'ちかてつ', 'バス', '車', 'くるま', '自転車', '飛行機', '切符', 'きっぷ', 'お金', 'おかね', '円', '水', 'みず', 'お茶', 'おちゃ', 'ご飯', 'ごはん', 'パン', '本', 'ほん', '紙', 'かみ', '手紙', '新聞', '辞書', '時計', '傘', 'かさ', '服', '上着', '靴', '鞄', 'かばん', '机', 'つくえ', '椅子', 'いす', '携帯', '電話', '写真', '映画', '音楽', '仕事', '休み', '勉強', '練習', '授業', '問題', '質問', '答え', '言葉', '意味', '名前', 'なまえ', '天気', '雨', 'あめ', '雪', '風', '空', '海', '山', '猫', '犬', '花', '木', 'りんご',
  // Core verbs & adjectives
  'ある', 'いる', 'する', 'なる', '行く', 'いく', '来る', 'くる', '帰る', 'かえる', '見る', 'みる', '聞く', 'きく', '話す', 'はなす', '言う', 'いう', '読む', 'よむ', '書く', 'かく', '食べる', 'たべる', '飲む', 'のむ', '買う', 'かう', '売る', 'うる', '使う', 'つかう', '作る', 'つくる', '持つ', 'もつ', '待つ', 'まつ', '会う', 'あう', '入る', 'はいる', '出る', 'でる', '乗る', 'のる', '降りる', '着く', 'つく', '歩く', 'あるく', '走る', '休む', '寝る', '起きる', '分かる', 'わかる', '知る', 'しる', '思う', 'おもう', '教える', 'おしえる', '習う', '学ぶ', '働く', '遊ぶ', '借りる', '貸す', '返す', '開ける', '閉める', '始める', '終わる', '忘れる', '覚える', '出す', '入れる', '置く', '取る', '消す', 'つける', '止まる', '曲がる', '急ぐ', '探す', '手伝う', '調べる', '困る', '助かる', '助ける', '決める', '降る', '吹く', '撮る', '着る', '脱ぐ', '払う', '送る', '届く', '迎える', '直す', '変える', '変わる', '残る', '続く', '遅れる', '集める', '渡す', '並べる', '開く', '閉まる', 'なくす', '始まる',
  '大きい', '小さい', '高い', '安い', '長い', '短い', '新しい', '古い', '良い', 'いい', 'よい', '悪い', '早い', '速い', '遅い', '多い', '少ない', '近い', '遠い', '熱い', '暑い', '寒い', '冷たい', '暖かい', '涼しい', '重い', '軽い', '難しい', '易しい', '楽しい', '嬉しい', '悲しい', '忙しい', '美味しい', 'おいしい', '赤い', '青い', '白い', '黒い', '暗い', '明るい', '広い', '狭い', '強い', '弱い', '痛い', '眠い', '欲しい', 'ほしい', '好き', 'すき', '嫌い', 'きれい', '綺麗', '静か', 'しずか', '賑やか', '元気', 'げんき', '便利', 'べんり', '不便', '親切', '上手', '下手', '簡単', '大切', '大事', '必要', '本当', '大丈夫', '同じ', '違う', '特別', '普通', '初めて', '初めて', '一番', '一緒', '全部', '半分', '本当',
  // Functional / classroom meta expressions
  'です', 'ます', 'でした', 'ました', 'ません', 'ませんでした', 'ましょう', 'ください', 'なさい', 'ございます', 'でしょう', 'だろう', 'らしい', 'みたい', 'ようだ', 'そうです', 'こと', 'もの', 'とき', 'ため', 'まま', 'ほう', 'よう', 'わけ', 'はず', 'つもり', 'くらい', 'ぐらい', 'ほど', 'だけ', 'しか', 'ばかり', 'まで', 'から', 'より', 'ので', 'のに', 'ても', 'でも', 'けど', 'けれど', 'なら', 'たら', 'ながら', 'たり', 'とか', 'など', 'って', 'という', 'ねえ', 'よね', 'かな', 'かしら', 'しょう', '先に', 'ことに', '何分', '何時', '何日', '何円', '場面', '形', 'かたち', '選ぶ', 'えらぶ', '比べる', 'くらべる', '接続', '文型', '例文', '黒板', '確認', '説明', '表現', '会話', '音声', '正しい', '間違い', '理由', '気持ち', '使い方', '丁寧', '自然',
  // Common numbers & counters
  '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万', '番', '第', '個', '枚', '本', '冊', '杯', '台', '回', '度', '人', '歳', 'つ', '一つ', '二つ', '三つ', '四つ', '五つ', '六つ', '七つ', '八つ', '九つ', '十', '一人', '二人', '一緒',
]);

const KANJI_RE = /[\p{Script=Han}々〆]/u;
const KANA_ONLY_RE = /^[ぁ-ゖァ-ヶー]+$/u;
const wordSegmenter = new Intl.Segmenter('ja', { granularity: 'word' });

const cachedIndexRank = new Map<string, Map<string, number>>();

function getLexiconRankMap(curriculumRoot: string): Map<string, number> {
  const cached = cachedIndexRank.get(curriculumRoot);
  if (cached) return cached;
  const map = new Map<string, number>();
  const indexFile = path.join(curriculumRoot, 'curriculum', 'item_index.json');
  if (existsSync(indexFile)) {
    const raw = JSON.parse(readFileSync(indexFile, 'utf8')) as Record<
      string,
      { level?: string; kind?: string; label?: string; reading?: string }
    >;
    for (const meta of Object.values(raw)) {
      if (meta.kind !== 'vocab' && meta.kind !== 'grammar') continue;
      const rank = LEVEL_RANK[meta.level || ''] ?? 0;
      if (!rank) continue;
      if (meta.kind === 'vocab') {
        const label = (meta.label || '').replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
        if (label) {
          const prev = map.get(label);
          if (!prev || rank < prev) map.set(label, rank);
        }
        const reading = (meta.reading || '').trim();
        if (reading && reading.length >= 2) {
          const prev = map.get(reading);
          if (!prev || rank < prev) map.set(reading, rank);
        }
      }
    }
  }
  cachedIndexRank.set(curriculumRoot, map);
  return map;
}

const toHiragana = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[ァ-ヶ]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 96));

function godanStemMap(lastChar: string): {
  a: string;
  i: string;
  e: string;
  o: string;
  te: string;
  ta: string;
} | null {
  const table: Record<string, [string, string, string, string, string, string]> = {
    う: ['わ', 'い', 'え', 'お', 'って', 'った'],
    つ: ['た', 'ち', 'て', 'と', 'って', 'った'],
    る: ['ら', 'り', 'れ', 'ろ', 'って', 'った'],
    む: ['ま', 'み', 'め', 'も', 'んで', 'んだ'],
    ぶ: ['ば', 'び', 'べ', 'ぼ', 'んで', 'んだ'],
    ぬ: ['な', 'に', 'ね', 'の', 'んで', 'んだ'],
    く: ['か', 'き', 'け', 'こ', 'いて', 'いた'],
    ぐ: ['が', 'ぎ', 'げ', 'ご', 'いで', 'いだ'],
    す: ['さ', 'し', 'せ', 'そ', 'して', 'した'],
  };
  const row = table[lastChar];
  if (!row) return null;
  return { a: row[0], i: row[1], e: row[2], o: row[3], te: row[4], ta: row[5] };
}

function generateLemmaCandidatesFromSurface(surface: string): string[] {
  const s = surface.trim();
  const out = new Set<string>([s]);
  if (s.length < 2) return [...out];
  const iToU: Record<string, string> = {
    い: 'う',
    ち: 'つ',
    り: 'る',
    み: 'む',
    び: 'ぶ',
    に: 'ぬ',
    き: 'く',
    ぎ: 'ぐ',
    し: 'す',
  };
  const aToU: Record<string, string> = {
    わ: 'う',
    た: 'つ',
    ら: 'る',
    ま: 'む',
    ば: 'ぶ',
    な: 'ぬ',
    か: 'く',
    が: 'ぐ',
    さ: 'す',
  };
  const lastCh = s[s.length - 1];
  const stemCh = s.slice(0, -1);
  if (KANJI_RE.test(stemCh) && iToU[lastCh]) {
    out.add(stemCh + iToU[lastCh]);
    out.add(s + 'る');
  }
  if (KANJI_RE.test(stemCh) && /[えけげてせぜねべめれ]$/u.test(lastCh)) {
    out.add(s + 'る');
  }
  const suffixes: [string, string[]][] = [
    ['ませんでした', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['ました', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['ません', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['ましょう', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['ます', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['なかった', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す', 'い']],
    ['ないで', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す']],
    ['ない', ['る', 'う', 'つ', 'む', 'ぶ', 'ぬ', 'く', 'ぐ', 'す', 'い']],
    ['かった', ['い']],
    ['くない', ['い']],
    ['くて', ['い']],
    ['って', ['う', 'つ', 'る']],
    ['った', ['う', 'つ', 'る']],
    ['んで', ['む', 'ぶ', 'ぬ']],
    ['んだ', ['む', 'ぶ', 'ぬ']],
    ['いて', ['く']],
    ['いた', ['く']],
    ['いで', ['ぐ']],
    ['いだ', ['ぐ']],
    ['して', ['す', 'する']],
    ['した', ['す', 'する']],
    ['て', ['る']],
    ['た', ['る']],
  ];
  for (const [suf, endings] of suffixes) {
    if (!s.endsWith(suf) || s.length <= suf.length) continue;
    const stem = s.slice(0, -suf.length);
    for (const end of endings) {
      if (end === 'する') out.add(stem + 'する');
      else if (suf.startsWith('ま') && stem.length >= 1) {
        const last = stem[stem.length - 1];
        if (iToU[last]) out.add(stem.slice(0, -1) + iToU[last]);
        out.add(stem + 'る');
      } else if (suf.startsWith('な') && stem.length >= 1) {
        const last = stem[stem.length - 1];
        if (aToU[last]) out.add(stem.slice(0, -1) + aToU[last]);
        out.add(stem + 'る');
      } else {
        out.add(stem + end);
      }
    }
  }
  return [...out];
}

export function generateInflectedSurfaceForms(
  word: string,
  reading: string,
  forms?: WorkspaceVocabForms,
): Set<string> {
  const result = new Set<string>();
  const add = (s?: string) => {
    const clean = (s || '').replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
    if (!clean) return;
    result.add(clean);
    result.add(toHiragana(clean));
  };
  add(word);
  add(reading);
  if (forms) {
    add(forms.polite);
    add(forms.te);
    add(forms.ta);
    add(forms.nai);
    const stemMasu = forms.polite.endsWith('ます') ? forms.polite.slice(0, -2) : '';
    if (stemMasu) {
      add(stemMasu);
      add(stemMasu + 'ません');
      add(stemMasu + 'ました');
      add(stemMasu + 'ませんでした');
      add(stemMasu + 'ましょう');
      add(stemMasu + 'たい');
      add(stemMasu + 'たかった');
      add(stemMasu + 'たくない');
      add(stemMasu + 'たいです');
      add(stemMasu + 'ながら');
    }
    const stemTe = forms.te.endsWith('て') || forms.te.endsWith('で') ? forms.te.slice(0, -1) : '';
    if (forms.te.endsWith('て')) {
      add(forms.te + 'いる');
      add(forms.te + 'います');
      add(forms.te + 'いた');
      add(forms.te + 'いました');
      add(forms.te + 'みる');
      add(forms.te + 'みた');
      add(forms.te + 'しまう');
      add(forms.te + 'しまった');
      add(forms.te + 'しまいます');
      add(forms.te + 'しまいました');
      add(forms.te + 'ください');
    } else if (forms.te.endsWith('で')) {
      add(forms.te + 'いる');
      add(forms.te + 'います');
      add(forms.te + 'いた');
      add(forms.te + 'いました');
      add(forms.te + 'みる');
      add(forms.te + 'みた');
      add(forms.te + 'しまう');
      add(forms.te + 'しまった');
      add(forms.te + 'しまいます');
      add(forms.te + 'しまいました');
      add(forms.te + 'ください');
    }
    if (forms.ta) {
      add(forms.ta + 'ら');
      add(forms.ta + 'り');
      add(forms.ta + 'ばかり');
      add(forms.ta + 'こと');
    }
    if (forms.nai.endsWith('ない')) {
      const naiStem = forms.nai.slice(0, -1);
      add(naiStem + 'かった');
      add(naiStem + 'く');
      add(naiStem + 'くて');
      add(naiStem + 'ければ');
      add(forms.nai + 'で');
    }
    if (stemTe && word.endsWith('い') && forms.te.endsWith('くて')) {
      add(stemTe + 'さ');
      add(stemTe + 'く');
    }
  }
  const cleanWord = word.replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
  if (cleanWord === '行く' || cleanWord === 'いく') {
    ['行きます', '行って', '行った', '行かない', '行かなかった', '行けば', '行こう', '行ける', '行きたい'].forEach(add);
  } else if (cleanWord === '来る' || cleanWord === 'くる') {
    ['来ます', '来て', '来た', '来ない', '来なかった', '来れば', '来よう', '来られる', '来たい'].forEach(add);
  } else if (cleanWord === 'する' || cleanWord.endsWith('する')) {
    const pre = cleanWord.slice(0, -2);
    ['します', 'して', 'した', 'しない', 'しなかった', 'すれば', 'しよう', 'できる', 'される', 'させる', 'したい', 'し', 'せず'].forEach(
      (s) => add(pre + s),
    );
  } else if (cleanWord.length >= 2) {
    const last = cleanWord[cleanWord.length - 1];
    const stem = cleanWord.slice(0, -1);
    if (last === 'い') {
      ['く', 'くて', 'くない', 'くなかった', 'かった', 'かったら', 'ければ', 'さ', 'そうです', 'そうだ'].forEach(
        (s) => add(stem + s),
      );
    } else if (last === 'る') {
      // Cover both Ichidan and Godan possibilities gracefully
      ['ます', 'ません', 'ました', 'て', 'た', 'たら', 'ない', 'なかった', 'よう', 'れば', 'られる', 'させる', 'たい'].forEach(
        (s) => add(stem + s),
      );
    }
    const g = godanStemMap(last);
    if (g) {
      add(stem + g.i + 'ます');
      add(stem + g.i + 'ません');
      add(stem + g.i + 'ました');
      add(stem + g.i + 'たい');
      add(stem + g.i + 'たかった');
      add(stem + g.te);
      add(stem + g.ta);
      add(stem + g.ta + 'ら');
      add(stem + g.a + 'ない');
      add(stem + g.a + 'なかった');
      add(stem + g.a + 'れる');
      add(stem + g.a + 'せる');
      add(stem + g.e + 'ば');
      add(stem + g.e + 'る');
      add(stem + g.o + 'う');
    }
  }
  return result;
}

export function matchesVocabLemma(
  surface: string,
  word: string,
  reading: string,
  forms?: WorkspaceVocabForms,
): boolean {
  const norm = (s: string) => toHiragana(s.normalize('NFKC').replace(/\s+/gu, ''));
  const target = norm(surface);
  if (!target) return false;
  const accepted = generateInflectedSurfaceForms(word, reading, forms);
  for (const cand of accepted) {
    if (norm(cand) === target) return true;
  }
  return false;
}

/**
 * Extracts a blanked target span from a sentence.
 * Supports explicit bracket marking (`日曜日に公園[に]行きます。` or full-width `［に］`)
 * so repeated particles like `に`/`で`/`は` never fail the legacy `split(key).length === 2` check.
 */
export function extractTargetBlank(input: {
  markedJa?: string | null;
  ja?: string | null;
  key?: string | null;
  occurrence?: number | null;
}): { fullJa: string; maskedJa: string; key: string } | { error: string } {
  const marked = (input.markedJa ?? '').trim();
  if (marked && /[\[\［]/.test(marked)) {
    const normalized = marked.replace(/［/gu, '[').replace(/］/gu, ']');
    const matches = [...normalized.matchAll(/\[([^\[\]]+)\]/gu)];
    if (matches.length !== 1) {
      return { error: 'markedJa 必须且只能包含一对 [目标词块] 方括号标记。' };
    }
    const m = matches[0];
    const key = m[1].trim();
    if (!key) return { error: '方括号内的挖空目标不能为空。' };
    const start = m.index!;
    const fullJa = normalized.slice(0, start) + key + normalized.slice(start + m[0].length);
    const maskedJa = normalized.slice(0, start) + '（　）' + normalized.slice(start + m[0].length);
    if (fullJa.trim() === key) return { error: '挖空目标不能等于整句本身。' };
    return { fullJa, maskedJa, key };
  }

  const ja = (input.ja ?? '').trim();
  const key = (input.key ?? '').trim();
  if (!ja || !key) return { error: '缺少完整日文原句或目标挖空词块。' };

  const parts = ja.split(key);
  if (parts.length < 2) {
    return { error: 'key 必须原样出现在日文原句 ja 中（或用 markedJa 的 [目标] 标出挖空位置）。' };
  }
  if (parts.length === 2) {
    if (ja === key) return { error: '挖空目标不能等于整句本身。' };
    return { fullJa: ja, maskedJa: ja.replace(key, '（　）'), key };
  }

  // Repeated occurrence in sentence (e.g. particle `に` or `で`).
  const occ = input.occurrence ?? 0;
  if (occ >= 1 && occ <= parts.length - 1) {
    let pos = -1;
    let searchFrom = 0;
    for (let i = 0; i < occ; i++) {
      pos = ja.indexOf(key, searchFrom);
      searchFrom = pos + key.length;
    }
    if (pos >= 0) {
      return {
        fullJa: ja,
        maskedJa: ja.slice(0, pos) + '（　）' + ja.slice(pos + key.length),
        key,
      };
    }
  }
  return {
    error: `「${key}」在句中出现了 ${parts.length - 1} 次。请改用 markedJa 用 [目标] 精确标出要挖空的那一处（例如：日曜日に公園[${key}]行きます。）。`,
  };
}

export interface LexicalAuditResult {
  complianceRate: number;
  totalCheckedTokens: number;
  outOfLevelTokens: { token: string; detectedLevel: string; contextJa: string }[];
  dirtyScriptLines: string[];
}

export function auditLexicalCompliance(
  textsJa: string[],
  targetLevel: string,
  curriculumRoot: string,
  extraAllowedWords?: Iterable<string>,
): LexicalAuditResult {
  const maxRank = LEVEL_RANK[targetLevel.trim().toUpperCase()] ?? 6;
  const rankMap = getLexiconRankMap(curriculumRoot);
  const allowed = new Set<string>(FOUNDATIONAL_ALLOWLIST);
  if (extraAllowedWords) {
    for (const w of extraAllowedWords) {
      const clean = (w || '').replace(/（[^）]*）|\([^)]*\)/gu, '').trim();
      if (clean) {
        allowed.add(clean);
        allowed.add(toHiragana(clean));
      }
    }
  }

  const outOfLevelTokens: LexicalAuditResult['outOfLevelTokens'] = [];
  const dirtyScriptLines: string[] = [];
  const seenViolations = new Set<string>();
  let totalCheckedTokens = 0;
  let violatingTokens = 0;

  for (const rawText of textsJa) {
    const text = (rawText || '').trim();
    if (!text) continue;
    if (!isCleanJapaneseScript(text)) {
      dirtyScriptLines.push(text.slice(0, 80));
    }

    // For N1 lessons, all JLPT N0-N1 vocabulary is in-scope.
    if (maxRank >= 6) continue;

    const segments = [...wordSegmenter.segment(text)];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg.isWordLike) continue;
      const token = seg.segment.trim();
      if (!token) continue;
      const hasKanji = KANJI_RE.test(token);
      if (!hasKanji && (!KANA_ONLY_RE.test(token) || token.length < 3)) continue;

      totalCheckedTokens++;

      // Reconstruct kanji verb/adj stems split by Intl.Segmenter from okurigana/auxiliaries
      const candidateSet = new Set<string>(generateLemmaCandidatesFromSurface(token));
      const next1 = segments[i + 1]?.isWordLike ? segments[i + 1].segment.trim() : '';
      const next2 = segments[i + 2]?.isWordLike ? segments[i + 2].segment.trim() : '';
      if (hasKanji && next1 && /^[ぁ-ゖ]+$/u.test(next1)) {
        for (const c of generateLemmaCandidatesFromSurface(token + next1)) candidateSet.add(c);
        if (next2 && /^[ぁ-ゖ]+$/u.test(next2)) {
          for (const c of generateLemmaCandidatesFromSurface(token + next1 + next2)) {
            candidateSet.add(c);
          }
        }
        if (/^(ま|た|て|な)/u.test(next1)) {
          candidateSet.add(token + 'る');
        }
      }
      const candidates = [...candidateSet];

      if (candidates.some((c) => allowed.has(c) || allowed.has(toHiragana(c)))) {
        continue;
      }

      let bestRank = Infinity;
      let matchedLemma = '';
      for (const c of candidates) {
        const r = rankMap.get(c);
        if (r && r < bestRank) {
          bestRank = r;
          matchedLemma = c;
        }
      }
      if (!Number.isFinite(bestRank)) continue;
      if (token.length === 1 && !hasKanji) continue;
      if (maxRank === 1 && bestRank <= 2) continue;
      if ((maxRank === 2 || maxRank === 3) && bestRank <= 3) continue;
      if (bestRank <= maxRank) continue;

      violatingTokens++;
      const key = `${matchedLemma || token}:${RANK_TO_LEVEL[bestRank]}`;
      if (!seenViolations.has(key)) {
        seenViolations.add(key);
        outOfLevelTokens.push({
          token: matchedLemma || token,
          detectedLevel: RANK_TO_LEVEL[bestRank] || `N${6 - bestRank}`,
          contextJa: text.slice(0, 80),
        });
      }
    }
  }

  const complianceRate =
    totalCheckedTokens === 0
      ? 1
      : Number(Math.max(0, 1 - violatingTokens / totalCheckedTokens).toFixed(3));

  return {
    complianceRate,
    totalCheckedTokens,
    outOfLevelTokens,
    dirtyScriptLines,
  };
}

/**
 * Checks N0 units against un-unlocked verb forms (`te`, `ta`, `nai`, `dictionary`).
 * Returns human-readable violation notes for Gate A/B enforcement.
 */
export function auditOnboardingFormLocks(
  textsJa: string[],
  onboarding?: { unlocked_forms?: string[]; show_full_inflection_board?: boolean },
): string[] {
  if (!onboarding || onboarding.show_full_inflection_board) return [];
  const unlocked = new Set(onboarding.unlocked_forms ?? []);
  const allowTe = unlocked.has('te');
  const allowTa = unlocked.has('ta');
  const allowNai = unlocked.has('nai');
  const violations: string[] = [];
  const seen = new Set<string>();
  const add = (tag: string, msg: string) => {
    if (seen.has(tag)) return;
    seen.add(tag);
    violations.push(msg);
  };

  for (const raw of textsJa) {
    const s = (raw || '').trim();
    if (!s) continue;
    // Strip well-known fixed polite chunks taught as unanalyzed formulas before N0-08/09/10
    const stripped = s
      .replace(/じゃありません|ではありません|ませんでした|ありませんでした|おねがいします|お願いします|はじめまして|初めまして|ちょっと|とても|はじめて|初めて|たいです|たくないです|よかったです|かった|なかったです|くない|くありません|じゃありませんでした|ではありませんでした|ありがとうございました|お疲れ様でした/gu, '')
      .trim();
    if (!allowTe) {
      if (/(?:てください|ています|ていません|ていた|てみる|ておく|てしまう|でください|でいます|でいません|でいた)/u.test(stripped)) {
        add('te', `N0 当前课次尚未解锁「て形」表达，检测到：${s.slice(0, 40)}`);
      }
    }
    if (!allowTa) {
      if (/(?:たことがあります|たことがある|たことがありません|たほうがいい|たらいい|たあと|た後|(?:行っ|買っ|飲ん|読ん|書い|食べ|見|し|来)た(?:んです|から|ので|とき|時|り|。|$))/u.test(stripped)) {
        add('ta', `N0 当前课次尚未解锁「た形」表达，检测到：${s.slice(0, 40)}`);
      }
    }
    if (!allowNai) {
      if (/(?:ないでください|なくてもいい|なければならない|なくてはいけない|(?:行か|買わ|飲ま|読ま|書か|食べ|見|し|来|動か|分か|わら|はなさ|なら)ない(?:です|んです|から|で|。|$))/u.test(stripped)) {
        add('nai', `N0 当前课次尚未解锁「ない形」表达，检测到：${s.slice(0, 40)}`);
      }
    }
  }
  return violations;
}
