import { read, write } from './items';
import { themeLessons } from './theme-lessons';
import { themes } from './themes';
import type { Lesson, LessonContent, Level, Pack, Skill, Track } from './course';

export type LessonGuide = {
  task: string;
  meaning: string;
  contrast: string;
  note: string;
};
export type Study = LessonContent & LessonGuide;
type Guide = [task: string, meaning: string, contrast: string, note: string];
function guide([task, meaning, contrast, note]: Guide): LessonGuide {
  return { task, meaning, contrast, note };
}

// Keep the original IDs, examples, answer keys and exercise order for saved sessions.
function foundationGuides(track: Track): Record<string, Guide> {
  return {
    'first-hello': [
      '假设第一次见到同学。听对方提问，用英语打招呼，再用一句话报出自己的名字。可以用化名。',
      '你好，我叫 Sam。I 指自己，am 接名字。读 I am 时也可以把两个词连成 I’m。',
      'Hi, my name is Jo.',
      'My name 表示“我的名字”，后面接 is。选 I am 或 My name is 其中一种，别把 am 和 is 连起来。',
    ],
    'first-numbers': [
      '听一段自我介绍，先选说话人的名字，再把房间号写成一位数字。题目中的 room 指房间。',
      '一、二、三。二号房间。前半句在数数，只有 room 后面的 two 是房间号。',
      'I am Jo. Room one.',
      '听到 I am 就准备记人名，听到 room 再记录数字。one 写成 1，数字重复时只记一次。',
    ],
    'first-objects': [
      '读两条物品描述，确定每件物品的颜色。选择题点一个颜色，填空按题目要求抄出物品的英文名。',
      '一个红色的包，一支蓝色的笔。先找 bag 和 pen，再往前看它们各自的颜色。',
      'A blue bag. A red pen.',
      '换一下颜色，物品就不同了。把 a blue bag 看作一组，句号后的 red 属于下一件物品。',
    ],
    'first-sentence': [
      '把眼前的一件物品介绍给朋友。第一题只写缺少的单词，第二题从 This 开始写完整句子。',
      '这是一个蓝色的包。This 是“这”，is 是“是”，a blue bag 表示一个蓝色的包。',
      'This is a blue pen.',
      '换物品时保留 This is a，把颜色放在物品前面。写完从头读一遍，检查句首大写和句末句号。',
    ],
    cafe: [
      '听顾客与店员点单，写下最后确认的杯数，再选出顾客要的配料或饮品。数量按题意写数字。',
      '“茶还是咖啡？”“请给我茶。”or 连接两个备选项，回答时只保留想要的饮品。',
      'A: One coffee?\nB: No, two coffees, please.',
      '店员复述的数量可能有误。No 后面顾客把一杯改成两杯，还要听清数量对应的是茶还是咖啡。',
    ],
    routine: [
      '说说你的日常安排。先说一个具体时间，再补一句接下来做的事。可以用你真实的作息。',
      '我七点起床，走路上学。at seven 是一个时间点，walk to school 说明出行方式。',
      'I usually have breakfast at eight.',
      'usually 放在普通动词前。回答 What time 时要有时刻，回答 What do you do 时要说动作。',
    ],
    hours: [
      '从营业时间表里找到题目指定的星期。开门看起点，关门看终点，问哪一天就填写完整英文星期名。',
      '从九点营业到五点。from 后是开始，to 后是结束。am 表示上午，pm 表示下午或晚上。',
      'Saturday 10 am to 4 pm. Closed on Sunday.',
      '周六下午四点关门，周日全天不营业。close 表示关门这个动作，closed 表示关闭状态。',
    ],
    meet: [
      '给朋友写一两句英语邀约。交代去哪里、星期几和几点，最后让对方能回答是否方便。',
      '周日能在公园见面吗？Can we meet 提出邀请，at the park 交代地点，on Sunday 交代日期。',
      'Can we meet at the library at nine?',
      '地点和具体钟点都可以用 at。写完检查题目要求的三个信息是否齐全，并在问句末尾加问号。',
    ],
    changes: [
      '听交通通知，区分原定时间和实际时间。选择正确的到达或出发时刻，再从录音中摘一个词补全地点。',
      '原来计划六点出发，现在车改为七点开。planned 提示过去的安排，now 引出当前信息。',
      'The train arrives at ten, not at nine.',
      '这里确认的时间在 not 前面。先辨别 leave 和 arrive，再找被否定的时间，不能机械地选最后一个数字。',
    ],
    weekend: [
      '像和朋友聊天一样讲一段过去的经历。交代何时、何地、做了什么，再说感受及理由。',
      '上周日我去了公园。那里很安静，所以我很喜欢。went、liked、was 都把事情放在过去。',
      'I saw a friend and we had tea.',
      'see 的过去式是 saw，have 的过去式是 had。把每个动作都放回同一条过去时间线上。',
    ],
    notices: [
      '读一则公共场所通知，找出规则适用于谁、何时例外、入场还需要带什么。填空按原文拼写一个词。',
      '六点后只有会员可以进入。only 限制的是人，after six 限制的是时间。',
      'Everyone can enter except on Monday.',
      'except 排除周一。碰到免费、开放、随身物品等多条要求，逐条核对各自适用的人群。',
    ],
    request: [
      '按题目指定的收信人写一段英文消息。先交代发生了什么，再礼貌地提出一项明确请求，最后致谢。',
      '我生病没去上课。能把笔记发给我吗？because 后给出原因，Could you 后跟动词原形。',
      'Could you tell me when I can come?',
      '提出询问时，主问句用 Could you，嵌入的时间信息用 when I can come 这样的陈述语序。',
    ],
    booking: [
      '听预约对话，按表格字段记下最终日期、费用或物品。每空只填一个英文单词或数字，题目已有单位时省略单位。',
      '“周二对吗？”“其实周四更好。”第一位在核实，第二位使用 Actually 作了修正。',
      'A: Is the fee still ten pounds?\nB: It is twelve now.',
      '先看表头问旧价还是现价。still 只是询问是否维持原价，now 引出确认后的金额。',
    ],
    interview: [
      '按口语第一部分的问答方式，用两三句英文直接回答个人问题。补一条原因或具体经历，不必背开场白。',
      '我偏爱早晨，因为街上很安静。昨天整个公园几乎只有我。第二句让听者看见“安静”是什么样。',
      'I go twice a week, usually on my way home.',
      'How often 问频率，先给 twice a week 这样的答案。遇到 Why 再展开动机。',
    ],
    evidence: [
      '逐条核对陈述与原文。事实一致选 TRUE，原文明说相反选 FALSE，无法确定选 NOT GIVEN。只能用文中证据。',
      '一些路线延误了。仅凭 some 无法确认是否所有路线都延误。把范围词圈出来再判断。',
      'Only two routes were delayed. Three routes ran on time.',
      '如果题目说所有路线都延误，第二句提供了直接反证。没有提到延误原因时，不能自行推测。',
    ],
    paragraph: [
      '写一个英文论证段，回答是否赞成题目中的建议。提出立场，说明它如何产生影响，用一个实例支撑观点。',
      '公共公园能缓解孤独，因为邻居们有了经常见面的地方。第二句补足了第一句的因果过程。',
      'For instance, neighbours who walk their dogs at the same time often get to know each other.',
      '例子要能看出谁在什么条件下发生了变化。这里只练一个段落，无需写完整议论文。',
    ],
    tour: [
      '听一段场地介绍。画出起点、沿途地标与集合点，按现在的用途和指定的天气回答。每空一个英文单词。',
      '大厅以前在左边，现在位于入口对面。used to 和 now 描述了两个时间点。',
      'Walk past the cafe. The stairs are on your right.',
      'past 表示经过，说明咖啡馆是路标。右边是从行进方向看到的位置，先固定自己面向哪边。',
    ],
    'long-turn': [
      '读话题卡，准备一分钟，记下四个关键词。用一到两分钟连贯说完题目列出的要点，最后解释个人意义。',
      '最难忘的是我发现自己能独立完成的那个瞬间。句子聚焦一个转折，让经历有重点。',
      'Initially I needed help. Eventually I could show someone else how to do it.',
      '前后两个场景能表现成长。还可以加上一次失败的细节，让听者明白变化如何发生。',
    ],
    headings: [
      '读带有段落编号的短文，为每段单独选一个最合适的英文标题。标题要覆盖整段的主要作用。',
      '一段提到票价降低的文字，重点可能是解释访客增长。先判断这段在解释哪件事。',
      'Tickets cost less, but distance still kept families away.',
      'but 后面指出仍有障碍。只写“票价下降”的标题无法概括该段的转折。',
    ],
    'task-one':
      track === 'Academic'
        ? [
            '约 20 分钟写至少 150 个英文单词。交代图表对象与单位，概括主要趋势，分组比较关键数据。无需解释成因。',
            '总体上公交出行增加，而汽车出行占比下降。while 把两个方向相反的主要趋势放进同一句。',
            'The share rose from 20% to 30%, a gain of ten percentage points.',
            '占比从 20% 到 30% 增加了 10 个百分点。把变化幅度与期末数值分清，检查每组数据的单位。',
          ]
        : [
            '约 20 分钟写一封至少 150 词的英文信。确定收信人，分别回应三个任务点，用合适的称呼和落款。',
            '我写信是想更改预约。I am writing to 后接写信目的，适合不太熟悉的收信人。',
            'Hi Alex, thanks for looking after the flat while I am away.',
            '写给朋友可以自然亲切。逐项检查收信人读完是否知道该做什么、何时做、怎样联系你。',
          ],
    discussion: [
      '听两位同学讨论研究安排。区分各自提议、反对的理由和最终分工。选择题只选一项，每空写一个词。',
      '“用问卷怎么样？”“我更愿意深入访谈。”would rather 表明偏好，此时尚未达成一致。',
      'A: Shall I draft the questions?\nB: Yes, and I will contact the students.',
      '分别以 A 和 B 为两列记笔记。先辨明 I 与 you 指谁，再把最后确认的任务填进对应一列。',
    ],
    abstract: [
      '针对一个社会问题作口头回答。先界定讨论对象，解释原因和后果，再举出一个能限定结论的反例。',
      '公共交通可靠的城市或许如此，农村的权衡却不同。这里把观点限定在特定条件下。',
      'A free course may still exclude people who cannot take time off.',
      '免费只能降低经济门槛。指出仍存在的时间成本，能具体解释同一政策为何对人群影响不同。',
    ],
    stance: [
      '只判断作者本人的观点。赞同选 YES，明确反对选 NO，作者没有表态选 NOT GIVEN。注意先分清是谁在说话。',
      '评论者说它昂贵，作者却认为这笔支出值得。第一句转述他人，第二句才表明作者立场。',
      'Supporters predict rapid growth. I remain unconvinced.',
      '作者对预测持怀疑态度，但这句话没有预测增长的具体速度。把态度和可量化的事实分开。',
    ],
    essay: [
      '约 40 分钟完成至少 250 词的英文议论文。按题干要求讨论双方或权衡利弊，明确自己的结论，用理由和实例支撑。',
      '远程工作降低了部分人的参与门槛，却可能减少新人的非正式学习机会。让步后提出需要权衡的代价。',
      'For a new recruit, overhearing an experienced colleague can be more useful than a weekly briefing.',
      '说明这个例子怎样影响你的权衡。题目若问 outweigh，结尾要明确哪一方更重要，以及判断依据。',
    ],
    lecture: [
      '听学术独白，按研究方法、观察结果和适用限制做笔记。每空摘录一个英文单词，检查单复数。',
      '相关性依然存在，研究却不能证明因果。but 后面限定了前面发现能支持的结论。',
      'The effect was observed only in participants with prior training.',
      'only 及其后的限定会改变结论适用的人群。把“测到了什么”和“能推广到哪里”分开记录。',
    ],
    synthesis: [
      '对照两份材料，先做事实判断，再选择能同时解释两份结果的说法。比较统计对象、分母和观察时间。',
      '一份报告衡量出勤，另一份衡量成绩。两个指标可以同时变化，方向也未必相同。',
      'Visits doubled, yet the number of individual visitors barely changed.',
      '同一个人可以多次来访。先试着构造一个同时满足两句话的情境，再判断是否真的矛盾。',
    ],
    nuance: [
      '向持不同意见的人作英文口头回应。准确复述对方最强的理由，指出一个保留意见，再给出能改变判断的条件。',
      '我理解你关于成本的看法。我的顾虑在于由谁承担。先确认共识，再把分歧收窄到具体问题。',
      'I would reconsider if the savings reached the families most affected.',
      '把改变立场的条件说成可以核实的事实。单说 I disagree 无法告诉对方分歧在哪里。',
    ],
    register: [
      '根据同一组材料写两段英文短文，分别给专业读者和公众阅读。两版都要保留事实、数字和证据的局限。',
      '试点提示可能有效，仍需更大的研究确定效果有多大。suggests 表示证据还不足以下定论。',
      'Early results look promising, but we do not yet know how much people will benefit.',
      '公众版可以换掉术语，但要保留“初步”和“不确定”的信息。对照原文检查有没有擅自补上因果关系。',
    ],
  };
}

