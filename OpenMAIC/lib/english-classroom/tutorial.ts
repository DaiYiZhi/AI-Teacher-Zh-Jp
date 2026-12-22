import type { z } from 'zod';
import { type Lesson, type Pack, type Item, type Track, type guideSchema } from './course';
import { localPart } from './practice';
import { type Line, themes } from './themes';
import { readingBank } from './reading-bank';
import { contrasts } from './contrasts';
import { skillPractice } from './skills';
import { write } from './items';
import {
  buildChunkPuzzle,
  confusableEnglishOptions,
  confusableGlossOptions,
  expandContrastChoices,
  seededShuffle,
} from './confusables';
import { buildLongDetailPacks } from './long-listening';
import { buildReadingLocatePacks } from './reading-comprehension';

export const phases = [
  '热身破冰',
  '词汇与搭配',
  '句法精讲',
  '长听与精读',
  '情景对练',
  '迁移应用',
  '独立测验',
  '错题回练',
] as const;
export type Phase = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type Mark = 'correct' | 'missed' | 'self' | 'review' | 'legacy';
export type Exercise = {
  phase: Phase;
  pack: Pack;
  index: number;
  title: string;
  mode: 'core' | 'read' | 'listen' | 'speak' | 'write';
  word?: Line;
  round?: number;
  retryOf?: number;
};
export type CourseGuide = z.infer<typeof guideSchema>;
export type Sequence = ReturnType<typeof buildTutorial>;

const themeMap = new Map(Object.values(themes).flat().map((t) => [t[0], t]));
const originals = new Map(
  Object.values(themes)
    .flat()
    .map(([id, , , , lines]) => [id, lines]),
);

export function material(unit: Lesson, track: Track) {
  const key =
    unit.exam === 'Writing Task 1'
      ? track === 'Academic'
        ? 'task-one'
        : 'gt-letter'
      : Object.hasOwn(readingBank, unit.id)
        ? unit.id
        : unit.id.slice(0, unit.id.lastIndexOf('-'));
  const extra = readingBank[key];
  const original = originals.get(key);
  const lines = original ? [...original, ...extra] : extra;
  const specialty = original
    ? skillPractice[unit.id.slice(unit.id.lastIndexOf('-') + 1)]
    : undefined;
  const levelOffset =
    unit.level === 'Pre-A1'
      ? 0
      : ['A1', 'A2'].includes(unit.level)
        ? 2
        : ['B1', 'B2'].includes(unit.level)
          ? 4
          : 6;
  const expressions =
    specialty?.examples
      .slice(levelOffset, levelOffset + 2)
      .filter((line) => !lines.some((l) => l[1].toLowerCase() === line[1].toLowerCase())) ?? [];
  const [marked, reason, setting] = contrasts[key];
  const [bracket, correct, wrong] = marked.match(/\[([^\]/]+)\/([^\]]+)\]/)!;
  const expanded = expandContrastChoices(key, correct, wrong);
  return {
    key,
    lines,
    specialty,
    expressions,
    reason,
    setting,
    correct,
    wrong,
    distractors: expanded.distractors,
    distractorNotes: expanded.distractorNotes,
    stem: marked.replace(bracket, '___'),
    model: marked.replace(bracket, correct),
  };
}

function expressionIndex([sentence, term]: Line) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return sentence.search(new RegExp('\\b' + escaped + '\\b', 'i'));
}
export function removeTerm(line: Line) {
  const index = expressionIndex(line);
  return line[0].slice(0, index) + '___' + line[0].slice(index + line[1].length);
}
export function exampleParts(line: Line) {
  const i = expressionIndex(line);
  return [
    line[0].slice(0, i),
    line[0].slice(i, i + line[1].length),
    line[0].slice(i + line[1].length),
  ];
}
const explanation = ([sentence, term, meaning, translation]: Line) =>
  sentence + '\n' + translation + ' 这里的 ' + term + ' 表示“' + meaning + '”。';

function withTask(pack: Pack, task: string): Pack {
  return { ...pack, task };
}
function brief(prompt: string, example: string, check: string, task: string, source = '') {
  return withTask(write(prompt, example, check, source), task);
}

