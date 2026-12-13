import type { z } from 'zod';
import { type Lesson, type Pack, type Item, type Track, type guideSchema } from './course';
import { localPart } from './practice';
import { type Line, themes } from './themes';
import { readingBank } from './reading-bank';
import { contrasts } from './contrasts';
import { skillPractice } from './skills';
import { write } from './items';

export const phases = [
  '热身诊断',
  '词汇与搭配',
  '句型精讲',
  '综合听读',
  '多轮表达',
  '情境应用',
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
  return {
    lines,
    specialty,
    expressions,
    reason,
    setting,
    correct,
    wrong,
    stem: marked.replace(bracket, '___'),
    model: marked.replace(bracket, correct),
  };
}

function shuffled<T>(input: T[], key: string) {
  let seed = 2166136261;
  for (const c of key) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const values = input.slice();
  for (let i = values.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(((i + 1) * seed) / 4294967296);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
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
    '先把回答分成两个意群，停顿放在意思完整的位置。第二遍收起原句，用自己的话重新说。',
    '对方能从第一句听出你的意思吗？有没有一句和场景有关的补充？',
  ],
  listening: [
    '第一遍只听人物与事件。第二遍只补空缺，听到更正时划掉旧信息。最后对照原文定位听错的词。',
    '哪条信息来自录音，哪条只是你的推测？可以用原话再次确认吗？',
  ],
  reading: [
    '先用一两句话概括材料，再从题干倒查原句。划出否定词、范围和时间，判断证据能支持到哪一步。',
    '先指出证据所在的句子，再核对人物、范围、时间有没有变化。',
  ],
  writing: [
    '先在草稿里列出对象和需要回应的要点。写完第一版再用第二遍检查主语、动词、词序和标点。',
    '读者能看出你在回应谁、想表达什么、根据在哪里吗？',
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
  const { lines, specialty, expressions, reason, setting, stem, correct, wrong, model } = material(
    unit,
    track,
  );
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
  ) {
    const item: Item = { kind: others.length ? 'choice' : 'gap', prompt, answer, why };
    if (others.length) item.choices = shuffled([answer, ...others], lessonKey + steps.length);
    add(phase, title, mode, { source, task, items: [item] }, word);
  }
  const rows = shuffled(lines, lessonKey);
  const meaningOptions = (line: Line) =>
    shuffled(
      lines.filter((l) => l !== line),
      lessonKey + line[1],
    )
      .slice(0, 3)
      .map((l) => l[2]);
  const split =
    unit.exam === 'Writing Task 1'
      ? track === 'Academic'
        ? '先概括最明显的变化，再找两组可以对比的数值。'
        : '先确定收信人与写信目的，再列出需要回应的三项内容。'
      : '先用一句英文回应题目，再写出一个可以展开的理由。';
  if (fullWriting) {
    add(
      0,
      '审题与构思',
      'write',
      brief(
        primary.items[0].prompt,
        primary.items[0].answer,
        primary.items[0].why,
        '只写两三句英文提纲，完整写作安排在第六阶段。' + split,
        primary.source,
      ),
    );
  } else {
    add(0, '先试一遍', 'core', primary);
  }

  for (const [i, line] of rows.entries()) {
    const [sentence, term, gloss, translation] = line;
    if (i % 4 === 0) {
      quiz(
        1,
        '词义辨析',
        'read',
        '读句子，选出目标表达在这里的含义。',
        sentence,
        '“' + term + '”在这句话里表示什么？',
        gloss,
        explanation(line),
        meaningOptions(line),
        line,
      );
    } else if (i % 4 === 1) {
      quiz(
        1,
        '听音辨义',
        'listen',
        '点击播放，听词或短语。先判断意思，再打开例句核对。',
        term,
        '听到的表达是什么意思？',
        gloss,
        explanation(line),
        meaningOptions(line),
        line,
      );
    } else if (i % 4 === 2) {
      quiz(
        1,
        '搭配填空',
        'read',
        '根据中文意思，用本课词卡上的原词或短语补全空格。',
        translation,
        removeTerm(line),
        term,
        explanation(line),
        [],
        line,
      );
    } else {
      quiz(
        1,
        '看义拼写',
        'write',
        '请写出本课例句中相应的英文表达。保留词形，短语要写全。',
        '',
        '“' + gloss + '”怎么写？\n' + removeTerm(line),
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
      '专项表达',
      'write',
      '根据这个场景的专项表达补全句子。只写缺少的单词或短语。',
      line[3],
      removeTerm(line),
      line[1],
      explanation(line),
      [],
      line,
    );
  }
  quiz(
    2,
    '识别易错点',
    'read',
    '比较两种表达，按句意选出更合适的一项。',
    '',
    stem,
    correct,
    reason,
    [wrong],
  );
  for (const [i, line] of rows.slice(1, 3).entries()) {
    const candidates = shuffled(
      lines.filter((l) => l !== line),
      lessonKey + 'syntax' + i,
    ).slice(0, 2);
    quiz(
      2,
      '从句意到结构',
      'read',
      '先用自己的话说一遍，再选出与中文意思相符的完整表达。',
      '',
      '哪一句表达了“' + line[3] + '”？',
      line[0],
      explanation(line),
      candidates.map((l) => l[0]),
      line,
    );
  }
  const reorder = rows.find((l) => l[0].split(/\s+/).length > 2 && l[0].length <= 64) ?? rows[0];
  const parts = reorder[0].replace(/[.?!]$/, '').split(/\s+/);
  const size = Math.ceil(parts.length / 4);
  const chunks = Array.from({ length: Math.ceil(parts.length / size) }, (_, i) =>
    parts.slice(i * size, (i + 1) * size).join(' '),
  );
  quiz(
    2,
    '词块排序',
    'write',
    '按中文意思排列给出的全部词块，写出完整原句。保留原有缩写和句中标点。',
    reorder[3],
    '请还原句子。\n' + [...chunks.slice(1), chunks[0]].join('  /  '),
    reorder[0],
    explanation(reorder),
  );
  add(
    2,
    '改写示范',
    unit.skill === 'speaking' ? 'speak' : 'write',
    brief(
      early
        ? '仿照示范，换一个人名、物品或细节，再写或说一句。'
        : '保留示范中的核心结构，改变一个具体条件，写出合乎新情境的一句英语。',
      guide.contrast,
      guide.note,
      '先找出可以替换的部分，保留其余结构。' + guide.method.slice(0, 160),
      guide.demo,
    ),
  );

  const audio = lines.slice(4);
  const text = lines.slice(0, 4);
  const hearing =
    unit.id === 'first-hello'
      ? 'A: ' + audio[0][0] + ' ' + audio[1][0] + '\nB: ' + audio[2][0] + ' ' + audio[3][0]
      : audio.map((l) => l[0]).join(' ');
  const passage = text.map((l, i) => i + 1 + '. ' + l[0]).join('\n');
  const offset = (unit.number + variant) % 4;
  const hear = audio[offset],
    second = audio[(offset + 1) % 4],
    third = audio[(offset + 2) % 4];
  const scan = text[(offset + 1) % 4],
    other = text[(offset + 2) % 4];
  const heard = '听完四句话，先记大意，再听细节。需要时可以回放，答完再核对文本。';
  quiz(
    3,
    '听力 · 定位',
    'listen',
    heard,
    hearing,
    '录音第 ' + (offset + 1) + ' 句表达了什么意思？',
    hear[3],
    explanation(hear),
    audio.filter((l) => l !== hear).map((l) => l[3]),
    hear,
  );
  quiz(
    3,
    '听力 · 补全',
    'listen',
    '根据录音中的原话填空，注意缩写和词尾。',
    hearing,
    removeTerm(second),
    second[1],
    explanation(second),
    [],
    second,
  );
  quiz(
    3,
    '听力 · 精听',
    'listen',
    '听出下面这句对应的英文。只写原句缺少的部分。',
    hearing,
    third[3] + '\n' + removeTerm(third),
    third[1],
    explanation(third),
    [],
    third,
  );
  quiz(
    3,
    '阅读 · 找证据',
    'read',
    '对照四句文字，选出能直接支持题干的句子编号。',
    passage,
    '哪一句表示“' + scan[3] + '”？',
    String(text.indexOf(scan) + 1),
    explanation(scan),
    text.filter((l) => l !== scan).map((l) => String(text.indexOf(l) + 1)),
  );
  quiz(
    3,
    '阅读 · 精确摘录',
    'read',
    '只从指定句子里抄出对应的单词或短语。',
    passage,
    '第 ' + (text.indexOf(other) + 1) + ' 句中，哪个表达表示“' + other[2] + '”？',
    other[1],
    explanation(other),
    [],
    other,
  );
  const link = unit.number % 2 ? audio[(offset + 3) % 4] : text[(offset + 3) % 4];
  const hasTerm = (source: Line[]) =>
    source.some(([sentence]) => expressionIndex([sentence, link[1], '', '']) !== -1);
  const location = hasTerm(audio) ? (hasTerm(text) ? '两边都有' : '仅在录音里') : '仅在文字里';
  quiz(
    3,
    '听读对照',
    'read',
    '把现在的四句文字与刚才的录音对照，判断目标表达的出处。',
    passage,
    '完整的“' + link[1] + '”出现在哪里？',
    location,
    explanation(link),
    ['仅在录音里', '仅在文字里', '两边都有'].filter((v) => v !== location),
    link,
  );
  add(
    3,
    '综合复述',
    'speak',
    brief(
      early
        ? '用两句英语复述。第一句说一条听到的信息，第二句说一条读到的信息。'
        : '把录音和文字各取一个要点，用英语说明它们之间的联系或区别。不要加入没有证据的细节。',
      hear[0] + ' ' + scan[0],
      '各说出一条可核对的信息。' +
        (extended ? '标明来源，保留限定词和不确定性。' : '检查关键词和句中的人物是否对应。'),
      '可以先写关键词，再用麦克风分段口述或打字。',
      passage,
    ),
  );

  const situation = customGuide?.scenario ?? setting;
  const prompts =
    customGuide?.rehearsal ??
    (unit.id === 'first-hello'
      ? [
          '早晨第一次见到同学 Ana。用一句问候接上自己的名字。',
          'Ana 说 “Sorry?”。换一种说法再介绍自己，这次用 My name 开头。',
          '现在你想知道另一位同学的名字。用一句完整的英文问句提问。',
          '对方回答 “I’m Leo.”。回应他并礼貌结束这次见面。',
          '不看前面的回答，写出你和新同学的四句对话。双方都要说出名字。',
        ]
      : basic
        ? [
            '进入这个场景，用一句英文开场。先让对方知道要谈什么。',
            '用上本课的“' + rows[0][2] + '”补充一个具体信息。不要照抄上一句。',
            '对方没有听懂。用更简单的说法再表达一次，换掉至少一个词。',
            '现在换你提问。用一个英文问句确认对方的信息，或请求对方重复。',
            '换到另一个时间、地点或人物，把前几轮连成一段完整的英文表达。',
          ]
        : [
            '先表明你的立场或意图，用一两句英语直接回应场景。',
            '对方追问 “What makes you say that?”。举出一个具体事例，说明它怎样支持你的回答。',
            '对方希望看到另一种可能。提出一个不同解释或替代方案，并说明它在什么条件下成立。',
            '回看上一轮，把其中最笼统的一处换成可核实的细节，再提出一个澄清问题。',
            '综合前几轮，用一段英语给出修订后的答复。回应最强的异议，保留必要的限定。',
          ]);
  const samples =
    unit.id === 'first-hello' && !customGuide?.rehearsal
      ? [
          'Good morning, Ana. I’m Lin.',
          'My name is Lin.',
          'What is your name?',
          'Nice to meet you, Leo.',
          'A: Hello, I am Lin.\nB: Hi, I’m Ben.\nA: Nice to meet you, Ben.\nB: Nice to meet you, Lin.',
        ]
      : [
          guide.demo,
          rows[0][0],
          guide.contrast,
          basic ? 'Sorry, could you say that again?' : 'Could you explain what you mean by that?',
          (guide.demo + ' ' + guide.contrast).slice(0, 650),
        ];
  for (const [i, prompt] of prompts.entries()) {
    add(
      4,
      ['开场', '补充细节', '换个说法', '追问确认', '连贯表达'][i],
      i === 4 && unit.skill === 'writing' ? 'write' : 'speak',
      brief(prompt, samples[i], reminder + ' 示例用于借用表达，内容可自行替换。', situation),
      undefined,
      i,
    );
  }
  if (fullWriting) {
    add(5, '独立完成全文', 'core', primary);
  } else {
    add(5, '换材料独立作答', 'core', alternate);
    add(
      5,
      '迁移应用',
      unit.skill === 'speaking' ? 'speak' : 'write',
      brief(
        early
          ? '围绕上面的场景，用自己的信息写两句。至少用一个本课短语。'
          : '把任务转述给一位未在场的人，说明其中一个具体细节。' +
              (extended ? '补充一条证据不足时应保留的限制。' : '注意对象和语气。'),
        guide.contrast,
        criteria,
        situation,
        alternate.source,
      ),
    );
  }
  const finalTask = '不看提示，独立完成本题。词汇题按这节课学过的原词或短语填写。';
  for (const [i, row] of [rows[3], rows[4], rows[6], rows[7]].entries()) {
    if (i % 2 === 0)
      quiz(
        6,
        '听写复测',
        'listen',
        finalTask,
        row[1],
        '听写这个' + (row[1].includes(' ') ? '短语' : '词') + '。',
        row[1],
        explanation(row),
        [],
        row,
      );
    else
      quiz(
        6,
        '词形复测',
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
  quiz(
    6,
    '结构回忆',
    'write',
    '按课堂辨析时的原句补全空格，请保留原来的词形。',
    '',
    stem,
    correct,
    reason,
  );
  add(
    6,
    '独立输出',
    unit.skill === 'writing' ? 'write' : 'speak',
    brief(
      unit.id === 'first-hello'
        ? '下午见到新同学。用 Hi 开场，报出自己的名字，问对方叫什么，再说很高兴认识对方。'
        : '不看范例，完成一次新的表达。' +
            (basic
              ? '请用两三句英语，换掉一个细节。'
              : '用英语给出结论、支撑它的具体信息和适用条件。'),
      unit.id === 'first-hello'
        ? 'Hi, I’m Alex. What’s your name? Nice to meet you, Jo.'
        : guide.demo,
      unit.id === 'first-hello'
        ? '核对四个动作，问候、介绍自己、问对方名字、表达很高兴认识对方。'
        : criteria,
      unit.id === 'first-hello' ? '换一个名字，不用照搬前面的对话。' : situation,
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
    hearing,
  };
}

// One delayed re-test per missed task. Only the original pass can add items.
// A missed word reappears as recall in context, not as the same choice again.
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
