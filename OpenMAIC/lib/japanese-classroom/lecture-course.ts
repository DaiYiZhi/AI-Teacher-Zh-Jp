import type { AnswerGuide } from './answer-guide';
import {
  CLEAN_JA_LEAK_RE,
  buildContrastRowCue,
  buildKanjiCardCue,
  conciseZh,
  formatConnectionCardForBoard,
  formatPitfallForBoard,
} from './board-script';
import { parseContrasts, type ExampleContrast } from './grammar-review';
import { sharedReading, listeningProbes } from './lecture-scenes';
import { teachingModels } from './lecture-variations';
import { assembleLecture, ruleDrill } from './lecture-practice';
import { z } from 'zod';
import {
  cue,
  ja,
  zh,
  inflectionCue,
  vocabularyCue,
  quizCues,
  type LectureCue,
} from './lecture-narration';
export type { LectureCue } from './lecture-narration';
import { partCount, splitUnit, stationWords } from './hour-lesson';
import { lectureExamples } from './lecture-examples';
import { sampler } from './lecture-exercises';
import type { Exercise } from './lesson';
import type {
  WorkspaceGrammarItem,
  WorkspaceUnitContrastRow,
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
  WorkspaceVocabForms,
  WorkspaceVocabItem,
} from './workspace-bridge';

export type LectureStepId = 'warmup' | 'vocab' | 'grammar' | 'dialogue' | 'drills' | 'summary';

export const LECTURE_STEPS: { id: LectureStepId; index: number; label: string; sub: string }[] = [
  { id: 'warmup', index: 0, label: '变形热身', sub: '旧知衔接 · 前置活用热身' },
  { id: 'vocab', index: 1, label: '生词汉字', sub: '词类自他 · 特殊拍 · 助词块' },
  { id: 'grammar', index: 2, label: '句型语法', sub: '四词类接续 · 随堂套词 · 辨析' },
  { id: 'dialogue', index: 3, label: '情景课文', sub: '盲听抓主旨 · 逐句精讲 · 跟读' },
  { id: 'drills', index: 4, label: '基本功', sub: '假名 · 变形 · 接续 · 排序' },
  { id: 'summary', index: 5, label: '本讲小结', sub: '板书提要 · 错题复习' },
];

export interface LectureInflectionRow {
  id: string;
  word: string;
  reading: string;
  meaningZh: string;
  badgeZh: string;
  forms: WorkspaceVocabForms;
  kanaForms: WorkspaceVocabForms;
}

export interface LectureDrill extends Exercise {
  ai?: boolean;
  wordClue?: { ja: string; zh: string };
  live?: { board: { ja: string; zh: string }[]; translation: string };
  instructionJa?: string;
  answerGuide?: AnswerGuide;
  reasonJa?: string;
  skillDimension?:
    | 'recognition'
    | 'sentence_comprehension'
    | 'discrimination'
    | 'live_listening_reading'
    | 'active_production'
    | 'cold_transfer';

  id: string;
  itemId: string;
  itemKind: 'vocab' | 'grammar';
  term: string;
  reading?: string;
  meaningZh?: string;
  category: 'kana' | 'inflection' | 'connection' | 'scramble';
  round?: 'diagnosis' | 'words' | 'guided' | 'mixed' | 'listening' | 'speaking' | 'exit' | 'retry';
  open?: boolean;
  hintZh?: string;
  partner?: { ja: string; zh: string };
  listening?: boolean;
  audioOnly?: string;
  expectedSeconds?: number;
  retryPeriod?: number;
  referenceLabel?: string;
  bonus?: boolean;
  focusLine?: number;
  starMeta?: {
    prefix: string;
    suffix: string;
    starIndex: number; // 0..3 position among the 4 blanks marked with ★
    orderedChunks: string[];
    shuffledChunks: string[];
  };
}

export interface LectureVocabCard {
  id: string;
  word: string;
  reading: string;
  pitch: string;
  posBadgeZh: string;
  cluster: string;
  phoneticNotes: string[];
  meaningZh: string;
  collocation: { ja: string; kana: string; zh: string; particle?: string };
  forms?: WorkspaceVocabForms;
  kanaForms?: WorkspaceVocabForms;
}

export interface LectureKanjiCard {
  id: string;
  character: string;
  onyomi: string[];
  kunyomi: string[];
  meanings: string[];
  lessonWords: string[];
}

export interface LectureGrammarBoard {
  comparisons?: ExampleContrast[];
  id: string;
  order: number;
  title: string;
  structure: string;
  structureJa?: string;
  meaningZh: string;
  meaningJa?: string;
  explanationZh: string;
  usageNoteZh: string;
  /** Optional AI-prepared 100% pure Japanese classroom tip for Full-Japanese (`ja_only`) mode */
  aiTipJa?: string;
  aiTipTranslationZh?: string;
  connectionMatrix: { pos: string; rule: string; highlight: boolean }[];
  connectionCards?: {
    posJa: string;
    posZh: string;
    ruleJa: string;
    ruleZh: string;
    highlight: boolean;
  }[];
  pitfallZh: string;
  pitfallJa?: string;
  memoryTipZh: string;
  examples: { ja: string; kana?: string; zh: string }[];
  teacherNarration: { lang: 'zh' | 'ja'; text: string }[];
  jaOnlyNarration: { ja: string; zh: string }[];
  microDrill: LectureDrill;
}

export interface LectureDialogueLine {
  speaker: string;
  role: 'A' | 'B';
  ja: string;
  kana?: string;
  zh: string;
  grammarNote: string;
  patternBadge?: string;
  itemId?: string;
}

export interface TeachingDesign {
  goalZh: string;
  openingJa: string;
  openingZh: string;
  closeJa: string;
  closeZh: string;
  core: string[];
}
import type { CourseTopologyPayload, HarnessSummary, WrittenBoardPayload } from './harness/schema';
import { buildArchetypeLectureSlides } from './harness/topology';
export type { CourseTopologyPayload, HarnessSummary } from './harness/schema';
export interface LectureProgram {
  version: 1 | 2;
  review?: { approved: number; rewritten: number; omitted: number; pairs: number };
  harness?: HarnessSummary;
  topology?: CourseTopologyPayload;
  design?: TeachingDesign;
  tasks: Record<string, LectureDrill>;
  retries: Record<string, LectureDrill>;
  retryPools?: Record<string, LectureDrill[]>;
  groups: { label: string; accepted: number; planned: number }[];
}
export interface LectureCourse {
  program?: LectureProgram;
  unitId: string;
  level: string;
  part: number;
  partCount: number;
  moduleTitle: string;
  unitTitle: string;
  theme: string;
  aiEnhanced?: boolean;
  previous?: { id: string; title: string; ja: string; zh: string }[];
  neighbors?: { title: string; structure: string; meaningZh: string }[];
  warmup: {
    prevLinkZh: string;
    painPointZh: string;
    overviewZh: string;
    prerequisitesZh: string;
    warmupFocusZh: string;
    onboardingBoard?: WrittenBoardPayload;
    inflectionTable: LectureInflectionRow[];
    drills: LectureDrill[];
  };
  vocab: {
    totalCount: number;
    clusters: { name: string; items: LectureVocabCard[] }[];
    kanjiCards: LectureKanjiCard[];
    checkpoints: LectureDrill[];
  };
  grammar: {
    points: LectureGrammarBoard[];
    contrastFocusZh: string;
    contrasts: WorkspaceUnitContrastRow[];
  };
  dialogue: {
    title: string;
    sceneZh: string;
    lines: LectureDialogueLine[];
    listeningChecks: LectureDrill[];
  };
  fundamentals: {
    kana: LectureDrill[];
    inflection: LectureDrill[];
    connection: LectureDrill[];
    scramble: LectureDrill[];
  };
  summary: {
    coreBlocks: { ja: string; kana: string; zh: string; badge: string }[];
    redLines: string[];
    goldenSentences: { ja: string; zh: string }[];
  };
}

const FALLBACK_FOUNDATION_VERBS: LectureInflectionRow[] = [
  {
    id: 'base-iku',
    word: '行く',
    reading: 'いく',
    meaningZh: '去（五段促音特例）',
    badgeZh: '一类动词（五段·自动·特例）',
    forms: { polite: '行きます', te: '行って', ta: '行った', nai: '行かない' },
    kanaForms: { polite: 'いきます', te: 'いって', ta: 'いった', nai: 'いかない' },
  },
  {
    id: 'base-kau',
    word: '買う',
    reading: 'かう',
    meaningZh: '买（注意ない形う→わ）',
    badgeZh: '一类动词（五段·他动）',
    forms: { polite: '買います', te: '買って', ta: '買った', nai: '買わない' },
    kanaForms: { polite: 'かいます', te: 'かって', ta: 'かった', nai: 'かわない' },
  },
  {
    id: 'base-taberu',
    word: '食べる',
    reading: 'たべる',
    meaningZh: '吃（一段直接去る）',
    badgeZh: '二类动词（一段·他动）',
    forms: { polite: '食べます', te: '食べて', ta: '食べた', nai: '食べない' },
    kanaForms: { polite: 'たべます', te: 'たべて', ta: 'たべた', nai: 'たべない' },
  },
  {
    id: 'base-suru',
    word: 'する',
    reading: 'する',
    meaningZh: '做（サ变不规则）',
    badgeZh: '三类动词（サ变）',
    forms: { polite: 'します', te: 'して', ta: 'した', nai: 'しない' },
    kanaForms: { polite: 'します', te: 'して', ta: 'した', nai: 'しない' },
  },
];

function cleanMeaning(raw: string, fallbackEn?: string[]): string {
  const cleaned = (raw || '')
    .replace(/【[^】]+】/gu, '')
    .replace(
      /^(名词?|动[123]|自动[123]?|他动[123]?|自他动[123]?|形容动词|形容词|形[12]|副词?|连[接]?词?|专有词|专|代词|接续词|惯用语|熟语|感叹词)\s*/u,
      '',
    )
    .split(/[;；]/u)[0]
    .trim();
  return cleaned || fallbackEn?.[0] || '';
}

function stripParenForms(s: string): string {
  return s.replace(/（[^）]*）/gu, '').trim();
}

function deriveKanaForms(
  word: string,
  reading: string,
  forms: WorkspaceVocabForms,
): WorkspaceVocabForms {
  const w = word.trim();
  const r = reading.trim() || w;
  if (w === r || !/\p{Script=Han}/u.test(w)) {
    return {
      polite: stripParenForms(forms.polite),
      te: stripParenForms(forms.te),
      ta: stripParenForms(forms.ta),
      nai: stripParenForms(forms.nai),
    };
  }
  // Match trailing hiragana okurigana to isolate kanji stem -> kana stem
  let tail = 0;
  while (tail < w.length && tail < r.length && w[w.length - 1 - tail] === r[r.length - 1 - tail]) {
    if (!/[ぁ-ゖ]/u.test(w[w.length - 1 - tail])) break;
    tail++;
  }
  const kanjiStem = tail > 0 ? w.slice(0, w.length - tail) : w;
  const kanaStem = tail > 0 ? r.slice(0, r.length - tail) : r;
  const swap = (val: string) => {
    const clean = stripParenForms(val);
    return kanjiStem && clean.startsWith(kanjiStem)
      ? kanaStem + clean.slice(kanjiStem.length)
      : clean;
  };
  return {
    polite: swap(forms.polite),
    te: swap(forms.te),
    ta: swap(forms.ta),
    nai: swap(forms.nai),
  };
}

function inferPosBadge(v: WorkspaceVocabItem): string {
  if (v.pos_badge_zh) return v.pos_badge_zh;
  const p = v.pos.map((x) => x.toLowerCase());
  const trans =
    p.includes('vi') && !p.includes('vt')
      ? '·自动'
      : p.includes('vt') && !p.includes('vi')
        ? '·他动'
        : '';
  if (p.some((x) => x === 'v1' || x.startsWith('v1-'))) return `二类动词（一段${trans}）`;
  if (p.some((x) => x.startsWith('v5'))) return `一类动词（五段${trans}）`;
  if (p.includes('vk')) return `三类动词（カ变${trans}）`;
  if (p.some((x) => x.startsWith('vs')))
    return p.includes('n') ? '名词 / サ变动词' : '三类动词（サ变）';
  if (p.some((x) => x === 'adj-i' || x === 'adj-ix')) return 'い形容词';
  if (p.includes('adj-na')) return 'な形容词';
  if (p.some((x) => x.startsWith('adv'))) return '副词';
  if (p.includes('n')) return '名词';
  return '常用表达';
}

function inferForms(v: WorkspaceVocabItem): WorkspaceVocabForms | undefined {
  if (v.forms) return v.forms;
  const w = v.word.trim();
  const r = v.reading.trim();
  const p = v.pos.map((x) => x.toLowerCase());
  if (!w) return undefined;
  if (w === '行く') return { polite: '行きます', te: '行って', ta: '行った', nai: '行かない' };
  if (w === '来る') return { polite: '来ます', te: '来て', ta: '来た', nai: '来ない' };
  if (w === 'する') return { polite: 'します', te: 'して', ta: 'した', nai: 'しない' };
  if (p.includes('v1') && w.endsWith('る') && r.endsWith('る')) {
    const st = w.slice(0, -1);
    return { polite: st + 'ます', te: st + 'て', ta: st + 'た', nai: st + 'ない' };
  }
  const godan: Record<string, [string, string, string, string, string]> = {
    v5u: ['う', 'い', 'って', 'った', 'わ'],
    v5t: ['つ', 'ち', 'って', 'った', 'た'],
    v5r: ['る', 'り', 'って', 'った', 'ら'],
    v5m: ['む', 'み', 'んで', 'んだ', 'ま'],
    v5b: ['ぶ', 'び', 'んで', 'んだ', 'ば'],
    v5n: ['ぬ', 'に', 'んで', 'んだ', 'な'],
    v5k: ['く', 'き', 'いて', 'いた', 'か'],
    v5g: ['ぐ', 'ぎ', 'いで', 'いだ', 'が'],
    v5s: ['す', 'し', 'して', 'した', 'さ'],
  };
  const gKey = p.find((x) => Object.hasOwn(godan, x));
  if (gKey) {
    const [suf, m, te, ta, nai] = godan[gKey];
    if (w.endsWith(suf) && r.endsWith(suf)) {
      const st = w.slice(0, -1);
      return { polite: st + m + 'ます', te: st + te, ta: st + ta, nai: st + nai + 'ない' };
    }
  }
  if (p.includes('adj-i') && w.endsWith('い') && w !== 'いい') {
    const st = w.slice(0, -1);
    return { polite: w + 'です', te: st + 'くて', ta: st + 'かった', nai: st + 'くない' };
  }
  return undefined;
}

