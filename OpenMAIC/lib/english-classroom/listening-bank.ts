import type { Item, Level } from './course';
import { seededShuffle } from './confusables';

export type ListeningGenre =
  | 'reception'
  | 'transport'
  | 'clinic'
  | 'cafe_dining'
  | 'housing'
  | 'tech_support'
  | 'guided_tour'
  | 'radio_broadcast'
  | 'job_interview'
  | 'seminar_debate'
  | 'podcast_interview'
  | 'academic_lecture';

export const LISTENING_GENRE_LABELS: Record<ListeningGenre, string> = {
  reception: '前台预约与入住更正',
  transport: '车站/机场延误与改签广播',
  clinic: '诊所预约与健康咨询',
  cafe_dining: '餐厅点单与忌口沟通',
  housing: '租房看房与合同条款',
  tech_support: '售后维修与退换客服',
  guided_tour: '场馆/景区导览与方位',
  radio_broadcast: '本地电台天气与活动播报',
  job_interview: '求职面试与排班协商',
  seminar_debate: '校园/职场小组课题讨论',
  podcast_interview: '播客访谈与观点交锋',
  academic_lecture: '雅思 Part 4 学术专题讲座',
};

export interface ListeningScenario {
  id: string;
  band: 'foundation' | 'intermediate' | 'advanced';
  genre: ListeningGenre;
  title: string;
  task: string;
  source: string;
  items: Item[];
}

function mc(
  prompt: string,
  answer: string,
  distractors: [string, string, string],
  why: string,
  seed: string,
  distractorNotes?: Record<string, string>,
): Item {
  return {
    kind: 'choice',
    prompt,
    answer,
    choices: seededShuffle([answer, ...distractors], seed),
    why,
    ...(distractorNotes ? { distractorNotes } : {}),
  };
}

function gap(prompt: string, answer: string, why: string, accept?: string[]): Item {
  return { kind: 'gap', prompt, answer, why, ...(accept ? { accept } : {}) };
}

