import { buildTutorBeginnerExercises } from './beginner-grammar-drills';
import { lectureExamples } from './lecture-examples';
import { practiceModels } from './lecture-variations';
import { isBeginnerGrammarLevel, type DueReviewHint, type Example, type Exercise, type Lesson, type Section } from './lesson';
import type { WorkspaceUnitFile } from './workspace-bridge';
import { station } from './station';
import { introduction } from './introduction';
import { commonLimits } from './curriculum-guide';

export const MINUTES = [5, 10, 16, 10, 6, 8, 5] as const;
export const BEGINNER_MINUTES = [5, 10, 25, 30, 7, 8, 5] as const;
export function minutesForLevel(level?: string) {
  return isBeginnerGrammarLevel(level) ? BEGINNER_MINUTES : MINUTES;
}
export const PHASE_NAMES = ['热身', '词汇', '语法', '练习', '听读', '实战', '测验'];
export type Part = number;

export function partCount(counts: { vocab: number; grammar: number }) {
  return Math.max(2, Math.ceil(counts.vocab / 16), Math.ceil(counts.grammar / 5));
}
const pair = (ja: string, zh: string) => ({ ja, zh });
const line = (ja: string, kana: string, zh: string, speaker = '', itemId?: string): Example => ({
  ja,
  kana,
  zh,
  speaker,
  itemId,
});

function stratifiedVocabPortion<T extends { cluster?: string; pos?: string[] }>(
  items: T[],
  part: number,
  count: number,
): T[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const key = item.cluster || item.pos?.[0] || 'other';
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }
  const result: T[] = [];
  let remainderCursor = 0;
  for (const group of buckets.values()) {
    const len = group.length;
    const base = Math.floor(len / count);
    const rem = len % count;
    let start = 0;
    let end = 0;
    for (let p = 0; p < count; p++) {
      const size = base + ((p - remainderCursor + count) % count < rem ? 1 : 0);
      if (p === part - 1) {
        end = start + size;
        break;
      }
      start += size;
    }
    if (end > start) result.push(...group.slice(start, end));
    if (rem > 0) remainderCursor = (remainderCursor + rem) % count;
  }
  return result;
}

export function splitUnit(unit: WorkspaceUnitFile, part: Part) {
  const count = partCount(unit.counts);
  if (!Number.isInteger(part) || part < 1 || part > count) throw new RangeError('课次超出单元范围');
  function portion<T>(items: T[]) {
    return items.slice(
      Math.ceil(((part - 1) * items.length) / count),
      Math.ceil((part * items.length) / count),
    );
  }
  // A single construction gets a second session on contrast and transfer.
  let grammar = unit.grammar.length === 1 ? unit.grammar : portion(unit.grammar);
  let vocab = stratifiedVocabPortion(unit.vocab, part, count);
  if (unit.unit_id === 'N5-01') {
    // The introduction dialogue uses わたし. Keep the dictionary's formal reading in the source.
    vocab = vocab.map((v) => (v.word === '私' ? { ...v, reading: 'わたし' } : v));
  }
  if (unit.unit_id === 'N4-01') {
    const first = new Set(['gr-n4-235', 'gr-n4-109']);
    grammar = unit.grammar.filter((g) => first.has(g.id) === (part === 1));
    const words = new Set(['動く', '故障', '場所', '急ぐ', '案内']);
    vocab = unit.vocab.filter((v, i) => (i < 9 ? words.has(v.word) : i % 2 === 1) === (part === 1));
  }
  return { grammar, vocab };
}