function inferConnectionMatrix(g: WorkspaceGrammarItem) {
  const raw = g.connection_matrix?.length
    ? g.connection_matrix
    : [
        { pos: '标准接续', rule: g.structure || g.title },
        { pos: '使用要点', rule: g.usage_note_zh || g.common_mistake_zh || '注意前项词尾活用变化' },
      ];
  return raw.map((row) => ({
    pos: row.pos,
    rule: row.rule,
    highlight: /⚠️|な\s*\+|う→わ|勿用|特例|注意/u.test(row.rule + row.pos),
  }));
}

/**
 * Deterministically split a clean Japanese sentence into [prefix, c1, c2, c3, c4, suffix]
 * along natural bunsetsu (particle/comma) boundaries for JLPT ★ sentence ordering drills.
 */
const japaneseWords = new Intl.Segmenter('ja', { granularity: 'word' });
export function buildStarScramble(
  id: string,
  itemId: string,
  term: string,
  ja: string,
  zh: string,
  explanation: string,
  seed: number,
): LectureDrill | null {
  const clean = ja.trim().replace(/\s+/gu, '');
  const endPunct = clean.match(/[。！？]$/u)?.[0] ?? '。';
  const body = clean.replace(/[。！？]+$/u, '');
  if (body.length < 8) return null;

  // Only cut at word boundaries, never at a matching kana inside a word.
  const merged: string[] = [];
  let phrase = '';
  for (const { segment } of japaneseWords.segment(body)) {
    phrase += segment;
    if (
      /^(?:は|が|を|に|で|へ|と|から|まで|より|も|の|今日|明日|昨日|今|まず|もう|、|，)$/u.test(
        segment,
      )
    ) {
      if (/^[、，]$/u.test(phrase) && merged.length) merged[merged.length - 1] += phrase;
      else if (phrase.length > 1) merged.push(phrase);
      else continue;
      phrase = '';
    }
  }
  if (phrase) merged.push(phrase);
  if (merged.length < 4) return null;

  let prefix = '';
  let ordered: string[] = [];
  let suffix = endPunct;

  if (merged.length === 4) {
    ordered = merged;
  } else if (merged.length === 5) {
    prefix = merged[0];
    ordered = merged.slice(1, 5);
  } else {
    prefix = merged.slice(0, merged.length - 5).join('');
    ordered = merged.slice(merged.length - 5, merged.length - 1);
    suffix = merged[merged.length - 1] + endPunct;
  }

  if (new Set(ordered).size < 4) return null;
  const shuffle = sampler(seed);
  const starIndex = Math.abs(seed) % 4;
  const starAnswer = ordered[starIndex];
  let shuffled = shuffle(ordered);
  if (shuffled.every((x, idx) => x === ordered[idx])) {
    shuffled = [ordered[2], ordered[0], ordered[3], ordered[1]];
  }

  const slots = [0, 1, 2, 3].map((idx) => (idx === starIndex ? '（ ★ ）' : '＿＿＿')).join(' ');
  const stemJa = `${prefix}${prefix ? ' ' : ''}${slots} ${suffix}`.trim();

  return {
    id,
    itemId,
    itemKind: 'grammar',
    term,
    category: 'scramble',
    prompt: {
      ja: stemJa,
      zh: `【★连词成句】按「${zh}」排好四个词块，选出填入（ ★ ）位置的一项。`,
    },
    choices: shuffled,
    accept: [starAnswer],
    japaneseChoices: true,
    explanation: `完整原句：「${clean}」（依次排列：${ordered.join(' → ')}）。★ 位置应填「${starAnswer}」。${explanation}`,
    starMeta: {
      prefix,
      suffix,
      starIndex,
      orderedChunks: ordered,
      shuffledChunks: shuffled,
    },
  };
}

function handcraftedDialogue(
  unitId: string,
  part: number,
): {
  title: string;
  sceneZh: string;
  lines: LectureDialogueLine[];
} | null {
  if (unitId === 'N5-01' && part === 1) {
    return {
      title: '校园初次见面（留学生迎新会）',
      sceneZh: '新生林同学在大学迎新处认识日本同学佐藤，练习判断句肯定、疑问与「は / も」呼应。',
      lines: [
        {
          speaker: '林',
          role: 'A',
          ja: 'はじめまして。私は林です。留学生です。',
          kana: 'はじめまして。わたしは はやしです。りゅうがくせいです。',
          zh: '初次见面。我是林。我是留学生。',
          grammarNote: '「私は～です」提示主题并做礼貌判断；先报姓氏再说身份最自然。',
          patternBadge: 'は / です',
          itemId: 'gr-n5-1',
        },
        {
          speaker: '佐藤',
          role: 'B',
          ja: 'はじめまして。佐藤です。林さんは中国人ですか。',
          kana: 'はじめまして。さとうです。はやしさんは ちゅうごくじんですか。',
          zh: '初次见面。我是佐藤。林同学是中国人吗？',
          grammarNote: '句末加助词「か」直接构成礼貌疑问句，称呼对方必须加「さん」。',
          patternBadge: '～ですか',
          itemId: 'gr-n5-4',
        },
        {
          speaker: '林',
          role: 'A',
          ja: 'はい、中国人です。佐藤さんも学生ですか。',
          kana: 'はい、ちゅうごくじんです。さとうさんも がくせいですか。',
          zh: '是的，我是中国人。佐藤同学也是学生吗？',
          grammarNote: '相同情况用助词「も」直接替换原来的「は」（注意不能叠写成「はも」）。',
          patternBadge: 'も',
          itemId: 'gr-n5-79',
        },
        {
          speaker: '佐藤',
          role: 'B',
          ja: 'はい、私もこの大学の学生です。',
          kana: 'はい、わたしも この だいがくの がくせいです。',
          zh: '是的，我也是这所大学的学生。',
          grammarNote: '「この大学【の】学生」用「の」连接所属机构与身份。',
          patternBadge: 'も / です',
          itemId: 'gr-n5-79',
        },
        {
          speaker: '林',
          role: 'A',
          ja: 'あの方は先生ですか。',
          kana: 'あのかたは せんせいですか。',
          zh: '那位是老师吗？',
          grammarNote: '用「は」切换新话题，指向远处受尊敬的人确认身份。',
          patternBadge: 'は / か',
          itemId: 'gr-n5-68',
        },
        {
          speaker: '佐藤',
          role: 'B',
          ja: 'いいえ、先生じゃありません。会社員です。どうぞよろしくお願いします。',
          kana: 'いいえ、せんせいじゃありません。かいしゃいんです。どうぞ よろしく おねがいします。',
          zh: '不，不是老师。是公司职员。请多关照。',
          grammarNote: '口语礼貌否定常用「じゃありません」（正式书面可用「ではありません」）。',
          patternBadge: 'じゃありません',
          itemId: 'gr-n5-3',
        },
      ],
    };
  }
  if (unitId === 'N4-01' && part === 1) {
    return {
      title: '车站售票机故障与问路说明',
      sceneZh: '林同学第一次在东京车站买票遇到机器不动，用「～んです」和「から」向站务员说明情况。',
      lines: [
        {
          speaker: '林',
          role: 'A',
          ja: 'すみません、ちょっとよろしいですか。この機械が動かないんです。',
          kana: 'すみません、ちょっと よろしいですか。この きかいが うごかないんです。',
          zh: '不好意思，打扰一下可以吗？这台机器不动了。',
          grammarNote:
            '「動く」是一类自动词配「が」；ない形「動かない」接「んです」向对方解释求助背景。',
          patternBadge: '～んです',
          itemId: 'gr-n4-235',
        },
        {
          speaker: '駅員',
          role: 'B',
          ja: 'すみません。この機械は今、故障なんです。',
          kana: 'すみません。この きかいは いま、こしょうなんです。',
          zh: '不好意思，这台机器现在出故障了。',
          grammarNote:
            '⚠️ 基本功红线：「故障」是名词，现在肯定接「んです」必须加「な」→「故障なんです」！',
          patternBadge: '名词 + なんです',
          itemId: 'gr-n4-235',
        },
        {
          speaker: '林',
          role: 'A',
          ja: 'そうなんですか。東京は初めてだから、切符の買い方がよく分からないんです。',
          kana: 'そうなんですか。とうきょうは はじめてだから、きっぷの かいかたが よく わからないんです。',
          zh: '原来是这样啊。因为我是第一次来东京，不太明白车票怎么买。',
          grammarNote:
            '名词「初めて」加「だから」直接交代主观原因，后半句再用「分からないんです」柔和说明困扰。',
          patternBadge: 'だから / ～んです',
          itemId: 'gr-n4-109',
        },
        {
          speaker: '駅員',
          role: 'B',
          ja: '大丈夫ですよ。隣の窓口が開いていますから、あちらで買えますよ。',
          kana: 'だいじょうぶですよ。となりの まどぐちが あいていますから、あちらで かえますよ。',
          zh: '没关系。因为旁边的窗口开着，在那边就可以买到。',
          grammarNote: '礼貌体「開いています」后直接接「から」，站务员用来给出安心的理由和建议。',
          patternBadge: '～ますから',
          itemId: 'gr-n4-109',
        },
        {
          speaker: '林',
          role: 'A',
          ja: '今ちょっと急いでいるんですが、案内所はどこですか。',
          kana: 'いま ちょっと いそいでいるんですが、あんないじょは どこですか。',
          zh: '我现在稍微有点赶时间，请问问讯处在哪里？',
          grammarNote:
            '「～んですが」先铺垫自己赶时间的背景，话留半截自然引出后面的提问，非常地道。',
          patternBadge: '～んですが',
          itemId: 'gr-n4-235',
        },
        {
          speaker: '駅員',
          role: 'B',
          ja: '東出口のすぐ前です。近いですから、すぐ分かりますよ。',
          kana: 'ひがしでぐちの すぐ まえです。ちかいですから、すぐ わかりますよ。',
          zh: '就在东出口正前方。因为很近，马上就能找到的。',
          grammarNote: 'い形容词礼貌体「近いです」接「から」说明原因。',
          patternBadge: 'から',
          itemId: 'gr-n4-109',
        },
      ],
    };
  }
  if (unitId === 'N4-01' && part === 2) {
    return {
      title: '换乘问路与礼貌请求协助',
      sceneZh:
        '林同学在车站问讯处请工作人员教换乘路线，并请求允许自己核对地图（区分请对方做 vs 请允许我做）。',
      lines: [
        {
          speaker: '林',
          role: 'A',
          ja: 'すみません、道に迷ったんですが、乗り換えの場所を教えていただけませんか。',
          kana: 'すみません、みちに まよったんですが、のりかえの ばしょを おしえていただけませんか。',
          zh: '不好意思，我迷路了，能不能请您告诉我换乘的地方？',
          grammarNote: '请求对方做某事用「动词て形（教えて）＋いただけませんか」，礼貌稳妥。',
          patternBadge: '～ていただけませんか',
          itemId: 'gr-n4-241',
        },
        {
          speaker: '案内係',
          role: 'B',
          ja: 'はい、いいですよ。どの電車に乗り換えますか。',
          kana: 'はい、いいですよ。どの でんしゃに のりかえますか。',
          zh: '好的，没问题。您要换乘哪趟电车？',
          grammarNote: '基本功搭配：「電車【に】乗り換える」换乘的目标交通工具固定用助词「に」。',
          patternBadge: '～に乗り換える',
        },
        {
          speaker: '林',
          role: 'A',
          ja: '山手線です。ここで少し地図を見させていただけますか。',
          kana: 'やまのてせんです。ここで すこし ちずを みさせていただけますか。',
          zh: '山手线。可以请允许我在这里稍微看一下地图吗？',
          grammarNote:
            '⚠️ 核心区分：看地图的人是“我自己”，一段动词「見る」变使役て形「見させて」＋「いただけますか」。',
          patternBadge: '～させていただけますか',
          itemId: 'gr-n4-315',
        },
        {
          speaker: '案内係',
          role: 'B',
          ja: 'どうぞ。この階段を下りたら、三番ホームが見えますよ。',
          kana: 'どうぞ。この かいだんを おりたら、さんばんホームが みえますよ。',
          zh: '请看。下了这段楼梯之后，就能看见 3 号站台了。',
          grammarNote: '「下りた＋ら」表示前一个动作完成后紧接着出现的结果发现。',
          patternBadge: '～たら',
          itemId: 'gr-n4-107',
        },
        {
          speaker: '林',
          role: 'A',
          ja: 'もし分からなかったら、もう一度窓口で聞いてもいいですか。',
          kana: 'もし わからなかったら、もういちど まどぐちで きいてもいいですか。',
          zh: '要是还不明白的话，可以在窗口再问一次吗？',
          grammarNote: '否定过去普通形「分からなかった」＋「ら」构成否定假设条件“如果不明白的话”。',
          patternBadge: 'なかったら',
          itemId: 'gr-n4-107',
        },
        {
          speaker: '案内係',
          role: 'B',
          ja: 'ええ、もちろんです。気をつけて行ってくださいね。',
          kana: 'ええ、もちろんです。きをつけて いってくださいね。',
          zh: '嗯，当然可以。请慢走。',
          grammarNote: '自然收尾寒暄，「行く」的て形是特例促音「行って」。',
        },
      ],
    };
  }
  return null;
}

const NATURAL_COLLOCATION_FIXES: Record<
  string,
  { ja: string; kana: string; zh: string; particle?: string; meaningZh?: string }
