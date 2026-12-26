import { z } from 'zod';
import { exerciseSchema, multipleKey } from './ielts';
import { buildSyllabus, type LessonGuide } from './syllabus';

export const levels = ['Pre-A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type Level = (typeof levels)[number];
export const tracks = ['Academic', 'General Training'] as const;
export type Track = (typeof tracks)[number];
export const skills = {
  listening: '听力',
  speaking: '口语',
  reading: '阅读',
  writing: '写作',
} as const;
export type Skill = keyof typeof skills;
export const stages: Record<Level, string> = {
  'Pre-A1': '第一次开口',
  A1: '日常交流',
  A2: '独立表达',
  B1: '雅思衔接',
  B2: '雅思专项',
  C1: '学术与职场',
  C2: '综合运用',
};
export const aims: Record<Level, string> = {
  'Pre-A1': '听辨名字和数字，读简单标识，能打招呼并写下基本信息。',
  A1: '描述身边的人与物，询问时间地点，用短句说出日常安排。',
  A2: '理解短通知，用过去时叙事，说明原因并提出请求。',
  B1: '从日常话题过渡到信息定位、简短访谈和有依据的观点。',
  B2: '练习较长的独白、信息匹配、连续陈述和写作 Task 1。',
  C1: '跟进多人讨论，区分作者立场与事实，组织完整论证。',
  C2: '在密集材料中抓住限定条件，综合证据，调整表达的语气与分寸。',
};
export function answerKey(s: string) {
  return s
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑]/gu, '-')
    .toLowerCase()
    .trim()
    .replace(/[.!?。！？]+$/u, '')
    .trim()
    .replace(/\s+/g, ' ');
}

const phrase = z.string().trim().min(1).max(650);
export const itemSchema = z
  .object({
    kind: z.enum(['choice', 'gap', 'open', 'multi']),
    prompt: phrase,
    choices: z.array(z.string().trim().min(1).max(200)).min(2).max(14).optional(),
    bank: z.literal(true).optional(),
    tiles: z.array(z.string().trim().min(1).max(90)).min(4).max(12).optional(),
    accept: z.array(z.string().trim().min(1).max(160)).min(1).max(8).optional(),
    distractorNotes: z.record(z.string(), z.string().trim().min(2).max(260)).optional(),
    // A 250-word model essay is considerably longer than a question stem.
    answer: z.string().trim().min(1).max(4000),
    why: phrase,
  })
  .refine((q) => q.kind === 'open' || !!answerKey(q.answer))
  .refine((q) => {
    if (q.bank && q.kind !== 'choice') return false;
    if (q.kind !== 'choice' && q.kind !== 'multi')
      return !q.choices && (q.kind !== 'gap' || q.answer.length <= 140);
    const options = q.choices?.map(answerKey);
    if (!options || options.some((s) => !s) || new Set(options).size !== options.length)
      return false;
    if (q.kind === 'multi') return options.length === 5 && !!multipleKey(q.answer) && !q.accept;
    return (q.bank || options.length <= 6) && options.includes(answerKey(q.answer));
  }, '选项不能重复。单选答案用选项原文，五选二用两个不同字母（如 A,C）。填空和开放题省略 choices。')
  .transform((q) =>
    q.kind === 'choice'
      ? { ...q, answer: q.choices!.find((c) => answerKey(c) === answerKey(q.answer))! }
      : q.kind === 'multi'
        ? { ...q, answer: multipleKey(q.answer) }
        : q,
  );
export const packSchema = z.object({
  exercise: exerciseSchema.optional(),
  source: z.string().trim().max(9000),
  items: z.array(itemSchema).min(1).max(20),
  task: z.string().trim().min(10).max(400).optional(),
});
const chinese = z
  .string()
  .trim()
  .min(10)
  .max(400)
  .regex(/\p{Script=Han}/u);
const example = z
  .string()
  .trim()
  .min(3)
  .max(400)
  .regex(/[A-Za-z]/)
  .refine((s) => !/\p{Script=Han}/u.test(s));
export const guideSchema = z
  .object({
    method: chinese.min(35),
    demo: example,
    meaning: chinese,
    contrast: example,
    note: chinese,
    scenario: chinese.max(200).optional(),
    rehearsal: z
      .array(chinese.max(180))
      .length(5)
      .refine((prompts) => new Set(prompts).size === 5)
      .optional(),
  })
  .refine((guide) => answerKey(guide.demo) !== answerKey(guide.contrast));
export type Item = z.infer<typeof itemSchema>;
export type Pack = z.infer<typeof packSchema>;
export type LessonContent = {
  id: string;
  level: Level;
  skill: Skill;
  title: string;
  method: string;
  demo: string;
  words: string[];
  packs: Pack[];
  exam?: string;
  minWords?: number;
  focus?: string;
};
export type Lesson = LessonContent &
  LessonGuide & { module: string; moduleNumber: number; number: number };

export function taskInstruction(unit: Lesson) {
  if (unit.skill === 'listening' && unit.exam && unit.packs[0].items.some((q) => q.kind === 'gap'))
    return unit.id === 'booking'
      ? 'Write ONE WORD OR A NUMBER for each gap.'
      : 'Write ONE WORD for each gap.';
  if (unit.exam === 'Speaking Part 2')
    return 'Prepare for 1 minute, then speak for 1 to 2 minutes.';
  if (unit.id === 'evidence')
    return 'Choose TRUE if the text agrees, FALSE if it contradicts the statement, or NOT GIVEN if there is not enough information.';
  if (unit.id === 'stance')
    return 'Choose YES if the writer agrees, NO if the writer disagrees, or NOT GIVEN if the view is unclear.';
  return '';
}

// The screen, PDF and model validator all expect the same simple data table.
export function dataTable(source: string) {
  const [title, ...lines] = source.trim().split(/\r?\n/);
  if (!title || title.includes('|') || lines.length < 3 || lines.length > 9) return;
  const rows = lines.map((s) => s.split('|').map((c) => c.trim()));
  const cols = rows[0].length;
  if (cols < 2 || cols > 6) return;
  if (
    rows.some(
      (row, i) =>
        row.length !== cols ||
        row.some((c) => !c || c.length > 48) ||
        (i > 0 && !row.slice(1).some((c) => /\d/.test(c))),
    )
  )
    return;
  return { title, rows };
}

function make(
  id: string,
  level: Level,
  skill: Skill,
  title: string,
  method: string,
  demo: string,
  words: string,
  packs: Pack[],
  exam?: string,
  minWords?: number,
): LessonContent {
  return {
    id,
    level,
    skill,
    title,
    method,
    demo,
    words: words.split(' / '),
    packs,
    exam,
    minWords,
  };
}
const pick = (prompt: string, answer: string, others: string[], why: string): Item => ({
  kind: 'choice',
  prompt,
  answer,
  choices: [answer, ...others],
  why,
});
const gap = (prompt: string, answer: string, why: string): Item => ({
  kind: 'gap',
  prompt,
  answer,
  why,
});
const pack = (source: string, ...items: Item[]): Pack => ({ source, items });
const open = (prompt: string, answer: string, why: string, source = '') =>
  pack(source, { kind: 'open', prompt, answer, why });
const fact = (prompt: string, answer: 'TRUE' | 'FALSE' | 'NOT GIVEN', why: string): Item => ({
  kind: 'choice',
  prompt,
  choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
  answer,
  why,
});
const opinion = (prompt: string, answer: 'YES' | 'NO' | 'NOT GIVEN', why: string): Item => ({
  kind: 'choice',
  prompt,
  choices: ['YES', 'NO', 'NOT GIVEN'],
  answer,
  why,
});

