import { z } from 'zod';
import { partCount, splitUnit, stationWords } from './hour-lesson';
import { lectureExamples } from './lecture-examples';
import type { Exercise } from './lesson';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
  WorkspaceVocabItem,
} from './workspace-bridge';

export interface LecturePosition {
  unitId: string;
  part: number;
}

export const lectureConfig = z.object({
  unitId: z.string().regex(/^N[0-5]-\d{2}$/),
  part: z.number().int().positive(),
  scope: z.enum(['lesson', 'cumulative']),
  count: z.union([z.literal(10), z.literal(20), z.literal(30)]),
  variant: z.number().int().min(1).max(9999),
});
export type LectureConfig = z.infer<typeof lectureConfig>;

export const questionLabels = {
  reading: '假名读音',
  vocabulary: '词义与表记',
  verb: '动词活用',
  grammar: '句型填空',
  context: '语境理解',
};

type Kind = keyof typeof questionLabels;
export type LectureQuestion = Exercise &
  LecturePosition & { kind: Kind; itemId: string; ai?: boolean };
export type LecturePaper = ReturnType<typeof buildLecturePaper>;

export function groupQuestions(questions: LectureQuestion[], variant: number) {
  const kinds = Object.keys(questionLabels);
  const ordered = questions.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
  // Spread answers across the available positions separately for each choice
  // count. Keep the other options in their sampled order on a cache replay.
  const shuffle = sampler(Math.imul(variant, 0x9e3779b1));
  const slots = new Map<number, number[]>();
  for (const size of new Set(ordered.flatMap((q) => (q.choices ? [q.choices.length] : [])))) {
    const count = ordered.filter((q) => q.choices?.length === size).length;
    const indexes = shuffle(Array.from({ length: size }, (_, i) => i));
    slots.set(size, shuffle(Array.from({ length: count }, (_, i) => indexes[i % size])));
  }
  return ordered.map((q) => {
    if (!q.choices) return q;
    const size = q.choices.length;
    const choices = q.choices.filter((c) => c !== q.accept[0]);
    choices.splice(slots.get(size)!.pop()!, 0, q.accept[0]);
    return { ...q, choices };
  });
}

// A paper number determines all sampling, including the order of the options.
export function sampler(seed: number) {
  return function shuffle<T>(values: T[]) {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = Math.floor(((i + 1) * seed) / 2 ** 32);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  };
}

// Choose lesson references from the index before opening any curriculum files.
export function lectureSources(config: LectureConfig, index: WorkspaceUnitSummary[]) {
  const { unitId, part, scope, variant } = lectureConfig.parse(config);
  const target = index.find((u) => u.unit_id === unitId && u.order > 0);
  if (!target || part > partCount(target.counts)) throw new RangeError('请检查单元和课次。');

  const current = { unitId, part };
  if (scope === 'lesson') return [current];
  const prior = index
    .filter((u) => u.level === target.level && u.order > 0 && u.order <= target.order)
    .sort((a, b) => a.order - b.order)
    .flatMap((u) =>
      Array.from({ length: u.order === target.order ? part - 1 : partCount(u.counts) }, (_, i) => ({
        unitId: u.unit_id,
        part: i + 1,
      })),
    );
  const last = prior.pop();
  return last ? [current, last, ...sampler(variant)(prior).slice(0, 2)] : [current];
}

function definition(raw: string) {
  const text = raw
    .replace(/【[^】]+】/gu, '')
    .replace(
      /^(名词?|动[123]|形容动词|形容词|形[12]|副词?|连[接]?词?|专有词|专|代词|接续词|惯用语|熟语|感叹词)\s+/u,
      '',
    )
    .split(/[;；]/u)[0]
    .trim();
  return /\p{Script=Han}/u.test(text) && !/[[\]【】]/u.test(text) ? text : '';
}