> = {
  動く: { ja: '機械が 動く', kana: 'きかいが うごく', zh: '机器运转', particle: 'が' },
  故障: { ja: '機械の 故障', kana: 'きかいの こしょう', zh: '机器故障', particle: 'の' },
  急ぐ: { ja: '駅へ 急ぐ', kana: 'えきへ いそぐ', zh: '赶往车站', particle: 'へ' },
  案内: { ja: '駅の 案内', kana: 'えきの あんない', zh: '车站指引', particle: 'の' },
  場所: { ja: '乗り換えの 場所', kana: 'のりかえの ばしょ', zh: '换乘地点', particle: 'の' },
  手伝う: { ja: '友だちを 手伝う', kana: 'ともだちを てつだう', zh: '帮朋友的忙', particle: 'を' },
  探す: { ja: '切符を 探す', kana: 'きっぷを さがす', zh: '找票', particle: 'を' },
  調べる: { ja: '時間を 調べる', kana: 'じかんを しらべる', zh: '查时间', particle: 'を' },
  乗り換える: {
    ja: '電車を 乗り換える',
    kana: 'でんしゃを のりかえる',
    zh: '换乘电车',
    particle: 'を',
  },
  アフリカ: { ja: 'アフリカへ 行く', kana: 'あふりかへ いく', zh: '去非洲', particle: 'へ' },
  その: { ja: 'その 本', kana: 'その ほん', zh: '那本书（连体词直接接名词）' },
  この: { ja: 'この 本', kana: 'この ほん', zh: '这本书（连体词直接接名词）' },
  あの: { ja: 'あの 人', kana: 'あの ひと', zh: '那个人（连体词直接接名词）' },
  どの: { ja: 'どの 本', kana: 'どの ほん', zh: '哪本书（疑问连体词接名词）' },
  行く: { ja: '駅へ 行く', kana: 'えきへ いく', zh: '去车站（方向配へ/に）', particle: 'へ' },
  来る: { ja: '学校へ 来る', kana: 'がっこうへ くる', zh: '来学校（方向配へ/に）', particle: 'へ' },
  帰る: { ja: '家へ 帰る', kana: 'いえへ かえる', zh: '回家（归着点配へ/に）', particle: 'へ' },
  入る: { ja: '部屋に 入る', kana: 'へやに はいる', zh: '进入房间（落点配に）', particle: 'に' },
  着く: { ja: '駅に 着く', kana: 'えきに つく', zh: '到达车站（落点配に）', particle: 'に' },
  出る: { ja: '部屋を 出る', kana: 'へやを でる', zh: '离开房间（起点配を）', particle: 'を' },
  乗る: { ja: '電車に 乗る', kana: 'でんしゃに のる', zh: '乘坐电车（着落配に）', particle: 'に' },
  今年: {
    ja: '今年の 夏',
    kana: 'ことしの なつ',
    zh: '今年的夏天（时间名词配の）',
    particle: 'の',
  },
  去年: {
    ja: '去年の 冬',
    kana: 'きょねんの ふゆ',
    zh: '去年的冬天（时间名词配の）',
    particle: 'の',
  },
  来年: {
    ja: '来年の 春',
    kana: 'らいねんの はる',
    zh: '明年的春天（时间名词配の）',
    particle: 'の',
  },
  昨夜: { ja: '昨夜 寝ました', kana: 'ゆうべ ねました', zh: '昨晚睡了（时间词直接作状语）' },
  昨日: { ja: '昨日 行きました', kana: 'きのう いきました', zh: '昨天去了（时间词直接作状语）' },
  明日: { ja: '明日 行きます', kana: 'あした いきます', zh: '明天去（时间词直接作状语）' },
  一月: {
    ja: '一月 かかる',
    kana: 'ひとつき かかる',
    zh: '花费一个月（期间直接修饰动词）',
    meaningZh: '一个月',
  },
  上: { ja: '机の 上', kana: 'つくえの うえ', zh: '桌子上面（方位名词配の）', particle: 'の' },
  下: { ja: '机の 下', kana: 'つくえの した', zh: '桌子下面（方位名词配の）', particle: 'の' },
  前: { ja: '駅の 前', kana: 'えきの まえ', zh: '车站前面（方位名词配の）', particle: 'の' },
  中: { ja: 'かばんの 中', kana: 'かばんの なか', zh: '包里面（方位名词配の）', particle: 'の' },
};

function sanitizeVocabEntry(
  v: WorkspaceVocabItem,
  rawMeaningZh: string,
): { meaningZh: string; collocation: { ja: string; kana: string; zh: string; particle?: string } } {
  const word = (v.word || v.reading || '').trim();
  const reading = (v.reading || v.word || '').trim();
  const preset = NATURAL_COLLOCATION_FIXES[word];
  const meaningZh =
    preset?.meaningZh ||
    (/^[a-zA-Z\s]+$/.test(rawMeaningZh) && word === '一月' ? '一个月' : rawMeaningZh);
  const rawColl = v.clean_collocation;
  if (
    preset &&
    (!rawColl ||
      /^(動く|急ぐ|故障|案内|乗り換える|手伝う|探す|調べる)$/u.test(word) ||
      /^(とても|この|それが)\s/u.test(rawColl.ja) ||
      /[a-zA-Z]{3,}/.test(rawColl.zh))
  ) {
    return {
      meaningZh,
      collocation: {
        ja: preset.ja,
        kana: preset.kana,
        zh: preset.zh,
        particle: preset.particle,
      },
    };
  }
  if (rawColl) {
    if (/^とても\s+(この|その|あの|どの|こんな|そんな|あんな|どんな)/u.test(rawColl.ja)) {
      return {
        meaningZh,
        collocation: {
          ja: `${word} 本`,
          kana: `${reading} ほん`,
          zh: `${meaningZh}书（连体词直接接名词）`,
        },
      };
    }
    return { meaningZh, collocation: rawColl };
  }
  return {
    meaningZh,
    collocation: { ja: word, kana: reading, zh: meaningZh },
  };
}

export const buildDialogueListeningChecks = listeningProbes;

