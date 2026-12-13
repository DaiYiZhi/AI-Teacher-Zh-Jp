import { z } from 'zod';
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
    kind: z.enum(['choice', 'gap', 'open']),
    prompt: phrase,
    choices: z.array(z.string().trim().min(1).max(160)).min(2).max(4).optional(),
    answer: phrase,
    why: phrase,
  })
  .refine((q) => q.kind === 'open' || !!answerKey(q.answer))
  .refine((q) =>
    q.kind === 'choice'
      ? !!q.choices &&
        q.choices.every((c) => answerKey(c)) &&
        new Set(q.choices.map(answerKey)).size === q.choices.length &&
        q.choices.some((c) => answerKey(c) === answerKey(q.answer))
      : !q.choices && (q.kind !== 'gap' || q.answer.length <= 65),
  )
  .transform((q) =>
    q.kind === 'choice'
      ? { ...q, answer: q.choices!.find((c) => answerKey(c) === answerKey(q.answer))! }
      : q,
  );
export const packSchema = z.object({
  source: z.string().trim().max(3200),
  items: z.array(itemSchema).min(1).max(5),
  task: z.string().trim().min(10).max(320).optional(),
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
        'Hello, I am Sam. Room three. Three.',
        pick('你听到谁的名字？', 'Sam', ['Lin', 'Jo'], 'I am 后是说话人的名字。'),
        gap('房间号是几？请写一个阿拉伯数字。', '3', 'three 表示三。'),
      ),
      pack(
        'Hi, I am Lin. Room one. One.',
        pick('你听到谁的名字？', 'Lin', ['Sam', 'Jo'], '听清 I am 后面的名字。'),
        gap('房间号是几？请写一个阿拉伯数字。', '1', 'one 表示一。'),
      ),
      pack(
        'Hello, I am Jo. Room two. Two.',
        pick('你听到谁的名字？', 'Jo', ['Lin', 'Sam'], 'Jo 是名字。'),
        gap('房间号是几？请写一个阿拉伯数字。', '2', 'two 表示二。'),
      ),
    ],
  ),
  make(
    'first-objects',
    'Pre-A1',
    'reading',
    '看懂颜色与物品',
    '英语里颜色一般放在物品前面。先读颜色，再找到它修饰的物品。a 表示一个。',
    'A red bag. A blue pen.',
    'red 红色 / blue 蓝色 / bag 包 / pen 笔',
    [
      pack(
        'A red pen. A blue bag.',
        pick('笔是什么颜色？', 'red', ['blue'], 'pen 前面的 red 表示红色。'),
        gap('从原文抄出“包”这个词。', 'bag', 'blue 后面是 bag。'),
      ),
      pack(
        'A blue pen. A red bag.',
        pick('包是什么颜色？', 'red', ['blue'], 'red 放在 bag 前。'),
        gap('从原文抄出“笔”这个词。', 'pen', 'blue pen 是蓝色的笔。'),
      ),
    ],
  ),
  make(
    'first-sentence',
    'Pre-A1',
    'writing',
    '写出第一个完整句子',
    'This is 用来介绍眼前的东西。句子开头用大写，最后加句号。读一遍再写。',
    'This is a blue bag.',
    'this 这 / is 是 / a 一个 / pen 笔',
    [
      pack(
        '',
        gap('补一个词，表示“这是一支蓝色的笔”。 This ___ a blue pen.', 'is', 'This 后面用 is。'),
        gap(
          '写出整句“这是一个红色的包”。用 This 开头。',
          'This is a red bag.',
          '颜色放在 bag 前，单数名词前有 a。',
        ),
      ),
      pack(
        '',
        gap('补一个词，表示“这是一个包”。 This is ___ bag.', 'a', '单个可数物品前用 a。'),
        gap(
          '写出整句“这是一支红色的笔”。用 This 开头。',
          'This is a red pen.',
          '注意 This is a 的顺序。',
        ),
      ),
    ],
  ),
  make(
    'cafe',
    'A1',
    'listening',
    '听懂咖啡店点单',
    '先听饮品，再听数量。遇到 No 或 Sorry，留意对方接下来的更正。',
    'A: Tea or coffee?\nB: Tea, please.',
    'tea 茶 / coffee 咖啡 / milk 牛奶 / please 请',
    [
      pack(
        'A: Two coffees?\nB: No, one coffee and two teas, please.\nA: Milk?\nB: Yes, please.',
        gap('How many coffees? 写数字。', '1', '顾客把两杯咖啡改成了一杯。'),
        pick(
          'What does the customer want to add?',
          'Milk',
          ['Tea', 'Coffee'],
          '店员问 Milk 时顾客说了 Yes。',
        ),
      ),
      pack(
        'A: One tea?\nB: Two teas, please. No milk.\nA: And coffee?\nB: No, thank you.',
        gap('How many teas? 写数字。', '2', '以顾客回答的 two teas 为准。'),
        pick(
          'What does the customer order?',
          'Tea without milk',
          ['Coffee', 'Tea with milk'],
          'No milk 表示不加牛奶。',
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
        'Town pool\nWeekdays 9 am to 5 pm\nSaturday 10 am to 4 pm\nClosed on Sunday',
        pick(
          'When does the pool open on Saturday?',
          '10 am',
          ['9 am', '4 pm'],
          '先定位 Saturday，再看起始时间。',
        ),
        gap('The pool is closed on ___. Write one word.', 'Sunday', 'Closed on 引出不开放的日期。'),
      ),
      pack(
        'Book shop\nMonday to Friday 8 am to 6 pm\nSaturday 9 am to 3 pm\nSunday 10 am to 2 pm',
        pick(
          'When does the shop close on Friday?',
          '6 pm',
          ['8 am', '3 pm'],
          'Friday 属于第一行的范围。',
        ),
        gap('On which day does the shop open at 10 am?', 'Sunday', '最后一行 Sunday 对应 10 am。'),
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
        'We planned to leave at seven. The bus is late, so we will leave at eight instead. Please wait at the north gate.',
        pick(
          'When will the bus leave?',
          'At eight',
          ['At six', 'At seven'],
          'instead 前面的 eight 是新时间。',
        ),
        gap('Wait at the ___ gate. Write one word.', 'north', '方位词放在 gate 前。'),
      ),
      pack(
        'The train will arrive at noon, not at eleven. Please meet us by the ticket office. The main gate is closed.',
        pick(
          'When will the train arrive?',
          'At noon',
          ['At eleven', 'At ten'],
          'not at eleven 排除了旧时间。',
        ),
        gap('Meet by the ticket ___. Write one word.', 'office', 'ticket office 指售票处。'),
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
        'The art room is free for students. Other visitors pay five pounds. Everyone must bring a pencil. Paper is available at the desk.',
        pick(
          'Who can enter for free?',
          'Students',
          ['All visitors', 'Only teachers'],
          '第一句限定了免费人群。',
        ),
        gap('Everyone must bring a ___. Write one word.', 'pencil', '纸可以在现场领，铅笔要自带。'),
      ),
      pack(
        'The garden opens every day except Monday. Children under twelve must come with an adult. Bring water because there is no shop.',
        gap('The garden closes on ___. Write one word.', 'Monday', 'except 标记唯一例外。'),
        pick(
          'Who needs an adult?',
          'Children under twelve',
          ['All visitors', 'Only adults'],
          'under twelve 指未满十二岁的儿童。',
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
          'A: I would like to book a pottery class. Can I come on Monday?\nB: That group is full. We have spaces on Wednesday.\nA: That works. Is the fee still fifteen pounds?\nB: It is now eighteen, including materials. Please bring an apron.',
          gap('Class day: ___', 'Wednesday', '周一已经满员，顾客接受了周三。'),
          gap('Fee in pounds (number): ___', '18', 'fifteen 是旧价格，now 后面是新价格。'),
          gap('Bring an ___', 'apron', '材料已含在费用内，围裙要自带。'),
        ),
        pack(
          'A: I need a study room for six people on Tuesday morning.\nB: We only have a small room then. Could you come on Friday?\nA: Yes. Is it on the first floor?\nB: The second floor, next to the lift. Please bring your membership card.',
          gap('Number of people (number): ___', '6', 'six people 是使用人数。'),
          gap('Confirmed day: ___', 'Friday', 'Tuesday 是最初提出的日期。'),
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
          'Welcome to the harbour centre. The room directly opposite reception is now a gallery. It was once our cafe, which has moved upstairs. Walk past the gallery to find the garden. Our afternoon tour starts there, not at the main gate.',
          gap('Opposite reception: the ___', 'gallery', 'now 后面的名词是现在的用途。'),
          pick(
            'Where is the cafe now?',
            'Upstairs',
            ['Opposite reception', 'By the gate'],
            'which has moved upstairs 修饰 cafe。',
          ),
          gap('Tour meeting point: the ___', 'garden', 'there 回指前一句的 garden。'),
        ),
        pack(
          'Start at the ticket desk. To your right is the old theatre, now used as a workshop. Beyond it is a small courtyard. Wait there for the walking tour. If it rains, we will meet in the library instead.',
          gap('The former theatre is now a ___.', 'workshop', 'former 对应 old。'),
          gap('Usual meeting place: the ___', 'courtyard', 'there 指代 courtyard。'),
          gap('Wet weather meeting place: the ___', 'library', 'if it rains 对应 wet weather。'),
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
              'A. Young trees planted beside roads often die during their first summer. Their roots cannot yet reach deep water, and compacted soil limits rainfall absorption.\nB. A pilot project directs runoff from nearby pavements into shallow planting beds. Twice as many trees survived the first dry season as in conventional beds.',
              pick(
                'Best heading for paragraph A',
                'Why new trees struggle',
                ['Testing a new technique', 'Changes in road traffic'],
                '第一段聚焦幼树难以存活的原因。',
              ),
              pick(
                'Best heading for paragraph B',
                'An intervention and its results',
                ['The cost of planting trees', 'Causes of soil loss'],
                '第二段包含措施和成效。',
              ),
            ),
            pack(
              'A. Early maps of the ocean floor were assembled from depth measurements at scattered points. Large gaps were filled by guesswork.\nB. Ships now use sound pulses to record wide strips of seabed. Yet even modern vessels cannot easily work under permanent ice.',
              pick(
                'Best heading for paragraph A',
                'Limitations of the earliest maps',
                ['The discovery of ice', 'Modern sound equipment'],
                '注意 scattered 和 guesswork。',
              ),
              pick(
                'Best heading for paragraph B',
                'Advances with a remaining obstacle',
                ['An entirely solved problem', 'Early navigation routes'],
                'Yet 引出未解决的困难。',
              ),
            ),
          ]
        : [
            pack(
              'A. Employees can apply for flexible hours after six months. Managers consider the number of colleagues available during core hours before deciding.\nB. If an application is unsuccessful, the employee may request a second review in writing within ten working days.',
              pick(
                'Best heading for paragraph A',
                'Eligibility and assessment',
                ['Filing a complaint', 'Annual leave'],
                '既说明谁能申请，也说明审批依据。',
              ),
              pick(
                'Best heading for paragraph B',
                'Challenging a decision',
                ['Starting a trial', 'Recruiting colleagues'],
                'second review 是复核。',
              ),
            ),
            pack(
              'A. New staff attend a safety briefing before their first shift. A supervisor then demonstrates the correct use of protective equipment.\nB. Any equipment that appears damaged must be labelled and reported to the duty manager immediately.',
              pick(
                'Best heading for paragraph A',
                'Induction for new staff',
                ['Reporting damaged items', 'Planning shifts'],
                '第一段描述入职培训。',
              ),
              pick(
                'Best heading for paragraph B',
                'Handling faulty equipment',
                ['Buying supplies', 'New staff training'],
                '第二段是损坏后的处理步骤。',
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
          'A: I was going to survey students outside the sports hall.\nB: That would bias the sample towards regular users. What about emailing everyone?\nA: The response rate might be low. We could choose names at random from the student register.\nB: Agreed. Let us interview those students by phone.',
          pick(
            'Why does the second student reject the first proposal?',
            'It favours frequent users.',
            ['It is too expensive.', 'It requires permission.'],
            '体育馆外容易招到经常使用场馆的人。',
          ),
          gap(
            'Names will be drawn from the student ___.',
            'register',
            'at random 后说明抽样来源。',
          ),
          gap('Interviews will be conducted by ___.', 'phone', '最后一句明确访谈方式。'),
        ),
        pack(
          'A: Our first draft compares three towns, but the figures for the smallest one are incomplete.\nB: We could exclude that town.\nA: That might distort the comparison. Why not supplement the figures with local archives?\nB: Fine. I will check those while you revise the introduction.',
          pick(
            'What is wrong with the smallest town’s data?',
            'Some figures are missing.',
            ['They are too recent.', 'They are inaccurate.'],
            'incomplete 表示不完整。',
          ),
          gap('Additional source: local ___', 'archives', '双方同意补充档案资料。'),
          gap('The first speaker will revise the ___.', 'introduction', 'you 指第一位说话者。'),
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
          'Report A. Museum visits rose by 18% after admission became free. The figures count entries, including repeated visits.\nReport B. A household survey found little change in the proportion of residents who visited the museum at least once that year.',
          fact('Report A counts repeat visits.', 'TRUE', 'entries 统计人次。'),
          pick(
            'Which explanation could reconcile the findings?',
            'Regular visitors came more often.',
            ['Both reports counted unique people.', 'The survey measured only ticket sales.'],
            '人次上涨可以与访客覆盖率不变并存。',
          ),
        ),
        pack(
          'Study A. A four-day week raised output per hour at a design firm. Total hours fell by a quarter.\nStudy B. The same firm reported a modest decline in monthly output during the trial.',
          fact('Total hours remained constant.', 'FALSE', 'fell by a quarter 是明确变化。'),
          pick(
            'Which distinction resolves the apparent conflict?',
            'Hourly productivity and total output',
            ['Design work and office location', 'Revenue and ticket prices'],
            '分母不同，两种变化可以共存。',
          ),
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
