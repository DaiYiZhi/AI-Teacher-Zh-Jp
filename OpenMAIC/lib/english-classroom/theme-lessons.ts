import type { Level, Pack, Track } from './course';
import type { Study } from './syllabus';
import type { Line, Theme } from './themes';
import { read, write } from './items';
import { evidence } from './evidence';
import { writingWorkshop } from './task-one';
import { perspectives } from './perspectives';

function cloze([text, word]: Line) {
  return text.replace(new RegExp('\\b' + word + '\\b', 'i'), '___');
}

const part = (lines: Line[]) => lines.map(([text]) => text).join(' ');
const summary = (lines: Line[]) => lines.map(([, , , zh]) => zh).join('');
const paired = (lines: Line[]) =>
  lines.map(([text], i) => (i % 2 ? 'B: ' : 'A: ') + text).join('\n');
const explain = ([text, word, gloss, zh]: Line) =>
  text + '\n' + zh + ' 这里的 ' + word + ' 表示“' + gloss + '”。';
const letter = (i: number) => 'ABCD'[i];

const output: Record<Level, [string, string, string]> = {
  'Pre-A1': [
    '用一个完整短句回应，先说对人或物。',
    '试着连续说两句，把一个细节换成自己的。',
    '写两句介绍，检查主语、动词和句号。',
  ],
  A1: [
    '用一到两句回答，再说一个时间、地点或数量。',
    '用两三句向朋友讲清一件事，最后问对方一个问题。',
    '写一则两三句话的消息，给出一个具体细节和一句回应。',
  ],
  A2: [
    '用三四句介绍具体情境和原因。',
    '按先后顺序说清事情经过，补一句感受或下一步打算。',
    '写一段约 40 至 60 词的消息，交代情境、理由和行动。',
  ],
  B1: [
    '先直接回答问题，再用最近的一次经历说明理由。',
    '用约一分钟叙述具体事例，补充一处原因和一处结果。',
    '写一个约 80 词的完整段落，用一件具体的事支持观点。',
  ],
  B2: [
    '说明选择的依据，并解释为什么另一种做法可能不合适。',
    '准备一分钟，连续说一到两分钟。包含背景、选择、转折和结果。',
    '写两个相互衔接的段落，比较两个方案并解释自己的偏好。',
  ],
  C1: [
    '分别说明事实和解释，用一个反例限定自己的结论。',
    '用一到两分钟讨论不同群体的利益，回应一个可能的反对理由。',
    '写清论点与反方理由，比较两者分量后给出有依据的结论。',
  ],
  C2: [
    '先界定一个含义不明的概念，再准确区分事实、假设和推断。',
    '用一到两分钟综合证据，回应最有力的反驳，并说明何种新证据会使你改判。',
    '并列两种合理解释，判断各自的证据力度，明确暂定结论的适用边界。',
  ],
};