// Only regular dictionary entries with an explicit matching class and ending.
export function verbForms(v: WorkspaceVocabItem, unlockedForms?: string[]): Exercise[] {
  const endings: Record<string, [string, string, string]> = {
    v1: ['る', 'て', 'た'],
    v5u: ['う', 'って', 'った'],
    v5t: ['つ', 'って', 'った'],
    v5r: ['る', 'って', 'った'],
    v5m: ['む', 'んで', 'んだ'],
    v5b: ['ぶ', 'んで', 'んだ'],
    v5n: ['ぬ', 'んで', 'んだ'],
    v5k: ['く', 'いて', 'いた'],
    v5g: ['ぐ', 'いで', 'いだ'],
    v5s: ['す', 'して', 'した'],
  };
  if (unlockedForms) {
    const allowed = new Set(unlockedForms);
    const out: Exercise[] = [];
    if (allowed.has('nai') && v.forms?.nai && v.word && v.reading) {
      out.push({
        prompt: { ja: v.word, zh: '写出这个动词的ない形。' },
        accept: [v.forms.nai],
        explanation: `「${v.word}」的ない形是「${v.forms.nai}」。`,
      });
    } else if (allowed.has('masu_tenses') && v.forms?.polite?.endsWith('ます')) {
      const stem = v.forms.polite.slice(0, -2);
      out.push({
        prompt: { ja: v.forms.polite, zh: '写出这个动词的过去礼貌肯定形（～ました）。' },
        accept: [stem + 'ました'],
        explanation: `词干「${stem}」不变，句尾换成「ました」→「${stem}ました」。`,
      });
    }
    if (allowed.has('te') && v.forms?.te) {
      out.push({
        prompt: { ja: v.word, zh: '写出这个动词的て形。' },
        accept: [v.forms.te],
        explanation: `「${v.word}」的て形是「${v.forms.te}」。`,
      });
    }
    if (allowed.has('ta') && v.forms?.ta) {
      out.push({
        prompt: { ja: v.word, zh: '写出这个动词的た形。' },
        accept: [v.forms.ta],
        explanation: `「${v.word}」的た形是「${v.forms.ta}」。`,
      });
    }
    return out;
  }
  const group = v.pos.find((p) => Object.hasOwn(endings, p));
  if (!group || /(?:行く|いく|ゆく|来る)$/u.test(v.word)) return [];
  const [suffix, te, ta] = endings[group];
  if (!v.word.endsWith(suffix) || !v.reading.endsWith(suffix)) return [];
  return [te, ta].map((ending, i) => {
    const accept = [...new Set([v.word, v.reading].map((w) => w.slice(0, -1) + ending))];
    return {
      prompt: { ja: v.word, zh: `写出这个动词的${i ? 'た' : 'て'}形。` },
      accept,
      explanation: `「${v.word}」的${i ? 'た' : 'て'}形是「${accept[0]}」。${group === 'v1' ? '一段' : '五段'}动词，词尾「${suffix}」换成「${ending}」。`,
    };
  });
}

export function lectureMaterial(unit: WorkspaceUnitFile, part: number) {
  const { vocab, grammar } = splitUnit(unit, part);
  const words = vocab.map((v) => ({
    id: v.id,
    word: v.word,
    kana: v.reading,
    meaning: definition(v.meaning_zh),
  }));
  if (unit.unit_id === 'N4-01') {
    for (const [word, kana, text, id] of stationWords[part - 1]) {
      words.push({ id: id || `station-${word}`, word, kana, meaning: text.split(' · ')[0] });
    }
  }
  return { words, grammar, vocab };
}

// Reading distractors are other readings actually covered in this part. Keep
// the same kana ending when possible so that the kanji determines the answer.
function readingChoices(
  words: ReturnType<typeof lectureMaterial>['words'],
  word: string,
  kana: string,
  tested: Set<string>,
  shuffle: ReturnType<typeof sampler>,
) {
  const ending = word.match(/[ぁ-ゖ]+$/u)?.[0] ?? '';
  const alternatives = words
    .filter(
      (v) =>
        v.word !== word &&
        !tested.has(v.kana) &&
        v.kana.endsWith(ending) &&
        /^[ぁ-ゖー]+$/u.test(v.kana),
    )
    .map((v) => v.kana);
  const difference = (s: string) => Math.abs(s.length - kana.length);
  const others = shuffle([...new Set(alternatives)])
    .sort((a, b) => difference(a) - difference(b))
    .slice(0, 3);
  if (others.length === 3) return shuffle([kana, ...others]);
}