export const LISTENING_BANK: ListeningScenario[] = [
  // ================= FOUNDATION (Pre-A1 - A2) =================
  {
    id: 'f-hotel-checkin',
    band: 'foundation',
    genre: 'reception',
    title: '旅馆前台入住与换房',
    task: '听一段旅馆前台入住对话，捕捉姓名、房号变更、早餐时间与房卡要求（共 5 题）。',
    source: [
      'A: Good afternoon! Welcome to River View Hotel. Do you have a booking?',
      'B: Yes, under the name Hannah Park. I booked a single room for two nights.',
      'A: Let me check... Here it is, Hannah Park. Wait—actually, Room 204 has a broken heater today, so we moved you to Room 312 on the third floor at no extra cost.',
      'B: Oh, thank you! Does that include breakfast?',
      'A: Yes, breakfast is served from seven-thirty to nine-thirty in the ground-floor dining room. On Sundays it starts at eight, though tomorrow is Saturday.',
      'B: Great. And what time is check-out on Monday morning?',
      'A: Normal check-out is eleven, or you can leave your suitcase at reception until four in the afternoon.',
    ].join('\n'),
    items: [
      mc(
        '为什么前台给 Hannah 更换了房间？',
        '204 房间的暖气当天发生故障，因此免费调换',
        [
          '312 房间的暖气当天发生故障，需要临时转回一楼',
          '她原订的是两晚双人间，但当天只剩单人间',
          '原房间含免费升级活动，但她主动要求改为三楼',
        ],
        '前台说 Room 204 has a broken heater today, so we moved you to Room 312 on the third floor at no extra cost。',
        'f-hotel-1',
        {
          '312 房间的暖气当天发生故障，需要临时转回一楼': '房号张冠李戴：312 是更换后的新房间，坏掉的是 204。',
          '她原订的是两晚双人间，但当天只剩单人间': '房型错位：她预订的就是单人间（single room for two nights）。',
          '原房间含免费升级活动，但她主动要求改为三楼': '原因混淆：并非她主动要求换房，而是因 204 暖气故障被免费调房。',
        },
      ),
      gap('Confirmed room number (write A NUMBER): Room ___', '312', '204 是暖气坏掉的旧房号，最终安排在 312。'),
      mc(
        '明天早上早餐几点开始供应？',
        '7:30',
        ['7:00', '8:00', '9:30'],
        '周日才 8:00 开始，前台明确补充 though tomorrow is Saturday，因此明天按平日/周六 7:30 开始（9:30 是结束时间）。',
        'f-hotel-3',
        { '8:00': '8:00 是周日的开始时间，而明天是周六。', '9:30': '9:30 是早餐结束时间，不是开始时间。' },
      ),
      mc(
        '退房后如果下午才走，Hannah 可以把行李放哪里？',
        '寄存在前台直到下午四点',
        [
          '留在 312 房间直到下午四点',
          '寄存在一楼餐厅直到十一点',
          '先存在前台但须在上午十一点前取走',
        ],
        '录音结尾区分了正常退房时间（eleven）与寄存行李地点和截止时间（at reception until four in the afternoon）。',
        'f-hotel-4',
        {
          '留在 312 房间直到下午四点': '地点张冠李戴：11 点是退房时间，下午 4 点前行李应放在 reception，不能留在房间。',
          '寄存在一楼餐厅直到十一点': '地点与时间双错：餐厅是吃早餐的地方，寄存处是前台且到下午 4 点。',
          '先存在前台但须在上午十一点前取走': '时间混淆：11 点是正常退房时间，不是取回寄存行李的截止时间。',
        },
      ),
      gap('Breakfast is served in the ground-floor ___ room. (ONE WORD)', 'dining', '定位 ground-floor dining room。'),
    ],
  },
  {
    id: 'f-train-delay',
    band: 'foundation',
    genre: 'transport',
    title: '火车站临时改站台与延误广播',
    task: '听一段车站英文广播，记录车次变更、最终站台、延误原因与换乘巴士位置（共 5 题）。',
    source: [
      'Attention please, passengers at Westbridge Station.',
      'The ten-fifteen fast train to Brighton will not depart from Platform four today because of signal repairs on the south track.',
      'Instead, this train will now leave from Platform seven at ten-thirty-five.',
      'Passengers travelling to Eastbourne should not board this service. A free replacement bus is waiting outside the west entrance, next to the taxi rank.',
      'Please keep your original ticket ready to show the bus driver. Refreshment vouchers are available at the information desk opposite the bookshop.',
    ].join(' '),
    items: [
      mc(
        '开往 Brighton 的列车为什么发生变动？',
        '南线轨道正在进行信号维修',
        [
          '开往 Eastbourne 的接驳巴士占用了 4 号站台',
          '7 号站台前方轨道临时封闭需要改回 4 号站台',
          '10:15 发车前南线刚恢复通行因此改为提前出发',
        ],
        '广播原话 because of signal repairs on the south track，并把 4 号站台改为 7 号站台、10:15 延至 10:35。',
        'f-train-1',
        {
          '开往 Eastbourne 的接驳巴士占用了 4 号站台': '元素张冠李戴：接驳巴士停在西入口外，并未占用站台。',
          '7 号站台前方轨道临时封闭需要改回 4 号站台': '方向反转：是从 4 号改到 7 号，不是从 7 号改回 4 号。',
          '10:15 发车前南线刚恢复通行因此改为提前出发': '时间反转：列车是由 10:15 延误至 10:35。',
        },
      ),
      gap('New departure platform for Brighton (write A NUMBER): Platform ___', '7', 'Platform four 被 not depart 否定，改为 Platform seven。'),
      mc(
        '开往 Brighton 的列车现在几点发车？',
        '10:35',
        ['10:15', '10:25', '10:45'],
        '10:15 是原定时刻，广播更正为 now leave ... at ten-thirty-five。',
        'f-train-3',
        { '10:15': '10:15 是原定发车时间，已延误改点。' },
      ),
      mc(
        '前往 Eastbourne 的乘客应该去哪里乘车？',
        '西入口外、出租车候客区旁坐免费接驳巴士',
        [
          '直接登上 7 号站台 10:35 发车的快车',
          '书店对面的问讯处门口等候接驳巴士',
          '4 号站台改乘下一班列车并重新购票',
        ],
        '广播提醒 Eastbourne 乘客不要上这趟车，free replacement bus is waiting outside the west entrance, next to the taxi rank。',
        'f-train-4',
        {
          '直接登上 7 号站台 10:35 发车的快车': '原话词陷阱：那是开往 Brighton 的车，广播明确说 should not board。',
          '书店对面的问讯处门口等候接驳巴士': '地点张冠李戴：书店对面问讯处是领取饮品券的地方。',
          '4 号站台改乘下一班列车并重新购票': '事实反转：接驳巴士免费且凭原车票即可乘车，无需去 4 号站台。',
        },
      ),
      gap('Passengers can collect refreshment vouchers at the ___ desk. (ONE WORD)', 'information', '末句 at the information desk opposite the bookshop。'),
    ],
  },
  {
    id: 'f-clinic-call',
    band: 'foundation',
    genre: 'clinic',
    title: '社区诊所电话预约与改期',
    task: '听一段社区诊所预约电话，抓取医生姓名、最终预约时间、携带物品与注意事项（共 5 题）。',
    source: [
      'A: Parkside Clinic, good morning. How can I help?',
      'B: Hi, I’d like to see Dr Patel about a sore knee. Is there anything free this Thursday afternoon?',
      'A: Dr Patel is away at a training day on Thursday. She has a slot on Friday at nine-fifteen, or you could see Dr Green on Thursday at four.',
      'B: I’d rather wait for Dr Patel since she saw me last month. Friday at nine-fifteen works.',
      'A: Lovely, I’ve booked you in. Please arrive ten minutes early to update your address form, and remember to bring your old prescription list—not your passport, just the clinic card and medicine list.',
      'B: Got it. Is the car park behind the clinic still open?',
      'A: Sorry, it’s closed for resurfacing this week, so most patients are parking along Maple Street.',
    ].join('\n'),
    items: [
      mc(
        '为什么来电者周四下午见不到 Dr Patel？',
        'Dr Patel 周四外出参加培训',
        [
          'Dr Patel 周四下午四点的名额已经约满',
          'Dr Green 周四外出培训并由他人代班',
          'Dr Patel 仅在每周五上午九点十五分接诊',
        ],
        '前台解释 Dr Patel is away at a training day on Thursday，周五 9:15 有空，而周四下午 4 点有空的是 Dr Green。',
        'f-clinic-1',
        {
          'Dr Patel 周四下午四点的名额已经约满': '原因错位：周四下午 4 点是 Dr Green 的时段，且 Dr Patel 是外出培训而非约满。',
          'Dr Green 周四外出培训并由他人代班': '人物张冠李戴：外出培训的是 Dr Patel，Dr Green 周四 4 点可在诊所接诊。',
          'Dr Patel 仅在每周五上午九点十五分接诊': '范围过度推广：录音只说她周五 9:15 有空档，未说她平时只在周五接诊。',
        },
      ),
      mc(
        '来电者为什么拒绝了周四看 Dr Green 的建议？',
        '上个月是 Dr Patel 给她看的诊，更希望继续找她',
        [
          '她周四下午没有空，必须等周五上午才有时间',
          '她不想提前十分钟到诊所重填地址登记表',
          'Dr Green 周四四点已经约满只剩候补名额',
        ],
        'B 说 I’d rather wait for Dr Patel since she saw me last month，并确认周五 9:15 可以。',
        'f-clinic-2',
        {
          '她周四下午没有空，必须等周五上午才有时间': '原因误读：她起初主动问的就是周四下午是否有空。',
          '她不想提前十分钟到诊所重填地址登记表': '元素拼凑：无论哪天就诊，前台都是在预约确定后才提示提前十分钟填表。',
          'Dr Green 周四四点已经约满只剩候补名额': '事实反转：前台明确提供的是周四 4 点可约时段。',
        },
      ),
      gap('Confirmed appointment day: ___ (ONE WORD)', 'Friday', '最终约在 Friday at nine-fifteen。'),
      mc(
        '就诊当天需要带什么材料？',
        '诊所就诊卡和旧处方药物清单',
        [
          '护照原件和旧处方药物清单',
          '只需携带诊所就诊卡和更新后的地址表',
          '护照原件和上个月的膝盖检查报告',
        ],
        '注意排除了 passport：not your passport, just the clinic card and medicine list。',
        'f-clinic-4',
        {
          '护照原件和旧处方药物清单': '改口否定陷阱：前台明确说 not your passport，听到 passport 就选会中招。',
          '只需携带诊所就诊卡和更新后的地址表': '细节遗漏/混淆：地址表是早到 10 分钟在诊所更新，且漏了必带的药物清单。',
          '护照原件和上个月的膝盖检查报告': '既含被否定的护照，又捏造了录音中未提到的检查报告。',
        },
      ),
      gap('Because the clinic car park is closed, patients are parking on ___ Street. (ONE WORD)', 'Maple', '末句 parking along Maple Street。'),
    ],
  },
  {
    id: 'f-restaurant-allergy',
    band: 'foundation',
    genre: 'cafe_dining',
    title: '餐厅点单、过敏忌口与结账',
    task: '听一段餐厅点单对话，分辨忌口要求、最终主菜更换与账单方式（共 5 题）。',
    source: [
      'A: Evening! Are you ready to order, or do you need a few more minutes?',
      'B: We’re ready, thanks. I’ll have the grilled salmon with roasted potatoes.',
      'A: Good choice. And for the starter, would you like the mushroom soup?',
      'B: Wait—does the soup have cream or nuts in it? My partner is allergic to peanuts.',
      'A: The mushroom soup is nut-free, though our pesto pasta uses pine nuts. If you prefer something light, the tomato salad is completely safe.',
      'B: Perfect, let’s have one tomato salad to share, and my partner will take the vegetable curry instead of the pasta.',
      'A: Right—grilled salmon, vegetable curry, and one tomato salad. And sparkling water or tap water?',
      'B: Just a jug of tap water with ice, please. Could we also split the bill onto two cards later?',
      'A: Of course, no problem at all.',
    ].join('\n'),
    items: [
      mc(
        '顾客点前菜前为什么要特别询问配料？',
        '同伴对花生过敏，需要确认菜里是否含坚果',
        [
          '顾客本人对蘑菇过敏，想改点番茄沙拉',
          '担心蘑菇汤和蔬菜咖喱里加了过量奶油',
          '想知道青酱意面里用的是花生还是烤土豆',
        ],
        '顾客说明 My partner is allergic to peanuts，担心配料含坚果或奶油（does the soup have cream or nuts in it）。',
        'f-rest-1',
        {
          '顾客本人对蘑菇过敏，想改点番茄沙拉': '主体张冠李戴：过敏的是同伴（partner）且过敏原是花生，不是顾客对蘑菇过敏。',
          '担心蘑菇汤和蔬菜咖喱里加了过量奶油': '范围错位：顾客询问奶油和坚果只针对前菜汤品，而非担心咖喱过量。',
          '想知道青酱意面里用的是花生还是烤土豆': '菜品混搭：松子出现在青酱意面中，烤土豆是三文鱼的配菜。',
        },
      ),
      mc(
        '同伴最终点了哪道主菜？',
        '蔬菜咖喱（vegetable curry）',
        ['青酱意面（pesto pasta）', '烤三文鱼（grilled salmon）', '蘑菇浓汤（mushroom soup）'],
        '意面含松子被换掉，烤三文鱼是第一位说话人点的；同伴最终选了 vegetable curry。',
        'f-rest-2',
        {
          '青酱意面（pesto pasta）': '被否决旧信息陷阱：因含松子（pine nuts）最终被替换成了蔬菜咖喱。',
          '烤三文鱼（grilled salmon）': '人物张冠李戴陷阱：这是点餐人 B 自己点的主菜，不是同伴的。',
          '蘑菇浓汤（mushroom soup）': '菜类混淆：这是服务员最初推荐的前菜，并非主菜。',
        },
      ),
      gap('Shared starter ordered: one ___ salad. (ONE WORD)', 'tomato', '定位 one tomato salad to share。'),
      mc(
        '他们要了什么饮品？',
        '一壶加冰的免费自来水（tap water）',
        [
          '一壶加冰的气泡矿泉水（sparkling water）',
          '两杯常温自来水（tap water）',
          '每人各点一瓶气泡水并单独计费',
        ],
        '服务员提供了 sparkling water 与 tap water 两种选项，B 明确选择 Just a jug of tap water with ice。',
        'f-rest-4',
        {
          '一壶加冰的气泡矿泉水（sparkling water）': '原话词陷阱：sparkling water 是服务员询问的另一选项，顾客未选。',
          '两杯常温自来水（tap water）': '量词与温度错位：录音要的是 a jug（一壶）加冰（with ice）。',
          '每人各点一瓶气泡水并单独计费': '把结尾分开刷卡结账误嫁接到点水环节。',
        },
      ),
      mc(
        '关于结账方式，顾客提出了什么要求？',
        '用餐结束后用两张银行卡分开结账',
        [
          '点完单立刻用两张银行卡预付账单',
          '由第一位顾客用一张卡统一支付两人餐费',
          '把番茄沙拉单独算到一张卡其余合付',
        ],
        '结尾问 Could we also split the bill onto two cards later?，强调 later 且 split onto two cards。',
        'f-rest-5',
        {
          '点完单立刻用两张银行卡预付账单': '时间错位：顾客说的是 later（之后结账），而非现在预付。',
          '由第一位顾客用一张卡统一支付两人餐费': '数量反转：明确说 split ... onto two cards。',
          '把番茄沙拉单独算到一张卡其余合付': '过度细化/未提及：录音只说分开刷两张卡，未按具体菜品拆分。',
        },
      ),
    ],
  },
  {
    id: 'f-radio-weekend',
    band: 'foundation',
    genre: 'radio_broadcast',
    title: '本地电台周末天气与集市播报',
    task: '听一段本地电台周末播报，捕捉天气变化、集市地点调整与免费活动时间（共 5 题）。',
    source: [
      'You’re listening to Meadow Radio, and here’s your weekend update.',
      'Saturday starts bright and dry, with temperatures reaching nineteen degrees by midday. However, strong coastal winds arrive after five, bringing heavy showers overnight into Sunday morning.',
      'Because of the forecast rain, Sunday’s outdoor farmers’ market will not be held in Market Square. Instead, stalls are moving indoors to the Old Corn Exchange from ten until three.',
      'Also, the city library is hosting a free repair café on Saturday afternoon between two and four—bring broken lamps or bicycles, though please note volunteers cannot repair microwave ovens.',
    ].join(' '),
    items: [
      mc(
        '周六白天的天气预报是什么？',
        '晴朗干燥，中午最高约 19 度，傍晚五点后起大风',
        [
          '晴朗干燥，但中午二点到四点会有强沿海大风',
          '周六上午有大雨，五点后才转晴升温至 19 度',
          '周六全天风力较大，且夜间气温降到 10 度以下',
        ],
        'Saturday starts bright and dry, 19 degrees by midday; strong coastal winds arrive after five, bringing heavy showers overnight into Sunday morning。',
        'f-radio-1',
        {
          '晴朗干燥，但中午二点到四点会有强沿海大风': '时间张冠李戴：2 点到 4 点是周六图书馆免费维修角的时间，大风在 5 点之后才到。',
          '周六上午有大雨，五点后才转晴升温至 19 度': '先后顺序颠倒：大雨是周六夜间至周日上午，不是周六上午。',
          '周六全天风力较大，且夜间气温降到 10 度以下': '数字错位：10 是周日集市开始的钟点（from ten until three），不是气温。',
        },
      ),
      mc(
        '周日的农夫集市为什么改换了地点？',
        '预报周日上午有大雨，需要移到 Old Corn Exchange 室内',
        [
          '因为周六下午两点起有大风，周六提前搬到室内',
          '因为 Old Corn Exchange 室外广场比原广场更大',
          '原定周日移至城市图书馆，与免费维修角合并举办',
        ],
        'Because of the forecast rain, Sunday’s outdoor farmers’ market will not be held in Market Square. Instead, stalls are moving indoors to the Old Corn Exchange。',
        'f-radio-2',
        {
          '因为周六下午两点起有大风，周六提前搬到室内': '时间混淆：改场地的是周日集市，大风在周六五点后到来。',
          '因为 Old Corn Exchange 室外广场比原广场更大': '内外反转：是移至 indoor（室内），且未比较场地面积。',
          '原定周日移至城市图书馆，与免费维修角合并举办': '地点张冠李戴：城市图书馆举办的是周六下午的免费维修角。',
        },
      ),
      gap('Saturday afternoon peak temperature (write A NUMBER): ___ degrees', '19', '原文 reaching nineteen degrees by midday。'),
      mc(
        '周六下午图书馆的免费维修角不接收哪类物品？',
        '微波炉（microwave ovens）',
        ['故障台灯（broken lamps）', '坏掉的自行车（bicycles）', '小型家用灯具和单车配件'],
        '结尾明确提示 volunteers cannot repair microwave ovens，前两类明确欢迎带来修理。',
        'f-radio-4',
        {
          '故障台灯（broken lamps）': '反义陷阱：录音明确说 bring broken lamps or bicycles。',
          '坏掉的自行车（bicycles）': '反义陷阱：自行车属于可携带维修物品。',
          '小型家用灯具和单车配件': '同样属于前句欢迎带来的类别。',
        },
      ),
      gap('The free repair cafe runs on Saturday from two until ___. (write A NUMBER)', '4', '定位 between two and four。'),
    ],
  },
  {
    id: 'f-tech-return',
    band: 'foundation',
    genre: 'tech_support',
    title: '数码产品售后客服与换货电话',
    task: '听一段耳机售后客服通话，记录故障现象、订单核对与退换货方式（共 5 题）。',
    source: [
      'A: ClearSound Support, Leo speaking. How can I help today?',
      'B: Hi Leo. I bought a pair of wireless headphones last Tuesday, and the left ear keeps cutting out whenever I walk outside.',
      'A: Sorry to hear that. Have you tried resetting them by holding the power button for ten seconds?',
      'B: Yes, I did that twice, and I also charged the case fully overnight, so it’s definitely not a battery issue.',
      'A: Alright, since it’s within fourteen days of purchase, we can send a brand-new replacement straight away. Could I confirm whether you prefer a full refund or a replacement in the same navy colour?',
      'B: A replacement is fine, actually—could I switch to black instead of navy?',
      'A: Black is in stock. Just drop the faulty pair at any post office using the prepaid label we’ll email you within an hour.',
    ].join('\n'),
    items: [
      mc(
        '顾客的无线耳机出现了什么故障？',
        '走到室外时左耳声音反复断连',
        [
          '整晚充电后充电盒仍无法给耳机供电',
          '长按电源键十秒后耳机无法正常重启',
          '在室内听歌时右耳声音出现断断续续',
        ],
        'B 说 the left ear keeps cutting out whenever I walk outside，且后文明确排除了电量与重置问题。',
        'f-tech-1',
        {
          '整晚充电后充电盒仍无法给耳机供电': '原话词陷阱：顾客明确排除了电池问题（definitely not a battery issue）。',
          '长按电源键十秒后耳机无法正常重启': '细节扭曲：顾客按要求重置了两次，但左耳室外断连故障依旧。',
          '在室内听歌时右耳声音出现断断续续': '方向与场景双反转：原文是 walking outside（室外）且 left ear（左耳）。',
        },
      ),
      mc(
        '顾客在打电话前已经尝试过哪些排查办法？',
        '按电源键重置了两次并整晚充满电',
        [
          '按电源键重置十次并检查了充电线接口',
          '已把故障耳机寄回邮局进行初步检测',
          '只做了一次重置，尚未给充电盒完整充电',
        ],
        '录音说 holding the power button for ten seconds，顾客回复 I did that twice, and I also charged the case fully overnight。',
        'f-tech-2',
        {
          '按电源键重置十次并检查了充电线接口': '数字张冠李戴：十秒（ten seconds）是按住时长，重置次数是两次（twice）。',
          '已把故障耳机寄回邮局进行初步检测': '时序倒置：寄回邮局是客服随后给出的退回步骤，并非来电前做的排查。',
          '只做了一次重置，尚未给充电盒完整充电': '数量与状态反转：已重置两次且已整晚充满电。',
        },
      ),
      mc(
        '顾客最终选择了哪种售后方案？',
        '更换一副黑色的新耳机',
        [
          '更换一副同样藏青色（navy）的新耳机',
          '直接申请全额退款不再换货',
          '保留原耳机等待一小时后客服上门维修',
        ],
        'B 最终提出 A replacement is fine... switch to black instead of navy；一小时内发邮件寄出的是预付费退货面单。',
        'f-tech-3',
        {
          '更换一副同样藏青色（navy）的新耳机': '改口陷阱：藏青色是原本的颜色，顾客用 actually 改成了黑色。',
          '直接申请全额退款不再换货': '原话词陷阱：full refund 是客服给出的另一备选方案，顾客未采纳。',
          '保留原耳机等待一小时后客服上门维修': '细节扭曲：within an hour 指发邮件寄预付费退货标签的时间，不是上门维修。',
        },
      ),
      gap('Free immediate replacement is offered within ___ days of purchase. (write A NUMBER)', '14', '定位 within fourteen days of purchase。'),
      gap('The customer should return the faulty headphones at any ___ office. (ONE WORD)', 'post', '末句 drop the faulty pair at any post office。'),
    ],
  },

  // ================= INTERMEDIATE (B1 - B2) =================
  {
    id: 'i-flat-viewing',
    band: 'intermediate',
    genre: 'housing',
    title: '租房看房与水电合同细节',
    task: '听一段看房与中介沟通的长对话，识别租金包含项、押金规则、宠物政策与入住日期（共 5 题）。',
    source: [
      'A: Thanks for showing me round the flat, Claire. The living room gets great morning light.',
      'B: Glad you like it. Let’s quickly run through the tenancy terms so there are no surprises later.',
      'A: Sure. The online listing said eight hundred and fifty pounds a month—does that cover utilities?',
      'B: Water and building maintenance are included in the rent, yes. However, electricity and fibre broadband are billed separately according to usage. Heating used to be shared across the block, though each flat now has its own smart meter.',
      'A: Good to know. And what about the security deposit?',
      'B: It’s equivalent to five weeks’ rent, held in a government protection scheme, and must clear before we hand over the keys on the first of October.',
      'A: One more thing—my sister visits occasionally with a small dog. Is that allowed?',
      'B: Overnight pets require written permission from the landlord, whereas daytime visits are fine provided neighbours aren’t disturbed. Also, bicycle storage is in the locked courtyard shed, not in the hallway.',
    ].join('\n'),
    items: [
      mc(
        '每月 850 英镑的租金中明确包含哪两项费用？',
        '水费和楼宇物业维护费',
        [
          '水费和光纤宽带费',
          '电费和楼宇物业维护费',
          '水费和全楼统一分摊的供暖费',
        ],
        'Water and building maintenance are included；电费与宽带按用量另计，供暖也已改成独立智能表。',
        'i-flat-1',
        {
          '水费和光纤宽带费': '半真半假陷阱：水费包含在内，但光纤宽带是按用量另计（billed separately）。',
          '电费和楼宇物业维护费': '半真半假陷阱：维护费包含在内，但电费需单独计量付费。',
          '水费和全楼统一分摊的供暖费': '旧信息陷阱：全楼分摊供暖是过去的方式（used to be shared），现已装独立智能表。',
        },
      ),
      mc(
        '关于这套公寓的供暖计费方式，现在与过去有何不同？',
        '过去整栋楼分摊，现在每户装了独立智能电表',
        [
          '过去每户装智能表，现在改为整栋楼统一分摊',
          '过去包在 850 英镑房租里，现在与电费合并固定收取',
          '过去按水费比例折算，十月一日入住后改为免费供应',
        ],
        'Heating used to be shared across the block, though each flat now has its own smart meter。',
        'i-flat-2',
        {
          '过去每户装智能表，现在改为整栋楼统一分摊': '时态反转陷阱：把过去和现在的计费模式正好颠倒了。',
          '过去包在 850 英镑房租里，现在与电费合并固定收取': '概念混搭：录音说明电费和宽带按用量（usage）另计，而非固定合并收费。',
          '过去按水费比例折算，十月一日入住后改为免费供应': '元素嫁接：十月一日是交钥匙入住日，并非供暖免费日。',
        },
      ),
      gap('The security deposit equals ___ weeks of rent. (write A NUMBER)', '5', '原文 equivalent to five weeks’ rent。'),
      mc(
        '关于妹妹带小狗来访，中介说明了什么规定？',
        '白天来访只要不打扰邻居就可以，但过夜需要房东书面许可',
        [
          '白天来访需要房东书面许可，过夜只需口头告知邻居',
          '无论是白天短访还是过夜停留，均须提前取得房东书面许可',
          '白天带狗来访可以，但必须把狗安置在庭院上锁棚舍内',
        ],
        '区分了 overnight pets（需书面许可）与 daytime visits（不扰民即可）；庭院上锁棚舍（locked courtyard shed）是停放自行车的。',
        'i-flat-4',
        {
          '白天来访需要房东书面许可，过夜只需口头告知邻居': '条件张冠李戴：需要房东书面许可的是过夜，不是白天来访。',
          '无论是白天短访还是过夜停留，均须提前取得房东书面许可': '范围扩大陷阱：白天不扰民即可，无需书面许可。',
          '白天带狗来访可以，但必须把狗安置在庭院上锁棚舍内': '元素错位：庭院棚舍规定的是自行车停放地点。',
        },
      ),
      gap('Residents must park bicycles in the locked courtyard ___. (ONE WORD)', 'shed', '末句 locked courtyard shed, not in the hallway。'),
    ],
  },
  {
    id: 'i-museum-tour',
    band: 'intermediate',
    genre: 'guided_tour',
    title: '历史港口博物馆导览与动线安排',
    task: '听一段导览员长独白（对标雅思 Part 2），核对场馆旧址改造、游览路线、集合时间与雨天预案（共 5 题）。',
    source: [
      'Good morning, everyone, and welcome to the Old Dockyard Museum. Before we split up, let me walk you through today’s layout so nobody gets lost.',
      'Right behind the main ticket hall is the brick Sail Loft. Until two years ago it housed our souvenir shop, which has now moved across the courtyard beside the café. Today, the Sail Loft displays nineteenth-century navigation instruments.',
      'If you walk straight past the courtyard fountain and turn left at the stone anchor, you’ll reach the dry dock where our wooden rescue boat is being restored. Visitors are welcome to watch from the upper balcony, though the lower workshop floor is restricted to staff for safety reasons.',
      'At twelve-fifteen, a short documentary on lighthouse keepers screens in the East Annex. If you prefer to join the guided pier walk at one-thirty, please meet me by the brass bell outside the café—unless it starts pouring, in which case we’ll gather inside the map archive instead.',
    ].join('\n\n'),
    items: [
      mc(
        '原来的纪念品商店（souvenir shop）现在搬到了哪里？',
        '庭院对面、咖啡馆旁边',
        ['主售票大厅正后方的 Sail Loft 里', '东副楼的纪录片放映厅旁', '石锚左侧的干船坞工坊旁'],
        'Until two years ago it housed our souvenir shop, which has now moved across the courtyard beside the café。',
        'i-tour-1',
        {
          '主售票大厅正后方的 Sail Loft 里': '旧信息陷阱：两年前那里曾是商店，现已改展航海仪器。',
          '东副楼的纪录片放映厅旁': '地点张冠李戴：东副楼是 12:15 放映灯塔纪录片的场地。',
          '石锚左侧的干船坞工坊旁': '路线混淆：石锚左转通往木质救生船修复现场。',
        },
      ),
      gap('The Sail Loft currently exhibits nineteenth-century ___ instruments. (ONE WORD)', 'navigation', '定位 displays nineteenth-century navigation instruments。'),
      mc(
        '参观木质救生船修复现场时，游客必须遵守哪项安全限制？',
        '只能在上层观景台观看，不得进入下层工坊地面',
        [
          '只能在干船坞下层地面观看，上层阳台仅限工作人员进入',
          '需在十二点十五分前离开阳台，改去东副楼参加导览',
          '在庭院喷泉前必须向左转，不能靠近咖啡馆外的铜钟',
        ],
        'watch from the upper balcony, though the lower workshop floor is restricted to staff。',
        'i-tour-3',
        {
          '只能在干船坞下层地面观看，上层阳台仅限工作人员进入': '上下空间反转：开放给游客的是 upper balcony，限员的是 lower workshop floor。',
          '需在十二点十五分前离开阳台，改去东副楼参加导览': '时间活动混淆：12:15 东副楼是灯塔守塔人纪录片放映，并非强制疏散阳台。',
          '在庭院喷泉前必须向左转，不能靠近咖啡馆外的铜钟': '方位与规则拼凑：是直走过喷泉再在石锚处左转，且铜钟是晴天集合点。',
        },
      ),
      mc(
        '下午 1:30 的码头步行导览如果遇上大雨，集合点会改在哪里？',
        '地图档案馆（map archive）内部',
        ['咖啡馆外的铜钟旁', '石锚左侧的干船坞上层阳台', '主售票大厅后方的 Sail Loft'],
        '铜钟旁是晴天集合点，unless it starts pouring, in which case we’ll gather inside the map archive instead。',
        'i-tour-4',
        {
          '咖啡馆外的铜钟旁': '条件反转陷阱：铜钟旁是晴天集合点，遇大雨才会改到地图档案馆。',
          '石锚左侧的干船坞上层阳台': '地点错位：上层阳台用于观看救生船修复，不是雨天集合点。',
          '主售票大厅后方的 Sail Loft': '地点张冠李戴：Sail Loft 是航海仪器展区。',
        },
      ),
      gap('At 12:15, a short documentary about ___ keepers is shown in the East Annex. (ONE WORD)', 'lighthouse', '定位 documentary on lighthouse keepers。'),
    ],
  },
  {
    id: 'i-job-interview',
    band: 'intermediate',
    genre: 'job_interview',
    title: '实习面试与混合办公排班协商',
    task: '听一段职场实习面试对话，把握岗位核心职责、办公安排、培训期时长与入职前条件（共 5 题）。',
    source: [
      'A: Thanks for coming in, Daniel. We were impressed by your student radio portfolio. Before we wrap up, do you have any questions about the junior media role?',
      'B: Yes, thank you. The job description mentioned both podcast editing and social media scheduling—how would my week typically split between the two?',
      'A: Good question. In the first month you’ll spend roughly seventy percent of your time shadowing our senior audio producer on editing. Once you’re comfortable with our workflow, you’ll also take on the weekly newsletter and clip selection.',
      'B: That sounds great. Is the team mostly office-based or hybrid?',
      'A: We work in the studio on Tuesdays, Wednesdays, and Thursdays so everyone can record together, while Mondays and Fridays are remote. Just note that during live festival weeks in August, everyone comes in all five days.',
      'B: Understood. And when would you expect the selected candidate to start?',
      'A: Ideally on the ninth of September, following a two-week paid induction. We’ll let all interviewees know by Friday afternoon.',
    ].join('\n'),
    items: [
      mc(
        '入职第一个月，这份实习岗位最主要的工作重心是什么？',
        '约七成时间跟随资深音频制作人学习播客剪辑',
        [
          '约七成时间独立负责社交媒体排期与周报撰写',
          '直接接手剪辑片段挑选并独立策划八月直播周',
          '全月参与两周无薪培训后才开始接触音频剪辑',
        ],
        'first month ... roughly seventy percent of your time shadowing our senior audio producer on editing；周报和片段挑选是熟悉流程之后再接手。',
        'i-job-1',
        {
          '约七成时间独立负责社交媒体排期与周报撰写': '任务时序错位：周报是熟悉工作流之后才接手的任务，首月七成精力在音频剪辑跟学。',
          '直接接手剪辑片段挑选并独立策划八月直播周': '同样混淆了后续进阶职责与八月艺术节特殊排班。',
          '全月参与两周无薪培训后才开始接触音频剪辑': '属性反转：两周入职培训是带薪（paid induction）的。',
        },
      ),
      mc(
        '常规工作周里，团队哪几天需要到录音棚现场办公？',
        '周二、周三和周四',
        ['周一和周五远程连麦并回棚录制', '周一、周二和周四三天到岗', '八月以外的常规周全部五天到岗'],
        'in the studio on Tuesdays, Wednesdays, and Thursdays, while Mondays and Fridays are remote。',
        'i-job-2',
        {
          '周一和周五远程连麦并回棚录制': '地点混淆：周一和周五是居家远程（remote），不回棚录制。',
          '周一、周二和周四三天到岗': '日期错位：应为周二、周三、周四。',
          '八月以外的常规周全部五天到岗': '规则反转：五天全到岗仅限八月直播艺术节期间。',
        },
      ),
      mc(
        '八月艺术节期间，办公模式会有什么例外？',
        '全体成员一周五天都需要到岗',
        ['仅周一和周五需要回录音棚直播', '仍维持周二至周四三天现场办公', '改成两周居家办公并推迟九月入职'],
        'during live festival weeks in August, everyone comes in all five days。',
        'i-job-3',
        {
          '仅周一和周五需要回录音棚直播': '混淆常规远程日：八月是全部五天到岗。',
          '仍维持周二至周四三天现场办公': '忽略例外条款：八月直播周打破了常规混合办公排班。',
          '改成两周居家办公并推迟九月入职': '元素张冠李戴：两周是指九月九日前的带薪入职培训期（induction）。',
        },
      ),
      gap('The role begins with a two-week paid ___. (ONE WORD)', 'induction', '定位 following a two-week paid induction。'),
      gap('All interviewees will receive the outcome by ___ afternoon. (ONE WORD)', 'Friday', '末句 know by Friday afternoon。'),
    ],
  },
  {
    id: 'i-seminar-project',
    band: 'intermediate',
    genre: 'seminar_debate',
    title: '大学小组调研方案与分工争论（IELTS Part 3）',
    task: '听两位大学生讨论城市骑行调研项目，识别方案弊端、最终采纳方法与两人具体分工（共 5 题）。',
    source: [
      'A: Maya, Dr Evans just emailed back about our urban cycling proposal. She likes the topic, though she thinks interviewing twenty commuters at one train station isn’t representative enough.',
      'B: Fair point—station riders are mostly peak-hour office workers. What if we post an online poll on the university forum instead?',
      'A: Hmm, university forums mostly reach students under twenty-five, so we’d still miss older residents and shift workers.',
      'B: True. How about pairing a short street survey at three different neighbourhoods with the council’s public bike-counter logs from last year?',
      'A: Now that solves both problems—we get real reasons behind people’s choices plus objective seasonal numbers. Should we also include e-scooters in the comparison?',
      'B: Let’s keep e-scooters out; Dr Evans warned that widening the scope would leave us with too little depth in a ten-minute presentation.',
      'A: Agreed. I’ll download and clean the council’s bike-counter spreadsheet tonight, and could you draft the six street-survey questions before Wednesday’s seminar?',
      'B: Deal. Let’s test the wording on two classmates first so none of the questions sound leading.',
    ].join('\n'),
    items: [
      mc(
        '为什么 Dr Evans 认为只在火车站采访二十名通勤者不够充分？',
        '样本过于集中在高峰期上班族，缺乏代表性',
        [
          '火车站样本主要覆盖二十五岁以下学生，遗漏了年长居民',
          '只做单站访谈会拉宽选题范围，导致十分钟汇报深度不足',
          '受访者没有配合提供去年市政自行车计数器的客观数据',
        ],
        'isn’t representative enough — station riders are mostly peak-hour office workers；其余三个选项分别偷换了对话里讨论线上问卷、电动滑板车与市政数据的原话。',
        'i-sem-1',
        {
          '火车站样本主要覆盖二十五岁以下学生，遗漏了年长居民': '张冠李戴（原话词陷阱）：这是“大学论坛线上问卷”的缺陷，不是火车站样本的问题。',
          '只做单站访谈会拉宽选题范围，导致十分钟汇报深度不足': '张冠李戴（原话词陷阱）：这是拒绝把电动滑板车（e-scooters）纳入对比的原因。',
          '受访者没有配合提供去年市政自行车计数器的客观数据': '概念混淆：计数器数据来自市政公开日志（council logs），并非找乘客索要。',
        },
      ),
      mc(
        '为什么第一位说话人（A）否决了“在大学论坛发线上问卷”的提议？',
        '论坛受众偏年轻学生，会遗漏年长居民和倒班工人',
        [
          '线上问卷难以解释人们骑行选择的真实原因，且缺乏季节波动',
          '论坛受众以高峰期办公室白领为主，无法覆盖校园群体',
          '问卷问题容易带有引导性，必须在周三课前重新写完六道题',
        ],
        'A 指出 university forums mostly reach students under twenty-five, so we’d still miss older residents and shift workers。',
        'i-sem-2',
        {
          '线上问卷难以解释人们骑行选择的真实原因，且缺乏季节波动': '元素错位：客观季节性数据是由市政计数器日志来补足的，而非论坛被否决的原因。',
          '论坛受众以高峰期办公室白领为主，无法覆盖校园群体': '主体反转：高峰期白领是火车站样本的问题，论坛恰恰偏年轻学生。',
          '问卷问题容易带有引导性，必须在周三课前重新写完六道题': '阶段混淆：防引导性试测是两人最终敲定“街头问卷”后的分工任务。',
        },
      ),
      mc(
        '两位同学为什么决定不把电动滑板车（e-scooters）纳入本次对比？',
        '避免选题范围过宽导致十分钟展示流于表面',
        [
          '去年市政日志只记录了自行车数据而没有滑板车记录',
          '校园论坛受访学生很少接触电动滑板车，样本代表性不足',
          '担心在三个街区同时对比两类车会导致周三课前来不及试测',
        ],
        'Dr Evans warned that widening the scope would leave us with too little depth in a ten-minute presentation。',
        'i-sem-3',
        {
          '去年市政日志只记录了自行车数据而没有滑板车记录': '虽听起来合理，但录音并未提及市政日志是否收录滑板车数据（未提及陷阱）。',
          '校园论坛受访学生很少接触电动滑板车，样本代表性不足': '跨要点拼凑：把前文论坛样本局限错误嫁接到了电动滑板车上。',
          '担心在三个街区同时对比两类车会导致周三课前来不及试测': '时间归因错位：录音明确的理由是 10 分钟展示缺乏深度，而非试测时间不够。',
        },
      ),
      gap('Speaker A will clean the council’s public bike-counter ___ tonight. (ONE WORD)', 'spreadsheet', '定位 download and clean the council’s bike-counter spreadsheet。'),
      mc(
        '根据结尾分工，第二位说话人（Maya）接下来要完成什么？',
        '在周三研讨课前起草六道街头问卷题并先找两位同学试测措辞',
        [
          '今晚先下载并清洗去年市政自行车计数器的电子表格',
          '在周三课前先把问卷发到大学论坛并收集二十份回答',
          '今晚整理一份涵盖电动滑板车与自行车的十分钟提纲',
        ],
        'A 负责今晚清洗市政计数器表格（I’ll download and clean...）；B（Maya）答应起草六道街头问卷题并在周三前找两位同学试测措辞。',
        'i-sem-5',
        {
          '今晚先下载并清洗去年市政自行车计数器的电子表格': '人物张冠李戴：清洗电子表格是第一位说话人（A）揽下的活。',
          '在周三课前先把问卷发到大学论坛并收集二十份回答': '旧方案陷阱：论坛问卷方案已被否决，二十份是最初火车站访谈的数字。',
          '今晚整理一份涵盖电动滑板车与自行车的十分钟提纲': '被否决旧信息陷阱：两人已决定排除电动滑板车（keep e-scooters out）。',
        },
      ),
    ],
  },

  // ================= ADVANCED (C1 - C2) =================
  {
    id: 'a-podcast-sleep',
    band: 'advanced',
    genre: 'podcast_interview',
    title: '科学播客访谈：延迟上学与青少年作息研究',
    task: '听一段播客深度访谈，分辨研究发现、混淆变量、实验局限与专家审慎立场（共 5 题）。',
    source: [
      'A: Welcome back to Evidence Matters. Today I’m speaking with sleep researcher Dr Helen Cho about trials that moved secondary school start times fifty minutes later. Helen, headlines claimed test scores soared overnight—is that accurate?',
      'B: Not quite. What we consistently observed was an extra thirty-four minutes of nightly sleep on average, alongside a noticeable drop in first-period lateness and daytime drowsiness. Academic grades did edge upward in two districts, yet separating sleep gains from simultaneous curriculum changes proved much harder.',
      'A: Critics worried teenagers would simply stay up fifty minutes later if school started later.',
      'B: That was our initial concern too. Surprisingly, bedtimes shifted by barely ten minutes, because biological circadian rhythms during adolescence already favour later waking.',
      'A: What about practical pushback from families and transport operators?',
      'B: That’s actually the biggest hurdle. Re-timing shared municipal buses affected primary school routes and after-school sports clubs. So while the physiological benefit is well-supported, rolling out a uniform policy without local transport coordination tends to stall.',
    ].join('\n'),
    items: [
      mc(
        '面对媒体宣称“推迟上学让考试成绩一夜飙升”，Dr Cho 的态度是什么？',
        '认为媒体夸大了涨幅，成绩变化难以与同期课改完全剥离',
        [
          '承认所有学区的成绩均无变化，唯一观测到的是出勤改善',
          '认为成绩上涨主要是由于学生入睡时间提前了三十四分钟',
          '指出成绩提升与推迟上学五十分钟之间已经确立了直接因果',
        ],
        'Not quite ... Academic grades did edge upward in two districts, yet separating sleep gains from simultaneous curriculum changes proved much harder。',
        'a-pod-1',
        {
          '承认所有学区的成绩均无变化，唯一观测到的是出勤改善': '范围反转：有两个学区成绩确有小幅上升（edge upward in two districts）。',
          '认为成绩上涨主要是由于学生入睡时间提前了三十四分钟': '数字偷换：34 分钟是平均增加的睡眠时长，且入睡时间是推迟了约 10 分钟。',
          '指出成绩提升与推迟上学五十分钟之间已经确立了直接因果': '语气过度强化：专家明确说难以剥离同期课改影响，未确立直接因果。',
        },
      ),
      gap('Students gained an average of ___ extra minutes of sleep per night. (write A NUMBER)', '34', '原文 an extra thirty-four minutes of nightly sleep on average。'),
      mc(
        '研究结果如何回应了批评者“青少年只会顺延熬夜五十分钟”的担忧？',
        '入睡时间实际上只推迟了不到十分钟，净睡眠仍明显增加',
        [
          '入睡时间恰好推迟了三十四分钟，因此净睡眠基本持平',
          '开学时间推迟五十分钟后，青少年生物钟反而使入睡提前了十分钟',
          '批评者的担忧在两个试行课改的学区得到了证实',
        ],
        'bedtimes shifted by barely ten minutes, because biological circadian rhythms during adolescence already favour later waking。',
        'a-pod-3',
        {
          '入睡时间恰好推迟了三十四分钟，因此净睡眠基本持平': '数字张冠李戴：34 分钟是新增净睡眠时长，不是入睡延后时长。',
          '开学时间推迟五十分钟后，青少年生物钟反而使入睡提前了十分钟': '方向反转：shifted by barely ten minutes 指微幅推迟了不到 10 分钟，并非提前。',
          '批评者的担忧在两个试行课改的学区得到了证实': '张冠李戴：那两个学区指成绩小幅上升的学区，并非批评者被证实。',
        },
      ),
      mc(
        'Dr Cho 认为该政策大规模推广时面临的最大现实障碍是什么？',
        '与小学公交线路及课后活动错峰协调的交通调度难题',
        [
          '如何在研究中将睡眠收益与同期课程改革的影响剥离开来',
          '说服批评者接受青少年生物钟倾向于晚起的生理事实',
          '消除推迟开学后第一节课迟到率与白天犯困上升的副作用',
        ],
        'That’s actually the biggest hurdle. Re-timing shared municipal buses affected primary school routes and after-school sports clubs。',
        'a-pod-4',
        {
          '如何在研究中将睡眠收益与同期课程改革的影响剥离开来': '干扰陷阱：这是回答媒体标题时提到的研究归因难点，不是政策推广时的最大现实障碍。',
          '说服批评者接受青少年生物钟倾向于晚起的生理事实': '概念偷换：生理收益已得到充分支持（well-supported），不是最大障碍。',
          '消除推迟开学后第一节课迟到率与白天犯困上升的副作用': '方向反转：迟到率和白天犯困是显著下降（noticeable drop），而非上升。',
        },
      ),
      gap('Uniform rollout tends to stall without local ___ coordination. (ONE WORD)', 'transport', '末句 without local transport coordination tends to stall。'),
    ],
  },
  {
    id: 'a-lecture-urban-bees',
    band: 'advanced',
    genre: 'academic_lecture',
    title: '雅思 Part 4 学术讲座：城市屋顶花园与野生授粉昆虫',
    task: '听一段学术专题讲座（对标 IELTS Listening Part 4），完成研究背景、方法缺陷、发现与结论边界共 5 题。',
    source: [
      'In today’s ecology lecture, I want to examine whether urban rooftop gardens genuinely support wild pollinator diversity, or merely act as short-term feeding stops.',
      'Early surveys in European cities produced encouraging headlines: rooftops planted with native wildflowers attracted nearly twice as many bee species as conventional gravel roofs. However, ecologists soon noticed a methodological flaw. Counting insects visiting flowers tells us where bees forage, not whether they can actually nest and reproduce there.',
      'To test survival across generations, a three-year field study in Bristol monitored forty rooftops alongside nearby street-level parks. Researchers discovered that solitary bees thrived on rooftops below five storeys, whereas higher roofs exposed insects to strong wind gusts and extreme summer heat.',
      'Even more unexpectedly, installing commercial honeybee hives on the same roofs reduced wild solitary bee abundance by almost a third, likely because dense honeybee colonies outcompeted native species for limited pollen.',
      'The takeaway for urban planners is nuanced: planting diverse native flora on lower roofs helps, yet adding managed beehives in the name of conservation can inadvertently undermine the very wild populations cities hope to protect.',
    ].join('\n\n'),
    items: [
      mc(
        '早期欧洲城市屋顶花园调查暴露出的研究方法局限是什么？',
        '只统计了访花觅食的昆虫数量，未能检验它们能否筑巢繁衍',
        [
          '只追踪了五层楼以上的屋顶，忽略了街道旁公园的对照组',
          '没有同时记录商业蜜蜂蜂箱和本土野花的 Pollen 花粉余量',
          '样本把常规碎石屋顶误统计为种植本土野花的屋顶',
        ],
        'Counting insects visiting flowers tells us where bees forage, not whether they can actually nest and reproduce there。其余项均错位拼接了后续布里斯托三年研究的内容。',
        'a-lec-1',
        {
          '只追踪了五层楼以上的屋顶，忽略了街道旁公园的对照组': '错位陷阱：楼层高度对比与街边公园对照是后续 Bristol 研究的设计，不是早期欧洲调查的局限。',
          '没有同时记录商业蜜蜂蜂箱和本土野花的 Pollen 花粉余量': '错位陷阱：商业蜂箱竞争花粉是 Bristol 实验里的意外发现。',
          '样本把常规碎石屋顶误统计为种植本土野花的屋顶': '事实曲解：早期调查正是把野花屋顶与传统碎石屋顶进行了对比。',
        },
      ),
      gap('The Bristol field study lasted ___ years across forty rooftops. (write A NUMBER)', '3', '定位 a three-year field study in Bristol。'),
      mc(
        '为什么五层楼以上的屋顶花园对独居野蜂不太友好？',
        '高空强阵风与夏季极端高温不利于生存',
        [
          '高层屋顶加装了过多商业蜂箱并导致花粉枯竭',
          '高层屋顶缺乏本土野花，只铺设了传统碎石',
          '街道层面的公园分散了高层屋顶独居野蜂的觅食量',
        ],
        'higher roofs exposed insects to strong wind gusts and extreme summer heat。',
        'a-lec-3',
        {
          '高层屋顶加装了过多商业蜂箱并导致花粉枯竭': '因果张冠李戴：蜂箱是在“同一屋顶”上进行的另一项变量测试，并非高层不适居的直接原因。',
          '高层屋顶缺乏本土野花，只铺设了传统碎石': '原话词拼凑：碎石屋顶是早期调查里的常规对照组。',
          '街道层面的公园分散了高层屋顶独居野蜂的觅食量': '关系臆断：街边公园在文中只是对比监测组，未说它会抢走高层蜂源。',
        },
      ),
      mc(
        '在同一屋顶加装商业蜜蜂蜂箱（honeybee hives）带来了什么意外后果？',
        '密集蜂群争夺有限花粉，导致野生独居蜂数量下降近三分之一',
        [
          '使该屋顶记录到的野生蜂类物种数达到了传统碎石屋顶的两倍',
          '显著提升了独居野蜂在五层以上高楼屋顶的跨代繁殖率',
          '虽然减少了本土野花数量，但并未影响独居野蜂的种群规模',
        ],
        'reduced wild solitary bee abundance by almost a third, likely because dense honeybee colonies outcompeted native species for limited pollen。',
        'a-lec-4',
        {
          '使该屋顶记录到的野生蜂类物种数达到了传统碎石屋顶的两倍': '原话词陷阱：“nearly twice as many bee species”是早期调查中“野花屋顶 vs 碎石屋顶”的结果，不是加蜂箱的结果。',
          '显著提升了独居野蜂在五层以上高楼屋顶的跨代繁殖率': '方向反转：蜂箱压低而非提升了独居野蜂数量。',
          '虽然减少了本土野花数量，但并未影响独居野蜂的种群规模': '对象错误：下降近三分之一的是野生独居蜂，而非野花数量。',
        },
      ),
      gap('Dense honeybee colonies competed with native species for limited ___. (ONE WORD)', 'pollen', '定位 outcompeted native species for limited pollen。'),
    ],
  },
  {
    id: 'a-lecture-ocean-noise',
    band: 'advanced',
    genre: 'academic_lecture',
    title: '雅思 Part 4 学术讲座：航运减速与海洋声学监测',
    task: '听一段海洋声学学术讲座，追踪研究问题、干预措施、数据反差与政策启示（共 5 题）。',
    source: [
      'Moving to marine acoustics, let’s look at how commercial shipping noise affects coastal whale communication and what voluntary speed reductions can realistically achieve.',
      'Low-frequency engine rumble travels hundreds of kilometres underwater, overlapping directly with the vocal range whales use to locate mates and coordinate foraging. In 2017, port authorities near Vancouver invited container vessels to slow from eighteen knots to eleven knots across a forty-kilometre shipping lane.',
      'Hydrophones placed along the seabed recorded an immediate forty-seven percent drop in underwater sound intensity during the trial—roughly halving acoustic masking. Yet critics pointed out an unforeseen trade-off: slower ships spent longer inside the corridor, extending the duration of each passing noise event.',
      'When bioacousticians weighed both factors, the net benefit remained strongly positive because peak intensity dropped below the threshold that disrupts whale calls. Still, compliance depended heavily on port-fee rebates; once financial discounts paused during a winter pilot, participation fell from eighty percent to barely thirty-five percent.',
      'Consequently, researchers conclude that acoustic gains are technically achievable, provided economic incentives remain built into port tariffs rather than relying on goodwill alone.',
    ].join('\n\n'),
    items: [
      mc(
        '商船低频引擎噪音为什么会干扰近海鲸鱼？',
        '其频率范围与鲸鱼寻找配偶及协同觅食的发声频段直接重叠',
        [
          '低频震动缩短了单次船只通过 40 公里航道的总时长',
          '引擎噪音使海底水听器测得的声强信号直接翻倍',
          '低频声波只在港口暂停费用折扣后的冬季才能远距离传播',
        ],
        'overlapping directly with the vocal range whales use to locate mates and coordinate foraging。',
        'a-ocean-1',
        {
          '低频震动缩短了单次船只通过 40 公里航道的总时长': '方向与概念混淆：减速才会拉长通过航道的持续时间。',
          '引擎噪音使海底水听器测得的声强信号直接翻倍': '原话词陷阱：减速实验是让海底声强“减半”（roughly halving acoustic masking，降 47%）。',
          '低频声波只在港口暂停费用折扣后的冬季才能远距离传播': '跨段落拼凑：冬季港口费暂停影响的是船只自愿减速参与率，不是声波物理规律。',
        },
      ),
      gap('Vessels were invited to slow from eighteen knots to ___ knots. (write A NUMBER)', '11', '原文 slow from eighteen knots to eleven knots。'),
      mc(
        '批评者指出船只减速带来的意外权衡（trade-off）是什么？',
        '船只停留在航道内的时间变长，拉长了单次噪音持续时长',
        [
          '船只减速至 11 节后峰值声强仍高于干扰鲸鱼交流的阈值',
          '减速导致参与率从 80% 骤降至 35%，无法覆盖 40 公里航道',
          '船只减速仅能减少 11% 的水下声强，整体净效益为负',
        ],
        'slower ships spent longer inside the corridor, extending the duration of each passing noise event。注意整体净收益（net benefit）依然为正。',
        'a-ocean-3',
        {
          '船只减速至 11 节后峰值声强仍高于干扰鲸鱼交流的阈值': '事实反转：声强降幅让峰值跌破了干扰阈值（dropped below the threshold）。',
          '减速导致参与率从 80% 骤降至 35%，无法覆盖 40 公里航道': '因果张冠李戴：参与率骤降是冬季暂停港口费折扣（rebates paused）的结果。',
          '船只减速仅能减少 11% 的水下声强，整体净效益为负': '数字与结论双错：11 是航速节数，声强降了 47%，净效益仍为 strongly positive。',
        },
      ),
      mc(
        '冬季试点暂停港口费折扣（port-fee rebates）后发生了什么？',
        '船只自愿减速的参与率从 80% 骤降至仅约 35%',
        [
          '水下声强强度从下降 47% 恶化为上升 35%',
          '集装箱船只得把航速从 11 节临时提至 40 节',
          '由于缺乏经济激励，整体声学实验被证实技术上不可行',
        ],
        'once financial discounts paused during a winter pilot, participation fell from eighty percent to barely thirty-five percent。',
        'a-ocean-4',
        {
          '水下声强强度从下降 47% 恶化为上升 35%': '概念混淆：35% 是暂停折扣后的船只参与率，不是声强涨幅。',
          '集装箱船只得把航速从 11 节临时提至 40 节': '数字张冠李戴：40 是航道长度（40 公里），原航速是 18 节。',
          '由于缺乏经济激励，整体声学实验被证实技术上不可行': '结论反转：研究员明确说 acoustic gains are technically achievable，前提是保留经济激励。',
        },
      ),
      gap('Researchers argue acoustic gains require economic ___ built into port tariffs. (ONE WORD)', 'incentives', '末句 provided economic incentives remain built into port tariffs。'),
    ],
  },
  {
    id: 'a-podcast-archive',
    band: 'advanced',
    genre: 'podcast_interview',
    title: '历史与数据播客：口述史与地方档案的偏差',
    task: '听一段历史学家访谈，区分一手档案与口述回忆的盲区、样本偏差及交叉核验方法（共 5 题）。',
    source: [
      'A: In our series on local history, historian Prof. David Mensah joins us to discuss why town archives and residents’ oral memories so often disagree. David, which source should we trust more?',
      'B: Neither deserves blind trust—they have complementary blind spots. Official municipal ledgers are meticulous about property tax, licences, and formal closures, yet they almost never record informal street trade or how families adapted day to day.',
      'A: So oral history fills that human gap?',
      'B: It does, provided we remember that memory is reconstructed years after the fact. When we interviewed former factory workers about a 1984 closure, several compressed two separate strikes into a single dramatic winter. Checking payroll slips showed the strikes actually occurred eighteen months apart.',
      'A: Does that make their interviews unreliable?',
      'B: Not at all. The chronological slip revealed how strongly the second strike reshaped people’s emotional memory of the whole decade. Good historical work doesn’t discard oral testimony for a date error; it triangulates letters, payroll records, and interviews to ask why the discrepancy arose in the first place.',
    ].join('\n'),
    items: [
      mc(
        'Prof. Mensah 认为官方市政账簿（municipal ledgers）的主要盲区是什么？',
        '极少记录非正式街头贸易及家庭日常应对方式',
        [
          '只保存了亲历者的情感回忆而缺少房产税与执照记录',
          '把相隔 18 个月的两次正式停业合并记在同一年',
          '比口述访谈更容易在多年之后发生时间线重构偏差',
        ],
        'Official municipal ledgers are meticulous about property tax, licences, and formal closures, yet they almost never record informal street trade or how families adapted day to day。',
        'a-arch-1',
        {
          '只保存了亲历者的情感回忆而缺少房产税与执照记录': '主体反转：房产税与执照正是市政账簿记得最细的部分。',
          '把相隔 18 个月的两次正式停业合并记在同一年': '张冠李戴：合并两次罢工记忆的是受访工人的口述回忆，不是官方账簿。',
          '比口述访谈更容易在多年之后发生时间线重构偏差': '对象混淆：记忆重构偏差是口述史（oral history）的特点。',
        },
      ),
      mc(
        '采访 1984 年工厂关闭亲历者时，研究人员发现了什么记忆偏差？',
        '多位受访者把间隔 18 个月的两次罢工压缩成了同一个冬天',
        [
          '受访者把 1984 年的正式关厂和另一家商店的执照注销弄混了',
          '工人在回忆中漏掉了第二次罢工，只记得第一次温和抗议',
          '官方工资单漏记了第二次罢工，必须依赖私人书信才能还原',
        ],
        'compressed two separate strikes into a single dramatic winter. Checking payroll slips showed the strikes actually occurred eighteen months apart。',
        'a-arch-2',
        {
          '受访者把 1984 年的正式关厂和另一家商店的执照注销弄混了': '原话词拼凑：执照注销属于市政账簿内容，不是受访者的记忆错位。',
          '工人在回忆中漏掉了第二次罢工，只记得第一次温和抗议': '事实偏差：并非漏掉第二次，而是把两次压缩成了一次，且第二次深刻塑造了情绪记忆。',
          '官方工资单漏记了第二次罢工，必须依赖私人书信才能还原': '反证反转：正是工资单（payroll slips）揭示了两次罢工实际间隔 18 个月。',
        },
      ),
      gap('Payroll slips showed the two strikes actually took place ___ months apart. (write A NUMBER)', '18', '定位 eighteen months apart。'),
      mc(
        '对于口述史中出现的日期记忆偏差，Prof. Mensah 主张如何处理？',
        '结合书信、工资单与访谈交叉印证，并探究这种偏差背后的情感动因',
        [
          '以工资单日期校正口述笔录后，将带有情绪偏差的访谈段落剔除',
          '在探讨 1984 年经济背景时优先采纳口述日期，暂缓核查官方账簿',
          '把市政账簿视作客观唯一基准，口述访谈仅用来补充街头物价明细',
        ],
        'Good historical work doesn’t discard oral testimony for a date error; it triangulates letters, payroll records, and interviews to ask why the discrepancy arose in the first place。',
        'a-arch-4',
        {
          '以工资单日期校正口述笔录后，将带有情绪偏差的访谈段落剔除': '观点反转：教授明确主张不要因日期误差丢弃（doesn’t discard）口述证言。',
          '在探讨 1984 年经济背景时优先采纳口述日期，暂缓核查官方账簿': '方法反转：教授强调两者都有盲区，不能盲信任何单一来源（neither deserves blind trust）。',
          '把市政账簿视作客观唯一基准，口述访谈仅用来补充街头物价明细': '既违背交叉印证原则，又曲解了口述史在理解情绪记忆上的价值。',
        },
      ),
      gap('Historians cross-check letters, interviews, and ___ records. (ONE WORD)', 'payroll', '定位 triangulates letters, payroll records, and interviews。'),
    ],
  },
];

export function scenariosForBand(level: Level): ListeningScenario[] {
  const band: ListeningScenario['band'] = ['Pre-A1', 'A1', 'A2'].includes(level)
    ? 'foundation'
    : ['B1', 'B2'].includes(level)
      ? 'intermediate'
      : 'advanced';
  const primary = LISTENING_BANK.filter((s) => s.band === band);
  // Blend adjacent band scenarios so learners have a rich, non-repeating pool of 8-10 distinct recordings per level
  const adjacent =
    band === 'foundation'
      ? LISTENING_BANK.filter((s) => s.band === 'intermediate')
      : band === 'intermediate'
        ? LISTENING_BANK.filter((s) => s.band === 'advanced' || s.band === 'foundation')
        : LISTENING_BANK.filter((s) => s.band === 'intermediate');
  return [...primary, ...adjacent];
}