export function buildLectureCourse(
  unit: WorkspaceUnitFile,
  part: number,
  allUnits: WorkspaceUnitSummary[],
): LectureCourse {
  const totalParts = partCount(unit.counts);
  const { vocab: rawVocabSlice, grammar: grammarSlice } = splitUnit(unit, part);
  const shuffle = sampler(unit.order * 131 + part * 17);

  // Merge station supplementary words for N4-01 so all canonical N4-01 words appear in Step 1
  const extraVocab: WorkspaceVocabItem[] =
    unit.unit_id === 'N4-01'
      ? stationWords[part - 1].map(([word, reading, text, id], idx) => ({
          id: id || `station-${part}-${idx}`,
          word,
          reading,
          pitch: '',
          pos: word.endsWith('う')
            ? ['v5u', 'vi']
            : word.endsWith('す')
              ? ['v5s', 'vt']
              : word.endsWith('つ')
                ? ['v5t', 'vi']
                : word.endsWith('える')
                  ? ['v1', 'vt']
                  : word.endsWith('る')
                    ? ['v5r', 'vi']
                    : ['n'],
          meaning_zh: text.split(' · ')[0],
          meanings_en: [],
          clean_collocation: {
            ja: text.split(' · ')[1] || word,
            kana: reading,
            zh: text.split(' · ')[0],
          },
        }))
      : [];

  const fullVocab = [
    ...rawVocabSlice,
    ...extraVocab.filter((e) => !rawVocabSlice.some((v) => v.word === e.word)),
  ];

  const hideFourFormBoard = unit.level === 'N0' && !unit.onboarding?.show_full_inflection_board;
  const unlockedForms = new Set(unit.onboarding?.unlocked_forms ?? []);
  const onboardingBoard: WrittenBoardPayload | undefined =
    hideFourFormBoard && unit.onboarding
      ? {
          badgeZh: '零基础导学 · 本讲干嘛用',
          title: `入门积木导学：${grammarSlice.map((g) => g.title).join('・')}`,
          paragraphs: unit.onboarding.warmup_examples.slice(0, 4).map((ex) => ({
            ja: ex.ja,
            zh: ex.zh,
            ...(ex.focus_note_zh ? { focusNoteZh: ex.focus_note_zh } : {}),
          })),
          registerTipZh: `${unit.onboarding.why_learn_zh} ${unit.onboarding.mental_model_zh}（本课仅用：${unit.onboarding.unlocked_scope_zh}）`,
          registerTipJa: 'まず、今日の大切な表現を声に出して読んでみましょう。',
        }
      : undefined;

  // Build rich vocab cards
  const vocabCards: LectureVocabCard[] = fullVocab.map((v) => {
    const rawMeaningZh = cleanMeaning(v.meaning_zh, v.meanings_en);
    const { meaningZh, collocation: coll } = sanitizeVocabEntry(v, rawMeaningZh);
    const posBadgeZh = inferPosBadge(v);
    const forms = hideFourFormBoard ? undefined : inferForms(v);
    const cleanForms = forms
      ? {
          polite: stripParenForms(forms.polite),
          te: stripParenForms(forms.te),
          ta: stripParenForms(forms.ta),
          nai: stripParenForms(forms.nai),
        }
      : undefined;
    const kanaForms =
      forms && v.word && v.reading ? deriveKanaForms(v.word, v.reading, forms) : undefined;
    return {
      id: v.id,
      word: v.word || v.reading,
      reading: v.reading || v.word,
      pitch: v.pitch || '',
      posBadgeZh,
      cluster: v.cluster || (forms ? '动作与活用（动词/形容词）' : '场景核心词（名词/副词）'),
      phoneticNotes: v.phonetic_notes || [],
      meaningZh,
      collocation: coll,
      forms: cleanForms,
      kanaForms,
    };
  });

  // Step 0: Previous unit hook & Inflection Warmup Table
  const sameLevelUnits = allUnits
    .filter((u) => u.level === unit.level && u.order > 0)
    .sort((a, b) => a.order - b.order);
  const prevUnit = part > 1 ? unit : sameLevelUnits.find((u) => u.order === unit.order - 1);
  const prevLinkZh =
    part > 1
      ? `上一讲我们学了「${unit.title}」前半部分的基础表达，本讲进一步吃透剩余句型与易混边界。`
      : prevUnit
        ? `在完成上一单元「${prevUnit.title}」的基础上，本讲切入「${unit.module_title || unit.theme}」的新句法。`
        : `欢迎进入 ${unit.level} 第一讲「${unit.title}」，我们从最核心的句子骨架与词类基本功起步。`;

  const painPointZh =
    unit.unit_id === 'N4-01'
      ? part === 1
        ? '在车站遇到问题时，能向站员说明发生了什么，听懂接下来的建议。'
        : '能独立求助，并区分请别人做事和请求允许自己做事。'
      : `这节课先辨认「${grammarSlice.map((g) => g.title).join('、')}」的用法，再换条件表达，最后独立完成一个新任务。`;

  const inflectableRows: LectureInflectionRow[] = [];
  if (!hideFourFormBoard) {
    for (const v of fullVocab) {
      const forms = inferForms(v);
      if (forms && v.word && v.reading) {
        inflectableRows.push({
          id: v.id,
          word: v.word,
          reading: v.reading,
          meaningZh: cleanMeaning(v.meaning_zh, v.meanings_en),
          badgeZh: inferPosBadge(v),
          forms: {
            polite: stripParenForms(forms.polite),
            te: stripParenForms(forms.te),
            ta: stripParenForms(forms.ta),
            nai: stripParenForms(forms.nai),
          },
          kanaForms: deriveKanaForms(v.word, v.reading, forms),
        });
      }
    }
  }
  const inflectionTable = [...inflectableRows];
  if (!hideFourFormBoard) {
    for (const fb of FALLBACK_FOUNDATION_VERBS) {
      if (inflectionTable.length >= 5) break;
      if (!inflectionTable.some((r) => r.word === fb.word)) inflectionTable.push(fb);
    }
  }

  const formTargets: { key: keyof WorkspaceVocabForms; label: string; tip: string }[] = [
    { key: 'te', label: 'て形', tip: '一类看词尾音变（促音っ/拨音ん/い音变），二类直接去る加て。' },
    {
      key: 'nai',
      label: 'ない形',
      tip: '一类把う段变あ段加ない（⚠️词尾「う」必须变「わ」！），二类去る加ない。',
    },
    { key: 'ta', label: 'た形', tip: '变形规律与て形完全同步（て→た，で→だ）。' },
    { key: 'polite', label: 'ます形', tip: '一类把う段变い段加ます，二类直接去る加ます。' },
  ];

  const onboardingVerbRows: LectureInflectionRow[] = hideFourFormBoard
    ? fullVocab
        .map((v) => {
          const forms = inferForms(v);
          if (!forms || !v.word || !v.reading || !v.pos.some((p) => p.startsWith('v'))) return null;
          return {
            id: v.id,
            word: v.word,
            reading: v.reading,
            meaningZh: cleanMeaning(v.meaning_zh, v.meanings_en),
            badgeZh: inferPosBadge(v),
            forms: {
              polite: stripParenForms(forms.polite),
              te: stripParenForms(forms.te),
              ta: stripParenForms(forms.ta),
              nai: stripParenForms(forms.nai),
            },
            kanaForms: deriveKanaForms(v.word, v.reading, forms),
          } satisfies LectureInflectionRow;
        })
        .filter((r): r is LectureInflectionRow => Boolean(r))
    : [];

  const buildOnboardingScopedDrills = (prefix: string, limit: number): LectureDrill[] => {
    const isWarmup = prefix === 'wu';
    if (unlockedForms.has('te')) {
      return onboardingVerbRows.slice(0, limit).map((row) => ({
        id: `${prefix}-${row.id}-te`,
        itemId: row.id,
        itemKind: 'vocab',
        term: row.word,
        reading: row.reading,
        meaningZh: row.meaningZh,
        category: 'inflection',
        prompt: isWarmup
          ? {
              ja: `${row.forms.polite}（${row.kanaForms.polite}）`,
              zh: `【て形热身】把礼貌体「${row.forms.polite}」（${row.meaningZh}）变成连接件「て形」：`,
            }
          : {
              ja: `${row.word}（${row.reading}）`,
              zh: `将原形「${row.word}」（${row.meaningZh}）变形为【て形】：`,
            },
        accept: [...new Set([row.forms.te, row.kanaForms.te].filter(Boolean))],
        explanation: `「${row.word}」的て形是「${row.forms.te}」（读作「${row.kanaForms.te}」）。う・つ・る→って，む・ぶ・ぬ→んで，く→いて，ぐ→いで，す→して；二类去る+て；三类 して/きて。`,
      }));
    }
    if (unlockedForms.has('nai')) {
      return onboardingVerbRows.slice(0, limit).map((row) => ({
        id: `${prefix}-${row.id}-nai`,
        itemId: row.id,
        itemKind: 'vocab',
        term: row.word,
        reading: row.reading,
        meaningZh: row.meaningZh,
        category: 'inflection',
        prompt: isWarmup
          ? {
              ja: `${row.forms.polite}（${row.kanaForms.polite}）`,
              zh: `【ない形热身】把礼貌体「${row.forms.polite}」（${row.meaningZh}）变成普通否定「ない形」：`,
            }
          : {
              ja: `${row.word}（${row.reading}）`,
              zh: `将原形「${row.word}」（${row.meaningZh}）变形为【ない形】：`,
            },
        accept: [...new Set([row.forms.nai, row.kanaForms.nai].filter(Boolean))],
        explanation: `「${row.word}」的ない形是「${row.forms.nai}」（读作「${row.kanaForms.nai}」）。一类う段→あ段+ない（注意う→わ），二类去る+ない，来る→こない，ある→ない。`,
      }));
    }
    if (unlockedForms.has('dictionary')) {
      return onboardingVerbRows.slice(0, limit).map((row) => ({
        id: `${prefix}-${row.id}-dict`,
        itemId: row.id,
        itemKind: 'vocab',
        term: row.word,
        reading: row.reading,
        meaningZh: row.meaningZh,
        category: 'inflection',
        prompt: isWarmup
          ? {
              ja: `${row.forms.polite}（${row.kanaForms.polite}）`,
              zh: `【原形逆推】把礼貌体「${row.forms.polite}」（${row.meaningZh}）还原成「辞书形（原形）」。`,
            }
          : {
              ja: `${row.word}（${row.reading}）`,
              zh: `将原形「${row.word}」（${row.meaningZh}）变成礼貌体【ます形】：`,
            },
        accept: isWarmup
          ? [...new Set([row.word, row.reading].filter(Boolean))]
          : [...new Set([row.forms.polite, row.kanaForms.polite].filter(Boolean))],
        explanation: isWarmup
          ? `「${row.forms.polite}」的原形（辞书形）是「${row.word}」（读作「${row.reading}」）。`
          : `「${row.word}」的礼貌体ます形是「${row.forms.polite}」（读作「${row.kanaForms.polite}」）。`,
      }));
    }
    if (unlockedForms.has('masu_tenses')) {
      return onboardingVerbRows.slice(0, limit).map((row, idx) => {
        const stem = row.forms.polite.endsWith('ます') ? row.forms.polite.slice(0, -2) : row.forms.polite;
        const kanaStem = row.kanaForms.polite.endsWith('ます')
          ? row.kanaForms.polite.slice(0, -2)
          : row.kanaForms.polite;
        const mode = isWarmup
          ? idx % 2 === 0
            ? ['ません', '现在礼貌否定']
            : ['ました', '过去礼貌肯定']
          : idx % 2 === 0
            ? ['ました', '过去礼貌肯定']
            : ['ませんでした', '过去礼貌否定'];
        const ans = stem + mode[0];
        const ansKana = kanaStem + mode[0];
        return {
          id: `${prefix}-${row.id}-masu-${idx}`,
          itemId: row.id,
          itemKind: 'vocab',
          term: row.word,
          reading: row.reading,
          meaningZh: row.meaningZh,
          category: 'inflection',
          prompt: {
            ja: `${row.forms.polite}（${row.kanaForms.polite}）`,
            zh: isWarmup
              ? `【句尾开关】把「${row.forms.polite}」（${row.meaningZh}）改成【${mode[1]}】（只换句尾插头）。`
              : `将「${row.forms.polite}」切换为【${mode[1]}】：`,
          },
          accept: [...new Set([ans, ansKana].filter(Boolean))],
          explanation: `词干「${stem}」不变，句尾换成「${mode[0]}」→「${ans}」（${ansKana}）。`,
        };
      });
    }
    // N0-01..N0-05: Zero verb conjugation! Warmup checks meaning; fundamentals checks Japanese recall.
    const pool = isWarmup
      ? vocabCards.slice(0, limit)
      : [...vocabCards.slice(2), ...vocabCards.slice(0, 2)].slice(0, limit);
    return pool.map((card, idx) => {
      if (!isWarmup) {
        return {
          id: `${prefix}-n0-${idx}-${card.id}`,
          itemId: card.id,
          itemKind: 'vocab',
          term: card.word,
          reading: card.reading,
          meaningZh: card.meaningZh,
          category: 'kana',
          prompt: {
            ja: 'どの言葉ですか。',
            zh: `【入门拼写巩固】根据中文「${card.meaningZh}」（搭配：${card.collocation.zh}），写出对应的日语或平假名：`,
          },
          accept: [...new Set([card.reading, card.word].filter(Boolean))],
          explanation: `「${card.word}」（读作 ${card.reading}）意思是“${card.meaningZh}”。常用搭配：「${card.collocation.ja}」（${card.collocation.zh}）。`,
        };
      }
      const others = shuffle(
        vocabCards.filter((o) => o.id !== card.id && o.meaningZh !== card.meaningZh).map((o) => o.meaningZh),
      ).slice(0, 3);
      return {
        id: `${prefix}-n0-${idx}-${card.id}`,
        itemId: card.id,
        itemKind: 'vocab',
        term: card.word,
        reading: card.reading,
        meaningZh: card.meaningZh,
        category: 'kana',
        prompt: {
          ja: card.collocation.ja || card.word,
          zh: `【入门拼读热身】看假名读短语：「${card.word}」的意思是什么？`,
        },
        choices: others.length >= 2 ? shuffle([card.meaningZh, ...others]) : undefined,
        accept: [card.meaningZh],
        explanation: `「${card.word}」（读作 ${card.reading}）意思是“${card.meaningZh}”。常用搭配：「${card.collocation.ja}」（${card.collocation.zh}）。`,
      };
    });
  };

  const warmupDrills: LectureDrill[] = hideFourFormBoard
    ? buildOnboardingScopedDrills('wu', 4)
    : inflectionTable.slice(0, 4).map((row, idx) => {
        const targetForm = formTargets[idx % formTargets.length];
        const ansKanji = row.forms[targetForm.key];
        const ansKana = row.kanaForms[targetForm.key];
        const accept = [...new Set([ansKanji, ansKana].filter(Boolean))];
        return {
          id: `wu-${row.id}-${targetForm.key}`,
          itemId: row.id.startsWith('base-') ? (vocabCards[0]?.id ?? unit.unit_id) : row.id,
          itemKind: 'vocab',
          term: row.word,
          reading: row.reading,
          meaningZh: row.meaningZh,
          category: 'inflection',
          prompt: {
            ja: `${row.word}（${row.reading}）`,
            zh: `【变形热身】${row.badgeZh}（${row.meaningZh}）→ 写出它的「${targetForm.label}」（汉字或纯假名均可）。`,
          },
          accept,
          explanation: `「${row.word}」的${targetForm.label}是「${ansKanji}」（读作「${ansKana}」）。${targetForm.tip}`,
        };
      });

  // Step 1: Group vocab clusters, match lesson kanji, and build vocab fundamentals checkpoints
  const clusterOrder = [
    '动作与活用（动词）',
    '性质与状态（形容词）',
    '场景核心词（名词）',
    '副词与接续（功能词）',
    '寒暄与固定表达',
  ];
  const clusterMap = new Map<string, LectureVocabCard[]>();
  for (const card of vocabCards) {
    const list = clusterMap.get(card.cluster) ?? [];
    list.push(card);
    clusterMap.set(card.cluster, list);
  }
  const clusters = [
    ...clusterOrder
      .filter((c) => clusterMap.has(c))
      .map((name) => ({ name, items: clusterMap.get(name)! })),
    ...[...clusterMap.entries()]
      .filter(([name]) => !clusterOrder.includes(name))
      .map(([name, items]) => ({ name, items })),
  ];

  const lessonTextChars = new Set(vocabCards.map((v) => v.word).join(''));
  const kanjiCards: LectureKanjiCard[] = [
    ...unit.kanji.filter((k) => lessonTextChars.has(k.character)),
    ...unit.kanji.filter((k) => !lessonTextChars.has(k.character)),
  ]
    .slice(0, 8)
    .map((k) => {
      const matchedLessonWords = vocabCards
        .filter((v) => v.word.includes(k.character))
        .map((v) => `${v.word}（${v.reading}）`);
      return {
        id: k.id,
        character: k.character,
        onyomi: k.onyomi,
        kunyomi: k.kunyomi,
        meanings: k.meanings,
        lessonWords: matchedLessonWords.length
          ? matchedLessonWords.slice(0, 3)
          : k.words.slice(0, 3),
      };
    });

  // Vocab checkpoints: 3 special-mora/kanji kana readings + 2 POS/particle identity checks
  const kanjiVocab = [
    ...vocabCards.filter((v) => /\p{Script=Han}/u.test(v.word) && v.phoneticNotes.length > 0),
    ...vocabCards.filter((v) => /\p{Script=Han}/u.test(v.word) && v.phoneticNotes.length === 0),
  ].filter((v) => /^[ぁ-ゖァ-ヶー]+$/u.test(v.reading));

  const vocabCheckpoints: LectureDrill[] = kanjiVocab.slice(0, 3).map((v, idx) => ({
    id: `vc-kana-${idx}-${v.id}`,
    itemId: v.id,
    itemKind: 'vocab',
    term: v.word,
    reading: v.reading,
    meaningZh: v.meaningZh,
    category: 'kana',
    testsReading: true,
    prompt: {
      ja: v.word,
      zh: `【读音排雷】写出「${v.meaningZh}」的准确假名读音${v.phoneticNotes.length ? `（提示：注意${v.phoneticNotes[0].slice(0, 3)}）` : ''}。`,
    },
    accept: [v.reading],
    explanation: `「${v.word}」读作「${v.reading}」（${v.meaningZh}）。${v.phoneticNotes.join('；')}`,
  }));

  const badgePool = [
    '一类动词（五段·自动） · 主体常配「が」',
    '一类动词（五段·他动） · 宾语常配「を」',
    '二类动词（一段·他动） · 去る直接变形',
    '二类动词（一段·自动） · 去る直接变形',
    '名词 / サ变动词 · 可接「をする」或格助词',
    'な形容词 · 修饰名词必须加「な」',
    'い形容词 · 直接修饰名词，否定去い加くない',
  ];
  for (const v of vocabCards.filter((c) => /动词|形容词/u.test(c.posBadgeZh)).slice(0, 2)) {
    const correctDesc = v.posBadgeZh.includes('一段')
      ? v.posBadgeZh.includes('自动')
        ? '二类动词（一段·自动） · 去る直接变形'
        : '二类动词（一段·他动） · 去る直接变形'
      : v.posBadgeZh.includes('五段')
        ? v.posBadgeZh.includes('自动')
          ? '一类动词（五段·自动） · 主体常配「が」'
          : '一类动词（五段·他动） · 宾语常配「を」'
        : v.posBadgeZh.includes('サ变')
          ? '名词 / サ变动词 · 可接「をする」或格助词'
          : v.posBadgeZh.includes('な形容词')
            ? 'な形容词 · 修饰名词必须加「な」'
            : 'い形容词 · 直接修饰名词，否定去い加くない';
    const distractors = shuffle(badgePool.filter((b) => b !== correctDesc)).slice(0, 3);
    vocabCheckpoints.push({
      id: `vc-pos-${v.id}`,
      itemId: v.id,
      itemKind: 'vocab',
      term: v.word,
      reading: v.reading,
      meaningZh: v.meaningZh,
      category: 'connection',
      prompt: {
        ja: `${v.word}（${v.meaningZh}）`,
        zh: '【词类与助词基本功】判断该词的活用类别与核心搭配规则：',
      },
      choices: shuffle([correctDesc, ...distractors]),
      accept: [correctDesc],
      explanation: `「${v.word}（${v.reading}）」属于${v.posBadgeZh}，推荐积木块记法：「${v.collocation.ja}」（${v.collocation.zh}）。`,
    });
  }

  // Step 2: Grammar Blackboards with 4-POS connection matrix + "讲一练一" micro-drill
  const grammarBoards: LectureGrammarBoard[] = grammarSlice.map((g, idx) => {
    const matrix = inferConnectionMatrix(g);
    const presetDrills = lectureExamples[g.id];
    const exList: { ja: string; zh: string }[] = [{ ja: g.example_jp, zh: g.example_zh }];
    if (presetDrills?.[0] && !presetDrills[0].prompt.ja.includes('（　）')) {
      exList.push({ ja: presetDrills[0].prompt.ja, zh: presetDrills[0].prompt.zh });
    }

    let microDrill: LectureDrill;
    if (presetDrills?.length) {
      const p0 = presetDrills[0];
      microDrill = {
        ...p0,
        id: `gm-micro-${g.id}`,
        itemId: g.id,
        itemKind: 'grammar',
        term: g.title,
        meaningZh: g.meaning_zh,
        category: 'connection',
        choices: p0.choices ? shuffle([...new Set(p0.choices)]) : undefined,
      };
    } else {
      const literalTarget = g.title
        .split(/[／/・]/u)
        .map((s) =>
          s
            .replace(/（[^）]*）/gu, '')
            .replace(/^[〜～~]/u, '')
            .trim(),
        )
        .filter(
          (s) => /^[ぁ-ゖァ-ヶー\p{Script=Han}]+$/u.test(s) && g.example_jp.split(s).length === 2,
        )
        .sort((a, b) => b.length - a.length)[0];

      if (literalTarget) {
        const otherTargets = shuffle(
          grammarSlice
            .filter((o) => o.id !== g.id)
            .map((o) =>
              o.title
                .split(/[／/・]/u)[0]
                .replace(/（[^）]*）/gu, '')
                .replace(/^[〜～~]/u, '')
                .trim(),
            )
            .filter((s) => s && s !== literalTarget),
        ).slice(0, 3);
        microDrill = {
          id: `gm-micro-${g.id}`,
          itemId: g.id,
          itemKind: 'grammar',
          term: g.title,
          meaningZh: g.meaning_zh,
          category: 'connection',
          prompt: {
            ja: g.example_jp.replace(literalTarget, '（　）'),
            zh: `【即学即练】按句意「${g.example_zh}」填入正确句型接续。`,
          },
          choices: otherTargets.length >= 2 ? shuffle([literalTarget, ...otherTargets]) : undefined,
          japaneseChoices: otherTargets.length >= 2,
          accept: [literalTarget],
          explanation: `原句：「${g.example_jp}」。接续规则：${g.structure}。${g.common_mistake_zh}`,
        };
      } else {
        const altMeanings = shuffle(
          [
            ...grammarSlice.filter((o) => o.id !== g.id).map((o) => o.meaning_zh),
            '表示动作正在持续进行',
            '表示对过去未做某事的后悔',
            '表示客观空间存在的起点',
          ].filter((m) => m && m !== g.meaning_zh),
        ).slice(0, 3);
        microDrill = {
          id: `gm-micro-${g.id}`,
          itemId: g.id,
          itemKind: 'grammar',
          term: g.title,
          meaningZh: g.meaning_zh,
          category: 'connection',
          prompt: {
            ja: g.example_jp,
            zh: `【即学即练】这句话中「${g.title}」表达的核心语法意义是？`,
          },
          choices: shuffle([g.meaning_zh, ...altMeanings]),
          accept: [g.meaning_zh],
          explanation: `「${g.title}」（${g.structure}）表示“${g.meaning_zh}”。${g.explanation_zh}`,
        };
      }
    }

    const jaStructure = structureToJapanese(g.structure);
    const jaPatternName =
      structureToJapanese(g.title.replace(/[〜～~]/gu, '')) ||
      g.title.replace(/[〜～~（()）]/gu, '');
    const jaOnlyNarration: { ja: string; zh: string }[] = [
      {
        ja: `${idx + 1}つ目の大切な文型は、「${jaPatternName}」です。`,
        zh: `第 ${idx + 1} 个核心句型是「${g.title}」（${g.meaning_zh}）。`,
      },
      {
        ja: `形は、${jaStructure}、をつけます。黒板の接続ルールをよく見てください。`,
        zh: `接续方式：${g.structure}。请留意黑板上的四词类接续规则。${g.common_mistake_zh}`,
      },
      {
        ja: 'では、例文を聞いてください。',
        zh: '请听示范例句：',
      },
      {
        ja: g.example_jp,
        zh: `「${g.example_jp}」（${g.example_zh}）`,
      },
      {
        ja: 'もう一度、いっしょに声に出して読みましょう。',
        zh: '来，请大家跟着一起开口读一遍。',
      },
    ];

    const cleanExZh = g.example_zh.replace(/[。！？!?]+$/u, '');
    const teacherNarration: { lang: 'zh' | 'ja'; text: string }[] = [
      {
        lang: 'zh',
        text: `第 ${idx + 1} 个核心句型，${jaPatternName}。它主要用来表达“${g.meaning_zh}”。接续上要注意：${g.structure}。${g.explanation_zh}${g.common_mistake_zh ? `特别留心：${g.common_mistake_zh}` : ''}请听例句示范。`,
      },
      {
        lang: 'ja',
        text: g.example_jp,
      },
      {
        lang: 'zh',
        text: `意思是：${cleanExZh}。听懂接续后，请看随堂练习。`,
      },
    ];

    return {
      id: g.id,
      order: idx + 1,
      title: g.title,
      structure: g.structure,
      meaningZh: g.meaning_zh,
      explanationZh: g.explanation_zh,
      usageNoteZh: g.usage_note_zh,
      connectionMatrix: matrix,
      pitfallZh: g.common_mistake_zh,
      memoryTipZh: g.memory_tip_zh,
      examples: exList,
      teacherNarration,
      jaOnlyNarration,
      microDrill,
    };
  });

  // Step 3: Dual-voice Dialogue + Blind-Listening Comprehension Check
  const sampleDlg = unit.sample_dialogues?.[String(part)];
  const builtDialogue =
    handcraftedDialogue(unit.unit_id, part) ??
    (sampleDlg
      ? {
          title: sampleDlg.title,
          sceneZh: sampleDlg.scene_zh,
          lines: sampleDlg.lines.map((l) => ({
            speaker: l.speaker,
            role: l.role,
            ja: l.ja,
            kana: l.kana,
            zh: l.zh,
            grammarNote: l.grammar_note,
            patternBadge: l.pattern_badge,
            itemId: l.item_id,
          })),
        }
      : sharedReading(unit, part, grammarSlice));
  const listeningChecks = buildDialogueListeningChecks(
    unit.unit_id,
    part,
    unit.theme,
    builtDialogue.lines,
    grammarSlice[0]?.id || vocabCards[0]?.id || unit.unit_id,
    unit.order * 131 + part * 17,
  );

  // Step 4: Dedicated 4-Pillar Fundamentals Bootcamp (假名读音 · 变形打靶 · 接续红线 · ★连词成句)
  const kanaDrills: LectureDrill[] = kanjiVocab.slice(0, 5).map((v, idx) => {
    const sameLen = shuffle(
      vocabCards
        .filter((o) => o.reading !== v.reading && /^[ぁ-ゖー]+$/u.test(o.reading))
        .map((o) => o.reading),
    ).slice(0, 3);
    const useMcq = idx >= 3 && sameLen.length === 3;
    return {
      id: `fd-kana-${idx}-${v.id}`,
      itemId: v.id,
      itemKind: 'vocab',
      term: v.word,
      reading: v.reading,
      meaningZh: v.meaningZh,
      category: 'kana',
      testsReading: true,
      japaneseChoices: useMcq,
      choices: useMcq ? shuffle([v.reading, ...sameLen]) : undefined,
      prompt: {
        ja: v.word,
        zh: useMcq
          ? `选出汉字「${v.word}」（${v.meaningZh}）的正确假名读音：`
          : `用平假名写出「${v.word}」（${v.meaningZh}）的读音：`,
      },
      accept: [v.reading],
      explanation: `「${v.word}」读作「${v.reading}」· ${v.meaningZh}${v.phoneticNotes.length ? `（${v.phoneticNotes.join('、')}）` : ''}。`,
    };
  });

  const inflectionDrills: LectureDrill[] = hideFourFormBoard
    ? buildOnboardingScopedDrills('fd-inf', 5)
    : inflectionTable.slice(0, 5).map((row, idx) => {
        const targetForm = formTargets[(idx + 1) % formTargets.length];
        const ansKanji = row.forms[targetForm.key];
        const ansKana = row.kanaForms[targetForm.key];
        return {
          id: `fd-inf-${idx}-${row.id}`,
          itemId: row.id.startsWith('base-') ? (vocabCards[0]?.id ?? unit.unit_id) : row.id,
          itemKind: 'vocab',
          term: row.word,
          reading: row.reading,
          meaningZh: row.meaningZh,
          category: 'inflection',
          prompt: {
            ja: `${row.word}（${row.reading}）`,
            zh: `将「${row.word}」（${row.badgeZh} · ${row.meaningZh}）变形为【${targetForm.label}】：`,
          },
          accept: [...new Set([ansKanji, ansKana].filter(Boolean))],
          explanation: `标准答案：「${ansKanji}」（假名：「${ansKana}」）。${targetForm.tip}`,
        };
      });

  for (const point of grammarBoards) point.examples = teachingModels(point);
  const connectionDrills: LectureDrill[] = [
    ...grammarBoards.map((b) => ruleDrill(b, grammarBoards, 'structure')),
    ...vocabCheckpoints
      .filter((c) => c.category === 'connection')
      .map((c, idx) => ({ ...c, id: `fd-conn-v-${idx}-${c.itemId}` })),
  ].slice(0, 6);

  // Build JLPT ★ sentence ordering questions from grammar examples & dialogue lines
  const scrambleCandidates: {
    itemId: string;
    term: string;
    ja: string;
    zh: string;
    note: string;
  }[] = [
    ...grammarSlice.map((g) => ({
      itemId: g.id,
      term: g.title,
      ja: g.example_jp,
      zh: g.example_zh,
      note: `考查「${g.title}」（${g.structure}）在句中的语序与格助词衔接。`,
    })),
    ...builtDialogue.lines
      .filter((l) => l.itemId)
      .map((l) => ({
        itemId: l.itemId!,
        term: l.patternBadge || unit.theme,
        ja: l.ja.replace(/^(はい、いいですよ。|ええ、大丈夫ですよ。|そうですね。|なるほど。)/u, ''),
        zh: l.zh.replace(/^(好的，没问题。|原来如此。)/u, ''),
        note: l.grammarNote,
      })),
  ];

  const scrambleDrills: LectureDrill[] = [];
  const seenScramble = new Set<string>();
  scrambleCandidates.forEach((cand, idx) => {
    if (scrambleDrills.length >= 4 || seenScramble.has(cand.ja)) return;
    const built = buildStarScramble(
      `fd-star-${idx}-${cand.itemId}`,
      cand.itemId,
      cand.term,
      cand.ja,
      cand.zh,
      cand.note,
      unit.order * 97 + part * 31 + idx * 13,
    );
    if (built) {
      seenScramble.add(cand.ja);
      scrambleDrills.push(built);
    }
  });

  // Step 5: One-Page Masterclass Handout Summary
  const coreBlocks = vocabCards.slice(0, 10).map((v) => ({
    ja:
      v.word !== v.reading
        ? `${v.word}（${v.reading}） → ${v.collocation.ja}`
        : `${v.word} → ${v.collocation.ja}`,
    kana: v.reading,
    zh: v.meaningZh,
    badge: v.posBadgeZh,
  }));

  const redLines = [
    ...(unit.module?.key_distinctions_zh ? [unit.module.key_distinctions_zh] : []),
    ...grammarBoards.map(
      (g) => `【${g.title}】接续：${g.structure}${g.pitfallZh ? ` ｜ 避坑：${g.pitfallZh}` : ''}`,
    ),
  ];

  const goldenSentences = [
    ...grammarBoards.slice(0, 3).map((g) => ({ ja: g.examples[0].ja, zh: g.examples[0].zh })),
    ...builtDialogue.lines
      .filter((l) => l.patternBadge)
      .slice(0, 2)
      .map((l) => ({ ja: l.ja, zh: l.zh })),
  ].slice(0, 4);

  return {
    unitId: unit.unit_id,
    neighbors: unit.grammar
      .filter((g) => !grammarSlice.includes(g))
      .map((g) => ({ title: g.title, structure: g.structure, meaningZh: g.meaning_zh })),
    previous:
      part === 1
        ? []
        : splitUnit(unit, part - 1).grammar.map((g) => ({
            id: g.id,
            title: g.title,
            ja: g.example_jp,
            zh: g.example_zh,
          })),
    level: unit.level,
    part,
    partCount: totalParts,
    moduleTitle: unit.module_title || unit.module?.title || `${unit.level} 核心模块`,
    unitTitle: unit.title,
    theme: unit.theme,
    warmup: {
      prevLinkZh,
      painPointZh,
      overviewZh:
        unit.module?.overview_zh ||
        `围绕「${unit.theme}」系统掌握核心词汇词性、句型四词类接续与真实对话应用。`,
      prerequisitesZh: unit.module?.prerequisites_zh || '基础假名拼读与动词・形容词・名词词类识别',
      warmupFocusZh:
        unit.onboarding?.mental_model_zh ||
        unit.module?.warmup_focus_zh ||
        '先在下方完成动词/形容词核心活用热身，把变形手感打开再进入新语法。',
      ...(onboardingBoard ? { onboardingBoard } : {}),
      inflectionTable,
      drills: warmupDrills,
    },
    vocab: {
      totalCount: vocabCards.length,
      clusters,
      kanjiCards,
      checkpoints: vocabCheckpoints,
    },
    grammar: {
      points: grammarBoards,
      contrastFocusZh:
        unit.contrasts?.focus_zh ||
        unit.module?.key_distinctions_zh ||
        '对比本讲各句型的接续条件与适用场景。',
      contrasts:
        unit.contrasts?.rows.filter((r) => grammarSlice.some((g) => g.id === r.id)) ??
        grammarSlice.map((g) => ({
          id: g.id,
          pattern: g.title,
          structure: g.structure,
          meaning_zh: g.meaning_zh,
          nuance_zh: g.usage_note_zh || g.explanation_zh,
          caution_zh: g.common_mistake_zh,
          example_jp: g.example_jp,
          example_zh: g.example_zh,
        })),
    },
    dialogue: {
      title: builtDialogue.title,
      sceneZh: builtDialogue.sceneZh,
      lines: builtDialogue.lines,
      listeningChecks,
    },
    fundamentals: {
      kana: kanaDrills,
      inflection: inflectionDrills,
      connection: connectionDrills,
      scramble: scrambleDrills,
    },
    summary: {
      coreBlocks,
      redLines,
      goldenSentences,
    },
  };
}