function lesson(
  id: string,
  skill: Skill,
  title: string,
  words: string,
  task: string,
  method: string,
  demo: string,
  meaning: string,
  contrast: string,
  note: string,
  packs: Pack[],
  exam?: string,
  minWords?: number,
): Omit<Study, 'level'> {
  return {
    id,
    skill,
    title,
    words: words.split(' / '),
    task,
    method,
    demo,
    meaning,
    contrast,
    note,
    packs,
    exam,
    minWords,
  };
}

type Module = [title: string, ...lessons: Omit<Study, 'level'>[]];

const firstModules: Module[] = [
  [
    '家人和朋友',
    lesson(
      'family-listen',
      'listening',
      '听出名字与家人关系',
      'mother 妈妈 / father 爸爸 / sister 姐妹 / brother 兄弟',
      '听两个人的介绍。根据名字选出家人关系，再写另一个人的英文名。',
      '听到 my 先找关系词，再听紧跟在 is 后面的人名。用两列把人名和关系一一对应。',
      'My mother is May. My father is Ben.',
      '我的妈妈叫 May，爸爸叫 Ben。my 表示“我的”，放在家人称呼前。',
      'This is Ben. He is my brother.',
      '同一个名字可以出现在不同的家庭里。听清这次介绍里说的是谁。',
      [
        read(
          'A: Look at this family photo, Sam. Is May your mother?\nB: No, my mother is Eve. My sister is May, and the boy next to her is my brother Leo.',
          ['May 是说话人的谁？', 'sister', '说话人否定了 mother，明确指出 My sister is May。', 'mother', 'brother', 'cousin'],
          ['站在 May 旁边的男孩叫什么名字？只写英文名。', 'Leo', 'my brother Leo 给出了兄弟的名字。'],
          ['说话人的妈妈叫什么名字？', 'Eve', 'B 先更正说 No, my mother is Eve。', 'May', 'Ann', 'Mia'],
        ),
        read(
          'A: Hi! Are Dan and Ann your friends?\nB: No, they are my parents. My mother is Ann, my father is Dan, and little Tim is my brother.',
          ['Ann 是说话人的谁？', 'mother', 'My mother is Ann 对应妈妈，排除了开场误问的 friend。', 'sister', 'father', 'friend'],
          ['爸爸叫什么名字？只写英文名。', 'Dan', 'My father is Dan 对应爸爸的名字。'],
          ['对话里的 Tim 和说话人是什么关系？', 'brother', '末句 little Tim is my brother 明确关系。', 'father', 'cousin', 'teacher'],
        ),
      ],
    ),
    lesson(
      'family-say',
      'speaking',
      '介绍身边的人',
      'he 他 / she 她 / friend 朋友 / my 我的',
      '假设朋友第一次见到你的家人。用两句英语介绍一个人，第一句说名字，第二句说关系。',
      '用 This is 加名字，再用 He 或 She 代替名字。两句都用 is。',
      'This is Jo. She is my friend.',
      '这是 Jo。她是我的朋友。She 指的是刚出现的 Jo。',
      'This is Dan. He is my brother.',
      '说自己的时候用 I am，换到 he 或 she 时用 is。my 后可直接接关系词。',
      [
        write(
          '介绍朋友 May。用 She 接着说她是你的朋友。',
          'This is May. She is my friend.',
          '先说名字，下一句用 she is 再说明关系。',
        ),
        write(
          '介绍兄弟 Ben。用 He 接着说他和你的关系。',
          'This is Ben. He is my brother.',
          '注意 He 后接 is，my 后接 brother。',
        ),
      ],
    ),
    lesson(
      'family-read',
      'reading',
      '读懂照片旁的介绍',
      'photo 照片 / her 她的 / his 他的 / cat 猫',
      '读照片说明，找到是谁的宠物和宠物的名字。填空只写英文名。',
      '先找人物，再把 his 或 her 和前面的人物对应起来。注意谁是主人，谁是宠物。',
      'This is Ann. Her cat is Jo.',
      '这是 Ann。她的猫叫 Jo。Her cat 整体是第二句的主语。',
      'This is Sam. His cat is Tom.',
      'his 指他的，her 指她的。不要把主人的名字当成猫的名字。',
      [
        read(
          'Photo Card\nLook at our garden photo. This is Ben, and his black cat is Max. Next to the chair is May with her small dog, Pip.',
          ['谁是黑猫 Max 的主人？', 'Ben', 'His black cat is Max 中的 his 回指前文的主人 Ben（Max 和 Pip 是宠物名，May 养的是狗）。', 'Max', 'May', 'Pip'],
          ['黑猫的名字是 ___。', 'Max', 'his black cat is Max 给出了猫的名字。'],
          ['May 的宠物是什么？', '一只小狗', 'with her small dog, Pip 说明 May 带着小狗。', '一只黑猫', '两只兔子', '一条金鱼'],
        ),
        read(
          'Photo Card\nHere is a classroom pet photo. This is May, and her white cat is Sam. Behind the desk is Ben with his brown rabbit, Jo.',
          ['白猫 Sam 的主人是谁？', 'May', 'Her white cat is Sam 中的 her 指代 May。', 'Sam', 'Ben', 'Jo'],
          ['白猫的名字是 ___。', 'Sam', 'her white cat is Sam 给出猫名。'],
          ['Ben 带着什么宠物？', '一只棕色的兔子', 'with his brown rabbit, Jo 对应棕色兔子。', '一只白色的猫', '一只黑色的小狗', '两只小鸟'],
        ),
      ],
    ),
    lesson(
      'family-write',
      'writing',
      '把人称和 be 动词配好',
      'I am 我是 / he is 他是 / she is 她是 / this is 这是',
      '给两张人物卡补齐句子。每空只写 am 或 is。',
      '先看空格前的词。I 和 am 配对，He、She、This 和 is 配对。最后把整句读一遍。',
      'I am Ben. She is May.',
      '我是 Ben，她是 May。换了主语，连接名字的词也随之改变。',
      'He is my friend.',
      '主语是 He，即使后面出现 my 也要用 is。看空格左边就能判断。',
      [
        read(
          '',
          ['I ___ Jo.', 'am', 'I 后面用 am。'],
          ['He ___ my friend.', 'is', 'He 后面用 is。'],
          ['This ___ Sam.', 'is', 'This 和 is 配对。'],
        ),
        read(
          '',
          ['She ___ my sister.', 'is', 'She 是第三人称单数。'],
          ['I ___ May.', 'am', '说我是谁用 I am。'],
          ['He ___ Ben.', 'is', 'He 后面用 is。'],
        ),
      ],
    ),
  ],
  [
    '教室里的物品',
    lesson(
      'desk-listen',
      'listening',
      '听清数量和物品',
      'book 书 / desk 课桌 / four 四 / five 五',
      '听老师说桌上有什么。选出其中一种物品的数量，另一种用阿拉伯数字作答。',
      '先听数字，再听紧跟着的名词。每听完一组，只记“数字和物品”。',
      'Two books and four pens.',
      '两本书和四支笔。and 连接两组物品，two 只管 books。',
      'One pen and five books.',
      'one 后接 pen，超过一个时常会听到结尾的 s。别把两组数量加在一起。',
      [
        read(
          'A: Let us check the study table before class. Are there five pens?\nB: Let me count: I see three pens and two books on my desk, plus one ruler in the box.',
          ['桌上的笔有几支？', '3', '注意排除开场误问的 five pens 与书本数量 two；three pens 才是笔的数量。', '2', '5', '6'],
          ['桌上的书有几本？写阿拉伯数字。', '2', 'two books 是两本书。'],
          ['盒子里放着什么物品？', '一把尺子（ruler）', 'plus one ruler in the box 给出盒内物品。', '三支钢笔', '五本课本', '两块橡皮'],
        ),
        read(
          'A: Can you count the things on the teacher’s desk?\nB: Sure. Not one book—there are five books and four pens here, and two bags under the chair.',
          ['桌上的书有几本？', '5', 'five books 是五本书，排除 four（笔）与 two（包）。', '4', '1', '2'],
          ['桌上的笔有几支？写阿拉伯数字。', '4', 'four pens 表示四支笔。'],
          ['椅子下面有什么？', '两个包（two bags）', 'two bags under the chair 明确位置与数量。', '五本书', '四支笔', '一个空盒子'],
        ),
      ],
    ),
    lesson(
      'desk-say',
      'speaking',
      '借一件物品并道谢',
      'can 可以 / have 拿到 / please 请 / thank you 谢谢',
      '你想向同桌借文具。先开口请求，拿到后说一句感谢。',
      'Can I have 后面接想要的东西，再加 please。把请求和道谢分成两次说。',
      'Can I have a pen, please? Thank you.',
      '能给我一支笔吗？谢谢。Can I 把陈述变成请求。',
      'Can I have two books, please?',
      '借一件用 a，借两件用 two 和名词复数。结尾用 please 会更礼貌。',
      [
        write(
          '想借一本书，得到后道谢。',
          'Can I have a book, please? Thank you.',
          '一本书是 a book，别漏了 a。',
        ),
        write(
          '向同桌要两支笔，得到后道谢。',
          'Can I have two pens, please? Thank you.',
          'two 后用 pens，记得回应感谢。',
        ),
      ],
    ),
    lesson(
      'desk-read',
      'reading',
      '用位置词找到物品',
      'in 在里面 / on 在上面 / under 在下面 / box 盒子',
      '读两句物品位置说明。先选对位置，再从另一句里抄一个英文位置词。',
      '先找要定位的东西，再看 is 后面的介词和参照物。可以在纸上画出这三个位置。',
      'The pen is in the box.',
      '笔在盒子里。The pen 是要找的东西，the box 是参照物。',
      'The box is under the desk.',
      '盒子在桌下。参照物变成了桌子，under 表示在下方。',
      [
        read(
          'Room Tidy Note\nYour English book is on the desk near the lamp. The blue pen is in the bag, and the empty box is under the chair.',
          ['英语书放在哪里？', 'on the desk', '首句 on the desk 表示在书桌上面（排除笔所在的 in the bag 和盒子所在的 under the chair）。', 'in the bag', 'under the chair', 'in the box'],
          ['The blue pen is ___ the bag. (Write ONE WORD)', 'in', '第二句明确笔在包里面（in the bag）。'],
          ['椅子下面放着什么？', '空盒子（empty box）', 'the empty box is under the chair 说明椅下物品。', '蓝色钢笔', '英语课本', '台灯'],
        ),
        read(
          'Study Corner Note\nThe school bag is under the desk so nobody trips over it. Your notebook is on the box, and two pencils are inside the drawer.',
          [
            '书包放在什么位置？',
            'under the desk',
            '首句 under the desk 是书桌下方，避免绊倒同学。',
            'on the box',
            'in the box',
            'on the desk',
          ],
          ['Your notebook is ___ the box. (Write ONE WORD)', 'on', '笔记本在盒子上面（on the box）。'],
          ['为什么把书包放在桌子下面？', '避免有人被绊倒', 'so nobody trips over it 说明原因。', '因为盒子已经装满了', '因为椅子正在维修', '为了离窗户更近'],
        ),
      ],
    ),
    lesson(
      'desk-write',
      'writing',
      '写一张物品清单',
      'one 一个 / two 两个 / pens 笔的复数 / books 书的复数',
      '把清单中的中文数量短语写成英文。每空写完整的物品名，不用重复数字。',
      '看 one、two 或 three，再决定是否给规则名词加 s。先用 pen 和 book 练习。',
      'One book. Two books.',
      '一本书，两本书。数量变了，第二个 book 末尾要加 s。',
      'One pen. Three pens.',
      '普通名词的复数 s 写在名词末尾。多件物品前不用 a。',
      [
        read(
          '',
          ['一本书。One ___.', 'book', 'one 后用单数。'],
          ['两支笔。Two ___.', 'pens', '两支要加 s。'],
          ['三本书。Three ___.', 'books', 'three 提示复数。'],
        ),
        read(
          '',
          ['一支笔。One ___.', 'pen', '一支用单数。'],
          ['两本书。Two ___.', 'books', 'book 后加 s。'],
          ['四支笔。Four ___.', 'pens', 'four 表示四支。'],
        ),
      ],
    ),
  ],
];
const opening: Record<Level, string> = {
  'Pre-A1': '第一次见面',
  A1: '日常作息和邀约',
  A2: '处理计划变化',
  B1: '信息定位与观点表达',
  B2: '导览、话题卡与写作任务',
  C1: '研究讨论与完整论证',
  C2: '综合证据与语域转换',
};

export function buildSyllabus(track: Track, existing: LessonContent[]): Lesson[] {
  const result: Lesson[] = [];
  const guides = foundationGuides(track);
  for (const level of Object.keys(opening) as Level[]) {
    let number = 0;
    let moduleNumber = 0;
    function add(module: string, lessons: Omit<Study, 'level'>[]) {
      moduleNumber++;
      for (const lesson of lessons)
        result.push({ ...lesson, level, module, moduleNumber, number: ++number });
    }
    add(
      opening[level],
      existing.filter((l) => l.level === level).map((l) => ({ ...l, ...guide(guides[l.id]) })),
    );
    if (level === 'Pre-A1') for (const [name, ...parts] of firstModules) add(name, parts);
    for (const theme of themes[level]) add(theme[1], themeLessons(level, theme, track));
  }
  return result;
}