function candidates(unit: WorkspaceUnitFile, part: number, shuffle: ReturnType<typeof sampler>) {
  const unitId = unit.unit_id;
  const { vocab, grammar, words } = lectureMaterial(unit, part);
  const bank: LectureQuestion[] = [];
  function add(itemId: string, kind: Kind, exercise: Exercise) {
    const choices = exercise.choices && shuffle([...new Set(exercise.choices)]);
    if (choices && choices.length < 2) return;
    bank.push({ ...exercise, itemId, kind, unitId, part, choices });
  }
  for (const { id, word, kana, meaning } of words) {
    const explanation = [word, kana !== word ? kana : '', meaning].filter(Boolean).join(' · ');
    if (/\p{Script=Han}/u.test(word) && /^[ぁ-ゖァ-ヶー]+$/u.test(kana)) {
      add(id, 'reading', {
        prompt: { ja: word, zh: '用假名写出本课读音。' },
        accept: [kana],
        explanation,
        testsReading: true,
      });
    }
    if (!meaning || meaning.includes(word)) continue;
    const others = shuffle(
      words.filter(
        (v) =>
          v.word !== word &&
          v.meaning &&
          !v.meaning.includes(v.word) &&
          !v.meaning.split(/[、，,]/u).some((m) => meaning.includes(m) || m.includes(meaning)),
      ),
    ).slice(0, 3);
    if (others.length < 2) continue;
    add(id, 'vocabulary', {
      prompt: { ja: word, zh: '选出本课词义。' },
      accept: [meaning],
      choices: [meaning, ...others.map((v) => v.meaning)],
      explanation,
    });
    const spelling =
      /\p{Script=Han}/u.test(word) &&
      /^[ぁ-ゖー]+$/u.test(kana) &&
      others.every((v) => v.kana !== kana && v.word !== kana);
    add(id, 'vocabulary', {
      prompt: spelling
        ? { ja: kana, zh: '选择对应的日语写法。' }
        : { ja: 'どの言葉ですか。', zh: `根据中文选词。${meaning}` },
      accept: [word],
      choices: [word, ...others.map((v) => v.word)],
      explanation,
      japaneseChoices: true,
    });
  }
  // N0 unlocks verb forms progressively; N5 introduces conjugations over several units.
  if (unit.level === 'N0') {
    const unlocked = unit.onboarding?.unlocked_forms ?? [];
    for (const v of vocab) for (const form of verbForms(v, unlocked)) add(v.id, 'verb', form);
  } else if (unit.level !== 'N5') {
    for (const v of vocab) for (const form of verbForms(v)) add(v.id, 'verb', form);
  }

  for (const g of grammar) {
    const examples = lectureExamples[g.id];
    if (examples) {
      for (const q of examples)
        add(g.id, q.prompt.ja.includes('（　）') ? 'grammar' : 'context', q);
      continue;
    }

    const explanation = [g.structure, g.explanation_zh, g.common_mistake_zh].join('  ');
    // Mask only a literal, unique occurrence. Never synthesize a conjugation from a grammar label.
    const target = g.title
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
    if (target) {
      add(g.id, 'grammar', {
        prompt: {
          ja: g.example_jp.replace(target, '（　）'),
          zh: `${g.example_zh} 按译文补出课文原句（${target.length} 个字${target.length >= 3 ? `，以「${target[0]}」开头` : ''}）。`,
        },
        accept: [target],
        explanation: `${g.example_jp} ${explanation}`,
      });
    }
    const otherRules = shuffle(
      grammar.filter((r) => r.id !== g.id && r.example_jp !== g.example_jp),
    );
    if (otherRules.length) {
      if (!target)
        add(g.id, 'context', {
          prompt: { ja: g.example_jp, zh: '选择与原句相符的中文。' },
          accept: [g.example_zh],
          choices: [g.example_zh, ...otherRules.slice(0, 3).map((r) => r.example_zh)],
          explanation,
        });
      const meanings = otherRules.filter(
        (r) => r.meaning_zh !== g.meaning_zh && r.theme !== g.theme,
      );
      if (meanings.length && (!target || words.length < 3))
        add(g.id, 'context', {
          prompt: { ja: g.title, zh: '选择本课中这个句型的用法。' },
          accept: [g.meaning_zh],
          choices: [g.meaning_zh, ...meanings.slice(0, 3).map((r) => r.meaning_zh)],
          explanation: `${g.example_jp} ${g.example_zh} ${explanation}`,
        });
    } else if (!target) {
      // A lone pattern may be inflected in the example. Ask for the textbook form explicitly.
      const label = g.title
        .replace(/（[^）]*）/gu, '')
        .replace(/^[〜～~]/u, '')
        .trim();
      const missing = label.match(/[ぁ-ゖァ-ヶー\p{Script=Han}]+$/u)?.[0];
      if (missing) {
        const tail = missing.slice(-Math.min(3, Math.max(1, missing.length - 1)));
        add(g.id, 'grammar', {
          prompt: {
            ja: g.example_jp,
            zh: `${g.example_zh} 请补全课本句型「${label.slice(0, -tail.length)}（　）」的原形（${tail.length} 个字）。`,
          },
          accept: [tail],
          explanation: `${g.title}　${explanation}`,
        });
      }
    }
  }
  return shuffle(bank);
}