export const stationWords = [
  [
    ['初めて', 'はじめて', '第一次 · 東京は初めて', '3f18999e09'],
    ['切符', 'きっぷ', '票 · 切符を買う', '4fee5be397'],
    ['機械', 'きかい', '机器 · この機械', '086990d912'],
    ['道に迷う', 'みちにまよう', '迷路 · 道に迷った'],
    ['案内所', 'あんないじょ', '问讯处 · 駅の案内所'],
  ],
  [
    ['駅', 'えき', '车站 · 駅に着く', 'd5f359c20b'],
    ['なくす', 'なくす', '弄丢 · 切符をなくす'],
    ['待つ', 'まつ', '等 · ここで待つ'],
    ['教える', 'おしえる', '告诉 · 道を教える'],
    ['助かる', 'たすかる', '帮大忙 · 助かります', '9cae12b7c2'],
  ],
];

function unique(lines: Example[]) {
  return lines.filter((e, i) => lines.findIndex((o) => o.ja === e.ja) === i);
}

// Repeatable option order across refreshes, with different correct positions.
function arrange(items: Exercise[], offset: number): Exercise[] {
  return items.map((item, i) => {
    if (!item.choices) return item;
    const options = [...new Set(item.choices)].filter((c) => c !== item.accept[0]);
    if (!options.length) return { ...item, choices: undefined };
    options.splice((i + offset + item.prompt.ja.length) % (options.length + 1), 0, item.accept[0]);
    return { ...item, choices: options };
  });
}

function wordQuestions(words: Example[]): Exercise[] {
  return words.map((v, i) => {
    const explanation = [v.ja, v.kana !== v.ja ? v.kana : '', v.zh]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 600);
    const others = [...words.slice(i + 1), ...words.slice(0, i)]
      .map((x) => x.ja)
      .filter((x) => x !== v.ja);
    const reading = i % 2 === 1 && v.kana !== v.ja && !/[a-zA-Z+]/.test(v.kana);
    return {
      prompt: reading
        ? pair(v.ja, '用假名写出读音。')
        : pair('どの言葉ですか。', '根据中文选词。' + v.zh.split(' · ')[0].slice(0, 180)),
      testsReading: reading,
      japaneseChoices: !reading,
      choices: reading || !others.length ? undefined : [v.ja, ...others.slice(0, 3)],
      accept: [reading ? v.kana : v.ja],
      itemId: v.itemId,
      explanation,
    };
  });
}

function grammarQuestions(lines: Example[]): Exercise[] {
  return lines.flatMap((e, i) => {
    const alternatives = [...lines.slice(i + 1), ...lines.slice(0, i)].filter((x) => x.zh !== e.zh);
    if (!alternatives.length) return [];
    return [
      {
        prompt: pair(e.ja, '哪一项最符合这句话的意思？'),
        choices: [e, ...alternatives.slice(0, 2)].map((x) => x.zh.slice(0, 200)),
        accept: [e.zh.slice(0, 200)],
        explanation: (e.cue || e.zh).slice(0, 600),
        itemId: e.itemId,
      },
    ];
  });
}

type Content = {
  words: Example[];
  rules: Example[];
  listening: Example[];
  practice: Exercise[];
  backupExercises?: Exercise[];
  exam: Exercise[];
  tasks: string[];
  opening: { ja: string; zh: string };
  recall: string;
};