// Schemas & prompts for AI Deep Prep (`lecture-script`) and In-Class Raise Hand Q&A (`lecture-ask`)
export const lectureScriptInput = z.object({
  unitId: z.string().regex(/^N[0-5]-\d{2}$/),
  part: z.number().int().min(1).max(30),
  engine: z.enum(['local', 'ai']).default('local'),
  force: z.boolean().optional(),
  preferCachedAi: z.boolean().optional(),
  fullPrep: z.boolean().optional(),
  harness: z.boolean().optional(),
  stream: z.boolean().optional(),
  focus: z.string().trim().max(240).optional(),
});

export const aiDialogueResponse = z.object({
  design: z
    .object({
      goalZh: z.string().trim().min(5).max(160),
      openingJa: z.string().trim().min(2).max(120),
      openingZh: z.string().trim().min(2).max(180),
      closeJa: z.string().trim().min(2).max(160),
      closeZh: z.string().trim().min(2).max(220),
      core: z.array(z.string().trim().max(80)).max(16),
    })
    .optional()
    .catch(undefined),
  title: z.string().trim().min(1).max(100),
  sceneZh: z.string().trim().min(2).max(260),
  lines: z
    .array(
      z.object({
        speaker: z.string().trim().min(1).max(24),
        role: z
          .string()
          .trim()
          .optional()
          .transform((val) =>
            val?.toUpperCase() === 'B'
              ? ('B' as const)
              : val?.toUpperCase() === 'A'
                ? ('A' as const)
                : undefined,
          ),
        ja: z.string().trim().min(1).max(180),
        kana: z
          .string()
          .trim()
          .max(240)
          .nullish()
          .transform((v) => (v ? v : undefined)),
        zh: z.string().trim().min(1).max(220),
        grammarNote: z
          .string()
          .trim()
          .max(280)
          .nullish()
          .transform((v) => (v && v.length >= 2 ? v : '日常自然口语衔接与礼貌应答。')),
        patternBadge: z
          .string()
          .trim()
          .max(48)
          .nullish()
          .transform((v) => (v ? v : undefined)),
      }),
    )
    .min(4)
    .max(12),
  grammarTips: z
    .array(
      z.object({
        id: z.string().trim(),
        comparisons: z.array(z.unknown()).max(4).optional().catch(undefined),
        teacherTipZh: z.string().trim().min(2).max(420),
        examples: z
          .array(
            z.object({
              ja: z.string().trim().min(3).max(120),
              zh: z.string().trim().min(2).max(150),
            }),
          )
          .max(3)
          .nullish(),
        teacherTipTranslationZh: z.string().trim().max(420).nullish(),
        teacherTipJa: z
          .string()
          .trim()
          .max(320)
          .nullish()
          .transform((v) => (v ? v : undefined)),
        meaningJa: z.string().trim().max(180).nullish().transform((v) => (v ? v : undefined)),
        structureJa: z.string().trim().max(180).nullish().transform((v) => (v ? v : undefined)),
        pitfallZh: z.string().trim().max(240).nullish().transform((v) => (v ? v : undefined)),
        pitfallJa: z.string().trim().max(240).nullish().transform((v) => (v ? v : undefined)),
        ruleCards: z
          .array(
            z.object({
              posJa: z.string().trim().min(1).max(60),
              posZh: z.string().trim().min(1).max(60),
              ruleJa: z.string().trim().min(1).max(160),
              ruleZh: z.string().trim().min(1).max(160),
              highlight: z.boolean().optional(),
            }),
          )
          .max(4)
          .nullish()
          .transform((v) => v ?? undefined),
      }),
    )
    .max(12)
    .nullish()
    .transform((v) => v ?? []),
  vocabCollocations: z
    .array(
      z.object({
        id: z.string().trim(),
        ja: z.string().trim().min(2).max(48),
        kana: z
          .string()
          .trim()
          .max(64)
          .nullish()
          .transform((v) => (v ? v : undefined)),
        zh: z.string().trim().min(1).max(64),
      }),
    )
    .max(24)
    .nullish()
    .transform((v) => v ?? []),
});