const skills = {
  speaking: [
    '先把回答分成两个意群，停顿放在意思完整的位置。第二遍收起原句，用自己的真实经历替换。',
    '对方能从第一句听出你的立场或意图吗？有没有补上一句具体细节或例证？',
  ],
  listening: [
    '第一遍预读题干抓主旨与路标词；听到 Actually / Sorry / Instead 改口时立即划掉旧信息。',
    '哪条信息是说话人最终确认的，哪条只是先提到后被排除的干扰项？',
  ],
  reading: [
    '先抓每段首句概括功能，再把题干同义改写回溯到原文证据句，警惕绝对化与偷换范围。',
    '能准确指出支撑该选项的原句，并说明其余三个干扰项错在何处吗？',
  ],
  writing: [
    '先在草稿里列出读者对象和核心论点。写完先核查任务覆盖与衔接，再检查主谓、时态和搭配。',
    '读者能清晰看出你的核心判断、论证链条与适用边界吗？',
  ],
};

export function buildTutorial(
  unit: Lesson,
  track: Track,
  variant = 0,
  custom?: Pack,
  customGuide?: CourseGuide,
) {
  const guide = customGuide ?? unit;
  const lessonKey = unit.id + '-' + variant;
  const {
    key,
    lines,
    specialty,
    expressions,
    reason,
    setting,
    stem,
    correct,
    distractors,
    distractorNotes,
    model,
  } = material(unit, track);
  const primary = custom ?? localPart(unit, variant).pack;
  const alternate =
    Array.from({ length: unit.packs.length }, (_, i) => localPart(unit, variant + i + 1).pack).find(
      (p) =>
        p.source !== primary.source ||
        p.items.some((q, i) => q.prompt !== primary.items[i]?.prompt),
    ) ?? unit.packs[0];
  const early = unit.level === 'Pre-A1' || unit.level === 'A1';
  const basic = early || unit.level === 'A2';
  const extended = unit.level === 'C1' || unit.level === 'C2';
  const fullWriting = !!unit.minWords;
  const times =
    unit.minWords === 250
      ? [4, 10, 8, 11, 10, 40, 7]
      : unit.minWords === 150
        ? [5, 12, 10, 14, 14, 25, 10]
        : [5, 15, 12, 18, 18, 12, 10];
  const [strategy, criteria] = skills[unit.skill];
  const coaching = specialty?.method ?? strategy;
  const reminder = specialty?.tip ?? criteria;
  const steps: Exercise[] = [];

  function add(
    phase: Phase,
    title: string,
    mode: Exercise['mode'],
    pack: Pack,
    word?: Line,
    round?: number,
  ) {
    pack.items.forEach((_, index) => steps.push({ phase, title, mode, pack, index, word, round }));
  }

  function quiz(
    phase: Phase,
    title: string,
    mode: Exercise['mode'],
    task: string,
    source: string,
    prompt: string,
    answer: string,
    why: string,
    others: string[] = [],
    word?: Line,
    extraItem?: Partial<Item>,
  ) {
    const item: Item = {
      kind: others.length ? 'choice' : 'gap',
      prompt,
      answer,
      why,
      ...extraItem,
    };
    if (others.length) item.choices = seededShuffle([answer, ...others], lessonKey + steps.length);
    add(phase, title, mode, { source, task, items: [item] }, word);
  }

  const rows = seededShuffle(lines, lessonKey);
  const split =
    unit.exam === 'Writing Task 1'
      ? track === 'Academic'
        ? '先概括最显著的总体趋势，再选取两组关键极值或反转数据作对比。'
        : '先明确收信人身份与正式程度，再逐条列出三个任务点的核心事实。'
      : '先用一句英文亮明核心立场，再写出一个有因果机制支撑的论据。';

  if (fullWriting) {
    add(
      0,
      '审题与提纲构思',
      'write',
      brief(
        primary.items[0].prompt,
        primary.items[0].answer,
        primary.items[0].why,
        '只写两三句英文提纲，完整限时写作安排在第六阶段。' + split,
        primary.source,
      ),
    );
  } else {
    add(0, '热身诊断', 'core', { ...primary, items: primary.items.slice(0, 2) });
  }

  // Phase 1: High-confusion POS-aligned lexical & collocation training
  for (const [i, line] of rows.entries()) {
    const [sentence, term, gloss, translation] = line;
    if (i % 4 === 0) {
      quiz(
        1,
        '语境词义辨析',
        'read',
        '结合上下文搭配，从四个同词性混淆义中选出目标表达的准确含义。',
        sentence,
        `“${term}”在这句话里表示什么？`,
        gloss,
        explanation(line),
        confusableGlossOptions(line, unit.level, lessonKey + '-g-' + i),
        line,
      );
    } else if (i % 4 === 1) {
      quiz(
        1,
        '完形同词性选词',
        'read',
        '根据句意与语法搭配，从四个同词性英文混淆词中选出最恰当的一项。',
        '',
        `${translation}\n${removeTerm(line)}`,
        term,
        explanation(line),
        confusableEnglishOptions(line, unit.level, lessonKey + '-e-' + i),
        line,
      );
    } else if (i % 4 === 2) {
      quiz(
        1,
        '听音辨词',
        'listen',
        '点击播放听发音，在四个易混词义中选出听到表达的准确意思。',
        term,
        '听到的英文表达是什么意思？',
        gloss,
        explanation(line),
        confusableGlossOptions(line, unit.level, lessonKey + '-l-' + i),
        line,
      );
    } else {
      quiz(
        1,
        '语境搭配还原',
        'write',
        '结合中文句意补全英文原句中缺失的核心词或短语，注意词形准确。',
        translation,
        removeTerm(line),
        term,
        explanation(line),
        [],
        line,
      );
    }
  }
  for (const line of expressions) {
    quiz(
      1,
      '高阶专项搭配',
      'write',
      '根据场景专项表达补全句子，注意固定搭配与词尾变化。',
      line[3],
      removeTerm(line),
      line[1],
      explanation(line),
      [],
      line,
    );
  }

  // Phase 2: 4-Option Grammar Contrast + Interactive Chunk Assembly with Trap Tile + Guided Rewrite
  quiz(
    2,
    '核心易错结构四选一',
    'read',
    '辨析语法、搭配及母语负迁移陷阱，从四个混淆项中选出唯一地道准确的一项。',
    '',
    stem,
    correct,
    reason,
    [...distractors],
    undefined,
    distractorNotes ? { distractorNotes } : undefined,
  );

  const reorder = rows.find((l) => l[0].split(/\s+/).length > 3 && l[0].length <= 80) ?? rows[0];
  const puzzle = buildChunkPuzzle(reorder[0], lessonKey + '-chunk');
  quiz(
    2,
    '句法词块重组（含干扰块）',
    'write',
    '点击词块按地道英语语序拼出完整句子，注意识别并排除多余的语法干扰词块。',
    reorder[3],
    '请按英文语序拼装原句（排除冗余干扰词块）：',
    puzzle.answer,
    `${explanation(reorder)}\n避坑提示：${puzzle.trapNote}`,
    [],
    reorder,
    { tiles: puzzle.tiles },
  );

  add(
    2,
    '结构迁移改写',
    unit.skill === 'speaking' ? 'speak' : 'write',
    brief(
      early
        ? '保留示范句的核心骨架，替换成你身边真实的人或物品，说或写出一句新表达。'
        : '保留示范句的核心语法结构，改变其中一个限定条件或主体，写出贴合真实语境的新句子。',
      guide.contrast,
      guide.note,
      '先框出核心句法结构，再替换具体语义细节。' + guide.method.slice(0, 160),
      guide.demo,
    ),
  );

  // Phase 3: Dedicated Non-Reused Long Listening Multi-Q + Multi-Paragraph Reading Comprehension
  const matchedTheme = themeMap.get(key) ?? [
    key,
    unit.title,
    'How does this apply in practice?',
    unit.method,
    lines.slice(0, 4) as [Line, Line, Line, Line],
  ];
  const longListenPack = buildLongDetailPacks(unit.level, matchedTheme)[variant % 2]!;
  const longReadPack = buildReadingLocatePacks(unit.level, matchedTheme, track)[variant % 2]!;

  // Add 3 sequential exam listening tasks from the dedicated non-reused long dialogue
  add(3, '长听力 · 改口与细节追踪', 'listen', {
    ...longListenPack,
    items: longListenPack.items.slice(0, 3),
  });
  // Add 3 multi-paragraph reading comprehension tasks (Main Idea, Paraphrased Detail, Cross-Paragraph Inference)
  add(3, '阅读理解 · 主旨与同义定位', 'read', {
    ...longReadPack,
    items: [longReadPack.items[0]!, longReadPack.items[1]!, longReadPack.items[4]!],
  });
  add(
    3,
    '听读综合转述',
    'speak',
    brief(
      early
        ? '用两句英语分别概括刚才长对话里确认的安排和短文里的关键提醒。'
        : '综合刚才的长对话与多段短文，用自己的话概括核心事实及其中一项例外/限定条件。',
      rows[0][0] + ' ' + rows[1][0],
      '确保引用了可核实的细节，不要照抄整段原文。' +
        (extended ? '保留情态限定词与证据边界。' : '核对人称、时态与关键条件。'),
      '可先用关键词打腹稿，再口述或打字提交。',
      longReadPack.source,
    ),
  );

  // Phase 4: Multi-turn situational role-play / IELTS speaking progression
  const situation = customGuide?.scenario ?? setting;
  const prompts =
    customGuide?.rehearsal ??
    (unit.id === 'first-hello'
      ? [
          '早晨在迎新前台第一次见到同学 Ana。主动问候并自然介绍自己的名字。',
          '现场有些嘈杂，Ana 说 “Sorry, I didn’t catch that.” 换用 My name is 句式清晰重述并顺带拼读或确认。',
          '现在轮到你主动开启话题，用完整英文问句询问站在旁边的另一位新同学叫什么。',
          '对方回答 “Hi, I’m Leo, nice to meet you.” 自然回应并礼貌收束这段初次寒暄。',
          '脱稿完成一段完整的四轮迎新破冰对话（包含双方问候、自我介绍、反问与道别）。',
        ]
      : basic
        ? [
            '进入该真实生活场景，用一两句自然得体的英语向对方表明来意或开场。',
            `对方追问具体情况。请自然融入本课表达“${rows[0][1]}”（${rows[0][2]}）补充一条关键细节。`,
            '突发小状况：对方误听成了旧安排或表示原方案不可行。请礼貌澄清并提出替代方案。',
            '现在由你主动向对方确认一个关键限制条件（时间、费用或注意事项），使用完整英文问句。',
            '综合前四轮信息，脱离提示独立说出一整段连贯得体的解决方案或总结回应。',
          ]
        : [
            '面对考官或讨论搭档，开门见山亮明你的核心立场，并给出第一层因果机制。',
            '对方追问 “What concrete evidence or example supports that?” 举出一个具体案例支撑你的论点。',
            '对方抛出反方质疑，指出该做法在特定群体中可能失效。请先让步承认合理点，再限定适用边界。',
            '将你刚才回答中最笼统的一句话升级为更严谨的学术/职场表达，并反问对方一个澄清性问题。',
            '整合正反视角，完成一段逻辑严密、带条件限定的高质量综合陈述（对标雅思口语 Part 3 / 论证总结）。',
          ]);
  const samples =
    unit.id === 'first-hello' && !customGuide?.rehearsal
      ? [
          'Good morning, Ana. I’m Lin.',
          'My name is Lin.',
          'What is your name?',
          'Nice to meet you too, Leo. See you in class!',
          'A: Hello, I am Lin.\nB: Hi, I’m Ben.\nA: Nice to meet you, Ben.\nB: Nice to meet you too, Lin.',
        ]
      : [
          guide.demo,
          rows[0][0],
          guide.contrast,
          basic
            ? 'Just to check, does that include everything we need?'
            : 'Could you clarify under which conditions that exception applies?',
          (guide.demo + ' ' + guide.contrast).slice(0, 650),
        ];
  for (const [i, prompt] of prompts.entries()) {
    add(
      4,
      ['切入场景', '细节展开', '应对变故/反驳', '主动核实/升级', '脱稿整合'][i],
      i === 4 && unit.skill === 'writing' ? 'write' : 'speak',
      brief(prompt, samples[i], reminder + ' 示例仅供参考，鼓励结合你的真实经历自由作答。', situation),
      undefined,
      i,
    );
  }

  // Phase 5: Transfer to fresh exam material
  if (fullWriting) {
    add(5, '限时独立完成全文', 'core', primary);
  } else {
    add(5, '新语篇真题实战', 'core', alternate);
    add(
      5,
      '跨场景迁移输出',
      unit.skill === 'speaking' ? 'speak' : 'write',
      brief(
        early
          ? '围绕上面的新材料，结合你自己的生活实际写或说两三句完整英文（至少用上 1 个本课核心搭配）。'
          : '将上述新材料的核心发现与限制转述给未到场的同事或同学。' +
              (extended ? '务必保留证据边界与或然性语气。' : '注意符合沟通对象的语气分寸。'),
        guide.contrast,
        criteria,
        situation,
        alternate.source,
      ),
    );
  }

  // Phase 6: Closed-book Exit Check (High-confusion 4-choice + Dictation + Structural Gap + Independent Output)
  const finalTask = '闭卷独立测验（已收起词卡与提示）。请按考场标准完成以下检测。';
  for (const [i, row] of [rows[3], rows[4], rows[6], rows[7]].entries()) {
    if (i === 0) {
      quiz(
        6,
        '闭卷完形四选一',
        'read',
        finalTask,
        '',
        `${row[3]}\n${removeTerm(row)}`,
        row[1],
        explanation(row),
        confusableEnglishOptions(row, unit.level, lessonKey + '-exit-mc'),
        row,
      );
    } else if (i % 2 === 1) {
      quiz(
        6,
        '闭卷听写复测',
        'listen',
        finalTask,
        row[1],
        '听录音，准确拼写出听到的' + (row[1].includes(' ') ? '英文短语' : '英文单词') + '。',
        row[1],
        explanation(row),
        [],
        row,
      );
    } else {
      quiz(
        6,
        '闭卷语境还原',
        'write',
        finalTask,
        row[3],
        removeTerm(row),
        row[1],
        explanation(row),
        [],
        row,
      );
    }
  }
  quiz(
    6,
    '闭卷语法陷阱辨析',
    'read',
    '闭卷选出符合标准英语语法与逻辑的一项：',
    '',
    stem,
    correct,
    reason,
    [...distractors],
    undefined,
    distractorNotes ? { distractorNotes } : undefined,
  );
  add(
    6,
    '闭卷独立表达',
    unit.skill === 'writing' ? 'write' : 'speak',
    brief(
      unit.id === 'first-hello'
        ? '下午在图书馆遇到新同学。用 Hi 开场，介绍自己，主动询问对方姓名并表达很高兴认识对方。'
        : '完全脱稿完成一次独立英文回应：' +
            (basic
              ? '用两三句自然连贯的英语交代清楚核心信息与一个具体细节。'
              : '给出明确观点、一条具体论据/事实支撑，以及一个合理的适用条件。'),
      unit.id === 'first-hello'
        ? 'Hi, I’m Alex. What’s your name? Nice to meet you, Jo.'
        : guide.demo,
      unit.id === 'first-hello'
        ? '核对四个交际动作：问候、自我介绍、询问对方姓名、礼貌致意。'
        : criteria,
      unit.id === 'first-hello' ? '请用你喜欢的名字独立表达，不照抄前文。' : situation,
    ),
  );

  return {
    steps,
    times,
    lines: [...lines, ...expressions],
    model,
    reason,
    strategy: coaching,
    criteria: reminder,
    situation,
    hearing: longListenPack.source,
    readingPassage: longReadPack.source,
  };
}