// The order is a teaching sequence, not a conversion between CEFR and IELTS scores.
const foundation: LessonContent[] = [
  make(
    'first-hello',
    'Pre-A1',
    'speaking',
    '打招呼和说名字',
    '先跟读 Hello，再把 I am 后面的名字换成自己的。I’m 是 I am 的缩写。先说完整句，再试着连读。',
    'Hello, I am Sam.',
    'hello 你好 / I 我 / am 是 / name 名字',
    [
      open(
        'Hello! What is your name?',
        'Hello, I am Lin.',
        '先打招呼，再用 I am 或 My name is 介绍自己。名字可以自选。',
      ),
      open('Hi, I am Jo. And you?', 'Hi, I’m Min.', 'And you 表示“你呢”。用 I’m 加名字来回应。'),
      open(
        'Good morning! What is your name?',
        'Good morning! My name is Lee.',
        '早上见面先回应问候，再说名字。',
      ),
    ],
  ),
  make(
    'first-numbers',
    'Pre-A1',
    'listening',
    '听名字与数字',
    '先听人名，再听数字。注意 two 和 three 的起始音不同。把三个数字分开跟读，再连起来听。',
    'One, two, three. Room two.',
    'one 一 / two 二 / three 三 / room 房间',
    [
      pack(
        'A: Hello! Welcome to the student desk. Are you Ben?\nB: Hello, I am Sam. Ben is my friend.\nA: Nice to meet you, Sam. Is your class in Room two?\nB: Sorry, it is Room three today. Room three.',
        pick('在柜台报出自己名字的说话人是谁？', 'Sam', ['Ben', 'Lin', 'Jo'], '说话人明确说 I am Sam，而 Ben 只是他的朋友（排除听到第一个名字就选的陷阱）。'),
        gap('最终确认的教室房间号是几？请写一个阿拉伯数字。', '3', '注意对方用 Sorry 更正了 Room two，最终确认是 Room three。'),
        pick('对话中提到的 Ben 是谁？', 'Sam 的朋友', ['前台工作人员', '三号教室的老师', '刚离开的室友'], '录音中 Sam 解释 Ben is my friend。'),
      ),
      pack(
        'A: Hi! Is this key for Jo in Room two?\nB: Hi, I am Lin. Jo is in Room four. My room is Room one. One, please.',
        pick('正在领取自己钥匙的说话人叫什么名字？', 'Lin', ['Sam', 'Jo', 'Ben'], '注意区分开场被问到的 Jo 与实际报名的 I am Lin。'),
        gap('Lin 自己的房间号是几？请写一个阿拉伯数字。', '1', 'Jo 在 4 号房，而 Lin 说 My room is Room one（排除其他人的房号干扰）。'),
        pick('录音中 Jo 住在哪一间房？', '4 号房', ['1 号房', '2 号房', '3 号房'], 'Lin 说明 Jo is in Room four，而 Room two 是前台最初的误问。'),
      ),
      pack(
        'A: Hello! Are you in Room five, Lin?\nB: Hello, I am Jo. Lin is next door. My key is for Room two. Two.',
        pick('正在说话并核对房号的人是谁？', 'Jo', ['Lin', 'Sam', 'Mia'], 'B 用 I am Jo 更正了前台的称呼。'),
        gap('Jo 最终确认的房间号是几？请写一个阿拉伯数字。', '2', 'Room five 是误问，My key is for Room two 才是正确房号。'),
        pick('关于 Lin，录音提到了什么信息？', '在隔壁房间', ['正和 Jo 住同一间', '已经退还了钥匙', '在一楼大厅等候'], '录音原话 Lin is next door 表示在隔壁。'),
      ),
    ],
  ),
  make(
    'first-objects',
    'Pre-A1',
    'reading',
    '看懂颜色与物品说明卡',
    '英语里颜色一般放在物品前面。阅读多句失物/桌面说明时，先锁定目标人物或位置，再核对对应的颜色和物品，排除属于他人的干扰物品。',
    'A red bag. A blue pen.',
    'red 红色 / blue 蓝色 / bag 包 / pen 笔',
    [
      pack(
        'Desk Note\nLook at the study table. My bag is blue, and it is under the chair. A red pen and a green book are on the desk. The yellow box by the window is for Mia.',
        pick('桌上的笔是什么颜色？', 'red', ['blue', 'green', 'yellow'], '文中出现四种颜色：blue 修饰 bag，green 修饰 book，yellow 修饰 box，只有 red 修饰 pen。'),
        pick('说话人自己的包放在哪里？', '椅子下面', ['书桌上面', '窗户旁边', '黄色盒子里'], '定位第二句 My bag is blue, and it is under the chair。'),
        pick('窗户旁边的黄色物品属于谁？', 'Mia', ['说话人自己', '值日老师', '没有写明主人'], '末句明确说明 The yellow box by the window is for Mia。'),
        gap('A red pen and a green ___ are on the desk. (Write ONE WORD)', 'book', '定位第三句 green 后面的物品名词 book。'),
      ),
      pack(
        'Lost & Found Card\nTwo bags are at the front desk today. Sam has a black bag with a blue pen inside. The red bag next to the box is for Ana, and her yellow book is on top of it.',
        pick('哪一个包是给 Ana 的？', 'red', ['black', 'blue', 'yellow'], '文中 Sam 的包是 black，笔是 blue，书是 yellow，给 Ana 的包是 red。'),
        pick('Sam 的包里装着什么？', '一支蓝色的笔', ['一本黄色的书', '一个红色的盒子', '一张黑色卡片'], '定位第二句 with a blue pen inside。'),
        pick('桌上一共有几个包？', '2 个', ['1 个', '3 个', '4 个'], '首句明确给出 Two bags are at the front desk today。'),
        gap('Ana has a yellow ___ on top of her red bag. (Write ONE WORD)', 'book', '末句 her yellow book 给出对应物品。'),
      ),
    ],
  ),
  make(
    'first-sentence',
    'Pre-A1',
    'writing',
    '写出完整准确的物品介绍句',
    'This is 用来介绍眼前的单件物品。注意区分辅音音素前用 a、元音音素前用 an，颜色形容词放在名词前，句首大写、句末加句号。',
    'This is a blue bag.',
    'this 这 / is 是 / a 一个 / pen 笔',
    [
      pack(
        '',
        gap('补一个词，表示“这是一支蓝色的笔”。 This ___ a blue pen.', 'is', '单数指示代词 This 后面配系动词 is。'),
        gap(
          '写出整句“这是一个红色的包”。用 This 开头。',
          'This is a red bag.',
          '颜色 red 放在名词 bag 前，单数可数名词前加不定冠词 a。',
        ),
        pick(
          '选出语序与冠词完全正确的一句英语：',
          'This is a green book.',
          ['This is an green book.', 'This is green a book.', 'This are a green book.'],
          'green 以辅音音素开头用 a，冠词必须在形容词前，This 配单数 is。',
        ),
      ),
      pack(
        '',
        gap('补一个词，表示“这是一个包”。 This is ___ bag.', 'a', 'bag 是辅音音素开头的单数可数名词，前面用 a。'),
        gap(
          '写出整句“这是一支红色的笔”。用 This 开头。',
          'This is a red pen.',
          '注意 This is a + 颜色 + 单数名词的标准语序。',
        ),
        pick(
          '如果要介绍“这是一个红苹果”，哪一句是正确的？',
          'This is a red apple.',
          ['This is an red apple.', 'This is a apple red.', 'These is a red apple.'],
          'a/an 取决于紧挨着它的词：red 以辅音开头，所以即使后面是 apple 也要用 a red apple！',
        ),
      ),
    ],
  ),
  make(
    'cafe',
    'A1',
    'listening',
    '听懂咖啡店多人点单与改单',
    '听点单长对话时，不要急着记第一个数字或饮品。重点留意 No / Sorry / Actually 引出的改口，并分清堂食还是打包、哪一杯不加奶或糖。',
    'A: Tea or coffee?\nB: Tea, please.',
    'tea 茶 / coffee 咖啡 / milk 牛奶 / please 请',
    [
      pack(
        'A: Good morning! Are you ready to order?\nB: Hi. Could I get two coffees and one tea, please?\nA: Sure, two coffees and one tea. Would you like milk in all of them?\nB: Actually, sorry—my friend changed her mind. Just one coffee and two teas instead, please.\nA: No problem: one coffee, two teas. Any milk or sugar?\nB: Milk in the coffee, please, but lemon in the teas. And could we have a slice of cake to share?',
        gap('顾客最终确认点了几杯咖啡？写阿拉伯数字。', '1', '最初说了 two coffees，但随后用 Actually, sorry 改口为 Just one coffee and two teas instead。'),
        pick(
          '顾客往咖啡里要求加什么？',
          'Milk',
          ['Sugar', 'Lemon', 'Nothing'],
          '录音明确区分：Milk in the coffee, but lemon in the teas（柠檬是加在茶里的干扰项）。',
        ),
        pick(
          '顾客为什么要修改最初的点单数量？',
          '同行朋友临时改了主意',
          ['咖啡店今天没有热牛奶了', '两杯咖啡的价格超出了预算', '店员听错了桌号'],
          '顾客解释 my friend changed her mind。',
        ),
        gap('Besides the drinks, they order a slice of ___ to share. (ONE WORD)', 'cake', '结尾顾客追问 a slice of cake to share。'),
      ),
      pack(
        'A: Hello! Eating in or taking away today?\nB: Taking away, please. Can I start with one black coffee?\nA: One black coffee. Anything else?\nB: Yes, two cups of green tea—actually, make that three teas, all without milk.\nA: Three teas, no milk. Would you like a sandwich with that?\nB: No sandwich today, thank you, just two biscuits.',
        gap('顾客最终一共点了几杯茶？写阿拉伯数字。', '3', '先说 two cups of green tea，紧接着用 actually, make that three teas 更正为 3 杯。'),
        pick(
          '关于这几杯茶，下列哪项正确？',
          'Tea without milk',
          ['Tea with extra milk', 'Iced coffee with sugar', 'Dine-in tea with lemon'],
          'all without milk 表示全部不加牛奶，且开头已确认 Taking away（外带）。',
        ),
        pick(
          '顾客最后搭配饮品买了什么食物？',
          '两块饼干（biscuits）',
          ['一份三明治（sandwich）', '一块巧克力蛋糕', '什么食物都没买'],
          '店员推荐 sandwich 被婉拒（No sandwich today），顾客改要了 just two biscuits。',
        ),
      ),
    ],
  ),
  make(
    'routine',
    'A1',
    'speaking',
    '说出一天的安排',
    '用 I 加动词原形描述日常。几点钟前用 at，一天中的时段常用 in the morning。',
    'I get up at seven. I walk to school.',
    'get up 起床 / at 在某时 / walk 走路 / usually 通常',
    [
      open(
        'What time do you get up? What do you do next?',
        'I get up at eight. I have tea.',
        '用两句回答，第一句给出时间，第二句说接下来做什么。',
      ),
      open(
        'What do you usually do in the morning?',
        'I have breakfast at seven. I walk to work.',
        '用一般现在时，试着补一个具体时间。',
      ),
    ],
  ),
  make(
    'hours',
    'A1',
    'reading',
    '看懂开放时间',
    '先找星期，再找时间。from 表示起点，to 表示终点。closed 表示当天不开放。',
    'Open from nine to five.',
    'open 开放 / closed 关闭 / weekdays 工作日 / Sunday 星期日',
    [
      pack(
        'Town Sports & Pool Notice\nMonday to Friday: 9 am to 5 pm (Last entry at 4:15 pm).\nSaturday: 10 am to 4 pm for all visitors.\nClosed all day on Sunday for cleaning. Note: The small cafe inside the hall opens at 8:30 am on weekdays.',
        pick(
          'When does the pool open on Saturday?',
          '10 am',
          ['9 am', '8:30 am', '4 pm'],
          '9 am 是工作日泳池开门时间，8:30 am 是馆内咖啡吧开门时间，4 pm 是周六关门时间；周六开门是 10 am。',
        ),
        pick(
          'If you arrive at 4:30 pm on Wednesday, what happens?',
          'You cannot enter because last entry is 4:15 pm.',
          ['You can swim for thirty minutes.', 'You pay half price at the desk.', 'You can only use the Saturday ticket.'],
          '虽然工作日 5 pm 才关门，但括号注明 Last entry at 4:15 pm（停止入场时间陷阱）。',
        ),
        gap('The pool is closed on ___ for cleaning. Write one word.', 'Sunday', 'Closed all day on Sunday 引出不开放的星期。'),
      ),
      pack(
        'Riverside Bookshop & Reading Room\nMonday to Friday: 8 am to 6 pm.\nSaturday: 9 am to 3 pm.\nSunday: 10 am to 2 pm (second-floor reading room only; ground-floor ticket counter remains shut).',
        pick(
          'When does the shop close on Friday?',
          '6 pm',
          ['8 am', '3 pm', '2 pm'],
          'Friday 属于 Monday to Friday 范围，关门时间是 6 pm（3 pm 是周六，2 pm 是周日）。',
        ),
        pick(
          'What is special about visiting on Sunday?',
          'Only the second-floor reading room is open.',
          ['The entire building is closed for repairs.', 'Opening hours are longer than on Saturday.', 'All books are half price at the ground-floor counter.'],
          '周日括号内限定 second-floor reading room only，一楼柜台不开放。',
        ),
        gap('On which day does the building open at 10 am?', 'Sunday', '最后一行 Sunday 对应 10 am。'),
      ),
    ],
  ),
  make(
    'meet',
    'A1',
    'writing',
    '给朋友写一条邀约',
    '用 Can we meet 发出邀请，at 加时间或小地点，on 加星期。把时间和地点都写清。',
    'Can we meet at the park on Sunday?',
    'meet 见面 / park 公园 / library 图书馆 / on 在某天',
    [
      open(
        '请约同学周六三点在图书馆见面。写一两句英语。',
        'Can we meet at the library at three on Saturday?',
        '要有图书馆、三点、周六三个信息，问句末尾用问号。',
      ),
      open(
        '请约朋友周日上午九点在公园见面。',
        'Can we meet at the park at nine on Sunday morning?',
        '地点和具体钟点前都可以用 at。',
      ),
    ],
  ),
  make(
    'changes',
    'A2',
    'listening',
    '听出临时变更',
    '先记下原计划，听到 instead 或 actually 后核对变化。区分出发时间和到达时间。',
    'We planned to leave at six, but the bus now leaves at seven.',
    'instead 改为 / leave 出发 / arrive 到达 / gate 闸口',
    [
      pack(
        'Good morning, passengers. Our coach to the coast was scheduled to leave at seven, after the six-thirty ticket check. Because of heavy traffic on the bridge, we will leave at eight instead, and arrive around eleven. Also, the east entrance is under repair, so please wait at the north gate with your boarding pass.',
        pick(
          'When will the coach actually leave?',
          'At eight',
          ['At six-thirty', 'At seven', 'At eleven'],
          '6:30 是检票时间，7:00 是原定出发时间，11:00 是预计到达时间；instead 确认新出发时间为 eight。',
        ),
        pick(
          'Why was the departure time changed?',
          'Traffic congestion on the bridge',
          ['Repairs to the coach engine', 'A shortage of drivers at noon', 'Heavy snow at the destination'],
          '录音明确说明 Because of heavy traffic on the bridge。',
        ),
        gap('Passengers must wait at the ___ gate. Write one word.', 'north', '东门在维修，要求改在 north gate 等候。'),
      ),
      pack(
        'A: Hi! Are you still taking the morning train that arrives at eleven?\nB: There was a timetable change twenty minutes ago. Our train will arrive at noon, not at eleven, though it still leaves platform ten on time.\nA: Shall I still meet you at the main gate?\nB: The main gate is closed for painting today. Please meet us by the ticket office instead.',
        pick(
          'When will the train arrive now?',
          'At noon',
          ['At ten', 'At eleven', 'At twelve-twenty'],
          'ten 是十号站台（platform ten），eleven 是被 not at eleven 否定的旧时间，20 分钟前是通知发布时间；确认到达是 noon。',
        ),
        pick(
          'Why can they not meet at the main gate?',
          'It is closed while being painted.',
          ['It only opens for season-ticket holders.', 'The platform was moved to another station.', 'There is no shelter from the rain there.'],
          '录音提到 The main gate is closed for painting today。',
        ),
        gap('They agree to meet by the ticket ___. Write one word.', 'office', 'ticket office 指售票处。'),
      ),
    ],
  ),
  make(
    'weekend',
    'A2',
    'speaking',
    '讲一段过去的经历',
    '先交代时间地点，再用过去式讲两件事。最后补一句感受以及原因。',
    'I went to the park last Sunday. I liked it because it was quiet.',
    'went 去了 / saw 看见了 / because 因为 / quiet 安静的',
    [
      open(
        'Where did you go last weekend? Tell me what happened and how you felt.',
        'I went to a market. I bought a book and felt happy because it was cheap.',
        '用过去式连接地点、事件和感受。',
      ),
      open(
        'Tell me about the last time you saw a friend. What did you do together?',
        'We met at a cafe last Friday. We talked for an hour and had tea.',
        '先给出过去时间，再说两件具体的小事。',
      ),
    ],
  ),
  make(
    'notices',
    'A2',
    'reading',
    '区分通知里的条件',
    '把通知拆成谁、在什么情况下、需要做什么。only 和 except 会改变适用对象。',
    'Only members can enter after six.',
    'member 会员 / free 免费的 / bring 带来 / except 除了',
    [
      pack(
        'Community Art Studio — Visitor Rules\nEntry to the weekday workshop is free for full-time students with a valid ID card. Other adult visitors pay five pounds at reception, while teachers leading a school group receive a half-price pass.\n\nPaper and aprons are provided free of charge at the front desk, so you do not need to pack them. However, everyone must bring a pencil and an eraser for sketching.',
        pick(
          'Who can enter the weekday workshop completely free of charge?',
          'Full-time students showing valid ID',
          ['All adult visitors arriving early', 'Teachers leading a school group', 'Anyone who brings their own paper'],
          '首句限定全职学生凭有效证件免费；带队教师是半价（half-price），其他成人付 5 英镑。',
        ),
        pick(
          'What is already supplied at the studio front desk?',
          'Paper and aprons',
          ['Pencils and erasers', 'Free lunch vouchers', 'Student ID cards'],
          '第二段首句明确 Paper and aprons are provided free of charge at the front desk。',
        ),
        gap('Everyone must bring a ___ and an eraser. Write one word.', 'pencil', '末句要求所有人自带 pencil 与橡皮。'),
      ),
      pack(
        'Botanical Garden — Summer Entry Guide\nThe walled garden opens every day from nine until six, except Monday when gardeners carry out maintenance. Entry tickets can be booked online or at the east kiosk.\n\nChildren under twelve must come with an adult at all times. Please bring drinking water in a reusable bottle because there is no cafe or shop inside the garden walls.',
        gap('The walled garden closes to visitors on ___. Write one word.', 'Monday', 'except Monday 标记每周唯一闭园维护日。'),
        pick(
          'Which visitors are required to be accompanied by an adult?',
          'Children under twelve',
          ['Teenagers aged thirteen to sixteen', 'All first-time ticket holders', 'Visitors entering after five o’clock'],
          'under twelve 指未满十二岁的儿童。',
        ),
        pick(
          'Why does the notice advise visitors to bring drinking water?',
          'No refreshments are sold inside the garden walls.',
          ['Tap water in the town is turned off on Mondays.', 'The east kiosk charges extra for plastic cups.', 'Guided tours last more than four hours without breaks.'],
          '末句 because there is no cafe or shop inside the garden walls 同义对应无饮品售卖。',
        ),
      ),
    ],
  ),
  make(
    'request',
    'A2',
    'writing',
    '写一封简短请求',
    '先简要说明原因，再用 Could you 提出可以执行的请求。给出对方需要的信息，最后道谢。',
    'I missed the class because I was ill. Could you send me the notes?',
    'miss 错过 / could you 能否 / notes 笔记 / send 发送',
    [
      open(
        'You cannot attend a class on Friday. Write to your teacher. Explain why and ask for the homework.',
        'I have a hospital appointment on Friday. Could you send me the homework, please?',
        '写明星期和原因，请对方发作业。注意对老师的称呼与礼貌程度。',
      ),
      open(
        'You left a bag at a cafe. Write to the manager. Describe your bag and ask when you can collect it.',
        'I left a small blue bag near the window. Could you tell me when I can collect it?',
        '描述颜色和位置，间接问句用 when I can。',
      ),
    ],
  ),
];