function compose(base: Omit<Lesson, 'sections'>, c: Content): Lesson {
  const mins = minutesForLevel(base.level);
  const isBeginner = isBeginnerGrammarLevel(base.level);
  const phase = (idx: number, content: Section): Section => ({
    ...content,
    durationMinutes: mins[idx],
  });
  const speaking = c.tasks.map((task, i) => line('会話 ' + (i + 1), 'かいわ', task));
  const ask = pair('自分の言葉で答えてください。', '请用自己的话回答，再说说判断依据。');
  return {
    ...base,
    durationMinutes: isBeginner ? 90 : 60,
    sections: [
      phase(0, {
        phase: 'warmup',
        kind: 'intro',
        title: isBeginner ? '热身复测' : '热身与回忆',
        goal: c.recall,
        gateMode: 'open',
        teacher: pair('少し復習しましょう。', c.recall),
        examples: [],
        question: pair('前に覚えた言葉で一文作りましょう。', c.recall),
      }),
      phase(1, {
        phase: 'vocab',
        kind: 'intro',
        title: isBeginner ? '核心词汇与搭配' : '分组学词与搭配',
        gateMode: 'dialogue',
        goal: '先练读音、核心义、搭配和替换造句，再快速辨认拓展词。',
        teacher: pair(
          '一つずつ、短い文で使いましょう。',
          '每次只学一个词。先听读音和搭配，再换成你会用的短句。',
        ),
        examples: c.words,
        question: pair('短い文を作ってください。', '请用当前词说一个搭配或短句。'),
      }),
      phase(2, {
        phase: 'grammar',
        kind: 'explain',
        title: isBeginner ? '新语法与整句选择' : '句型结构与语境对比',
        gateMode: 'dialogue',
        teacher: pair(
          '形と使い方を比べましょう。',
          isBeginner
            ? '先听示范，再从完整日语句子中选出符合场景的一句，核对后完整读出来。'
            : '先判断说话目的，再拆词形与接续。比较换一种说法后的区别。',
        ),
        goal: isBeginner
          ? '分散示范与双向整句选择，每题核对后完整朗读正确句。'
          : '每项先讲语境和结构，再做替换、辨错和独立表达。',
        examples: c.rules,
        question: ask,
      }),
      phase(3, {
        phase: 'drill',
        kind: 'practice',
        title: isBeginner ? '混合辨析与渐进作答' : '选择、填空与纠错',
        gateMode: 'quiz',
        teacher: pair(
          '一問ずつ練習しましょう。',
          isBeginner
            ? '先做新旧混合整句选择与朗读，分清以后再撤掉选项做填空和改写。'
            : '先独立做题，答错后看解析，再重新作答。',
        ),
        goal: isBeginner
          ? '先双向整句辨析并朗读正确句，达标后渐进撤选项填空。'
          : '逐题完成，错题在本轮结束时重测。',
        examples: [],
        exercises: arrange(c.practice, 1),
        ...(c.backupExercises?.length ? { backupExercises: arrange(c.backupExercises, 1) } : {}),
        question: c.practice[0].prompt,
      }),
      phase(4, {
        phase: 'listen',
        kind: 'model',
        title: '听辨与跟读',
        gateMode: 'pronunciation',
        teacher: pair(
          '聞いて、意味を考えてから、言ってみましょう。',
          '听示范，先说大意，再跟读。没有麦克风可输入复述。',
        ),
        goal: '听清关键词，逐项跟读。只评价实际采集的音素。',
        examples: c.listening,
        question: ask,
      }),
      phase(5, {
        phase: 'roleplay',
        kind: 'practice',
        title: '脱稿情景对话',
        gateMode: 'dialogue',
        teacher: c.opening,
        question: c.opening,
        goal: '完成六轮有效日语表达，再换一个情境复用。',
        examples: speaking,
      }),
      phase(6, {
        phase: 'exit',
        kind: 'review',
        title: '独立测验与复盘',
        gateMode: 'quiz',
        teacher: pair(
          '最後は一人で答えてみましょう。',
          '独立完成新题。回顾今天能独立说的内容和还需复习的地方。',
        ),
        goal: '无提示检验，针对错误给出复习建议。',
        examples: [],
        exercises: arrange(c.exam, 2),
        question: c.exam[0].prompt,
      }),
    ],
  };
}

const tasks = [
  '用今天的词说明自己的情况',
  '回应对方的追问',
  '说明理由或补充细节',
  '向对方询问一件相关的事',
  '修改一个条件重新表达',
  '换一个真实生活场景独立表达',
];