// One delayed re-test per missed task. A missed word reappears as active recall in context.
export function reviewSteps(sequence: Sequence, marks: Mark[]) {
  return sequence.steps.flatMap((original, i): Exercise[] => {
    if (marks[i] !== 'missed' && marks[i] !== 'review') return [];
    const { word, pack, index } = original;
    const item = pack.items[index];
    const repair: Exercise = {
      ...original,
      phase: 7,
      retryOf: i,
      title: '回练 · ' + original.title,
    };
    if (word && item.kind !== 'open') {
      repair.mode = 'write';
      repair.pack = {
        source: word[3],
        task: '根据中文意思补全原句，写出本课单词或短语。',
        items: [{ kind: 'gap', prompt: removeTerm(word), answer: word[1], why: explanation(word) }],
      };
      repair.index = 0;
    } else if (
      item.choices &&
      !item.choices.includes('NOT GIVEN') &&
      !item.choices.every((v) => /^[A-D]$/.test(v))
    ) {
      repair.pack = {
        ...pack,
        items: [{ ...item, choices: [...item.choices.slice(1), item.choices[0]] }],
      };
      repair.index = 0;
    }
    return [repair];
  });
}

export function summarise(sequence: Sequence, marks: Mark[]) {
  const retry = reviewSteps(sequence, marks);
  const first = marks.slice(0, sequence.steps.length);
  const missed = retry.filter(
    (_, i) => !['correct', 'self'].includes(marks[sequence.steps.length + i]),
  );
  const correct = first.filter((m) => m === 'correct').length;
  const objective = correct + first.filter((m) => m === 'missed').length;
  return {
    correct,
    objective,
    open: first.filter((m) => m === 'self' || m === 'review').length,
    recovered: retry.length - missed.length,
    missed,
    retry,
  };
}