function advanced(track: Track): LessonContent[] {
  const academic = track === 'Academic';
  return [
    make(
      'booking',
      'B1',
      'listening',
      '预约表格与更正信息',
      '雅思听力 Part 1 常用生活对话。预读空格，预测地点、日期或数字，再以说话人最后确认的内容为准。每空一个单词或数字。',
      'A: Is that Tuesday?\nB: Actually, Thursday would be better.',
      'booking 预约 / fee 费用 / confirm 确认 / instead 改为',
      [
        pack(
          'A: I would like to book a beginner pottery class. Can I come on Monday evening?\nB: That group is full, and Thursday is intermediate only. We still have spaces on Wednesday.\nA: Wednesday works well. Is the fee still fifteen pounds?\nB: That was last term’s rate; it is now eighteen, including clay materials. Please bring an apron.',
          gap('Class day: ___', 'Wednesday', '周一已经满员，周四仅限中级班，顾客接受了周三（Wednesday）。'),
          gap('Fee in pounds (number): ___', '18', 'fifteen 是旧价格，now 后面是新价格 18。'),
          pick(
            'Why could the caller not join the Thursday group?',
            'It is intended for more advanced students.',
            ['Every place had already been taken.', 'It charges extra for firing clay.', 'The tutor moved it to Monday morning.'],
            'Thursday is intermediate only 同义对应面向更进阶的学员。',
          ),
          gap('Bring an ___', 'apron', '材料已含在费用内，围裙要自带。'),
        ),
        pack(
          'A: I need a quiet study room for six people on Tuesday morning—or eight if two lab partners join.\nB: Let us book confirmed attendees only. We only have a small two-seat room on Tuesday. Could you come on Friday?\nA: Yes, six of us are confirmed. Is it still on the first floor?\nB: The second floor, next to the lift. Please bring your membership card.',
          gap('Number of people (number): ___', '6', '八人只是假设，确认出席人数为 six。'),
          gap('Confirmed day: ___', 'Friday', 'Tuesday 是最初提出但空间不足的日期，最终确认为 Friday。'),
          pick(
            'Where is the booked study room situated now?',
            'On the second floor beside the lift',
            ['On the first floor near reception', 'In the basement archive room', 'Opposite the ground-floor cafe'],
            'first floor 是旧印象，店员更正为 The second floor, next to the lift。',
          ),
          gap('Bring a membership ___', 'card', 'membership card 是会员卡。'),
        ),
      ],
      'Listening Part 1',
    ),
    make(
      'interview',
      'B1',
      'speaking',
      '访谈中的直接回答',
      '先正面回答，再说原因或最近发生的一件事。把理由落到个人细节，避免背一整篇开场白。',
      'I prefer mornings because the streets are quiet. Yesterday I had the whole park to myself.',
      'prefer 更喜欢 / tend to 往往 / recently 最近 / especially 尤其',
      [
        open(
          'Do you prefer studying alone or with other people? Why?',
          'I usually study alone because I get distracted easily. Last night I finished an entire chapter in a quiet cafe.',
          '交代倾向，再给能说明原因的小例子。',
        ),
        open(
          'What is your favourite part of the day? Why?',
          'I like the early evening. I can finally walk my dog and forget about work for a while.',
          '给出具体时段，解释它对你个人的意义。',
        ),
        open(
          'How often do you use public transport?',
          'I take the train twice a week, mostly when I have morning classes.',
          '先回答频率，再补充情境。',
        ),
      ],
      'Speaking Part 1',
    ),
    make(
      'evidence',
      'B1',
      'reading',
      '事实判断与信息缺失',
      'TRUE 需要原文支持，FALSE 需要相反证据。没有足够证据时选 NOT GIVEN。特别留意数量、时间和范围。',
      'Some routes were delayed. This does not tell us whether all routes were delayed.',
      'evidence 证据 / only 仅仅 / increase 增长 / majority 大多数',
      academic
        ? [
            pack(
              'A research team placed sensors on twelve roofs in June. Half of the roofs had gardens. In the afternoon, rooms below the gardens were two degrees cooler on average. The team did not collect data at night.',
              fact('Six of the roofs had gardens.', 'TRUE', '十二的一半是六。'),
              fact('Measurements were taken after dark.', 'FALSE', '最后一句明确排除了夜间采集。'),
              fact(
                'The gardens reduced electricity bills.',
                'NOT GIVEN',
                '只测了温度，没有提供电费。',
              ),
            ),
            pack(
              'In a two-week trial, volunteers learned words by reading or drawing them. Both groups spent ten minutes on each list. The drawing group recalled more words a day later. All participants were adults.',
              fact('The drawing group had more study time.', 'FALSE', '每组都用了十分钟。'),
              fact('The trial lasted fourteen days.', 'TRUE', 'two-week 等于十四天。'),
              fact(
                'Most volunteers were teachers.',
                'NOT GIVEN',
                '只说明参与者是成年人，未交代职业。',
              ),
            ),
          ]
        : [
            pack(
              'Library notice. A standard card allows you to borrow six books. You can renew each book once online, unless someone has reserved it. DVDs must be returned in person.',
              fact('A standard card has a six-book limit.', 'TRUE', 'six books 对应上限。'),
              fact(
                'Reserved books can be renewed online.',
                'FALSE',
                'unless 表明已被预约的书不能续借。',
              ),
              fact('Children can borrow DVDs for free.', 'NOT GIVEN', '没有说明儿童借用费用。'),
            ),
            pack(
              'Market visitors may park for two hours free of charge. The north car park is closed for repairs this week. Bicycles can be left at the east entrance.',
              fact(
                'The north car park is open this week.',
                'FALSE',
                'closed for repairs 是直接反证。',
              ),
              fact('Two hours of parking are free.', 'TRUE', 'free of charge 表示免收费。'),
              fact('There is a bus stop by the market.', 'NOT GIVEN', '没有提到公交站。'),
            ),
          ],
      'Reading Section 1',
    ),
    make(
      'paragraph',
      'B1',
      'writing',
      '用一个段落支持观点',
      '从短段落过渡到 Task 2。首句表达观点，第二句解释机制，再给具体例子。先把一层因果写完整。',
      'Public parks can reduce isolation. They offer a shared space where neighbours meet regularly.',
      'claim 观点 / for instance 例如 / therefore 因此 / access 使用机会',
      [
        open(
          'Write one paragraph. Should schools give students more time for sport? Give a reason and an example.',
          'Schools should give students more time for sport because exercise can help them focus. For example, after a short game of basketball, my classmates usually find it easier to sit down and work through difficult maths problems.',
          '给出立场、作用机制与例子。这里练一个段落，无须完整作文。',
        ),
        open(
          'Write one paragraph. Should public libraries stay open later? Explain your view with an example.',
          'Public libraries should stay open later so that shift workers can study after work. My sister, for example, finishes at seven and shares a small flat. If the library closed at nine, she could spend an hour there preparing for her exams.',
          '说清谁会获益，以及开放时间如何改变他们的处境。',
        ),
      ],
      'Writing Task 2 · 段落练习',
    ),
    make(
      'tour',
      'B2',
      'listening',
      '独白中的方位与安排',
      '听导览先确定出发点，再听方位与功能。地点可能改变，记录最终安排。每个填空限一个单词。',
      'The hall used to be on the left. It is now opposite the entrance.',
      'opposite 在对面 / beyond 越过 / formerly 以前 / entrance 入口',
      [
        pack(
          'Welcome to the harbour centre. The glass room directly opposite reception is now a maritime gallery. Older maps still label it as our cafe, which has moved upstairs onto the terrace. Walk past the gallery to find the sheltered garden. Our afternoon tour starts there, not at the main gate.',
          gap('Opposite reception: the ___', 'gallery', 'now 后面的名词 gallery 是现在的用途。'),
          pick(
            'Where is the cafe now?',
            'Upstairs',
            ['Opposite reception', 'By the main gate', 'Inside the garden'],
            'which has moved upstairs 修饰 cafe，对面 reception 是旧位置。',
          ),
          gap('Tour meeting point: the ___', 'garden', 'there 回指前一句的 garden。'),
          pick(
            'Why does the speaker refer to older maps?',
            'To warn visitors that a room’s function has changed',
            ['To recommend buying a printed guide at the gate', 'To explain why the terrace is closed today', 'To show the coach parking area outside'],
            '旧地图仍将该房间标为咖啡馆，提及它是为防止游客按旧用途找错位置。',
          ),
        ),
        pack(
          'Start at the ticket desk. To your right is the old brick theatre, now used as a restoration workshop rather than a stage. Beyond it is a small paved courtyard. Wait there for the walking tour. If heavy rain sets in, we will meet in the library instead.',
          gap('The former theatre is now a ___.', 'workshop', 'former 对应 old，现用途为 workshop。'),
          gap('Usual meeting place: the ___', 'courtyard', 'there 指代 courtyard。'),
          gap('Wet weather meeting place: the ___', 'library', 'if heavy rain sets in 对应 wet weather 集合点 library。'),
          pick(
            'What takes place in the brick building on the right nowadays?',
            'Conservation and repair work',
            ['Evening drama performances', 'Group ticket collection', 'Rainy-day refreshment service'],
            'restoration workshop rather than a stage 同义对应修复工坊，排除戏剧演出陷阱。',
          ),
        ),
      ],
      'Listening Part 2',
    ),
    make(
      'long-turn',
      'B2',
      'speaking',
      '话题卡与连续陈述',
      '用一分钟写四个关键词，按背景、行动、转折、感受组织一到两分钟的陈述。试着用同一个具体场景连接几个要点。',
      'What I remember most is the moment I realised I could do it without help.',
      'initially 起初 / eventually 最后 / memorable 难忘的 / realise 意识到',
      [
        open(
          'Describe a skill you learned outside school. Say what it was, who helped you, how you practised and why it matters now.',
          'I learned to mend a bicycle with my uncle. At first I could not even remove a wheel. A flat tyre on a rainy morning finally put my practice to the test.',
          '从一次卡住或成功的经历切入，结尾说明今天的价值。',
        ),
        open(
          'Describe a place where you can concentrate. Say where it is, when you go, what you do there and why it works for you.',
          'I use a corner table in the library. The steady background noise helps me settle down and focus.',
          '给出环境细节，说明它如何帮助你集中注意力。',
        ),
      ],
      'Speaking Part 2',
    ),
    make(
      'headings',
      'B2',
      'reading',
      '匹配段落主旨',
      '先用自己的话概括每段的功能，再选标题。文中的个别高频词可能只属于例子。',
      'A paragraph about cheaper tickets may really explain why visitor numbers rose.',
      'heading 标题 / barrier 障碍 / incentive 激励 / impact 影响',
      academic
        ? [
            pack(
              'A. Young trees planted beside urban roads often die during their first summer. Their shallow roots cannot yet reach deep groundwater, and compacted soil beneath pavements severely limits rainfall absorption.\n\nB. A municipal pilot project directs storm runoff from nearby pavements into shallow, porous planting beds. Twice as many saplings survived the first dry season as in conventional roadside pits.\n\nC. Despite these promising survival rates, engineers note that road salt washed into the beds during winter could harm salt-sensitive species over a longer five-year cycle.',
              pick(
                'Best heading for paragraph A',
                'Why newly planted street trees struggle',
                ['Testing a pavement drainage technique', 'Seasonal changes in commuter traffic', 'Selecting salt-tolerant rural species'],
                '第一段聚焦城市路旁幼树因根系浅与土壤板结而难以熬过首夏的原因。',
              ),
              pick(
                'Best heading for paragraph B',
                'A practical intervention and its initial results',
                ['The financial cost of urban forestry', 'Causes of groundwater pollution', 'Why conventional beds outperform channels'],
                '第二段同时涵盖导流改造措施（intervention）与成活率翻倍的初步成效（results）。',
              ),
              pick(
                'Best heading for paragraph C',
                'A long-term risk requiring further monitoring',
                ['Complete elimination of winter maintenance', 'Immediate expansion across every highway', 'Historical origins of roadside planting'],
                '第三段用 Despite 转折，指出冬季融雪盐带来的五年期潜在风险。',
              ),
            ),
            pack(
              'A. Early nineteenth-century maps of the ocean floor were assembled from weighted line measurements taken at scattered points. Vast gaps between soundings had to be filled largely by guesswork.\n\nB. Research vessels now use multibeam sound pulses to record wide, continuous strips of seabed. Yet even modern ships cannot easily survey waters covered by permanent polar ice.\n\nC. Autonomous underwater vehicles operating beneath ice shelves are beginning to close this blind spot, though battery endurance still restricts each mission to narrow corridors.',
              pick(
                'Best heading for paragraph A',
                'Methodological limitations of the earliest seabed maps',
                ['The discovery of polar ice shelves', 'Modern multibeam acoustic equipment', 'Commercial shipping routes in the Atlantic'],
                '注意 scattered points 与 guesswork 概括早期海图的局限。',
              ),
              pick(
                'Best heading for paragraph B',
                'Technological advances alongside a remaining obstacle',
                ['An entirely solved mapping challenge', 'Early coastal navigation instruments', 'How battery life restricts submarines'],
                '前半段讲声呐进步，Yet 引出永久冰层下难以作业的遗留障碍。',
              ),
              pick(
                'Best heading for paragraph C',
                'Gradual progress where frozen seas restrict vessels',
                ['Replacing acoustic pulses with weighted lines', 'Unlimited range achieved by new vessels', 'Why polar mapping has been abandoned'],
                '水下自主航行器开始填补冰下盲区，但电池续航仍限制走廊宽度（partial solution）。',
              ),
            ),
          ]
        : [
            pack(
              'A. Permanent employees can apply for flexible working hours after completing six months of service. Line managers consider the number of colleagues available during core service hours before deciding.\n\nB. If an application is unsuccessful, the employee may request a formal second review in writing within ten working days of receiving the notice.\n\nC. Approved arrangements run on a three-month trial basis so both the department and the staff member can assess any impact on customer response times.',
              pick(
                'Best heading for paragraph A',
                'Eligibility rules and assessment criteria',
                ['Filing a customer service complaint', 'Calculating annual holiday entitlement', 'Temporary probation for external contractors'],
                '第一段既交代申请资格（满六个月），也说明经理审批依据（核心时段在岗人数）。',
              ),
              pick(
                'Best heading for paragraph B',
                'Procedure for appealing against a refusal',
                ['Starting a three-month trial period', 'Recruiting additional shift colleagues', 'Updating payroll bank details'],
                'unsuccessful 对应被拒，request a formal second review in writing 对应书面申诉复核流程。',
              ),
              pick(
                'Best heading for paragraph C',
                'Reviewing approved changes during a trial',
                ['Permanent exemption from core hours', 'Penalties for late written applications', 'Closing the office on Friday afternoons'],
                '第三段聚焦获批后先试行三个月以评估客户响应影响。',
              ),
            ),
            pack(
              'A. All new warehouse staff attend a mandatory safety briefing before their first shift. A floor supervisor then demonstrates the correct adjustment and use of protective equipment.\n\nB. Any item of equipment that appears cracked or faulty must be tagged out of service and reported to the duty manager immediately.\n\nC. Replacement gear is issued free of charge from the central storeroom, provided the damaged item is handed in at the same time.',
              pick(
                'Best heading for paragraph A',
                'Pre-shift safety induction for new recruits',
                ['Reporting cracked protective gear', 'Scheduling weekend overtime shifts', 'Ordering stock for the storeroom'],
                '第一段围绕新员工首班岗前的安全培训与护具示范。',
              ),
              pick(
                'Best heading for paragraph B',
                'Immediate action required for faulty equipment',
                ['Purchasing personal tools externally', 'Initial training for floor supervisors', 'Annual inspection of fire exits'],
                '第二段规定发现护具破损故障后须立即挂牌停用并上报值班经理。',
              ),
              pick(
                'Best heading for paragraph C',
                'Conditions for obtaining a free replacement',
                ['Fines charged for normal wear and tear', 'Disposing of damaged items at home', 'Applying for a supervisor promotion'],
                '第三段说明免费领用替换护具的前提条件（provided 须同时交回旧件）。',
              ),
            ),
          ],
      'Reading Section 2',
    ),
    academic
      ? make(
          'task-one',
          'B2',
          'writing',
          '概括图表并比较数据',
          'Academic Task 1 建议用约 20 分钟。先改写题目，再用一段概括最明显的趋势，随后分组比较，注明单位。图表没有给出原因时不要猜测。',
          'Overall, bus use increased, while the share of car journeys fell.',
          'overall 总体而言 / whereas 然而 / proportion 占比 / remain stable 保持稳定',
          [
            open(
              'Summarise the main features of the table and make relevant comparisons.',
              'Overall, cars remained the most common mode, although their share declined. Cycling doubled from 10% to 20%.',
              '总览指出汽车仍居首位。比较百分比与百分点时要区分。',
              'Journeys to work by transport mode (%)\nMode | 2010 | 2015 | 2020\nCar | 60 | 55 | 45\nBus | 30 | 33 | 35\nBicycle | 10 | 12 | 20',
            ),
            open(
              'Summarise the information by selecting key features and making comparisons.',
              'Visits to the museum more than doubled, overtaking the gallery by 2022. Library visits remained stable.',
              '点明排名反转和稳定项目，选取关键年份支持概括。',
              'Annual visits to local venues (thousands)\nVenue | 2012 | 2017 | 2022\nMuseum | 20 | 34 | 46\nGallery | 40 | 39 | 35\nLibrary | 28 | 28 | 28',
            ),
          ],
          'Writing Task 1',
          150,
        )
      : make(
          'task-one',
          'B2',
          'writing',
          '按对象和目的写信',
          'General Training Task 1 建议用约 20 分钟。判断收信人和语气，首段写明来意，逐一覆盖三个任务点，落款与称呼一致。',
          'I am writing to request a change to my booking.',
          'request 请求 / arrange 安排 / available 可用的 / appreciate 感谢',
          [
            open(
              'Write to your landlord about a broken heater. Describe the problem, explain its effect and suggest a suitable time for repairs.',
              'Dear Mr Brown, I am writing about the heater in my flat. It stopped working on Tuesday. Would it be possible to arrange a repair on Friday morning?',
              '采用礼貌语气，覆盖故障、影响、维修时间三个要点。',
            ),
            open(
              'Write to a friend who will look after your home. Thank them, explain two tasks and say how to contact you.',
              'Dear Alex, Thanks for helping while I am away. Could you water the herbs and collect my mail? You can reach me by phone.',
              '给朋友写信可以自然亲切，记得交代两项任务和联系方式。',
            ),
          ],
          'Writing Task 1',
          150,
        ),
    make(
      'discussion',
      'C1',
      'listening',
      '追踪多人意见变化',
      '听学术讨论时按说话人做笔记。区分暂时提议、反对理由、最终达成的共识。每空一个单词。',
      'A: Shall we use a survey?\nB: I would rather interview people in depth.',
      'initially 最初 / bias 偏差 / sample 样本 / alternative 替代方案',
      [
        pack(
          'A: I was going to survey students right outside the campus sports hall.\nB: Wait—that would bias the sample towards regular gym users. What about emailing every enrolled student?\nA: Experience shows the response rate to mass emails is far too low. Instead, we could draw names at random from the central student register.\nB: Agreed, that avoids both traps. Let us interview those selected students briefly by phone, and I can pilot the questions tonight.',
          pick(
            'Why does the second student reject the sports-hall proposal?',
            'It favours frequent users.',
            ['It is too expensive to print.', 'It requires written dean permission.', 'It yields too low a response rate.'],
            '体育馆外拦截受访者会偏向常去健身的人群；response rate 过低是否决“群发邮件”的理由（张冠李戴干扰项）。',
          ),
          pick(
            'Why do the speakers rule out sending a mass email?',
            'Too few recipients would reply.',
            ['They lack access to student email addresses.', 'Email surveys violate department rules.', 'Only athletes read campus announcements.'],
            'response rate... is far too low 同义对应回复率过低。',
          ),
          gap(
            'Names will be drawn from the central student ___.',
            'register',
            'at random from the central student register 指明随机抽样名册。',
          ),
          gap('Selected interviews will be conducted by ___.', 'phone', '最后确定访谈渠道为 by phone。'),
        ),
        pack(
          'A: Our first draft compares three market towns, but the employment figures for the smallest one are incomplete.\nB: Should we simply exclude that town from the paper?\nA: Leaving it out might distort the regional comparison. Why not supplement the missing years with local municipal archives?\nB: Good solution. I will check those archives tomorrow morning while you revise the introduction to explain our sources.',
          pick(
            'What problem affects the smallest town’s dataset?',
            'Some figures are missing.',
            ['The figures are far too recent.', 'Every calculation was falsified.', 'The town merged with a city.'],
            'incomplete 同义对应部分数据缺失。',
          ),
          pick(
            'Why does Speaker A oppose excluding the smallest town?',
            'Omitting it could skew the overall comparison.',
            ['The tutor forbade changing the title.', 'The other two towns also lack data.', 'Local residents requested a separate report.'],
            'might distort the regional comparison 同义替换为 skew the overall comparison。',
          ),
          gap('Agreed supplementary source: local municipal ___', 'archives', '双方同意查阅档案资料补充缺失年份。'),
          gap('The first speaker will revise the ___.', 'introduction', 'B 说 while you revise the introduction，you 指 Speaker A。'),
        ),
      ],
      'Listening Part 3',
    ),
    make(
      'abstract',
      'C1',
      'speaking',
      '从个人经历转向社会讨论',
      '对抽象问题先界定范围，再谈原因与后果。用一个反例限制结论，遇到追问可以调整立场。',
      'That may hold in cities, where transport is reliable. In rural areas the trade-off is different.',
      'trade-off 权衡 / extent 程度 / exception 例外 / alternative 替代方案',
      [
        open(
          'How far should employers be responsible for helping adults learn new skills?',
          'Employers benefit from a skilled workforce, so funding job-specific training seems reasonable. Broader education may be a shared responsibility.',
          '区分岗位培训和广义教育，解释谁受益、谁负担。',
        ),
        open(
          'Why might people in the same city have very different access to quiet public spaces?',
          'Transport, opening hours and income can all affect access. A free library is of limited use to a shift worker if it closes early.',
          '说明不同群体面对的障碍，并用反例限定观点。',
        ),
      ],
      'Speaking Part 3',
    ),
    make(
      'stance',
      'C1',
      'reading',
      '辨别作者立场与转述',
      'YES / NO / NOT GIVEN 判断作者是否认同观点。先给他人观点做标记，再看作者在让步后如何限定自己的结论。',
      'Critics call it costly. I consider the expense justified.',
      'claim 声称 / advocate 主张 / concede 承认 / justify 证明合理',
      [
        pack(
          academic
            ? 'Some planners dismiss small urban wetlands as inefficient. That judgement overlooks their value during short, intense storms. I would fund a network of small sites before expanding a single reservoir, although neither approach eliminates flood risk.'
            : 'Several councillors have described the local wetland project as a waste of money. I disagree. During sudden storms, small sites can slow the flow of water. I would prioritise a network of such sites over a larger reservoir, though some flood risk would remain.',
          opinion(
            'The writer prefers several small sites to one larger reservoir.',
            'YES',
            'I would fund 或 prioritise 表明偏好。',
          ),
          opinion(
            'The writer believes small sites remove all flood risk.',
            'NO',
            '结尾保留了洪水风险。',
          ),
          opinion(
            'The writer believes the project will create new jobs.',
            'NOT GIVEN',
            '文章没有谈就业。',
          ),
        ),
        pack(
          academic
            ? 'Supporters of automated assessment claim that speed guarantees fairness. I accept the time savings but find that inference unwarranted. A system can apply an unsuitable rule consistently. Independent review should therefore remain part of the process.'
            : 'Some employers argue that a quick automated hiring decision is always a fair one. I agree that software can save time. Yet an unfair rule can be applied consistently, so an independent review should still be available.',
          opinion(
            'The writer accepts that automation can save time.',
            'YES',
            '承认节省时间，不代表赞同全部推论。',
          ),
          opinion('The writer sees speed as proof of fairness.', 'NO', '作者反对从速度推出公平。'),
          opinion(
            'The writer would appoint a lawyer to review decisions.',
            'NOT GIVEN',
            '未指定复核人职业。',
          ),
        ),
      ],
      'Reading Section 3',
    ),
    make(
      'essay',
      'C1',
      'writing',
      '完整论证与回应题目',
      'Task 2 建议约 40 分钟，在写作总分中的权重是 Task 1 的两倍。先拆分题目要求，再组织立场、理由、论据与回应。检查段落衔接、词义和句法。',
      'While remote work widens access, it may also reduce informal learning for new staff.',
      'arguably 可以认为 / consequence 后果 / outweigh 超过 / counterargument 反方论据',
      [
        open(
          'Some people think employers should allow everyone to work remotely. Others favour regular attendance in the workplace. Discuss both views and give your own opinion.',
          'Compare access and flexibility with mentoring and collaboration. Take a position and explain under which conditions it holds.',
          '覆盖两种观点并提出自己的立场。段落内让例子支持推理。',
        ),
        open(
          'More cities are making public transport free. Do the advantages outweigh the disadvantages? Give reasons and relevant examples.',
          'Compare access gains with the opportunity cost of lost fares. Judge which matters more and why.',
          '需要作出权衡，列出两份清单并不足以回答题目。',
        ),
      ],
      'Writing Task 2',
      250,
    ),
    make(
      'lecture',
      'C2',
      'listening',
      '从学术独白提取限定条件',
      '按研究问题、方法、结果、局限记笔记。转折后检查结论的适用条件，保持名词单复数。每空一个词。',
      'The correlation persisted, but the study could not establish causation.',
      'correlation 相关性 / causation 因果 / tentative 暂定的 / baseline 基线',
      [
        pack(
          'Researchers studying coastal erosion initially relied on satellite images. Cloud cover obscured many winter observations, so the team installed cameras on cliffs. These supplied daily measurements, but their narrow field of view limited the findings to a single bay. The apparent stability of that bay should not be generalised to the entire coastline.',
          gap('Original source: satellite ___', 'images', 'initially 标记最初方法。'),
          gap('Location of the new cameras: ___', 'cliffs', '注意地点名词的复数。'),
          gap('Findings apply to just one ___.', 'bay', 'single 限定了外推范围。'),
        ),
        pack(
          'Early studies of memory used isolated words as a baseline. A recent experiment replaced these with short narratives. Participants recalled more details after sleep, yet the advantage vanished when the narratives contained unfamiliar technical terms. The researchers therefore regard prior knowledge as a potential moderator, not an incidental variable.',
          gap('Baseline material: isolated ___', 'words', '开头直接给出基线。'),
          gap('New material: short ___', 'narratives', 'replaced these with 后是新材料。'),
          gap('Possible moderator: prior ___', 'knowledge', '结尾区分了调节因素与无关变量。'),
        ),
      ],
      'Listening Part 4',
    ),
    make(
      'synthesis',
      'C2',
      'reading',
      '综合两份证据',
      '分别写下两份材料的研究对象、指标与时间，再判断结论能否合并。区分表面冲突与真正矛盾。',
      'One report measures attendance. The other measures attainment. Both trends may be real.',
      'scope 范围 / reconcile 调和 / indicator 指标 / infer 推断',
      [
        pack(
          'Report A. Annual museum visits rose by 18% in the twelve months after general admission became free. Turnstile sensors count total entries, including repeated visits by the same person.\n\nReport B. Over the identical twelve-month window, an independent household survey found virtually no change in the proportion of city residents who visited the museum at least once.',
          fact(
            'Report A includes multiple trips made by the same visitor in its annual total.',
            'TRUE',
            'entries, including repeated visits 明确统计总入场人次。',
          ),
          fact('More than half of city residents visited the museum for the first time.', 'NOT GIVEN', '两份报告均未披露首次到访居民是否过半。'),
          pick(
            'Which explanation best reconciles the two reports without contradiction?',
            'Existing visitors returned more frequently after fees were removed.',
            ['Both reports measured unique individual residents.', 'The household survey tracked only paid special exhibitions.', 'Turnstile sensors failed to record weekend entries.'],
            '总人次涨 18% 而“至少去过一次的居民占比”不变，说明既有常客因免票而增加了重访频次。',
          ),
          gap('Turnstile sensors record total ___ rather than unique individuals. (ONE WORD)', 'entries', '定位第一段 count total entries。'),
        ),
        pack(
          'Study A. Moving to a four-day week raised average output per working hour by 15% at a regional design firm. Total weekly hours worked per employee fell by a quarter.\n\nStudy B. Financial filings from the same firm showed a modest decline in total monthly project output over the trial period.',
          fact('Total working hours remained constant during the trial.', 'FALSE', 'fell by a quarter 与 remained constant 直接相反。'),
          fact('Client satisfaction scores fell sharply during the trial.', 'NOT GIVEN', '两项研究均未测量客户满意度得分。'),
          pick(
            'Which conceptual distinction resolves the apparent conflict between Study A and Study B?',
            'Hourly efficiency versus aggregate monthly volume',
            ['Creative design tasks versus office rent costs', 'Gross annual revenue versus individual tax rates', 'Remote freelancers versus full-time managers'],
            '时均效率升 15%，但总工时降 25%（1.15 × 0.75 ≈ 0.8625），因此月度总产出略有下降完全自洽，核心在于区分“单位时间效率”与“累计总量”。',
          ),
          gap('Total weekly hours fell by a ___ during the trial. (ONE WORD)', 'quarter', '定位第一段 fell by a quarter。'),
        ),
      ],
      'Reading · 综合拓展',
    ),
    make(
      'nuance',
      'C2',
      'speaking',
      '即兴反驳与修正',
      '先准确复述对方最有力的理由，再限定分歧并给出可以改变你判断的条件。',
      'I take your point about cost. My reservation concerns who bears it.',
      'reservation 保留意见 / premise 前提 / concede 让步 / qualify 限定',
      [
        open(
          'A colleague says online classes should replace every lecture. Respond diplomatically and identify one condition that could change your view.',
          'I see the appeal of wider access. I would hesitate to replace practical sessions unless remote students could receive equally immediate feedback.',
          '承认合理点，明确保留意见和改变立场的条件。',
        ),
        open(
          'A friend argues that free public transport always reduces congestion. Challenge the assumption without dismissing the proposal.',
          'Lower fares may help, provided the new passengers would otherwise have driven. People switching from walking would have little effect on traffic.',
          '找出隐含前提，指出反例仍可保留方案的部分价值。',
        ),
      ],
      'Speaking · 讨论拓展',
    ),
    make(
      'register',
      'C2',
      'writing',
      '综合信息并转换语域',
      '保留事实和不确定性，把同一结论分别写给专业与公众读者。删去术语时仍要交代证据边界。',
      'The pilot suggests a benefit. A larger trial is needed to establish its scale.',
      'provisional 临时的 / attribution 归因 / caveat 限制条件 / accessible 易懂的',
      [
        open(
          'Write a technical summary and a public notice. Preserve the limitation in both versions.',
          'Technical: The observed decline cannot be attributed to the intervention alone. Public: Bills fell during the trial, but we cannot yet say how much was due to insulation.',
          '两种语域都应保留降幅与天气这一干扰因素。',
          'Energy bills fell by 12% after insulation was installed. The winter was unusually mild. There was no comparison group.',
        ),
        open(
          'Summarise the result for a research team, then rewrite it for parents. Avoid an unsupported causal claim.',
          'Technical: Selection bias limits causal inference. Public: The children who joined read more, but they chose to join, so the club may not be the only reason.',
          '说明自选参与对因果推断的影响，不夸大项目效果。',
          'Children who volunteered for a reading club read twice as many books as non-members. No baseline data were collected.',
        ),
      ],
      'Writing · 综合拓展',
    ),
  ];
}

const courses = new Map<Track, Lesson[]>();
export function course(track: Track): Lesson[] {
  const cached = courses.get(track);
  if (cached) return cached;
  const lessons = buildSyllabus(track, [...foundation, ...advanced(track)]);
  courses.set(track, lessons);
  return lessons;
}