// Each unit revisits one coherent case in three passes. Tasks use complementary
// excerpts or change the operation (listen, locate, reconstruct, transfer).
export function themeLessons(level: Level, theme: Theme, track: Track): Study[] {
  const [id, title, question, rule, lines] = theme;
  const foundation = ['Pre-A1', 'A1', 'A2'].includes(level);
  const advanced = ['C1', 'C2'].includes(level);
  const academic = track === 'Academic';
  const [reply, talk, written] = output[level];
  const lessons: Study[] = [];
  const [a, b, c, d] = lines;
  const label = (s: string) => (foundation ? undefined : s);
  const full = part(lines);
  const second = perspectives[id];
  const extended = second ? full + '\n\n' + second.source : full;
  const pairs = (build: (x: Line, y: Line, u: Line, v: Line) => Pack) => [
    build(a, b, c, d),
    build(c, d, a, b),
  ];
  function add(
    key: string,
    skill: Study['skill'],
    name: string,
    task: string,
    technique: string,
    example: Line,
    extra: Line,
    note: string,
    packs: Pack[],
    exam: string,
    minWords?: number,
  ): Study {
    const lesson = {
      id: id + '-' + key,
      level,
      skill,
      title: name,
      focus: rule,
      task,
      method: technique + rule,
      demo: example[0],
      meaning: example[3],
      contrast: extra[0],
      note: extra[3] + ' ' + note,
      words: lines.map(([, w, meaning]) => w + ' ' + meaning),
      packs,
      exam: label(exam),
      minWords,
    };
    lessons.push(lesson);
    return lesson;
  }
  const reading = label(academic ? 'Reading · 学术材料' : 'Reading · 实用材料');
  const listen = advanced ? 'Listening Part 4' : 'Listening Part 2';
  const speaking = advanced ? 'Speaking Part 3' : 'Speaking Part 1';
  const listenTip = '先看空格前后的词，再听整句确认含义。';
  const literal = '按原句抄写，保留词尾，空格只写一个单词。';
  const readTitle = academic ? '精读与证据定位' : '读懂实用信息';
  add(
    'detail',
    'listening',
    '听辨主旨与细节',
    '听两句关于“' + title + '”的录音。先选第一句的意思，再按第二句填写一个英文单词。',
    '第一遍抓大意，第二遍对照空格听细节。',
    c,
    d,
    listenTip,
    pairs((x, y, _u, v) =>
      read(
        part([x, y]),
        ['第一句传达了哪条信息？', x[3], explain(x), y[3], v[3]],
        [cloze(y), y[1], explain(y)],
      ),
    ),
    listen,
  );

  add(
    'reply',
    'speaking',
    foundation ? '开口说 · ' + a[2] : '回应问题 · ' + a[1],
    '围绕“' + title + '”回答一个问题。' + reply,
    '先用一句话表明答案，再补充对方不知道的细节。',
    a,
    b,
    '先模仿句子结构，再把一个信息换成自己的。',
    pairs((x, y) =>
      write(
        foundation
          ? '请用英语表达“' + x[3] + '”再补充一个细节。'
          : question + ' Explain how the observation below affects your view.',
        part([x, y]),
        '先检查是否回应了提问，再看看能否结合“' + x[2] + '”补充具体信息。',
        foundation ? '' : y[0],
      ),
    ),
    speaking,
  );

  add(
    'locate',
    'reading',
    foundation ? '精读 · 句子与关键词' : readTitle,
    '阅读“' + title + '”的短文。判断指定信息位于哪一句，再找到另一个细节。' + literal,
    '先用中文概括每句的意思，再把题干中的线索和原文一一对应。',
    b,
    c,
    '定位时查找对应概念，注意相同单词在上下文中的含义。',
    pairs((x, y, u, v) => {
      const passage = foundation || academic ? [x, y, u, v] : [u, v, x, y];
      const target = x === a ? y : x;
      return read(
        passage.map((line, i) => letter(i) + '. ' + line[0]).join('\n'),
        [
          '哪句表达了“' + target[3] + '”？',
          letter(passage.indexOf(target)),
          explain(target),
          ...passage.filter((l) => l !== target).map((l) => letter(passage.indexOf(l))),
        ],
        ['文中哪个词表示“' + u[2] + '”？', u[1], explain(u)],
      );
    }),
    reading ?? '',
  );

  add(
    'restore',
    'writing',
    '根据句意还原词形',
    '按每题的中文提示还原英文原句。每空写一个本单元学过的单词，检查词形和拼写。',
    '先判断空格缺少什么成分，再根据中文提示还原词义。',
    a,
    d,
    '完成后读出整句，核对每个词和主语的关系。',
    pairs((x, y) =>
      read(
        '',
        [x[3] + '\n' + cloze(x), x[1], explain(x)],
        [y[3] + '\n' + cloze(y), y[1], explain(y)],
      ),
    ),
    'Writing · 句子准确性',
  );

  add(
    'speakers',
    'listening',
    '听对话 · 谁提到了什么',
    '听两个人轮流介绍“' +
      title +
      '”。A 先开口，B 接着说。判断哪位说话人提到了目标信息，再选出另一位的原意。',
    '在纸上画 A、B 两栏。每次听到换人就换栏，每栏只记一个关键词。',
    b,
    a,
    '把听见的词和对应的说话人连在一起，不能只凭词熟悉就选。',
    pairs((x, y, u, v) => {
      const first = x === a;
      const [speaker, other] = first ? [u, y] : [y, u];
      return read(
        paired([x, y, u, v]),
        ['谁提到“' + speaker[2] + '”？', first ? 'A' : 'B', explain(speaker), first ? 'B' : 'A'],
        [
          (first ? 'B' : 'A') + ' 说了哪一件事？',
          other[3],
          explain(other),
          speaker[3],
          first ? x[3] : v[3],
        ],
      );
    }),
    advanced ? 'Listening Part 3' : 'Listening Part 1',
  );

  add(
    'clarify',
    'speaking',
    foundation ? '听懂后再确认' : '追问与澄清',
    '读对方的话，换一种表达向对方确认信息。' +
      (foundation
        ? '可以先说 Sorry，再试着重复关键词。'
        : '提出一个具体追问，说明为什么这个细节影响判断。'),
    '保留对方提到的关键内容，把不确定的部分单独问清。',
    b,
    d,
    '请别人确认时可以用 Do you mean 开头。避免把自己的猜测说成对方的观点。',
    pairs((_x, y) =>
      write(
        foundation
          ? '听完对方的话，用英语确认“' + y[2] + '”这个细节。'
          : 'Ask the speaker to clarify the phrase containing “' +
              y[1] +
              '”. Explain why the distinction matters, then ask for a specific example.',
        foundation
          ? 'Sorry, did you say “' + y[1] + '”?'
          : 'Could you clarify how you are using the word “' +
              y[1] +
              '”? I want to make sure I have understood your point. Could you give me an example?',
        '保留关键词 ' + y[1] + '，用问句请对方补充信息。',
        y[0],
      ),
    ),
    'Speaking · 互动澄清',
  );

  add(
    'context',
    'reading',
    '结合语境辨别词义',
    '结合上下文选择英文词在这里的意思。第二题反过来，从短文中提取和中文概念对应的单词。',
    '先读完整句，再判断这个词在句中指人、事物、状态还是动作。',
    a,
    c,
    '同一个词可有多种含义，优先检查它和相邻词的搭配。',
    pairs((x, y, u, v) =>
      read(
        part(foundation || academic ? [x, y, u] : [y, u, v]),
        ['文中的 ' + y[1] + ' 表示什么？', y[2], explain(y), u[2], v[2]],
        ['找出表示“' + u[2] + '”的英文单词。', u[1], explain(u)],
      ),
    ),
    reading ?? '',
  );

  const letterTask = !foundation && !academic;
  const message = add(
    'message',
    'writing',
    foundation ? '写给朋友的短消息' : letterTask ? '应用写作 · 邮件与请求' : '学术写作 · 转述要点',
    foundation
      ? '把下面两条信息写进一则英文短消息里。先交代第一件事，再补充相关细节。'
      : letterTask
        ? '用英文写一封工作邮件。先说明背景，再解释为什么值得关注，最后提出一个具体请求。'
        : '用自己的英语概括材料中的两条信息，说明它们的联系。不要加入材料没有给出的数据或因果。',
    '读完先盖住原句，留下关键词。换一种句式表达，最后对照原文检查意思。',
    a,
    b,
    '检查人称、时间和信息范围是否与原文相符。',
    pairs((x, y) =>
      write(
        foundation
          ? '用英文告诉朋友这两件事。' + summary([x, y])
          : letterTask
            ? 'Write to your team leader. Describe the situation, explain its significance and ask for more information about the second point.'
            : 'Summarise the two observations in your own words. Preserve the meaning of “' +
              x[1] +
              '” and “' +
              y[1] +
              '”.',
        foundation
          ? 'Hi Jo! ' + part([x, y])
          : letterTask
            ? 'Dear Alex, I am writing about the following situation. ' +
              part([x, y]) +
              ' Could you clarify the next steps?'
            : 'Identify the subjects of the two observations. Link them with a suitable transition and retain the meaning of “' +
              x[1] +
              '” and “' +
              y[1] +
              '”.',
        '必要信息为“' +
          x[2] +
          '”和“' +
          y[2] +
          '”。' +
          (letterTask
            ? '核对邮件的收信人、来意和需要对方完成的动作。'
            : '比较原文，检查有无遗漏或改动事实。'),
        foundation ? '' : part([x, y]),
      ),
    ),
    letterTask ? 'Writing Task 1 · 邮件练习' : 'Writing · 概括与改写',
  );
  Object.assign(message, writingWorkshop(id, track));

  add(
    'notes',
    'listening',
    foundation ? '听写 · 连续三句' : '记录关键信息与顺序',
    '先读三行笔记，再连续听完“' + title + '”的录音。按录音顺序补全笔记，每空只写一个英文单词。',
    '预判词性，把注意力留给空格附近的短语。漏听一空时先往下跟。',
    d,
    c,
    '回放时只核对遗漏的地方，最后检查拼写。',
    pairs((x, y, u) => {
      const selected = x === a ? [x, y, u] : [u, x, y];
      return read(
        part(x === a ? lines : selected),
        ...selected.map((line): [string, string, string] => [cloze(line), line[1], explain(line)]),
      );
    }),
    listen,
  );

  add(
    'present',
    'speaking',
    foundation ? '连贯表达 · 换个情境' : advanced ? '讨论中的让步与反驳' : '话题卡 · 连续陈述',
    '以“' + title + '”为主题。' + talk,
    '先列关键词，再脱离原句叙述。最后回到题目，说明自己的判断。',
    c,
    b,
    '检查前后衔接，每句话都要帮助听者理解下一句。',
    pairs((x, y, u) =>
      write(
        foundation
          ? '用自己的例子说说“' + x[2] + '”和“' + u[2] + '”。'
          : question +
              (advanced
                ? ' Present a counterargument and explain what would change your view.'
                : ' Describe a specific situation, what happened and why it mattered.') +
              (x === a
                ? ' Begin with the first observation.'
                : ' Begin with the last observation.'),
        part([x, y, u]),
        '抓住“' + x[2] + '”和“' + u[2] + '”，用自己的话把它们连接起来。' + talk,
        foundation ? '' : extended,
      ),
    ),
    level === 'B2' ? 'Speaking Part 2' : advanced ? 'Speaking Part 3' : 'Speaking · 连续表达',
  );

  const scope = add(
    'scope',
    'reading',
    foundation ? '分清已知和未知' : '核对信息边界',
    '只以本题展示的材料为准，先找出文中明确出现的信息，再判断哪条没有写出来。即使在前课见过，也不能算作本题证据。',
    '读完每句后标出能核实的细节，再逐项对照选项。',
    d,
    a,
    '“没有写”表示材料不足，不一定代表说法错误。',
    pairs((x, y, u, v) => {
      const passage = foundation || academic ? [x, y] : [y, x];
      return read(
        part(passage),
        ['哪条信息在本文中有明确依据？', x[3], explain(x), u[3], v[3]],
        [
          '下面哪条信息在本文中没有提及？',
          v[3],
          '材料只说明了“' + summary(passage) + '”缺少有关“' + v[2] + '”的信息。',
          x[3],
          y[3],
        ],
      );
    }),
    reading ?? '',
  );

  if (!foundation) {
    const [supported, opposite, missing, reason] = evidence[id];
    const claims = [
      { prompt: supported, answer: 'TRUE', why: reason },
      { prompt: opposite, answer: 'FALSE', why: reason },
      {
        prompt: missing,
        answer: 'NOT GIVEN',
        why: '材料中没有交代这一信息，现有证据既不能确认也不能否定。',
      },
    ];
    // Vary the order of the statements, not the order of the judgement labels.
    const order = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;
    if (order >= 3) claims.reverse();
    const offset = order % 3;
    const task =
      '读完“' +
      title +
      '”的材料，核对前三条英文陈述。有原文支持选 TRUE，存在反证选 FALSE，两者都缺少选 NOT GIVEN。' +
      (second ? '最后一题从第二段摘录一个英文单词。' : '');
    const items: Pack['items'] = [...claims.slice(offset), ...claims.slice(0, offset)].map((q) => ({
      ...q,
      kind: 'choice',
      choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
    }));
    if (second)
      items.push({ kind: 'gap', prompt: second.prompt, answer: second.answer, why: second.why });
    scope.packs = [
      { task, source: extended, items },
      ...scope.packs.map((p) => ({ ...p, task: scope.task })),
    ];
    scope.task = task;
    scope.method =
      '先找到陈述中的比较对象与限定词，再把它改写成可以核对的事实。找不到支持时，还要检查原文是否有相反证据。' +
      rule;
  }

  add(
    'transfer',
    'writing',
    foundation ? '单元任务 · 独立写作' : advanced ? '单元任务 · 完整论证' : '单元任务 · 组织观点',
    '围绕“' +
      title +
      '”独立完成英文写作。' +
      written +
      (second ? '分别引用两段中的信息，说明补充材料如何影响判断。' : ''),
    '先拆出题目要求的动作，给每个动作安排一句话或一段话。检查最后一句能否回应开头。',
    c,
    d,
    '写完先查有没有回答题目，再核对时态和具体用词。',
    pairs((x, y, _u, v) =>
      write(
        foundation
          ? '借用本课表达写一段新内容，包含“' + y[2] + '”和“' + v[2] + '”。可替换人物或地点。'
          : question +
              ' Refer to at least two observations in the passage. ' +
              (x === a
                ? 'Explain your position using a relevant example.'
                : 'Discuss an alternative view before giving your conclusion.'),
        foundation
          ? part([y, v])
          : 'Consider how these two observations are related. ' +
              part([y, v]) +
              ' Explain which matters more and why.',
        (foundation
          ? '检查是否写到“' + y[2] + '”和“' + v[2] + '”。'
          : '说明材料中哪两条信息支持你的判断。') + written,
        foundation ? '' : extended,
      ),
    ),
    advanced ? 'Writing Task 2' : 'Writing Task 2 · 分段训练',
    advanced ? 250 : undefined,
  );
  return lessons;
}