export type AiDialoguePayload = z.infer<typeof aiDialogueResponse>;

export const lectureScriptPrompt =
  '你是面向中文母语者的资深日语大课主讲老师。请围绕给定的单元级别、本讲核心生词与本讲语法，完成本堂大课的深度备课：\n' +
  '1) 编写一篇像《标准日本语》应用课文一样自然、有头有尾的 6–8 句双人情景对话（角色 A 与 B 交替发言，ja 写正常日语汉字句子，不要夹括号注音；kana 写纯平假名读音；zh 写自然简体中文翻译；grammarNote 点明本句用到的助词、变形接续或口语细节）。\n' +
  '2) 在 grammarTips 中为本讲每个语法（按原 id 返回）提供 examples 数组，另写两组不同人物、地点或时态的日语例句及对应中文（ja、zh），保留本课目标用法。再补充一段直击四词类接续红线与中式日语误区的主讲点拨 teacherTipZh（2–3 句平实中文），并同时提供 1–2 句温和简单的 100% 纯日语讲堂点拨 teacherTipJa（です・ます体，严禁夹带中文，供全日语沉浸大课朗读）。另用 teacherTipTranslationZh 逐句翻译 teacherTipJa，保持句意与顺序一致，不添加讲义中的额外知识。\n' +
  '3) 若输入 vocab 中有搭配不够自然的词，可在 vocabCollocations 中按原词 id 给出地道简短的 2–3 词助词短块（如「部屋に 入る」「その 本」）。\n' +
  '【严格 i+1 分级铁律】除本讲提供的目标生词和目标句型外，其余词汇与变形只能使用该级别及以下最常见的基础词（N5 只用基础词+です/ます/て形；N4 只用 N5 基础词），严禁夹带超纲生僻词。语气平实克制，少用感叹号、波浪号或 Emoji。\n' +
  '只返回纯 JSON：{"title":"课文标题","sceneZh":"一句话交代人物与场景","lines":[{"speaker":"林","role":"A","ja":"自然日语台词","kana":"纯平假名读音","zh":"自然中文翻译","grammarNote":"助词或变形接续要点","patternBadge":"句型简称或留空"}],"grammarTips":[{"id":"语法ID","examples":[{"ja":"日语例句","zh":"对应翻译"}],"teacherTipZh":"中文主讲点拨","teacherTipJa":"100%純日本語のワンポイント解説","teacherTipTranslationZh":"日语点拨的准确中文译文"}],"vocabCollocations":[{"id":"词汇ID","ja":"自然な短い連語","kana":"かな","zh":"短块中文意思"}]}。';

export const lectureAskInput = z.object({
  unitId: z.string().regex(/^N[0-5]-\d{2}$/),
  part: z.number().int().min(1).max(30),
  step: z.enum(['warmup', 'vocab', 'grammar', 'dialogue', 'drills', 'summary']),
  teachingMode: z.enum(['ja_only', 'bilingual']).optional(),
  focusContext: z.string().trim().max(800).optional(),
  question: z.string().trim().min(1).max(500),
  history: z
    .array(
      z.object({
        role: z.enum(['student', 'teacher']),
        text: z.string().trim().min(1).max(600),
      }),
    )
    .max(6)
    .default([]),
});

export const lectureAskResponse = z.object({
  jaReply: z.string().trim().max(420).optional(),
  zh: z.string().trim().min(2).max(500),
  jaExample: z.string().trim().max(140).optional(),
  jaKana: z.string().trim().max(180).optional(),
  jaZh: z.string().trim().max(160).optional(),
  keyTakeaway: z.string().trim().max(140).optional(),
});

export const lectureAskPrompt =
  '你是正在给学生上日语大课的主讲老师。学生在课堂上举手提问。' +
  '请结合本讲级别、语法接续表与当前板书上下文解答核心疑惑（重点讲清词类变形、助词分工、四词类接续红线或近似语法差异），并给出 1 句严格符合当前级别 i+1 词汇范围的极简日语示范短句。' +
  '若输入中 teachingMode 为 "ja_only"（全日语授课模式），你必须同时提供 `jaReply`：用 2–4 句温和、简单、纯正的日语（です・ます体，100%纯日语不夹中文）向全班开口解释，并在 `zh` 中提供对应的完整简体中文翻译说明；若为 "bilingual"，`jaReply` 可留空或写一句简短日语鼓励。不要使用浮夸赞美、感叹号堆砌或 Emoji。' +
  '只返回 JSON：{"jaReply":"全日语授课时老师开口说的纯日语解答","zh":"中文解答或对照翻译（3-5句，直击规律）","jaExample":"1句符合i+1的示范日语","jaKana":"对应假名","jaZh":"示范句中文意思","keyTakeaway":"一句话记忆口诀或接续红线"}。';

// ---------------------------------------------------------------------------
// Classroom Big-Screen Auto-Lecture Slide Deck & Dual-Track Director Engine
// ---------------------------------------------------------------------------