export function makeUnitLesson(
  unit: WorkspaceUnitFile,
  part: Part,
  dueReviews: DueReviewHint[],
): Lesson {
  const scope = splitUnit(unit, part);
  const count = partCount(unit.counts);
  const special = unit.unit_id === 'N4-01' ? station(part === 1 ? 1 : 2) : undefined;
  const first = unit.unit_id === 'N5-01';
  const intro = first ? introduction(part) : undefined;
  const words = scope.vocab.map((v) =>
    line(
      (v.word || v.reading).slice(0, 80),
      (v.reading || v.word).slice(0, 110),
      (
        v.meaning_zh
          ?.replace(/【[^】]+】/gu, '')
          .trim()
          .split(/[；;]/)[0] ||
        v.meanings_en?.[0] ||
        v.word
      ).slice(0, 150),
      '核心词',
      v.id,
    ),
  );
  if (special) {
    words.unshift(
      ...stationWords[part - 1].map(([ja, kana, zh, id]) => line(ja, kana, zh, '核心词', id)),
    );
  }
  // Long grammar clusters share a small word pool. Reuse earlier words as review, never as new credit.
  const previous = unit.vocab
    .slice(0, Math.ceil(((part - 1) * unit.vocab.length) / count))
    .reverse();
  for (const v of previous) {
    if (words.length >= 10) break;
    words.push({
      ...line(v.word || v.reading, v.reading || v.word, v.meaning_zh || v.word, '核心词', v.id),
      cue: '复习词。用这节课的新句型重新造句。',
    });
  }
  const vocab = unique(words);
  const core = vocab.slice(0, 10);
  const extra = vocab.slice(10);
  const rules =
    special?.rules ??
    intro?.rules ??
    scope.grammar.map((g) => ({
      ...line(
        (g.example_jp || g.title).slice(0, 250),
        (g.example_jp || g.title).slice(0, 250),
        (g.example_zh || g.meaning_zh).slice(0, 220),
        g.title.slice(0, 36),
        g.id,
      ),
      cue: [g.structure, g.explanation_zh, g.usage_note_zh, g.common_mistake_zh]
        .filter(Boolean)
        .join('。')
        .replace(/。+/gu, '。')
        .slice(0, 380),
    }));
  const secondExamples = scope.grammar.map((g) =>
    practiceModels({ id: g.id }).find((e) => !e.ja.includes('[')),
  );
  const targets = scope.grammar
    .map((g) => g.title)
    .join('、')
    .slice(0, 142);
  const ruleChoices: Exercise[] = scope.grammar.map((g, i) => {
    const choices = [g, ...scope.grammar.filter((x) => x.id !== g.id)]
      .map((x) => x.meaning_zh.slice(0, 180))
      .filter(Boolean);
    return {
      prompt: pair(
        (intro?.rules.find((r) => r.itemId === g.id)?.ja || g.example_jp || g.title).slice(0, 248),
        '选择「' + g.title + '」在这里的意思。',
      ),
      choices: [...new Set([...choices, '表示说话的时间', '表示人物的数量'])].slice(0, 3),
      accept: [choices[0]],
      explanation: (rules[i]?.cue || g.explanation_zh || g.meaning_zh).slice(0, 480),
      itemId: g.id,
    };
  });
  const repeats = unit.grammar.length === 1 && part > 1;
  const native =
    first && part === 2
      ? [
          line('お名前は何ですか。', 'おなまえはなんですか。', '请问您叫什么名字？'),
          line('わたしはリンです。', 'わたしはりんです。', '我是林。'),
          line('リンさんは学生ですか。', 'りんさんはがくせいですか。', '林同学是学生吗？'),
          line('はい、大学の学生です。', 'はい、だいがくのがくせいです。', '是的，我是大学生。'),
          line('わたしも学生です。', 'わたしもがくせいです。', '我也是学生。'),
          line(
            'こちらは学校の先生です。',
            'こちらはがっこうのせんせいです。',
            '这位是学校的老师。',
          ),
        ]
      : first
        ? [
            line('はじめまして。', 'はじめまして。', '初次见面。'),
            line('わたしはリンです。', 'わたしはりんです。', '我是林。'),
            line(
              '日本語学校の学生です。',
              'にほんごがっこうのがくせいです。',
              '我是日语学校的学生。',
            ),
            line('会社員じゃありません。', 'かいしゃいんじゃありません。', '我不是公司职员。'),
            line('中国から来ました。', 'ちゅうごくからきました。', '我来自中国。'),
            line('どうぞよろしくお願いします。', 'どうぞよろしくおねがいします。', '请多关照。'),
          ]
        : [];
  const hearing = special?.listening ?? unique([...native, ...rules, ...core]).slice(0, 6);
  const wordBank = wordQuestions([...extra, ...core]);
  const beginnerBank = isBeginnerGrammarLevel(unit.level)
    ? buildTutorBeginnerExercises(unit.unit_id, part)
    : null;
  const drills = beginnerBank
    ? [
        ...beginnerBank.exercises,
        ...(special ? special.practice : []),
        ...wordBank.slice(0, Math.max(extra.length, 4)),
      ]
    : special
      ? [...special.practice, ...wordBank.slice(0, Math.max(extra.length, 4))]
      : [...wordBank.slice(0, -3), ...ruleChoices, ...grammarQuestions(rules).slice(0, 3)];
  // A separate pass after the word work, keeping the private exit quiz unseen.
  const contrastPass: Exercise[] = scope.grammar.flatMap((g, i) => {
    const alt = secondExamples[i];
    if (!alt) return [];
    const held = lectureExamples[g.id]?.[1];
    if (held && !drills.some((q) => q.prompt.ja === held.prompt.ja))
      return [{ ...held, itemId: g.id }];
    const alternatives = unit.grammar.filter((o) => o.id !== g.id).map((o) => o.title);
    const choices = [
      ...new Set([g.title, ...alternatives, 'だけ', '前に', 'ので', 'ばかり']),
    ].slice(0, 4);
    return [
      {
        prompt: pair(alt.ja, '找出本句用来表达「' + g.meaning_zh + '」的本课句型。'),
        choices,
        accept: [g.title],
        explanation: (alt.zh + ' ' + g.structure + '。' + g.common_mistake_zh).slice(0, 540),
        itemId: g.id,
      },
    ];
  });
  const exam = special?.exam ??
    intro?.exam ?? [...grammarQuestions(hearing).slice(0, 2), ...wordBank.slice(-3)];
  const previousTargets =
    part > 1
      ? splitUnit(unit, part - 1)
          .grammar.map((g) => g.title)
          .join('、')
      : '';
  const focus = special?.title || (repeats ? '换场景辨析与迁移' : targets);
  return compose(
    {
      title: (unit.unit_id + ' · ' + part + '/' + count + ' ' + unit.theme + ' · ' + focus).slice(
        0,
        172,
      ),
      level: unit.level,
      unitId: unit.unit_id,
      part,
      partCount: count,
      passThreshold: unit.level === 'N0' ? 70 : unit.level === 'N5' ? 75 : 80,
      goals: [
        ('用日语完成「' + focus + '」，能说明接续、语境并独立改写。').slice(0, 215),
        (
          core.length +
          ' 个重点词，' +
          extra.length +
          ' 个辨认词。' +
          (extra.length ? '辨认词 ' + extra.map((v) => v.ja).join('、') : '')
        ).slice(0, 210),
        '完成六轮情景表达与独立测验。' +
          (part < count
            ? '通过后继续本单元第 ' + (part + 1) + ' 课。'
            : '本课综合复用前面学过的内容。'),
      ],
      guardrails: unit.onboarding
        ? [
            ...commonLimits,
            `已解锁范围：${unit.onboarding.unlocked_scope_zh}`,
            `严禁超前：${unit.onboarding.forbidden_patterns_zh.join('；')}`,
          ]
        : commonLimits,
      dueReviews,
    },
    {
      words: [
        ...core,
        ...extra.map((v) => ({ ...v, cue: '辨认词。先听读音，再说出中文意思即可。' })),
      ],
      rules,
      listening: hearing,
      practice: [
        ...drills,
        ...contrastPass.filter((q) => !exam.some((e) => e.prompt.ja === q.prompt.ja)),
      ].slice(0, isBeginnerGrammarLevel(unit.level) ? 64 : 32),
      ...(beginnerBank?.backups.length ? { backupExercises: beginnerBank.backups.slice(0, 32) } : {}),
      exam,
      recall: (previousTargets
        ? '先不看笔记，用上节「' + previousTargets + '」说一句，再换一个说法。'
        : '回想「' + unit.theme + '」的场景，用学过的日语说一句，再换一个条件。'
      ).slice(0, 240),
      opening: special
        ? pair('どうなさいましたか。', '我是站员。请先说明遇到了什么情况。')
        : first
          ? pair('はじめまして。お名前は？', '我是新同学，初次见面。请自我介绍。')
          : pair(
              '今日はどうですか。',
              ('结合「' + focus + '」选择一个生活场景，一起对话。').slice(0, 240),
            ),
      tasks: special?.goals ?? intro?.tasks ?? tasks,
    },
  );
}

