// Each bracket contains the contextual answer followed by a plausible error.
export const contrasts: Record<string, [sentence: string, reason: string, situation: string]> = {
  'first-hello': [
    'My name [is/am] Lily.',
    '说 My name 时，句子的主语是 name。说 I 时才用 am。',
    '你和新同学第一次在早上见面，问候后问对方姓名。',
  ],
  'first-numbers': [
    "I'm Ben. Room two. Which number goes on the door? [2/3]",
    '听到 room 再记数字。two 的开头是短促的 t，three 开头是 th。',
    '你在前台确认房间号，先说名字，再重复数字。',
  ],
  'first-objects': [
    'I have a [blue pen/pen blue].',
    '颜色作修饰语放到名词前。要把颜色放在后面，得用 The pen is blue 这样的句子。',
    '你捡到一支笔，用颜色和物品名描述它。',
  ],
  'first-sentence': [
    'This is [a/an] red apple.',
    'a 和 an 看紧接着的读音。red 以辅音开头，即使后面是 apple 也用 a。',
    '给同桌介绍两个不同颜色的物品。',
  ],
  'family-listen': [
    'My sister is Pat. Pat is my [sister/mother].',
    '听到关系词后留意紧跟着的名字。不要根据名字猜性别或关系。',
    '给朋友介绍家人，先说关系再说姓名。',
  ],
  'family-say': [
    'This is Emma. [She/Her] is my friend.',
    'is 前面要用能作主语的 She，Her 后接名词才表示“她的”。',
    '先介绍自己，再介绍旁边的朋友。',
  ],
  'family-read': [
    'This is Leo. [His/He] cat is small.',
    'cat 前面需要表示所属的词。He 指他本人，His 表示他的。',
    '读照片说明后告诉朋友宠物是谁的。',
  ],
  'family-write': [
    'My brother and I [are/am] here.',
    '主语包含两个人，可以换成 We，因此用 are。',
    '写两句照片说明，第一句写自己，第二句介绍两个人。',
  ],
  'desk-listen': [
    'I have two pens and three books. How many pens? [2/3]',
    '每个数字只对应紧跟它的物品。先说出目标物品，再找配对的数量。',
    '向同桌报告两种文具各有几个。',
  ],
  'desk-say': [
    'Can I [borrow/borrowing] a pencil?',
    'can 已经表示请求，后面的动词用原形。借用后记得道谢。',
    '向同学借两件文具，对方递给你后回应。',
  ],
  'desk-read': [
    'The bag is below the desk. It is [under/on] the desk.',
    'below 表示位置更低。物品在桌子下方用 under，接触桌面用 on。',
    '同学找不到书包，请用一个参照物说出位置。',
  ],
  'desk-write': [
    'I need two [pencils/pencil].',
    'two 提示不止一件。像 pencil 这样的普通名词在尾部加 s。',
    '替同学写一份包括单件和多件物品的清单。',
  ],
  cafe: [
    'Two [cups/cup] of tea, please.',
    'tea 表示饮料时按杯计数，复数加在 cup 上。口头点单也常听见 two teas。',
    '你在咖啡店替两个人点单，其中一杯不要糖。',
  ],
  routine: [
    'I usually [walk/walks] to work.',
    'I 后用动词原形，换成 she 才用 walks。usually 放在普通动词前。',
    '向室友介绍工作日早晨的两个习惯。',
  ],
  hours: [
    'The shop is open from nine [to/at] five.',
    'from 和 to 表示一段时间的两端。单说几点开门用 at。',
    '告诉游客营业时段和停止入场的时间。',
  ],
  meet: [
    "Let's meet [on/at] Friday at six.",
    '星期前用 on，具体时刻前用 at。两个时间短语可以出现在同一句。',
    '邀请对方见面，得知对方没空后改约。',
  ],
  changes: [
    'We leave at ten [instead of/because] nine.',
    'instead of 后接被替换掉的安排。because 后一般跟解释原因的句子。',
    '给同行人留话，说明出发时间有变但到达地点不变。',
  ],
  weekend: [
    'Where did you [go/went] last Sunday?',
    'did 已承担过去时，后面的动词还原成 go。回答时没有 did，才用 went。',
    '回忆上个周末发生的意外，并解释你的感受。',
  ],
  notices: [
    'Everyone [except/only] children must pay.',
    'except 后的人群被排除。只有儿童付费则要说 Only children must pay。',
    '向第一次来的访客解释付费规则和例外。',
  ],
  request: [
    'Could you tell me when [I can/can I] collect it?',
    'tell me 后面的嵌入问句要保留主语在前的顺序，不能再把主语放到情态动词后面。',
    '写一条礼貌的寻物消息，交代物品特征和领取时间。',
  ],
  booking: [
    'Tuesday is full. Friday is confirmed. Day: [Friday/Tuesday]',
    'full 排除旧日期。confirmed 是已经确认，遇到两个日期时要找最终接受的那个。',
    '电话改约时确认日期、费用和要携带的东西。',
  ],
  interview: [
    'How often do you travel? [Twice a month./For two hours.]',
    'how often 要频率，how long 才问持续时间。给出频率后用一个实例补充。',
    '接受一次访谈，谈谈最近改变的习惯。',
  ],
  evidence: [
    'Ten people took part. Their ages were not recorded. All were adults. [NOT GIVEN/FALSE]',
    '没有年龄记录不能证明其中有人未成年。要选 FALSE 必须有反证。',
    '向同学说明一条数据能证明什么，还有什么没有说明。',
  ],
  paragraph: [
    'The bus is cheap. [Therefore/For instance], more people can afford it.',
    '后句是前句产生的结果。举例则需要指出一个具体的人或场景。',
    '解释延长图书馆开放时间对某类人有什么用。',
  ],
  tour: [
    'The old shop is now a cafe. Current use: [cafe/shop]',
    'old 修饰过去的名称，now 引出新用途。标注地图时先确定题目问哪个时期。',
    '给第一次来的游客说明起点、转弯处和终点。',
  ],
  'long-turn': [
    'I [used to/use to] be afraid of speaking in public.',
    '陈述过去常有、现在改变的状态用 used to。接着举一个具体转折让听者听出变化。',
    '讲一件起初不敢做、后来独立完成的事。',
  ],
  headings: [
    'A long queue kept people away despite lower prices. Main obstacle: [waiting time/high prices]',
    'despite 后是已经改善的方面。抓住 kept people away 所指的障碍。',
    '给一段介绍服务问题和改进的文字拟标题并说明理由。',
  ],
  'task-one': [
    'The rate rose from 20% to 30%, up [10 percentage points/10 percent].',
    '占比相减得到百分点，从 20% 到 30% 的相对增幅是 50%。',
    '向没有看到图表的人解释最大变化和一个对照项。',
  ],
  'gt-letter': [
    'I would appreciate [it/that] if you could reply today.',
    'appreciate it if 是礼貌表达，it 先占据宾语位置，再说明希望发生的事。',
    '向负责机构说明自己的处境并请求书面回复。',
  ],
  discussion: [
    'We considered interviews but settled on a survey. Final choice: [survey/interviews]',
    'consider 表示考虑过，settle on 表示最后选定。分清提议者和最终分工。',
    '向导师汇报两种研究方案及最后选择。',
  ],
  abstract: [
    'This may apply [to/for] urban areas.',
    'apply to 表示适用于，apply for 表示申请。说完适用范围还可以补充一个例外。',
    '讨论公共服务在城乡之间需要怎样调整。',
  ],
  stance: [
    'Some argue it works. I remain doubtful. The writer is [sceptical/certain].',
    'Some 引出的观点属于他人。判断作者态度要看第一人称后的评价。',
    '向同学分开转述支持者的意见和你自己的保留意见。',
  ],
  essay: [
    'Although the project is costly, [it may still be justified/but it may still be justified].',
    'although 已标出让步关系，英语主句无需再用 but 开头。论证还须补足值得花钱的理由。',
    '讨论一项公共支出为何值得或不值得优先安排。',
  ],
  lecture: [
    'The change was associated [with/by] an earlier start.',
    'be associated with 描述关联。仅凭这种表述，不能把时间提前说成确定原因。',
    '为讲座写一个包含发现和证据局限的英文摘要。',
  ],
  synthesis: [
    'Entries rose while the visitor count stayed flat. Repeat visits [could have risen/must have fallen].',
    '总人次可以随重复访问增长。先检查两个统计量的单位，再评估结论强度。',
    '用一个例子解释两组看似冲突的数据为何可以同时成立。',
  ],
  nuance: [
    'I would reconsider [if/unless] new evidence supported the claim.',
    '这里表达出现支持证据就重新考虑。unless 意为除非，会反转条件。',
    '在不否定对方合理顾虑的前提下表达异议和改判条件。',
  ],
  register: [
    'The findings [suggest/guarantee] a possible improvement.',
    'possible 表示不确定。面向公众改写时保留这种语气，不能把可能写成保证。',
    '向同事和公众分别解释同一条带有限定的发现。',
  ],
  pets: [
    'My brother [has/have] a dog.',
    'my 不决定动词形式，真正的主语是一个人，可以换成 he。',
    '介绍自己和一位家人各有什么宠物。',
  ],
  food: [
    "I don't [like/likes] eggs.",
    "don't 后的动词保持原形，喜欢和不喜欢都要交代具体食物。",
    '向同桌说出两种早餐喜好，其中一个用否定句。',
  ],
  clothes: [
    'These shoes [are/is] new.',
    'shoes 是复数，和 these、are 搭配。一只鞋才用 this shoe is。',
    '为朋友形容一件衣服和一双鞋。',
  ],
  feelings: [
    'I am tired. I [need/am] a chair.',
    'am 后可以接状态词，想表达需要某物用 need 加物品名。',
    '先表达现在的感受，再提出一个简单需要。',
  ],
  home: [
    'There [are/is] two lamps in the room.',
    '在标准书面表达中要看后面名词的数量。two 提示用 are。',
    '向新室友描述房间里两件物品的位置。',
  ],
  market: [
    'How much [are/is] these oranges?',
    'these oranges 是复数。如果改问一袋橙子，主语变成 a bag，就要用 is。',
    '买水果时询问两种价格并确认总价。',
  ],
  town: [
    'Turn left [at/on] the corner.',
    'at the corner 给出转弯点，on your left 才描述地标在左侧。',
    '给迷路的人指一条有两个地标的路线。',
  ],
  hobby: [
    'Sam plays [the piano/piano] after school.',
    '弹奏乐器通常加 the。球类运动直接说 play tennis。',
    '介绍两个爱好，比较乐器和球类的说法。',
  ],
  weather: [
    'It is raining, [so/because] I need an umbrella.',
    '前半句已经给原因，后面说结果用 so。交换顺序后可以用 because。',
    '说明今天的天气和自己选择的衣物。',
  ],
  train: [
    'I go to work [by bus/by a bus].',
    'by 后直接接车种。换成 take 时可以说 take a bus。',
    '告诉同学上学和回家分别怎样出行。',
  ],
  club: [
    'She can [sing/sings] well.',
    'can 后面直接用动词原形，即使主语是 she 也不用 sings。',
    '向社团介绍自己会做什么，询问能否参加。',
  ],
  plans: [
    'The party starts [at/in] six on Sunday.',
    '钟点用 at，星期用 on，上午或下午这个时段可用 in。',
    '通知朋友生日聚会的时间和需要带来的东西。',
  ],
  health: [
    'I felt ill [yesterday/tomorrow].',
    'felt 是 feel 的过去式。先找时间线索，分清昨天发生的事和现在的感受。',
    '打电话预约时说明哪里不舒服以及何时开始。',
  ],
  flat: [
    'This flat is [more comfortable/comfortabler] than ours.',
    '多音节形容词 comfortable 用 more 构成比较级。than 后接比较对象。',
    '为室友比较两处住所，并说明愿意接受什么取舍。',
  ],
  trip: [
    'We [are/is] going to visit the coast.',
    '主语 we 搭配 are。going to 后面的 visit 仍用动词原形。',
    '给旅伴说明出行计划，再分配订票和打包任务。',
  ],
  recipe: [
    'Add [a little/a few] salt.',
    'salt 通常不可数，用 a little。a few 适合 eggs 这样的可数名词复数。',
    '教朋友做一道简单的菜，按顺序说明步骤和用量。',
  ],
  lost: [
    'I was waiting when the phone [rang/ring].',
    'was waiting 描述当时的背景，电话响是一个已经发生的短动作。',
    '向失物招领处讲述丢失物品前后发生了什么。',
  ],
  return: [
    'I would like [to exchange/exchanging] this shirt.',
    'would like 后接动词时用 to 加原形。先说明哪里不对，再提出要求。',
    '和店员核对订单、收到的物品和希望的处理办法。',
  ],
  chores: [
    "Cooking is optional. You [don't have to/must not] cook.",
    "optional 表示可选，don't have to 表示不必。must not 表示禁止。",
    '给新室友说明一项必须做的事和一项可以不做的事。',
  ],
  experience: [
    'I [went/have gone] there last year.',
    'last year 是明确结束的过去时间。说到具体经历时换用一般过去时。',
    '先概括一项经历，再说第一次尝试时发生了什么。',
  ],
  party: [
    'If it [rains/will rain], we will go inside.',
    '谈未来可能性时，if 从句通常用一般现在时，主句用 will。',
    '为一次周末见面给出晴天和雨天两种安排。',
  ],
  study: [
    'You should [review/to review] your notes.',
    'should 后直接接动词原形。建议后面补上做法和理由会更有用。',
    '给总是忘词的同学一条具体建议并解释原因。',
  ],
  story: [
    'By the time I arrived, the train [had left/will leave].',
    '到达是过去的参照点，列车在那之前已经离开，所以用过去完成时。',
    '描述一次错过交通工具的经历和后来如何处理。',
  ],
  'course-choice': [
    'The course [which/who] fits my schedule costs less.',
    '先行词是 course。指物用 which 或 that，指人可用 who。',
    '替一位周末才有空的同事比较两种课程。',
  ],
  library: [
    'You can renew it unless someone has reserved it. A reservation [prevents/allows] renewal.',
    '把 unless 改成 if someone has not reserved it，就能看出例外条件。',
    '向读者解释什么时候可以续借和如何处理例外。',
  ],
  volunteer: [
    'I am interested in [helping/help] at the race.',
    '这里 in 是介词，后接动词的 ing 形式。说明目的可另用 to help。',
    '联系活动负责人，说出能承担的任务和需要的培训。',
  ],
  housing: [
    'Heating [is included/includes] in the monthly rent.',
    '供暖费是被包含的项目，费用作主语时用被动表达。',
    '签合同前向房东核实哪些费用需要另付。',
  ],
  'bus-service': [
    'The bus [used to stop/used to stopped] here.',
    'used to 本身标记过去的习惯，后面的动词用原形。',
    '为常乘旧线路的人介绍新路线的变化。',
  ],
  fitness: [
    'How often do you swim? [Once a week./For forty minutes.]',
    '频率和时长是两种信息。回答时先给出单位时间内的次数。',
    '采访一位停止锻炼的人并为他提出可行安排。',
  ],
  'food-waste': [
    'The school orders [less/fewer] rice.',
    'rice 按整体的量计，用 less。若比较托盘数量，改用 fewer trays。',
    '给食堂说明一项能减少剩饭的改动和检验办法。',
  ],
  'work-life': [
    'I [worked/have worked] in that shop last summer.',
    'last summer 标出完整的过去时间，讲具体事例时切换到过去式。',
    '通过一次处理投诉的经历说明自己学到的技能。',
  ],
  'city-bike': [
    'The timer runs [until/since] the bicycle is returned.',
    'until 标出持续动作的终点，since 则引出起点。',
    '向游客解释租车前、骑行中和结束后的步骤。',
  ],
  rainforest: [
    'They planted trees [so that/so] animals could cross safely.',
    'so that 后接希望实现的目的。是否实现还要看之后收集的证据。',
    '区分建造动物通道的初衷与监测结果。',
  ],
  museum: [
    'The print was too small [to read/reading].',
    'too 加形容词再接 to 和动词，表达程度已成为障碍。',
    '向馆方说明一个阅读障碍并提出改进办法。',
  ],
  'remote-class': [
    'Although the course is online, [we meet weekly/but we meet weekly].',
    'although 已引出让步，后半句用完整主句即可。',
    '解释一类学习者在线学习时需要什么支持。',
  ],
  'local-news': [
    'Residents [assumed/confirmed] the site would close, but had no evidence.',
    '缺少证据时只能说推测。confirmed 意味着已经核实。',
    '播报一条更正消息，区分最初传言和后来证实的内容。',
  ],
  festival: [
    'They should have [opened/open] another gate.',
    'should have 后接过去分词，表示回头看当时更好的选择。',
    '为下一届节庆复盘一个排队问题和改进计划。',
  ],
  harbour: [
    'Walk through the gate. The cafe is [beyond/before] it, on the far side.',
    '要先穿过大门，说明咖啡馆在更远的一侧。inside 侧重被包围的内部。',
    '用三个地标向访问者介绍从码头到展厅的路线。',
  ],
  garden: [
    'The number rose from forty to sixty. It rose [by/to] twenty.',
    'by 引出增量，to 引出终值。比较时先写出起点和终点。',
    '向社区说明花园使用量如何变化及还缺什么数据。',
  ],
  heritage: [
    '[Built/Building] in 1910, the hall still has its original roof.',
    '建筑是被建造的对象，用过去分词短语压缩背景信息。',
    '介绍一座改造建筑，说明保留和新增了什么。',
  ],
  sleep: [
    'One class began later, [whereas/because] the other kept its schedule.',
    '两组安排在这里形成对比，材料没有给出因果联系。',
    '向家长解释一次延迟上课试验的设计和局限。',
  ],
  'urban-water': [
    'Leaves [are removed/remove] by a filter.',
    '树叶是被清除的对象，by 引出完成动作的工具。',
    '用被动语态向参观者介绍雨水从屋顶到花园的路径。',
  ],
  tourism: [
    '[Despite/Although] a fall in annual visits, August was busy.',
    'despite 后直接接名词短语，although 后要有主语和动词。',
    '解释淡季和旺季为何能呈现不同变化。',
  ],
  design: [
    'Users found the controls difficult [to operate/operating].',
    'find 加宾语和形容词描述体验，后面接不定式说明具体动作。',
    '把一条用户反馈改写成可测试的产品改进要求。',
  ],
  transport: [
    'Respondents [reported/proved] that safety influenced their choices.',
    '调查能直接反映自述，无法单凭回答证明因果。',
    '向交通部门解释受访者最关注的两项因素。',
  ],
  'lab-report': [
    'Apart from soil type, all conditions [remained/remaining] constant.',
    'apart from 引出唯一例外，主句仍需有谓语动词。',
    '向实验搭档说明如何只改变一个变量并记录结果。',
  ],
  'flex-time': [
    'Staff may apply. Approval is [possible/guaranteed].',
    'may 表明有资格提出申请，不能推出一定会获批。',
    '答复一位想申请弹性工作的员工，交代权限和流程。',
  ],
  'travel-claim': [
    'I [had booked/will book] the ticket before the service was cancelled.',
    '购票比已发生的取消更早。过去完成时能明确事件顺序。',
    '写一段索赔说明，把行程变化、额外支出和凭证连起来。',
  ],
  childhood: [
    'I was rehearsing when the lights [went/go] out.',
    '正在排练是背景，突然停电用一般过去时。',
    '讲述一次童年经历，并解释它对现在有什么影响。',
  ],
  'news-bias': [
    'A study of one class [suggests/proves] a possible benefit.',
    'possible 表示仍有不确定性。一个班的结果不足以证明普遍有效。',
    '把夸大的标题改成与研究范围一致的陈述。',
  ],
  'art-funding': [
    'The grant supports workshops [rather than/because] festivals.',
    '这里并列两个名词，rather than 表明资金的优先去向。',
    '向评审比较两个艺术项目的覆盖面和投入。',
  ],
  maps: [
    'The warehouse was replaced [by/from] a public square.',
    'be replaced by 后跟新事物，主语是被取代的旧事物。',
    '带新生比较校园改造前后的两处地点。',
  ],
  language: [
    'Can you tell me what this phrase [means/does it mean]?',
    '间接问句中主语在前，谓语在后，不重复直接疑问句的倒装。',
    '请语言伙伴用另一句话解释一个陌生表达。',
  ],
  energy: [
    'Costs rose [even though/because of] usage fell.',
    'usage fell 是完整从句，even though 表示出乎意料的反差。',
    '解释用电量减少而账单上升的一种可能原因。',
  ],
  career: [
    'If the job offered training, I [would/will] accept it.',
    'offered 在这里构成假设条件，结果用 would 表明尚未成为现实。',
    '比较短期薪资和长期培训，解释自己会在什么条件下改选。',
  ],
  sampling: [
    'Only subscribers were contacted. The findings [may be biased/must represent everyone].',
    '调查只覆盖订阅者，不能保证代表所有人。may 保留偏差尚未被证实的可能。',
    '向研究团队解释抽样渠道遗漏了谁，并提出补救办法。',
  ],
  concession: [
    '[Admittedly/Consequently], entry is free, but travel still costs money.',
    '这里先承认合理部分，再引出限制。Consequently 表示结果，需要前面的原因。',
    '为免票政策提出一条有保留的支持意见。',
  ],
  restoration: [
    'More sightings [may indicate/must prove] a recovery.',
    '观察次数还会受调查强度影响。用 may 标记推断，另找独立证据。',
    '说明一种生态指标的价值与它无法衡量的部分。',
  ],
  mentoring: [
    'The difference may partly [reflect/reflected] prior confidence.',
    'may 后用动词原形，partly 为其他解释保留空间。',
    '向管理者解释主动报名如何影响对导师制度的评估。',
  ],
  translation: [
    'The greeting, [which/that] conveyed respect, sounded distant.',
    '逗号后的补充信息用 which 引出。非限定性从句通常不用 that。',
    '给译者解释一处字面准确但语气不自然的表达。',
  ],
  automation: [
    'The team saved time by [automating/automate] checks.',
    'by 后接动词的 ing 形式说明实现手段。节省时间不能直接等同于减少岗位。',
    '向同事区分任务被替代和整个职位被替代。',
  ],
  archives: [
    '[Preserved/Preserving] in private collections, the letters are incomplete.',
    '信件是被保存的对象，过去分词短语交代材料来源。',
    '给历史展览写一句说明，提醒观众留存档案的局限。',
  ],
  'housing-density': [
    'The plan can proceed [provided/providing of] access remains open.',
    'provided 后接完整条件，表达只有满足该条件才可以继续。',
    '为新增住宅提出一个保障公共利益的必要条件。',
  ],
  conference: [
    'The figures failed [to support/supporting] the original hypothesis.',
    'fail to do 表示未能做到。未得到支持不一定等于已被推翻。',
    '复述讲者为何修正假说，并区分观测和解释。',
  ],
  'remote-work': [
    'The firms saved money [at the expense of/owing] their employees.',
    'at the expense of 指收益伴随着另一方承担代价。',
    '向雇主解释费用转移，并建议一个可核实的补贴办法。',
  ],
  nutrition: [
    'The concentration remained constant [despite/although] the smaller portion.',
    'the smaller portion 是名词短语。despite 可以直接引出它。',
    '用通俗语言解释份量和浓度的区别。',
  ],
  funding: [
    'The grants [may have shaped/must have falsified] the research agenda.',
    '资助来源可能影响选题，无法据此断定研究结果造假。',
    '说明资助对研究选题和发表权可能产生的不同影响。',
  ],
  migration: [
    'New arrivals [offset/were offset] the departures.',
    '这里主语是抵消因素，动词后已有宾语，应用主动语态。',
    '解释人口总量不变时社区需求为何仍会变化。',
  ],
  'public-voice': [
    'I would question [whether/that whether] the figures capture local need.',
    'whether 引出待核实的判断。用 would question 可以让异议更委婉。',
    '向委员会礼貌质疑一项评估指标，并建议补充证据。',
  ],
  pollination: [
    'Fewer visits may reduce fertilisation, which [in turn/in return] affects seed production.',
    'in turn 表示连锁影响，in return 通常表示回报。',
    '说明花期改变后的一条可能影响路径，并保留不确定性。',
  ],
  feedback: [
    'Scores were 60 and 80 for groups A and B, respectively. Group B scored [80/60].',
    'respectively 要求按前后顺序一一配对，先列组名再填数值。',
    '比较即时修改和延迟迁移两个结果，避免混淆组别。',
  ],
  repair: [
    '[On balance/In contrast to], repair access seems worth the cost.',
    'on balance 用于权衡后的总结。in contrast to 后还需要比较对象。',
    '向消费者提出一个兼顾维修成本和可用性的方案。',
  ],
  culture: [
    '[According to/According] the workers, pay was unpredictable.',
    'according to 后接信息来源，把转述和讲述者自己的判断分开。',
    '比较一份商业账簿和一份工人口述的叙述重点。',
  ],
  risk: [
    'A fall from four to two per thousand represents a [50/2] percent relative reduction.',
    '相对降幅为减少量除以原基数，二除以四等于百分之五十。',
    '为公众同时解释一种风险的相对变化和绝对变化。',
  ],
  argument: [
    'Staff changed their behaviour in response [to/for] the new target.',
    'in response to 表示对变化作出反应。要评价政策还须看实际目标。',
    '解释一项激励措施如何改善表面指标却留下原问题。',
  ],
  counterfactual: [
    'Without the grant, employment [might have risen/must rise] anyway.',
    '讨论与过去事实不同的可能情形，用 might have 加过去分词。',
    '回应把就业增长全部归给补贴的说法，给出可检验的替代解释。',
  ],
  paradox: [
    'Results improved [within/amongst of] each group but fell overall.',
    'within 表示组内变化。总体还受到各组权重的影响。',
    '用两个组别的例子解释汇总趋势为何会反转。',
  ],
  uncertainty: [
    'The forecast is conditional [on/to] stable demand.',
    'conditional on 明示预测依赖的条件，不能把条件预测改成保证。',
    '向决策者解释为什么在预测不确定时还可以分阶段行动。',
  ],
  privacy: [
    'Participants objected [to sharing/to share] personal data for a new purpose.',
    'object to 中的 to 是介词，后接名词或动名词。结合场景核对参与者反对的是哪种用途。',
    '用普通人可以理解的话解释一项二次使用为何需要再次征求同意。',
  ],
  equivalence: [
    'The versions are equivalent [insofar as/despite of] both invite a reply.',
    'insofar as 限定判断成立的方面，保留其他维度可能不同的空间。',
    '为另一个文化背景的读者说明直译与功能对等的取舍。',
  ],
  replication: [
    'The evidence is consistent [with/of] a modest benefit.',
    'consistent with 表示相容，并不排除其他解释。',
    '向记者解释没有复现原效应是否足以推翻早期发现。',
  ],
  opportunity: [
    'The extension went ahead at the expense [of/for] essential repairs.',
    'at the expense of 说明为一个方案让出的资源或被放弃的选择。',
    '给预算委员会列出被挤掉的替代方案及其长期价值。',
  ],
  'oral-history': [
    'Residents [recalled/predicted] the closure years after it happened.',
    '回忆过去用 recalled，预测未来用 predicted。记忆形成时间本身需要考察。',
    '解释规划记录与居民回忆出现时间差异的两种原因。',
  ],
  'model-choice': [
    'On new data the complex model performed no better [than/as] its rival.',
    'no better than 否定明显优势，不能仅据此声称更差。',
    '从预测表现和解释成本两方面推荐一款模型。',
  ],
  measurement: [
    'The clock measures duration [reliably/reliability], even if time is a poor proxy for effort.',
    '稳定记录时长涉及可靠性，能否用它衡量投入则涉及效度。',
    '为一项测量提出更能代表目标概念的补充指标。',
  ],
  access: [
    'Approval is possible only if proof is supplied. Proof is [necessary/sufficient].',
    'only if 指出必要条件。提供证明也不保证一定获批。',
    '重新设计一条形式统一但实际负担不同的申请规则。',
  ],
  standards: [
    'The gains came at the cost [of/to] local detail.',
    'at the cost of 用来说明取得某项收益所付出的代价。',
    '向统计部门建议如何兼顾跨地区比较和地方细节。',
  ],
  'time-lag': [
    'At the first review, the reform had yet [to reach/reaching] every school.',
    'had yet to 表示截至过去某一时间仍未完成，不能推出永远不会发生。',
    '给政策制定者解释观察窗口为何可能过短。',
  ],
  incentives: [
    'The team designed a rule [whereby/whom] operators share revenue.',
    'whereby 解释一条规则如何运作，whom 用来指人。',
    '描述一个让个体行为与集体利益更一致的制度并评估副作用。',
  ],
  expertise: [
    'Experts agreed [on/at] the risk but differed over its valuation.',
    'agree on 引出共识对象，differ over 引出仍有争议的部分。',
    '向公众同时说明专家已同意和仍在争论的内容。',
  ],
  authorship: [
    'She contributed [to developing/to developed] the method.',
    'contribute to 中的 to 是介词，后面接名词或动名词。',
    '为合作研究写一段能区分领导、技术和协作贡献的说明。',
  ],
  rhetoric: [
    'How badly did it disrupt you? The question [assumes disruption/allows for no change explicitly].',
    '询问程度之前已把干扰当作前提。中性改写应先允许回答没有改变。',
    '把一个带预设的问题改写为中性提问，解释差异。',
  ],
  thresholds: [
    'Scores on either [side/sides] of the boundary were similar.',
    'either 修饰单数 side。比较边界附近的人时要区分测量差异与资格差异。',
    '比较两类分类错误的代价并说明何时需要复核。',
  ],
  resilience: [
    'Spare sites reduce risk only if they can operate [independently/independent].',
    '修饰 operate 用副词。备用系统是否独立决定它能抵御哪些故障。',
    '向管理者解释一项表面冗余为什么可能值得保留。',
  ],
  'register-policy': [
    'Savings are possible but not certain. You [could/will definitely] save money.',
    'could 表示可能。读者应当知道举例并非个人承诺。',
    '把一条技术预测写成公众能执行且不夸大收益的建议。',
  ],
  negotiation: [
    'Access was granted subject [to/with] review.',
    'subject to 表明许可附带条件。区别试行安排与永久授权。',
    '起草一份有限试行的提议，说明双方各保留什么权利。',
  ],
  capstone: [
    '[On the available evidence/Despite of the evidence], a limited trial seems justified.',
    'on the available evidence 限定判断的证据基础。还要指出什么情况会改变决定。',
    '比较扩大、修订和停止试点三种选择，提出你的建议。',
  ],
};