export type LectureSlide =
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'opening';
      title: string;
      moduleTitle: string;
      goals: string[];
      prerequisitesZh: string;
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'inflection_board';
      title: string;
      focusTipZh: string;
      rows: LectureInflectionRow[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'vocab_chunk';
      title: string;
      clusterName: string;
      cards: LectureVocabCard[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'kanji_board';
      title: string;
      cards: LectureKanjiCard[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      title: string;
      kind: 'paired_examples';
      pair: ExampleContrast;
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'grammar_board';
      title: string;
      board: LectureGrammarBoard;
      act?: 'rules' | 'examples';
      exampleSlice?: { ja: string; kana?: string; zh: string }[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'contrast_board';
      title: string;
      focusZh: string;
      rows: WorkspaceUnitContrastRow[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'dialogue_blind';
      title: string;
      sceneZh: string;
      speakers: { role: 'A' | 'B'; name: string }[];
      check: LectureDrill;
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'dialogue_study';
      title: string;
      pageLabel: string;
      lines: LectureDialogueLine[];
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'quiz_board';
      title: string;
      badgeLabel: string;
      drill: LectureDrill;
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'discourse_board';
      title: string;
      badgeZh: string;
      paragraphs: { ja: string; zh: string; focusNoteZh?: string; focusNoteJa?: string }[];
      registerTipZh: string;
      registerTipJa?: string;
      cues: LectureCue[];
    }
  | {
      id: string;
      step: LectureStepId;
      phaseLabel: string;
      kind: 'summary_board';
      title: string;
      coreBlocks: { ja: string; kana: string; zh: string; badge: string }[];
      redLines: string[];
      goldenSentences: { ja: string; zh: string }[];
      cues: LectureCue[];
    };

const SIMPLIFIED_ZH_LEAK_RE = /[宾场语词动义译讲题课这们吗呢个修饰提示标点句让把给从对向被]/gu;

export function isCleanJapaneseScript(text: string): boolean {
  const t = text.trim();
  return Boolean(t) && !/[词动义语译讲题课这们吗呢宾场]/u.test(t);
}

export function structureToJapanese(structure: string): string {
  const mapped = (structure || '')
    .replace(/（[^）]*）|\([^)]*\)/gu, '')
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
    .replace(/方位名词|时间名词|地点名词|场所名词|数量名词/gu, '名詞')
    .replace(/名词/gu, '名詞')
    .replace(/宾语/gu, '名詞')
    .replace(/主语/gu, '名詞')
    .replace(/场所|地点/gu, '場所')
    .replace(/手段|方法|工具/gu, '手段')
    .replace(/时间/gu, '時間')
    .replace(/人物/gu, '人')
    .replace(/对象/gu, '対象')
    .replace(/方向/gu, '方向')
    .replace(/原因|理由/gu, '理由')
    .replace(/数量|数词/gu, '数')
    .replace(/疑问词/gu, '疑問詞')
    .replace(/副词/gu, '副詞')
    .replace(/普通形|简体/gu, '普通形')
    .replace(/辞书形|原形/gu, '辞書形')
    .replace(/礼貌形|礼貌体/gu, '丁寧形')
    .replace(/连用形/gu, 'ます形')
    .replace(/词干/gu, '語幹')
    .replace(/小句|句子/gu, '文')
    .replace(/肯定/gu, '肯定')
    .replace(/否定/gu, '否定')
    .replace(/过去/gu, '過去')
    .replace(/现在/gu, '現在')
    .replace(/或/gu, '、または、')
    .replace(/\+/gu, '、プラス、')
    .replace(/[／/]/gu, '、または、')
    .replace(SIMPLIFIED_ZH_LEAK_RE, '');
  // Keep only valid Japanese kana/kanji/punctuation tokens, fallback to "基本の形" if empty
  const cleaned = mapped.replace(/[^\p{Script=Han}ぁ-ゖァ-ヶー、。，\s]/gu, '').trim();
  return cleaned || '基本の形';
}

function rebuildDerivedCourseSections(course: LectureCourse): LectureCourse {
  const unitOrderNum = Number(course.unitId.split('-')[1] || 1);
  const seedBase = unitOrderNum * 131 + course.part * 17;
  const fallbackItemId =
    course.grammar.points[0]?.id || course.vocab.clusters[0]?.items[0]?.id || course.unitId;

  const listeningChecks = buildDialogueListeningChecks(
    course.unitId,
    course.part,
    course.theme,
    course.dialogue.lines,
    fallbackItemId,
    seedBase,
  );

  // Rebuild JLPT ★ sentence ordering drills using grammar examples + current (possibly AI-prepared) dialogue lines
  const scrambleCandidates: {
    itemId: string;
    term: string;
    ja: string;
    zh: string;
    note: string;
  }[] = [
    ...course.grammar.points.map((g) => ({
      itemId: g.id,
      term: g.title,
      ja: g.examples[0]?.ja || '',
      zh: g.examples[0]?.zh || '',
      note: `考查「${g.title}」（${g.structure}）在句中的语序与格助词衔接。`,
    })),
    ...course.dialogue.lines
      .filter((l) => l.ja.trim().length >= 8)
      .map((l, idx) => ({
        itemId:
          l.itemId ||
          course.grammar.points[idx % Math.max(1, course.grammar.points.length)]?.id ||
          fallbackItemId,
        term: l.patternBadge || course.theme,
        ja: l.ja
          .replace(
            /^(はい、いいですよ。|ええ、大丈夫ですよ。|そうですね。|なるほど。|あ、|じゃあ、)/u,
            '',
          )
          .trim(),
        zh: l.zh.replace(/^(好的，没问题。|原来如此。|哦，|那)/u, '').trim(),
        note: l.grammarNote,
      })),
  ];

  const scrambleDrills: LectureDrill[] = [];
  const seenScramble = new Set<string>();
  scrambleCandidates.forEach((cand, idx) => {
    if (!cand.ja || scrambleDrills.length >= 4 || seenScramble.has(cand.ja)) return;
    const built = buildStarScramble(
      `fd-star-${idx}-${cand.itemId}`,
      cand.itemId,
      cand.term,
      cand.ja,
      cand.zh,
      cand.note,
      unitOrderNum * 97 + course.part * 31 + idx * 13,
    );
    if (built) {
      seenScramble.add(cand.ja);
      scrambleDrills.push(built);
    }
  });

  const allVocabCards = course.vocab.clusters.flatMap((c) => c.items);
  const coreBlocks = allVocabCards.slice(0, 10).map((v) => ({
    ja:
      v.word !== v.reading
        ? `${v.word}（${v.reading}） → ${v.collocation.ja}`
        : `${v.word} → ${v.collocation.ja}`,
    kana: v.reading,
    zh: v.meaningZh,
    badge: v.posBadgeZh,
  }));

  const dialogueGold = course.dialogue.lines
    .filter((l) => l.patternBadge || l.ja.length >= 10)
    .slice(0, 2)
    .map((l) => ({ ja: l.ja, zh: l.zh }));

  const goldenSentences = [
    ...course.grammar.points
      .slice(0, 3)
      .filter((g) => g.examples[0])
      .map((g) => ({ ja: g.examples[0].ja, zh: g.examples[0].zh })),
    ...dialogueGold,
  ].slice(0, 4);

  return {
    ...course,
    dialogue: {
      ...course.dialogue,
      listeningChecks: listeningChecks.map((d) => course.program?.tasks[d.id] ?? d),
    },
    fundamentals: {
      ...course.fundamentals,
      scramble: scrambleDrills.length > 0 ? scrambleDrills : course.fundamentals.scramble,
    },
    summary: {
      ...course.summary,
      coreBlocks,
      goldenSentences,
    },
  };
}

export function enrichLectureCourseWithAi(
  course: LectureCourse,
  generated: AiDialoguePayload,
): LectureCourse {
  const tipById = new Map((generated.grammarTips ?? []).map((t) => [t.id, t] as const));
  const collById = new Map((generated.vocabCollocations ?? []).map((c) => [c.id, c] as const));

  // Normalize alternating A/B roles if LLM omitted role on any turn
  const speakerRoleMap = new Map<string, 'A' | 'B'>();
  const normalizedLines: LectureDialogueLine[] = generated.lines.map((l, idx) => {
    let role: 'A' | 'B' | undefined = l.role;
    if (!role) {
      role = speakerRoleMap.get(l.speaker);
      if (!role) {
        role =
          speakerRoleMap.size === 0
            ? 'A'
            : speakerRoleMap.size === 1
              ? 'B'
              : idx % 2 === 0
                ? 'A'
                : 'B';
      }
    }
    if (!speakerRoleMap.has(l.speaker)) speakerRoleMap.set(l.speaker, role);
    const matchedGrammar = l.patternBadge
      ? course.grammar.points.find(
          (g) =>
            l.patternBadge!.includes(g.title.replace(/[〜～~（()）]/gu, '')) ||
            g.title.includes(l.patternBadge!.replace(/[〜～~（()）]/gu, '')),
        )
      : undefined;
    return {
      speaker: l.speaker,
      role,
      ja: l.ja,
      kana: l.kana,
      zh: l.zh,
      grammarNote: l.grammarNote,
      patternBadge: l.patternBadge,
      itemId: matchedGrammar?.id,
    };
  });

  const updatedClusters = course.vocab.clusters.map((cluster) => ({
    ...cluster,
    items: cluster.items.map((item) => {
      const fix = collById.get(item.id);
      if (!fix) return item;
      return {
        ...item,
        collocation: {
          ...item.collocation,
          ja: fix.ja,
          kana: fix.kana || item.collocation.kana,
          zh: fix.zh,
        },
      };
    }),
  }));

  const updatedGrammarPoints = course.grammar.points.map((pt) => {
    const tip = tipById.get(pt.id);
    const cleanPatternJa =
      structureToJapanese(pt.title.replace(/[〜～~]/gu, '')) ||
      pt.title.replace(/[〜～~（()）]/gu, '');
    const jaStruct = structureToJapanese(pt.structure);
    const ex0 = pt.examples[0];
    const cleanExZh = (ex0?.zh || '').replace(/[。！？!?]+$/u, '');
    const nextUsageZh = tip?.teacherTipZh || pt.usageNoteZh;
    const nextTipJa =
      tip?.teacherTipJa && isCleanJapaneseScript(tip.teacherTipJa) ? tip.teacherTipJa : pt.aiTipJa;
    const nextMeaningJa =
      tip?.meaningJa && isCleanJapaneseScript(tip.meaningJa) && !CLEAN_JA_LEAK_RE.test(tip.meaningJa)
        ? tip.meaningJa
        : pt.meaningJa;
    const nextStructureJa =
      tip?.structureJa &&
      isCleanJapaneseScript(tip.structureJa) &&
      !CLEAN_JA_LEAK_RE.test(tip.structureJa)
        ? tip.structureJa
        : pt.structureJa;
    const nextPitfallZh = tip?.pitfallZh || pt.pitfallZh;
    const nextPitfallJa =
      tip?.pitfallJa && isCleanJapaneseScript(tip.pitfallJa) && !CLEAN_JA_LEAK_RE.test(tip.pitfallJa)
        ? tip.pitfallJa
        : pt.pitfallJa;
    const nextConnectionCards = tip?.ruleCards
      ?.filter(
        (rc) =>
          isCleanJapaneseScript(rc.posJa) &&
          isCleanJapaneseScript(rc.ruleJa) &&
          !CLEAN_JA_LEAK_RE.test(rc.posJa) &&
          !CLEAN_JA_LEAK_RE.test(rc.ruleJa),
      )
      .slice(0, 4)
      .map((rc) => ({
        posJa: rc.posJa,
        posZh: rc.posZh,
        ruleJa: rc.ruleJa,
        ruleZh: rc.ruleZh,
        highlight: Boolean(rc.highlight),
      }));

    const jaOnlyNarration: { ja: string; zh: string }[] = [
      {
        ja: `${pt.order}つ目の大切な文型は、「${cleanPatternJa}」です。`,
        zh: `第 ${pt.order} 个核心句型是「${pt.title}」（${pt.meaningZh}）。`,
      },
      {
        ja: `形は、${jaStruct}、をつけます。${nextTipJa ? nextTipJa : '黒板の接続ルールをよく見てください。'}`,
        zh: `接续方式：${pt.structure}。${nextUsageZh || pt.pitfallZh}`,
      },
      ...(ex0
        ? [
            { ja: 'では、例文を聞いてください。', zh: '请听示范例句：' },
            { ja: ex0.ja, zh: `「${ex0.ja}」（${ex0.zh}）` },
          ]
        : []),
      {
        ja: 'もう一度、いっしょに声に出して読みましょう。',
        zh: '来，请大家跟着一起开口读一遍。',
      },
    ];

    return {
      ...pt,
      examples: teachingModels({
        ...pt,
        examples: [
          pt.examples[0],
          ...(tip?.examples ?? []).filter(
            (e) => isCleanJapaneseScript(e.ja) && /[ぁ-んァ-ヶ]/u.test(e.ja),
          ),
          ...pt.examples.slice(1),
        ],
      }),
      comparisons: parseContrasts(tip?.comparisons, pt.title),
      usageNoteZh: nextUsageZh,
      ...(nextMeaningJa ? { meaningJa: nextMeaningJa } : {}),
      ...(nextStructureJa ? { structureJa: nextStructureJa } : {}),
      pitfallZh: nextPitfallZh,
      ...(nextPitfallJa ? { pitfallJa: nextPitfallJa } : {}),
      ...(nextConnectionCards && nextConnectionCards.length > 0
        ? { connectionCards: nextConnectionCards }
        : pt.connectionCards
          ? { connectionCards: pt.connectionCards }
          : {}),
      aiTipJa: nextTipJa,
      aiTipTranslationZh:
        nextTipJa && nextTipJa === tip?.teacherTipJa
          ? tip.teacherTipTranslationZh || undefined
          : pt.aiTipTranslationZh,
      jaOnlyNarration,
      teacherNarration: ex0
        ? [
            {
              lang: 'zh' as const,
              text: `第 ${pt.order} 个核心句型，${pt.title.replace(/[〜～~]/gu, '')}。${nextUsageZh || pt.explanationZh}请听例句示范。`,
            },
            { lang: 'ja' as const, text: ex0.ja },
            { lang: 'zh' as const, text: `意思是：${cleanExZh}。` },
          ]
        : pt.teacherNarration,
    };
  });

  return rebuildDerivedCourseSections({
    ...course,
    aiEnhanced: true,
    vocab: {
      ...course.vocab,
      clusters: updatedClusters,
    },
    grammar: {
      ...course.grammar,
      points: updatedGrammarPoints,
    },
    dialogue: {
      ...course.dialogue,
      title: generated.title,
      sceneZh: generated.sceneZh,
      lines: normalizedLines,
    },
  });
}

/**
 * Seamlessly upgrade/repair older cached AI `LectureCourse` JSON files on disk so stale
 * blind-listening questions, Simplified-Chinese leaks in `jaOnlyNarration`, mechanical
 * vocab collocations, or empty ★ scrambles are fixed automatically on read.
 */
export function repairCachedLectureCourse(
  cached: LectureCourse,
  freshBase: LectureCourse,
): LectureCourse {
  const baseVocabById = new Map(
    freshBase.vocab.clusters.flatMap((c) => c.items.map((v) => [v.id, v] as const)),
  );
  const repairedClusters = cached.vocab.clusters.map((cluster) => ({
    ...cluster,
    items: cluster.items.map((item) => {
      const fresh = baseVocabById.get(item.id);
      if (!fresh) return item;
      const badMechanical =
        /^(とても|この|それが)\s/u.test(item.collocation.ja) ||
        /[a-zA-Z]{3,}/.test(item.collocation.zh) ||
        /^[a-zA-Z\s]+$/.test(item.meaningZh);
      return badMechanical
        ? { ...item, meaningZh: fresh.meaningZh, collocation: fresh.collocation }
        : item;
    }),
  }));

  const repairedPoints = cached.grammar.points.map((pt) => {
    const cleanPatternJa =
      structureToJapanese(pt.title.replace(/[〜～~]/gu, '')) ||
      pt.title.replace(/[〜～~（()）]/gu, '');
    const jaStruct = structureToJapanese(pt.structure);
    const ex0 = pt.examples[0];
    const safeTipJa = pt.aiTipJa && isCleanJapaneseScript(pt.aiTipJa) ? pt.aiTipJa : undefined;
    const fresh = freshBase.grammar.points.find((g) => g.id === pt.id);
    pt = {
      ...pt,
      examples: teachingModels({ ...pt, examples: [...pt.examples, ...(fresh?.examples ?? [])] }),
    };
    return {
      ...pt,
      aiTipJa: safeTipJa,
      jaOnlyNarration: [
        {
          ja: `${pt.order}つ目の大切な文型は、「${cleanPatternJa}」です。`,
          zh: `第 ${pt.order} 个核心句型是「${pt.title}」（${pt.meaningZh}）。`,
        },
        {
          ja: `形は、${jaStruct}、をつけます。${safeTipJa || '黒板の接続ルールをよく見てください。'}`,
          zh: `接续方式：${pt.structure}。${pt.usageNoteZh || pt.pitfallZh}`,
        },
        ...(ex0
          ? [
              { ja: 'では、例文を聞いてください。', zh: '请听示范例句：' },
              { ja: ex0.ja, zh: `「${ex0.ja}」（${ex0.zh}）` },
            ]
          : []),
        {
          ja: 'もう一度、いっしょに声に出して読みましょう。',
          zh: '来，请大家跟着一起开口读一遍。',
        },
      ],
      teacherNarration: pt.teacherNarration.map((line) => ({
        ...line,
        text: line.text.replace(/。{2,}/gu, '。'),
      })),
    };
  });

  return rebuildDerivedCourseSections({
    ...cached,
    fundamentals: freshBase.fundamentals,
    neighbors: freshBase.neighbors,
    previous: freshBase.previous,
    vocab: {
      ...cached.vocab,
      clusters: repairedClusters,
    },
    grammar: {
      ...cached.grammar,
      points: repairedPoints,
    },
  });
}

function cleanPatternNameForJa(rawTitle: string): string {
  const stripped = (rawTitle || '')
    .replace(/[〜～~]/gu, '')
    .replace(/（[^）]*）|\([^)]*\)/gu, '')
    .trim();
  return structureToJapanese(stripped) || stripped;
}

export function buildLectureSlides(course: LectureCourse): LectureSlide[] {
  if (course.program?.topology) {
    return buildArchetypeLectureSlides(course);
  }
  const slides: LectureSlide[] = [];
  const design = course.program?.design;
  const jaPatterns = course.grammar.points
    .map((g) => cleanPatternNameForJa(g.title))
    .filter(Boolean)
    .join('、');

  // 1. Opening Slide
  slides.push({
    id: 'slide-opening',
    step: 'warmup',
    phaseLabel: '开堂导学',
    kind: 'opening',
    title: course.unitTitle,
    moduleTitle: `${course.moduleTitle} · ${course.unitId} 第 ${course.part}/${course.partCount} 讲`,
    goals: course.grammar.points.map((g) => `${g.title}（${g.meaningZh}）`),
    prerequisitesZh: design?.goalZh ?? course.warmup.prerequisitesZh,
    cues: [
      cue(
        [
          ja('皆さん、こんにちは。', '大家好。'),
          ja(
            `これから、${course.level}の第${course.part}回の授業を始めます。`,
            `现在开始 ${course.level} 第 ${course.part} 讲。`,
          ),
          ja('今日の学習ポイントを確認しましょう。', '我们来看看今天的学习重点。'),
          ja(
            `今日は「${jaPatterns}」などの大切な表現を勉強します。`,
            `今天要学习「${jaPatterns}」等重要表达。`,
          ),
          design
            ? ja(design.openingJa, design.openingZh)
            : ja('最後までいっしょに頑張りましょう。', '一起努力到最后吧。'),
        ],
        [
          zh(
            `同学们好，现在开始上课。今天我们进入${course.moduleTitle}，学习${course.unitId}第${course.part}讲：${course.unitTitle}。`,
          ),
          zh(course.warmup.prevLinkZh),
          zh(design?.openingZh ?? course.warmup.painPointZh),
        ],
      ),
    ],
  });

  // 2. Step 0: Inflection Warmup Board (or Beginner Onboarding Board for N0-01..N0-09) + 2 Countdown Warmup Quizzes
  if (course.warmup.inflectionTable.length === 0 && course.warmup.onboardingBoard) {
    const ob = course.warmup.onboardingBoard;
    const jaTip = ob.registerTipJa || 'まず、今日の大切な表現を声に出して読んでみましょう。';
    const shortTipZh = conciseZh(ob.registerTipZh, 56);
    slides.push({
      id: 'slide-onboarding-board',
      step: 'warmup',
      phaseLabel: '0 · 零基础积木导学',
      kind: 'discourse_board',
      title: ob.title,
      badgeZh: ob.badgeZh,
      paragraphs: ob.paragraphs,
      registerTipZh: shortTipZh,
      registerTipJa: jaTip,
      cues: [
        cue([ja(jaTip, shortTipZh)], [zh(ob.registerTipZh)]),
        ...ob.paragraphs.map((p, idx) => {
          const focusJa =
            p.focusNoteJa && !CLEAN_JA_LEAK_RE.test(p.focusNoteJa.trim())
              ? p.focusNoteJa.trim()
              : '';
          return cue(
            [
              ja(p.ja, p.zh, 260),
              ...(focusJa ? [ja(focusJa, p.focusNoteZh || p.zh)] : []),
            ],
            [ja(p.ja, p.zh, 260), zh(p.focusNoteZh || p.zh)],
            { focusIndex: idx, pauseKind: 'repeat' },
          );
        }),
      ],
    });
  } else {
    const infRows = course.warmup.inflectionTable.slice(0, 5);
    slides.push({
      id: 'slide-inflection-board',
      step: 'warmup',
      phaseLabel: '0 · 变形唤醒',
      kind: 'inflection_board',
      title: '前置动词・形容词核心活用盘',
      focusTipZh: course.warmup.warmupFocusZh,
      rows: infRows,
      cues: [
        cue(
          [
            ja(
              'まず、今日の文型で使う動詞と形容詞の形を練習しましょう。',
              '首先练习今天句型中要用的动词和形容词变形。',
            ),
            ja('私のあとについて、声に出して読んでください。', '请跟着我大声朗读。'),
          ],
          [
            zh('进入新语法前，我们先复习本讲要用到的基础变形。'),
            zh(course.warmup.warmupFocusZh),
            zh('请跟着大屏逐行朗读。'),
          ],
        ),
        ...infRows.map(inflectionCue),
      ],
    });
  }

  course.warmup.drills.slice(0, 2).forEach((d, idx) => {
    slides.push({
      id: `slide-warmup-quiz-${idx}`,
      step: 'warmup',
      phaseLabel: '0 · 变形快问',
      kind: 'quiz_board',
      title: `前置变形全班齐答（${idx + 1}/2）`,
      badgeLabel: '变形热身快答',
      drill: d,
      cues: quizCues(d, `ウォーミングアップ第${idx + 1}問`, `热身第 ${idx + 1} 题`),
    });
  });

  // 3. Step 1: Vocab Slides (chunked 4 per slide for big-screen legibility) + Kanji Slide
  const allVocab = course.vocab.clusters.flatMap((c) => c.items);
  const chunkSize = 4;
  for (let i = 0; i < allVocab.length; i += chunkSize) {
    const slice = allVocab.slice(i, i + chunkSize);
    const pageNo = Math.floor(i / chunkSize) + 1;
    const totalPages = Math.ceil(allVocab.length / chunkSize);
    slides.push({
      id: `slide-vocab-${pageNo}`,
      step: 'vocab',
      phaseLabel: `1 · 核心生词 (${pageNo}/${totalPages})`,
      kind: 'vocab_chunk',
      title: `核心生词与助词积木（第 ${pageNo}/${totalPages} 组）`,
      clusterName: slice[0]?.cluster || '核心词汇',
      cards: slice,
      cues: [
        ...(pageNo === 1
          ? [
              cue(
                [
                  ja('次は、新しい言葉とフレーズです。', '接下来学习新词和短语。'),
                  ja(
                    '助詞といっしょに覚えて、私のあとについて読んでください。',
                    '请把助词一起记住，跟着我读。',
                  ),
                ],
                [zh('下面学习本讲的生词。请留意词性和自他动词，连同助词搭配一起大声跟读。')],
              ),
            ]
          : []),
        ...slice.map(vocabularyCue),
      ],
    });
  }

  if (course.vocab.kanjiCards.length > 0) {
    const kCards = course.vocab.kanjiCards.slice(0, 6);
    const kanjiPageSize = 4;
    const totalKanjiPages = Math.ceil(kCards.length / kanjiPageSize);
    for (let ki = 0; ki < kCards.length; ki += kanjiPageSize) {
      const pageCards = kCards.slice(ki, ki + kanjiPageSize);
      const pageNo = Math.floor(ki / kanjiPageSize) + 1;
      slides.push({
        id: pageNo === 1 ? 'slide-kanji' : `slide-kanji-${pageNo}`,
        step: 'vocab',
        phaseLabel:
          totalKanjiPages > 1 ? `1 · 汉字音训 (${pageNo}/${totalKanjiPages})` : '1 · 汉字音训',
        kind: 'kanji_board',
        title:
          totalKanjiPages > 1
            ? `本讲核心汉字音读・训读对照板（${pageNo}/${totalKanjiPages}）`
            : '本讲核心汉字音读・训读对照板',
        cards: pageCards,
        cues: [
          ...(pageNo === 1
            ? [
                cue(
                  [
                    ja(
                      'ここで、今日の大切な漢字と読み方を確認しましょう。',
                      '现在来确认今天的重点汉字和读音。',
                    ),
                  ],
                  [zh('请看大屏，整理本讲核心汉字的音读和训读规律，不要按中文汉字直觉猜读音。')],
                ),
              ]
            : []),
          ...pageCards.map((k, idx) => buildKanjiCardCue(k, idx)),
        ],
      });
    }
  }

  // 4. Step 2: 2-Act Grammar Blackboards (rules -> examples) + Paginated Contrast Board
  course.grammar.points.forEach((pt) => {
    const rawName = pt.title.replace(/[〜～~]/gu, '');
    const pName =
      structureToJapanese(rawName) ||
      rawName.replace(/（[^）]*）|\([^)]*\)/gu, '').trim() ||
      rawName;
    const jaStruct = pt.structureJa && !CLEAN_JA_LEAK_RE.test(pt.structureJa)
      ? pt.structureJa
      : structureToJapanese(pt.structure);
    const hasDistinctAiNote =
      Boolean(pt.usageNoteZh?.trim()) && pt.usageNoteZh.trim() !== pt.explanationZh.trim();
    const safeTipJa = pt.aiTipJa && isCleanJapaneseScript(pt.aiTipJa) ? pt.aiTipJa.trim() : '';
    const connSource = pt.connectionCards?.length
      ? pt.connectionCards.map((c) => ({
          pos: c.posZh,
          rule: c.ruleZh,
          posJa: c.posJa,
          ruleJa: c.ruleJa,
          highlight: c.highlight,
        }))
      : pt.connectionMatrix;
    const connCards = connSource.slice(0, 3).map((c) => formatConnectionCardForBoard(c));

    // Act 1: Rules & Connection Matrix
    slides.push({
      id: `slide-grammar-${pt.id}`,
      step: 'grammar',
      phaseLabel: `2 · 句型规则 (${pt.order}/${course.grammar.points.length})`,
      kind: 'grammar_board',
      act: 'rules',
      title: `核心句型 ${pt.order}（1/2 · 规则与接续）：${pt.title}`,
      board: pt,
      cues: [
        cue(
          [
            ja(
              `では、${pt.order}番の文型、「${pName}」を勉強しましょう。`,
              `现在学习第 ${pt.order} 个句型「${pName}」。`,
            ),
            ja(`接続を確認します。${jaStruct}。`, `接续方式是「${pt.structure}」。`),
            safeTipJa
              ? ja(safeTipJa, pt.aiTipTranslationZh ?? null)
              : ja(
                  '黒板の接続の表を見て、特別な形に気をつけてください。',
                  '请看黑板上的接续表，注意特殊形式。',
                ),
          ],
          [
            zh(
              `现在精讲第 ${pt.order} 个句型「${rawName}」，表示“${pt.meaningZh}”。接续规则是：${pt.structure}。${hasDistinctAiNote ? pt.usageNoteZh : pt.explanationZh}`,
            ),
          ],
        ),
        ...connCards.map((card, idx) =>
          cue(
            [ja(card.spokenJa, `${card.posZh}：${card.ruleZh}`, 260)],
            [zh(`${card.posZh}：${card.ruleZh}`, 240)],
            { focusIndex: idx },
          ),
        ),
      ],
    });

    // Act 2: Pitfall + Examples (<=2 examples per slide)
    const exList = pt.examples.length > 0 ? pt.examples : [];
    const exPageSize = 2;
    const totalExPages = Math.max(1, Math.ceil(exList.length / exPageSize));
    if (exList.length > 0 || pt.pitfallZh?.trim()) {
      for (let ei = 0; ei < Math.max(1, exList.length); ei += exPageSize) {
        const exSlice = exList.slice(ei, ei + exPageSize);
        const exPage = Math.floor(ei / exPageSize) + 1;
        const pitfall = exPage === 1 && pt.pitfallZh?.trim() ? formatPitfallForBoard(pt) : null;
        slides.push({
          id:
            exPage === 1
              ? `slide-grammar-examples-${pt.id}`
              : `slide-grammar-examples-${pt.id}-${exPage}`,
          step: 'grammar',
          phaseLabel:
            totalExPages > 1
              ? `2 · 避坑与例句 (${pt.order}/${course.grammar.points.length} · ${exPage}/${totalExPages})`
              : `2 · 避坑与例句 (${pt.order}/${course.grammar.points.length})`,
          kind: 'grammar_board',
          act: 'examples',
          exampleSlice: exSlice,
          title:
            totalExPages > 1
              ? `核心句型 ${pt.order}（2/2 · 避坑与例句 ${exPage}/${totalExPages}）：${pt.title}`
              : `核心句型 ${pt.order}（2/2 · 避坑与例句）：${pt.title}`,
          board: pt,
          cues: [
            ...(pitfall
              ? [
                  cue(
                    [ja(pitfall.pitfallJa, `避坑红线：${pitfall.pitfallZh}`, 280)],
                    [zh(`避坑红线：${pitfall.pitfallZh}`, 260)],
                    { focusIndex: 99 },
                  ),
                ]
              : []),
            ...exSlice.map((ex, idx) =>
              cue(
                [
                  ja(
                    exPage === 1 && idx === 0
                      ? '例文を聞いて、あとについて読んでください。'
                      : '次の例と比べてください。',
                    exPage === 1 && idx === 0 ? '请先听例句，再跟着读。' : '对照下一个例句。',
                    260,
                  ),
                  ja(ex.ja, ex.zh),
                ],
                [
                  zh(
                    exPage === 1 && idx === 0
                      ? '请听代表例句，然后一起跟读一遍。'
                      : '换一个情境，听听哪一部分变了。',
                    240,
                  ),
                  ja(ex.ja, ex.zh),
                ],
                { focusIndex: idx, pauseKind: 'repeat' },
              ),
            ),
          ],
        });
      }
    }
  });

  if (course.grammar.contrasts.length > 1) {
    const rowPageSize = 3;
    const totalContrastPages = Math.ceil(course.grammar.contrasts.length / rowPageSize);
    for (let ci = 0; ci < course.grammar.contrasts.length; ci += rowPageSize) {
      const pageRows = course.grammar.contrasts.slice(ci, ci + rowPageSize);
      const pageNo = Math.floor(ci / rowPageSize) + 1;
      const namesJa = pageRows
        .map((r) => cleanPatternNameForJa(r.pattern))
        .filter(Boolean)
        .join('、と、');
      slides.push({
        id: pageNo === 1 ? 'slide-grammar-contrast' : `slide-grammar-contrast-${pageNo}`,
        step: 'grammar',
        phaseLabel:
          totalContrastPages > 1
            ? `2 · 横向辨析 (${pageNo}/${totalContrastPages})`
            : '2 · 横向辨析',
        kind: 'contrast_board',
        title:
          totalContrastPages > 1
            ? `本讲核心句型横向对比总表（${pageNo}/${totalContrastPages}）`
            : '本讲核心句型横向对比总表',
        focusZh: course.grammar.contrastFocusZh,
        rows: pageRows,
        cues: [
          ...(pageNo === 1
            ? [
                cue(
                  [
                    ja(
                      `ここで、今日勉強した「${namesJa}」の違いを黒板の表で比べましょう。`,
                      `我们对照黑板上的表格，比较今天学的「${namesJa.replaceAll('、と、', '」和「')}」的区别。`,
                    ),
                    ja('接続の形と使う場面をしっかり整理してください。', '请仔细梳理接续方式和使用场景。'),
                  ],
                  [zh('我们把刚学过的句型放在一起比较。'), zh(course.grammar.contrastFocusZh)],
                ),
              ]
            : []),
          ...pageRows.map((r, idx) => buildContrastRowCue(r, idx)),
        ],
      });
    }
  }

  // 5. Step 3: Dual-Voice Dialogue (Pass 1 Blind Listening -> Pass 2/3 Line-by-Line Study & Chorus Shadowing)
  const speakerAName = course.dialogue.lines.find((l) => l.role === 'A')?.speaker || 'A';
  const speakerBName = course.dialogue.lines.find((l) => l.role === 'B')?.speaker || 'B';
  const blindCheck = course.dialogue.listeningChecks[0];
  if (blindCheck) {
    slides.push({
      id: 'slide-dialogue-blind',
      step: 'dialogue',
      phaseLabel: '3 · 课文第一遍盲听',
      kind: 'dialogue_blind',
      title: `第一遍 · 听清关键信息`,
      sceneZh: '先看问题，记下人物、地点和下一步行动。',
      speakers: [
        { role: 'A', name: speakerAName },
        { role: 'B', name: speakerBName },
      ],
      check: blindCheck,
      cues: [
        cue(
          [
            ja('次は、会話の練習です。', '接下来练习会话。'),
            ja(
              '一回目のリスニングでは、文字を見ないで、質問の答えを考えながら耳だけで聞いてください。',
              '第一遍请不要看文字，边听边思考问题的答案。',
            ),
            ja('では、始めます。', '现在开始。'),
          ],
          [zh(`接下来听一段对话。第一遍隐藏字幕，请带着屏幕上的问题听。`)],
        ),
        ...course.dialogue.lines.map((line, focusIndex) => {
          const speech = [ja(line.ja, null)];
          return cue(speech, speech, {
            blindLabel: `${line.speaker} · 盲听第 ${focusIndex + 1} / ${course.dialogue.lines.length} 句`,
            voiceRole: line.role,
            focusIndex,
          });
        }),
        ...quizCues(blindCheck, 'リスニングの確認問題', '听力理解题'),
      ],
    });
  }

  const dlgPageSize = 3;
  for (let i = 0; i < course.dialogue.lines.length; i += dlgPageSize) {
    const subLines = course.dialogue.lines.slice(i, i + dlgPageSize);
    const pIdx = Math.floor(i / dlgPageSize) + 1;
    const pTotal = Math.ceil(course.dialogue.lines.length / dlgPageSize);
    slides.push({
      id: `slide-dialogue-study-${pIdx}`,
      step: 'dialogue',
      phaseLabel: `3 · 课文精讲跟读 (${pIdx}/${pTotal})`,
      kind: 'dialogue_study',
      title: `课文精讲与全班跟读：${course.dialogue.title}`,
      pageLabel: `第 ${pIdx} / ${pTotal} 段`,
      lines: subLines,
      cues: [
        ...(pIdx === 1
          ? [
              cue(
                [
                  ja(
                    'では、会話の文を見ながら、一文ずつ確認して、いっしょに声に出して練習しましょう。',
                    '现在看着对话，逐句确认，一起大声练习。',
                  ),
                ],
                [zh('现在看着课文，听完每句示范后，请模仿语调跟读。')],
              ),
            ]
          : []),
        ...subLines.map((line, focusIndex) =>
          cue(
            [ja(line.ja, line.zh)],
            [ja(line.ja, line.zh, 260), zh(line.zh), zh(line.grammarNote), zh('请跟读这句。')],
            { voiceRole: line.role, focusIndex, pauseKind: 'repeat' },
          ),
        ),
      ],
    });
  }

  // 7. Step 5: Summary Blackboard & Class Dismissal
  const goldens = course.summary.goldenSentences.slice(0, 3);
  slides.push({
    id: 'slide-summary',
    step: 'summary',
    phaseLabel: '5 · 板书总结与下课',
    kind: 'summary_board',
    title: `${course.unitId} 第 ${course.part} 讲 · 一页纸板书总结`,
    coreBlocks: course.summary.coreBlocks.slice(0, 6),
    redLines: design
      ? [design.closeZh, ...course.summary.redLines.slice(0, 3)]
      : course.summary.redLines.slice(0, 4),
    goldenSentences: goldens,
    cues: [
      cue(
        [
          design
            ? ja(design.closeJa, design.closeZh)
            : ja('最後に、今日のまとめです。', '最后来总结今天的内容。'),
          ja('黒板の大切なフレーズと文型を確認しましょう。', '我们来复习黑板上的重点短语和句型。'),
          ...(goldens.length > 0
            ? [
                ja('今日の代表文をもう一度読みます。', '再读一遍今天的代表例句。', 300),
                ...goldens.map((g) => ja(g.ja, g.zh, 300)),
              ]
            : []),
          ja('復習もしっかりやってくださいね。', '课后也请认真复习。'),
          ja('今日の授業はここまでです。', '今天的课就到这里。'),
          ja('皆さん、よく頑張りました。お疲れ様でした。', '大家都很努力，辛苦了。'),
        ],
        [
          zh(design?.closeZh ?? '最后，我们对照黑板总结一下今天的重点。'),
          ...course.summary.redLines.slice(0, 2).map((line) => zh(line, 260)),
          ...goldens.map((g) => ja(g.ja, g.zh, 260)),
          zh('课后可以做整卷练习，也可以下载讲义和试卷。'),
          zh('同学们辛苦了，下课。'),
        ],
      ),
    ],
  });

  return assembleLecture(course, slides);
}
