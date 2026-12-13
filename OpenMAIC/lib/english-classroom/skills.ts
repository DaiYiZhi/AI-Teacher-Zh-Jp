import type { Line } from './themes';
type Focus = { method: string; tip: string; examples: Line[] };
// Four pairs per skill: first words, everyday English, intermediate, advanced.
export const skillPractice: Record<string, Focus> = {
  detail: {
    method: '听到关键词时，先判断接下来需要人名、数字还是时间。把听到的答案和它前后的词一起记。',
    tip: '别把对方提出的问题当成确认过的答案。',
    examples: [
      ['My number is two.', 'number', '号码', '我的号码是二。'],
      ['Listen to my name.', 'Listen', '听', '请听我的名字。'],
      ['The shop opens at noon.', 'at noon', '中午', '商店中午开门。'],
      ['The time is different today.', 'different', '不同', '今天时间不同。'],
      ['The original booking was cancelled.', 'cancelled', '取消了', '最初的预约取消了。'],
      ['The date has been confirmed.', 'confirmed', '确认', '日期已确认。'],
      [
        'The figure is subject to revision.',
        'subject to revision',
        '可能会被修订',
        '这一数字可能会被修订。',
      ],
      ['The change took effect immediately.', 'immediately', '立即', '这项变化立即生效。'],
    ],
  },
  reply: {
    method: '把问题里的问词换成对应的信息，再补一句具体细节。用自己的信息说第二遍，比较两次开头。',
    tip: '如果对方问频率，先给出次数，理由放后面。',
    examples: [
      ["Hello there, I'm Sam.", 'Hello there', '你好呀', '你好呀，我是 Sam。'],
      ["What's your name?", "What's your name", '你叫什么名字', '你叫什么名字？'],
      ['I really like music.', 'really like', '很喜欢', '我很喜欢音乐。'],
      ['I play after school.', 'after school', '放学后', '我放学后弹奏。'],
      [
        'Personally, I prefer the first option.',
        'Personally',
        '就我个人而言',
        '就我个人而言，我更喜欢第一个选项。',
      ],
      ['For one thing, it saves time.', 'For one thing', '一个原因是', '一个原因是，它节约时间。'],
      [
        'My initial reaction was positive.',
        'My initial reaction',
        '我的第一反应',
        '我的第一反应是肯定的。',
      ],
      [
        'I have mixed feelings about the result.',
        'mixed feelings',
        '心情复杂',
        '我对这个结果心情复杂。',
      ],
    ],
  },
  locate: {
    method:
      '先圈出题干中不易变的线索，再在文字里找对应句。找到同一个词后，向左右各多读几词，确认说的是同一件事。',
    tip: '人名相同也可能是不同的事件，核对动作和时间。',
    examples: [
      ['Look at the bag.', 'Look at', '看一看', '看一看这个包。'],
      ['I can find my book.', 'find', '找到', '我能找到我的书。'],
      ['Read the first line.', 'first line', '第一行', '读第一行。'],
      ['The answer is below the picture.', 'below', '下方', '答案在图片下方。'],
      [
        'The detail appears in the final paragraph.',
        'final paragraph',
        '最后一段',
        '这一细节出现在最后一段。',
      ],
      ['The author refers to a recent survey.', 'refers to', '提到', '作者提到了一项近期调查。'],
      ['The first section outlines the proposal.', 'outlines', '概述', '第一部分概述了提案。'],
      [
        'The evidence is scattered across several reports.',
        'scattered',
        '分散',
        '证据分散在多份报告中。',
      ],
    ],
  },
  restore: {
    method:
      '先把空格换成一个中文意思，判断缺的是人、动作还是修饰语。填完从句首重读，检查主语和词尾能否配合。',
    tip: '只背词义容易漏掉时态和单复数，检查空格前后。',
    examples: [
      ['It is my pen.', 'is', '是', '它是我的笔。'],
      ['These are my pens.', 'These are', '这些是', '这些是我的笔。'],
      ['She works here.', 'works', '工作', '她在这里工作。'],
      ['They work here.', 'work', '上班', '他们在这里上班。'],
      ['The number has risen since May.', 'has risen', '已经上升', '人数自五月以来已经上升。'],
      ['Both groups have grown.', 'have grown', '有所增长', '两组都有所增长。'],
      ['The evidence appears to support the claim.', 'appears to', '似乎', '证据似乎支持该主张。'],
      [
        'The figures are consistent with our estimates.',
        'consistent with',
        '与……一致',
        '这些数字与我们的估计一致。',
      ],
    ],
  },
  speakers: {
    method:
      '把纸分成两栏，按轮次记谁说了什么。听到 I、you 时先确定当前说话人，再把动作归到相应一栏。',
    tip: '最后说话的人不一定是执行者，尤其注意对方复述的安排。',
    examples: [
      ['My turn now.', 'My turn', '轮到我', '现在轮到我。'],
      ["It's your turn.", 'your turn', '轮到你', '该轮到你了。'],
      ['Shall we go now?', 'Shall we', '我们要不要', '我们要不要现在走？'],
      ['Sounds good to me.', 'Sounds good', '听起来不错', '我觉得听起来不错。'],
      ["I'd rather meet on Friday.", "I'd rather", '我宁愿', '我宁愿周五见面。'],
      ["That's fine with me.", "That's fine", '这样可以', '我觉得这样可以。'],
      [
        'The first speaker raises a concern.',
        'raises a concern',
        '提出一个担忧',
        '第一位说话人提出一个担忧。',
      ],
      [
        'Her colleague proposes an alternative.',
        'proposes an alternative',
        '提出另一个方案',
        '同事提出另一个方案。',
      ],
    ],
  },
  clarify: {
    method: '先复述自己听懂的部分，再只问一个不确定的细节。这样对方可以针对那个词或数字纠正你。',
    tip: '重复提问时把不确定的部分放在句尾，留出回应的空间。',
    examples: [
      ['Sorry, Ben?', 'Sorry', '不好意思', '不好意思，Ben？'],
      ['Again, please.', 'Again', '再说一遍', '请再说一遍。'],
      ['Do you mean this one?', 'Do you mean', '你是说', '你是说这个吗？'],
      ['Please speak slowly.', 'slowly', '慢一点', '请说得慢一点。'],
      [
        'Just to check, is it free?',
        'Just to check',
        '我想确认一下',
        '我想确认一下，这是免费的吗？',
      ],
      ['Could you repeat that?', 'repeat that', '重复一下刚才的话', '能否重复一下刚才的话？'],
      [
        'Could you elaborate on the final point?',
        'elaborate on',
        '详细说明',
        '能否详细说明最后一点？',
      ],
      [
        'If I understand correctly, there are two conditions.',
        'If I understand correctly',
        '如果我理解无误',
        '如果我理解无误，这里有两个条件。',
      ],
    ],
  },
  context: {
    method:
      '把目标词盖住，先读前后句，猜大致含义。把候选意思放回原句，检查它能不能和旁边的动作或对象搭配。',
    tip: '要选当前语境里的含义，同一个词在另一句里可能不同。',
    examples: [
      ['The box is light.', 'light', '轻', '这个盒子很轻。'],
      ['Turn on the lamp.', 'lamp', '灯', '打开灯。'],
      ['Please book a room.', 'book', '预订', '请预订房间。'],
      ['I read a story in class.', 'story', '故事', '我在课上读了一个故事。'],
      ['The project needs financial support.', 'support', '支持', '这个项目需要资金支持。'],
      ['The figures back up her argument.', 'back up', '印证', '这些数字印证她的论点。'],
      ['The term has a narrower sense here.', 'sense', '含义', '这个词在此处的含义更窄。'],
      ['The context rules out a literal reading.', 'rules out', '排除了', '上下文排除了字面解读。'],
    ],
  },
  message: {
    method:
      '先决定收信人最需要知道的事，把它放在第一句。第二句补事实，最后写希望读者做什么。概括材料时把行动请求换成两点的联系。',
    tip: '表达可以变短，日期、单位和必要条件不能丢。',
    examples: [
      ['Hi, Jo.', 'Hi', '嗨', '嗨，Jo。'],
      ['See you soon.', 'See you soon', '回头见', '回头见。'],
      ['Can we meet today?', 'Can we', '我们可以', '我们可以今天见面吗？'],
      ['Please let me know.', 'let me know', '告诉我', '请告诉我。'],
      ["I'm writing about the meeting.", 'about', '关于', '我写信是关于这次会议。'],
      ['In brief, the plan has changed.', 'In brief', '简而言之', '简而言之，计划变了。'],
      ['In summary, the results are mixed.', 'In summary', '总的来说', '总的来说，结果喜忧参半。'],
      ['The data indicate a gradual decline.', 'indicate', '显示', '数据显示逐步下降的趋势。'],
    ],
  },
  notes: {
    method:
      '先预测每个空要填什么词性。按原顺序记关键词，漏了一空先继续，第二遍利用前后的搭配补齐。',
    tip: '把单位和词数要求放在笔记旁，提交前再核对词尾。',
    examples: [
      ['First, a book.', 'First', '首先', '首先是一本书。'],
      ['Next, a pen.', 'Next', '接下来', '接下来是一支笔。'],
      ['Write it down.', 'down', '下来', '把它记下来。'],
      ['Check the last word.', 'last word', '最后一个词', '检查最后一个词。'],
      ['The main point is clear.', 'main point', '要点', '要点很清楚。'],
      ['The speaker gives an example.', 'an example', '一个例子', '说话人给了一个例子。'],
      [
        'There is a distinction between the two measures.',
        'distinction',
        '区别',
        '两种测量之间存在区别。',
      ],
      [
        'A final qualification limits the conclusion.',
        'qualification',
        '限定条件',
        '最后的限定条件缩小了结论范围。',
      ],
    ],
  },
  present: {
    method:
      '把准备内容压成三个关键词。按背景、变化、结果各说一句。第二次只看关键词，试着换掉一个动词或连接方式。',
    tip: '停顿时接着讲下一个要点，不必从头重背。',
    examples: [
      ['Today I am at school.', 'Today', '今天', '今天我在学校。'],
      ['I am happy.', 'happy', '开心', '我很开心。'],
      ['At first I was nervous.', 'At first', '起初', '起初我很紧张。'],
      ['Then I felt better.', 'Then', '然后', '然后我感觉好些了。'],
      [
        'What I remember most is the silence.',
        'What I remember most',
        '我记得最清楚的',
        '我记得最清楚的是那份安静。',
      ],
      ['Looking back, I understand why.', 'Looking back', '回头看', '回头看，我明白了原因。'],
      [
        'To put it differently, the comparison is incomplete.',
        'To put it differently',
        '换个说法',
        '换个说法，这项比较并不完整。',
      ],
      ['That said, the evidence is useful.', 'That said', '话虽如此', '话虽如此，证据仍有用。'],
    ],
  },
  scope: {
    method: '读题时先看数量和否定。找到同方向的证据、找到相反证据、两边都找不到，分别是三种判断。',
    tip: '没提到费用，不代表免费。先试着找一条能直接推翻陈述的原句。',
    examples: [
      ['I have one bag.', 'one', '一个', '我有一个包。'],
      ['I have no books.', 'books', '书本', '我没有书本。'],
      ['Some shops are open.', 'Some', '一些', '一些商店在营业。'],
      ['Not all shops are open.', 'Not all', '并非所有', '并非所有商店都在营业。'],
      ['At least ten people attended.', 'At least', '至少', '至少十人出席了。'],
      ['No more than ten places remain.', 'No more than', '不超过', '剩余名额不超过十个。'],
      [
        'The passage explicitly states the limit.',
        'explicitly states',
        '明确写出了',
        '文章明确写出了限制。',
      ],
      ['The remaining details are unspecified.', 'unspecified', '未作说明', '其他细节未作说明。'],
    ],
  },
  transfer: {
    method:
      '先把任务要求拆成两个可以落实的动作。写第一版时先完成内容，第二遍检查每句话是不是为自己的主要意思服务。',
    tip: '写完别只改拼写，再看一次是否回答了原来的问题。',
    examples: [
      ['This is for you.', 'for you', '给你的', '这是给你的。'],
      ['Thanks for the book.', 'Thanks', '谢谢', '谢谢你给我书。'],
      ['I stayed home because it rained.', 'because', '因为', '我待在家里，因为下雨了。'],
      ['It rained, so I stayed home.', 'so', '所以', '下雨了，所以我待在家里。'],
      ['One reason is the cost.', 'One reason', '一个原因', '一个原因是成本。'],
      ['As a result, fewer people came.', 'As a result', '结果', '结果，来的人更少了。'],
      [
        'A plausible counterargument deserves attention.',
        'counterargument',
        '反方论据',
        '值得关注一个合理的反方论据。',
      ],
      [
        'On balance, the benefits outweigh the risks.',
        'On balance',
        '权衡之下',
        '权衡之下，收益大于风险。',
      ],
    ],
  },
};