// Keep model-authored explanations and examples. Scheduling, tests and progression stay local.
export function pacePreparedLesson(prepared: Lesson, unitLesson?: Lesson): Lesson {
  if (!unitLesson && prepared.sections[0]?.phase) return prepared;
  const select = (kind: Section['kind']) => prepared.sections.filter((s) => s.kind === kind);
  const original = prepared.sections;
  const examples = unique(original.flatMap((s) => s.examples));
  const intro = select('intro').flatMap((s) => s.examples);
  const rules = select('explain').flatMap((s) =>
    s.examples.map((ex) => ({
      ...ex,
      cue: (ex.cue || s.teacher.zh).slice(0, 390),
    })),
  );
  const voice = unique(
    [...select('model'), ...select('practice')].flatMap((s) => s.examples).concat(examples),
  );
  const questions = original.flatMap((s) =>
    s.check
      ? [
          {
            prompt: s.question,
            choices: s.check.choices,
            accept: [s.check.choices[s.check.correct]],
            explanation: s.check.feedback.zh,
          },
        ]
      : [],
  );
  if (unitLesson) {
    const guided = unitLesson.unitId === 'N4-01' || unitLesson.unitId === 'N5-01';
    const sections = unitLesson.sections.map((s) => {
      if (s.phase === 'grammar')
        return {
          ...s,
          teacher: select('explain')[0].teacher,
          examples: guided ? s.examples : unique([...s.examples, ...rules]).slice(0, 12),
        };
      if (s.phase === 'listen')
        return guided ? s : { ...s, examples: unique([...voice, ...s.examples]).slice(0, 6) };
      if (s.phase === 'drill')
        return { ...s, exercises: [...s.exercises!, ...questions].slice(0, 32) };
      if (s.phase === 'roleplay') return { ...s, question: select('review')[0].question };
      return s;
    });
    return { ...unitLesson, sections };
  }
  const bank = grammarQuestions(voice);
  const replacements = wordQuestions(examples);
  const dialogues = select('review')[0];
  return compose(
    { ...prepared, unitId: undefined },
    {
      words: (intro.length ? intro : examples)
        .slice(0, 12)
        .map((e) => ({ ...e, speaker: '核心词' })),
      rules: rules.length ? rules.slice(0, 12) : examples.slice(0, 6),
      listening: voice.slice(0, 6),
      practice: [...questions, ...bank, ...replacements.slice(0, -4)].slice(0, 24),
      exam: replacements.slice(-4),
      tasks,
      opening: dialogues.question,
      recall: prepared.goals[0],
    },
  );
}