// Reserve items for gaps left by rejected AI questions. Only reuse the exact
// unit and part, and never borrow the answer choices of a reading question.
export function reserveForPaper(paper: LecturePaper, units: Map<string, WorkspaceUnitFile>) {
  const seen = new Set<string>();
  const bank: LectureQuestion[] = [];
  for (const q of paper.questions) {
    const id = q.unitId + ':' + q.part;
    if (seen.has(id)) continue;
    seen.add(id);
    const unit = units.get(q.unitId);
    if (!unit) continue;
    bank.push(
      ...candidates(unit, q.part, sampler(paper.config.variant + q.part)).filter(
        (r) => !r.itemId.startsWith('gr-') && !r.testsReading,
      ),
    );
  }
  return bank;
}

export function buildLecturePaper(
  config: LectureConfig,
  index: WorkspaceUnitSummary[],
  units: Map<string, WorkspaceUnitFile>,
) {
  const [current, ...previous] = lectureSources(config, index);
  const shuffle = sampler(config.variant);
  const getUnit = (ref: LecturePosition) => {
    const unit = units.get(ref.unitId);
    if (!unit || unit.unit_id !== ref.unitId) throw new Error(`未找到单元 ${ref.unitId}。`);
    return unit;
  };
  const target = getUnit(current);
  const main = candidates(target, current.part, shuffle);
  const rules = splitUnit(target, current.part).grammar;
  const activeIds = new Set(main.map((q) => q.itemId));
  const reviews = previous.flatMap((ref) =>
    candidates(getUnit(ref), ref.part, shuffle).filter((q) => !activeIds.has(q.itemId)),
  );

  const questions: LectureQuestion[] = [];
  const used = new Set<string>();
  const prompts = new Set<string>();
  function take(bank: LectureQuestion[], limit: number) {
    const start = questions.length;
    // Cover distinct targets before re-testing one from a different angle.
    const sequence: Kind[] = ['grammar', 'reading', 'vocabulary', 'context', 'verb', 'vocabulary'];
    for (const fresh of [true, false]) {
      let before;
      do {
        before = questions.length;
        for (const kind of sequence) {
          if (questions.length - start >= limit) return;
          const next = bank.find(
            (q) =>
              q.kind === kind &&
              (!fresh || !used.has(q.itemId) || lectureExamples[q.itemId]) &&
              !prompts.has(q.prompt.ja + '\n' + q.prompt.zh),
          );
          if (!next) continue;
          questions.push(next);
          prompts.add(next.prompt.ja + '\n' + next.prompt.zh);
          used.add(next.itemId);
        }
      } while (questions.length > before);
    }
  }
  const reviewTarget = reviews.length ? Math.round(config.count * 0.3) : 0;
  take(main, config.count - reviewTarget);
  const mainCount = questions.length;
  take(shuffle(reviews), reviewTarget);
  const reviewCount = questions.length - mainCount;
  take(main, config.count - questions.length);
  if (!questions.length) throw new Error('本课暂时没有适合自动判分的题目。');

  // Choose kana after sampling so one question never lists another reading's answer.
  const readings = questions.filter((q) => q.testsReading);
  const tested = new Set(readings.map((q) => q.accept[0]));
  for (const q of readings) {
    const { words } = lectureMaterial(getUnit(q), q.part);
    const choices = readingChoices(words, q.prompt.ja, q.accept[0], tested, shuffle);
    if (choices) {
      q.prompt.zh = '选出本课读音。';
      q.choices = choices;
      q.japaneseChoices = true;
    }
  }

  return {
    config,
    theme: target.theme,
    reviewCount,
    questions: groupQuestions(questions, config.variant),
    aiCount: 0,
    examples: rules.map((g) => ({
      itemId: g.id,
      title: g.title,
      structure: g.structure,
      ja: g.example_jp,
      zh: g.example_zh,
      explanation: g.explanation_zh,
      tip: g.common_mistake_zh,
    })),
  };
}
