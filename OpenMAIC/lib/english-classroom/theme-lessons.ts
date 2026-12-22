import type { Level, Pack, Track } from './course';
import type { Study } from './syllabus';
import type { Line, Theme } from './themes';
import { write } from './items';
import { writingWorkshop } from './task-one';
import { perspectives } from './perspectives';
import {
  buildLongDetailPacks,
  buildLongNotesPacks,
  buildLongSpeakersPacks,
} from './long-listening';
import {
  buildReadingContextPacks,
  buildReadingLocatePacks,
  buildReadingScopePacks,
  buildUseOfEnglishRestorePacks,
} from './reading-comprehension';

const part = (lines: Line[]) => lines.map(([text]) => text).join(' ');
const summary = (lines: Line[]) => lines.map(([, , , zh]) => zh).join('');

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
  const reading = label(academic ? 'Reading · 学术阅读理解' : 'Reading · 实用阅读理解');
  const listen = advanced ? 'Listening Part 4' : 'Listening Part 2';
  const speaking = advanced ? 'Speaking Part 3' : 'Speaking Part 1';
  const listenTip = '注意捕捉说话人用 Actually / Hold on / Instead 引出的自我更正与排除项。';
  const readTitle = academic ? '阅读理解 · 细节与同义转换' : '阅读理解 · 实务篇章与细节';
  add(
    'detail',
    'listening',
    '长听力 · 场景核实与改口追踪',
    '听一段围绕“' +
      title +
      '”的双人长对话（含细节更正与干扰信息）。按录音顺序完成主旨、改口辨析与笔记填空共 6 题。',
    '先预读题干划出待确认的时间、地点或数量，听到改口信号词时划掉旧信息。',
    c,
    d,
    listenTip,
    buildLongDetailPacks(level, theme),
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
    foundation ? '阅读理解 · 多段短文与细节推理' : readTitle,
    '精读关于“' +
      title +
      '”的三段连续短文，完成主旨概括、同义细节定位、跨段证据核对、摘要填空与推理判断共 5 题。',
    '先抓各段首句定位功能，再把题干同义表达回溯到原文证据句，警惕绝对化与偷换范围干扰项。',
    b,
    c,
    '正确选项往往对原句做了同义改写，照抄局部原词却篡改因果或范围的是典型陷阱。',
    buildReadingLocatePacks(level, theme, track),
    reading ?? '',
  );

  add(
    'restore',
    'writing',
    '完形选词与句法重构',
    '围绕“' +
      title +
      '”完成同词性四选一完形、语法易混结构四选一、语境词形还原与含干扰块的句法重组共 4 题。',
    '先判断空格在句中的词性与语法成分，辨析相邻时态、介词及母语负迁移陷阱。',
    a,
    d,
    '完成后通读全句，核对主谓一致、时态呼应与冗余连接词。',
    buildUseOfEnglishRestorePacks(level, theme, a[0], d[0]),
    'Writing · 完形与句法准确性',
  );

  add(
    'speakers',
    'listening',
    '长对话 · 观点交锋与分工追踪',
    '听两位同伴围绕“' +
      title +
      '”的多轮讨论录音。区分被否决的提议、双方达成的共识及结尾各自承担的分工（共 5 题）。',
    '按说话人 A、B 分栏记录：标出谁提议、谁质疑、因何排除，以及最后 I will / while you 对应的实际执行人。',
    b,
    a,
    '特别留意结尾分工时的代词 you 指代对方，切勿张冠李戴。',
    buildLongSpeakersPacks(level, theme),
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
    '阅读理解 · 语境词义与篇章态度',
    '阅读关于“' +
      title +
      '”的双段评述短文，完成同词性语境词义推断、段落功能分析、作者态度判断、语法辨析与细节填空共 5 题。',
    '结合目标词前后的搭配和让步/转折关系推断语境义，识别极端化态度干扰项。',
    a,
    c,
    '考场词义题切忌死套孤立词典义，必须验证选项词性与上下文逻辑是否吻合。',
    buildReadingContextPacks(level, theme, track),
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
    foundation ? '长独白 · 结构化简报与笔记' : '长独白 · 学术讲座与连续笔记',
    '听一段关于“' +
      title +
      '”的完整结构化独白录音。抓住路标过渡词，依次完成结构主旨、连续三处笔记填空与语境词汇辨析共 5 题。',
    '紧跟路标词（Let’s begin / Turning to / Moving on / Finally）定位当前题号，预判空格词性。',
    d,
    c,
    '漏听一空时立即跟上下一段路标词，切勿停留在上一题导致连环漏题。',
    buildLongNotesPacks(level, theme),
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

  const scopeBuilt = buildReadingScopePacks(level, theme, track);
  add(
    'scope',
    'reading',
    foundation ? '阅读理解 · 事实核查与未提及边界' : '阅读理解 · 证据边界与综合判断',
    scopeBuilt.task,
    scopeBuilt.method,
    d,
    a,
    '“没有提及（NOT GIVEN）”表示现有文本证据不足，绝不等于“与原文相反（FALSE）”。',
    scopeBuilt.packs,
    reading ?? '',
  );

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
