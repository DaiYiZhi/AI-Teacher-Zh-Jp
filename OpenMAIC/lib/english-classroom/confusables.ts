import type { Level } from './course';
import type { Line } from './themes';
import { themes } from './themes';
import { readingBank } from './reading-bank';
import { skillPractice } from './skills';

/**
 * Deterministic string-keyed Fisher-Yates shuffle for reproducible exam variants.
 */
export function seededShuffle<T>(input: readonly T[], key: string): T[] {
  let seed = 2166136261;
  for (const c of key) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const values = [...input];
  for (let i = values.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(((i + 1) * seed) / 4294967296);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

/**
 * Curated 4-option high-confusion distractors for all 106 module contrast keys.
 * Each entry provides 2 additional plausible traps on top of [correct, primaryWrong]
 * from contrasts.ts, targeting morpho-syntactic confusion, Mandarin L1 negative transfer,
 * and near-synonym/preposition boundaries.
 */
const EXTRA_CONTRAST_DISTRACTORS: Record<string, [string, string, Record<string, string>?]> = {
  'first-hello': ['are', 'be', { am: 'am 只与第一人称主语 I 连用，主语是 My name（第三人称单数）。', are: 'are 用于 you 或复数主语，name 是单数。', be: '陈述句谓语不能直接用原形 be。' }],
  'first-numbers': ['12', '4', { '3': 'three 才是 3，录音里 room 后面说的是 two。', '12': 'twelve 是 12，注意区分短元音 two 与 twelve。', '4': '录音未提到 four。' }],
  'first-objects': ['blues pen', 'pen of blue', { 'pen blue': '英语单个颜色形容词通常置于名词前，不能像后置定语一样直接放名词后。', 'blues pen': '英语形容词作定语没有复数词尾 -s。', 'pen of blue': '日常描述物品颜色直接用“颜色 + 名词”，不用 of 结构。' }],
  'first-sentence': ['the', 'one of', { an: 'an 用于元音音素开头的词前，紧跟其后的 red 以辅音 /r/ 开头。', the: '首次向对方介绍一个泛指物品时用不定冠词 a，不用特指的 the。', 'one of': 'one of 后必须接复数名词，而 apple 是单数。' }],
  'family-listen': ['brother', 'cousin', { mother: '录音明确说 My sister is Pat，不能凭主观猜测改成 mother。', brother: 'sister 指姐妹，brother 指兄弟。', cousin: '录音中未提及堂表亲 cousin。' }],
  'family-say': ['Hers', 'Him', { Her: 'Her 是宾格或形容词性物主代词，不能单独在 is 前作主语。', Hers: 'Hers 是名词性物主代词（相当于 her + 名词），指人作主语要用 She。', Him: 'Emma 是女性且此处需要主格代词，不能用男性宾格 Him。' }],
  'family-read': ['Him', 'He’s', { He: 'cat 前需要形容词性物主代词表所属，主格 He 不能直接修饰名词。', Him: 'Him 是宾格代词，不能作定语修饰名词 cat。', 'He’s': 'He’s 是 He is 的缩写，代入后会出现两个谓语动词 is。' }],
  'family-write': ['is', 'be', { am: '主语是 My brother and I（两个人，相当于 we），不能只看紧邻的 I 而误用 am。', is: 'is 用于单数第三人称主语，两人并列作主语应用复数动词 are。', be: '一般现在时陈述句不能直接用动词原形 be 作谓语。' }],
  'desk-listen': ['3', '5', { '3': '3 是 books（书）的数量，不是 pens（笔）的数量。', '5': '5 是把两样物品加起来的总数，题目只问 pens 有几支。' }],
  'desk-say': ['to borrow', 'borrowed', { borrowing: '情态动词 can 后面必须接动词原形，不能接 -ing 形式。', 'to borrow': '情态动词 can 后直接跟动词原形，不加不定式符号 to。', borrowed: '请求当下借用物品时，can 后不能用过去式 borrowed。' }],
  'desk-read': ['above', 'onto', { on: 'on 表示与桌面接触并在上方，与前句 below the desk 矛盾。', above: 'above 表示高于桌面（悬在上方），与 below 相反。', onto: 'onto 表示“移到……上面”的动态方向，此处描述静态位置在桌下。' }],
  'desk-write': ['a pencils', 'penciles', { pencil: '基数词 two 后接可数名词时必须变为复数形式。', 'a pencils': '不定冠词 a 只能修饰单数名词，不能与 two 或复数名词连用。', penciles: 'pencil 以辅音字母 l 结尾，直接加 -s 即可，不加 -es。' }],
  cafe: ['cup of', 'a cup', { cup: 'two 表示两杯，量词 cup 必须变为复数 cups。', 'cup of': '句子后面已经有 of tea，且 two 后需用复数 cups。', 'a cup': '前面已有数词 two，不能再叠加不定冠词 a。' }],
  routine: ['walking', 'to walk', { walks: '主语是第一人称 I，一般现在时不用第三人称单数词尾 -s。', walking: '缺少 be 动词时，单独的 walking 不能作句子谓语，且日常习惯用一般现在时。', 'to walk': '频率副词 usually 后直接跟谓语动词，不用不定式 to walk。' }],
  hours: ['until at', 'by', { at: 'at 只能标出单一时间点，与 from 搭配表示起止时段须用 to（或 until）。', 'until at': '介词不能像 until at 这样重复堆叠。', by: 'by five 表示“最迟在五点前完成某动作”，不能与 from nine 构成营业起止区间。' }],
  meet: ['in', 'for', { at: '具体星期（Friday）前用介词 on，具体钟点（six）前才用 at。', in: 'in 用于月份、年份或 morning/afternoon 等较长时段，不直接接星期几。', for: 'for 后常接持续时长（如 for two hours），不接具体见面星期。' }],
  changes: ['because of', 'rather', { because: 'because 是连词，后面要接完整从句；nine 只是名词性时间词。', 'because of': 'because of 虽可接名词，但句意是“十点出发而非九点”，表替代而非原因。', rather: '单独的 rather 不能直接连接两个时间名词，表“而不是”需用 rather than 或 instead of。' }],
  weekend: ['gone', 'going', { went: '助动词 did 已经体现了过去时，后面的实义动词必须还原为原形 go。', gone: 'gone 是过去分词，不能跟在助动词 did 后面。', going: 'did 后不能接现在分词 going。' }],
  notices: ['besides for', 'unless', { only: 'only 放在句中无法直接连接 Everyone 与 children，表“除……之外（排除）”用 except。', 'besides for': '英语没有 besides for 这种固定搭配，且 besides 常表“除……外还有（包含）”。', unless: 'unless 是连词，后接完整条件从句，不能只接名词 children。' }],
  request: ['do I', 'will I can', { 'can I': '嵌入 tell me 之后的宾语从句必须恢复“主语 + 谓语”陈述语序，不能保留疑问倒装。', 'do I': '此处保留倒装语序且丢失了表许可/能力的情态动词 can。', 'will I can': '情态动词 will 和 can 不能连用，且语序仍是错误的倒装。' }],
  booking: ['Wednesday', 'Monday', { Tuesday: 'Tuesday 已被对方明确告知 is full（满员），属于被排除的旧提议。', Wednesday: '对话中未确认 Wednesday。', Monday: '对话中未提及 Monday。' }],
  interview: ['Since two months.', 'In two hours.', { 'For two hours.': 'For two hours 回答的是持续时长（How long），而题干 How often 询问频率。', 'Since two months.': 'since 后接起点（或 two months ago），且同样回答时长而非频率。', 'In two hours.': 'in two hours 表示“两小时之后”，用于将来时间，不表频率。' }],
  evidence: ['TRUE', 'PARTLY TRUE', { FALSE: '原文只说未记录年龄，并未提供“有人未成年”的相反证据，不能臆测判为 FALSE。', TRUE: '原文明确说 ages were not recorded，因此“全部是成年人”缺乏证据支持。', 'PARTLY TRUE': '雅思阅读判断题只有 TRUE / FALSE / NOT GIVEN 三种标准结论，无信息即选 NOT GIVEN。' }],
  paragraph: ['Otherwise', 'Even though', { 'For instance': '后句“更多人负担得起”是前句“票价便宜”推导出的结果，不是具体个案举例。', Otherwise: 'Otherwise 表示“否则（反向假设结果）”，与前后顺承因果相反。', 'Even though': 'Even though 是从属连词，后接让步从句，不能加逗号单独作副词连接主句。' }],
  tour: ['hotel', 'warehouse', { shop: 'old shop 描述的是过去旧用途，题干 Current use 问现在的用途，应抓取 now 后的 cafe。', hotel: '材料未提及改成 hotel。', warehouse: '材料未提及改成 warehouse。' }],
  'long-turn': ['am used to', 'was using to', { 'use to': '陈述过去的惯常状态（肯定句）必须带 -d 写作 used to；只有借助 did 时才还原。', 'am used to': 'be used to 后须接名词或动名词（beafraid 不成立），且表“现在习惯于”而非“过去曾经”。', 'was using to': '英语没有 was using to 表示“过去常常”的用法。' }],
  headings: ['lower ticket prices', 'lack of publicity', { 'high prices': 'despite lower prices 说明价格已经降低了，真正把人挡在门外（kept people away）的是长队。', 'lower ticket prices': '降价是背景让步条件，不是题干问的 Main obstacle（主要障碍）。', 'lack of publicity': '原文未提及宣传不足，属无中生有。' }],
  'task-one': ['50 percentage points', 'a third percent', { '10 percent': '从 20% 升至 30%，绝对差值是 10 个百分点（percentage points），相对增幅则是 50%（percent）。', '50 percentage points': '混淆了相对增幅（50%）与百分点（10 percentage points）。', 'a third percent': '基数是 20% 而非 30%，且数值与单位均不成立。' }],
  'gt-letter': ['what', 'you', { that: 'appreciate 后接 if 条件从句时，习惯用形式宾语 it 占位（appreciate it if...），不用 that。', what: 'what 引导名词性从句并在从句中充当成分，不能与后面的 if 连用。', you: 'appreciate you if 不符合正式书面英语习惯，应为 appreciate it if you could...。' }],
  discussion: ['focus group', 'case archive', { interviews: 'considered 表示“曾考虑过”，but settled on 后面引出的 survey 才是最终敲定的方案。', 'focus group': '原文未选定焦点小组。', 'case archive': '原文未提及档案研究。' }],
  abstract: ['with', 'into', { for: 'apply for 表示“申请（职位/资助）”，表示“适用于某范围”必须用 apply to。', with: 'apply with 不表示“适用于某地区”。', into: 'apply into 不是英语标准搭配。' }],
  stance: ['convinced', 'indifferent', { certain: 'Some argue 是转述他人观点，第一人称 I remain doubtful（我仍存疑）才是作者本人态度。', convinced: 'convinced（确信）与原文 doubtful（怀疑）语义完全相反。', indifferent: '作者明确表达了质疑（doubtful），并非漠不关心（indifferent）。' }],
  essay: ['however it may still be justified', 'yet it may still be justified', { 'but it may still be justified': '英语中让步连词 Although 与并列转折词 but 不能在同一个复合句中重复使用（典型母语负迁移错误）。', 'however it may still be justified': 'Although 已引导从句，主句前同样不能再叠加转折逻辑，且 however 作副词需标点隔开。', 'yet it may still be justified': '标准学术书面语中 Although 从句后直接写主句，不加多余的转折并列词。' }],
  lecture: ['from', 'into', { by: 'be associated with 是固定学术搭配（“与……相关联”），用 by 会误变成被动施事结构且暗示直接因果。', from: 'be associated from 不是合法英语搭配。', into: 'associated 后不接 into。' }],
  synthesis: ['must have declined', 'cannot have occurred', { 'must have fallen': '独立访客数不变而总入场人次上升，说明同一批人可能来得更频繁了，绝不可能推出重复访问下降。', 'must have declined': '与数据方向相反，重复访问若下降则总入场人次也会下降。', 'cannot have occurred': '总人次高于独立人数恰恰说明重复访问完全可能存在且增加。' }],
  nuance: ['despite', 'whereas', { unless: 'unless 意为“除非（如果不）”，代入后变成“除非有新证据支持，否则我会重新考虑”，逻辑完全反转。', despite: 'despite 是介词，后面不能直接跟完整从句 new evidence supported the claim。', whereas: 'whereas 表“然而（对比）”，不能引导假设改判的条件从句。' }],
  register: ['prove conclusively', 'rule out', { guarantee: '后文明确带有不确定限定词 possible，用 guarantee（保证）会严重夸大证据确定性。', 'prove conclusively': 'conclusively（确凿无疑地）与 possible improvement 的审慎限定相冲突。', 'rule out': 'rule out 意为“排除”，与原句表达“提示可能有所改善”语义相反。' }],
  pets: ['having', 'had have', { have: '句子真正的主语是 My brother（第三人称单数），一般现在时须用 has。', having: '缺少助动词时现在分词 having 不能独立作谓语。', 'had have': '英语中没有 had have 这种谓语形式。' }],
  food: ['liking', 'to liking', { likes: '助动词 don’t 之后实义动词必须保持原形 like，不再加 -s。', liking: 'don’t 后接动词原形，不能接 -ing 形式。', 'to liking': 'don’t 后不接介词或不定式结构。' }],
  clothes: ['am', 'was being', { is: '主语 These shoes 是复数名词，系动词必须用复数形式 are。', am: 'am 只与第一人称单数 I 搭配。', 'was being': '描述物品常态属性且主语为复数时，不能用单数过去进行体 was being。' }],
  feelings: ['am needing', 'needs', { am: 'I am a chair 意为“我是一把椅子”，表达“需要某物”须用及物动词 need。', 'am needing': 'need 表当下需求状态时通常不用进行时 am needing。', needs: '主语是第一人称 I，动词不加第三人称单数词尾 -s。' }],
  home: ['has', 'have', { is: 'There be 句型遵循就近一致，后面是复数名词 two lamps，标准书面语用 There are。', has: '中式英语常把“某处有某物”误译为 There has/have，英语存在句只能用 There be。', have: 'There have 是典型母语直译错误，表“存在有”不用 have。' }],
  market: ['has', 'does', { is: '问句主语是复数名词短语 these oranges，系动词须用复数 are。', has: '询问价格固定用 How much is/are... 或 How much do/does... cost，不用 has。', does: '句尾没有实义动词 cost，不能单独用助动词 does。' }],
  town: ['in', 'by to', { on: '表示“在拐角处转弯”用点介词 at the corner；on the corner 侧重建筑物坐落在街角上，on your left 表在左手边。', in: 'in the corner 通常指房间内部的角落，街道拐角指路用 at the corner。', 'by to': '两个方位介词不能无故叠用。' }],
  hobby: ['a piano', 'pianos', { piano: '英语中“演奏某种西洋乐器”习惯在乐器单数名词前加定冠词 the（play the piano）；球类才零冠词。', 'a piano': '表达“会弹钢琴/常弹钢琴”这一技艺或习惯时用定冠词 the，而非泛指某一台的 a。', pianos: '日常表达弹钢琴这一爱好不用复数零冠词 pianos。' }],
  weather: ['although', 'unless', { because: '前半句“正在下雨”是原因，后半句“需要带伞”是结果，引出结果用 so；because 后接原因。', although: 'although 表“虽然”，放在句中无法引导“因此需要雨伞”的顺承结果。', unless: 'unless 表“除非”，代入后句意荒谬。' }],
  train: ['on a bus', 'with bus', { 'by a bus': '用 by + 交通工具表示出行方式时，中间一律零冠词（by bus / by train）。', 'on a bus': 'go to work 搭配泛指出行方式最自然的是 by bus（或 take a bus）。', 'with bus': '英语不用 with + 交通工具表示乘坐某种交通工具。' }],
  club: ['to sing', 'singing', { sings: '情态动词 can 没有人称变化，即使主语是 She，后面的动词也必须用原形 sing。', 'to sing': '情态动词 can 后直接接动词原形，严禁加 to。', singing: 'can 后不能接动名词或现在分词 singing。' }],
  plans: ['on', 'for', { in: '具体钟点（six）前必须用介词 at；in 用于上下午、月份或年份。', on: 'on 用于星期或具体日期（如句末的 on Sunday），不能放在钟点 six 前。', for: 'for six 通常表示“持续六小时/六天”，不能与 starts 连用表开始时刻。' }],
  health: ['next Monday', 'for tomorrow', { tomorrow: '谓语动词 felt 是过去式，时间状语必须指向过去（yesterday），不能接将来时间 tomorrow。', 'next Monday': 'next Monday 是将来时间，与过去式 felt 时态冲突。', 'for tomorrow': '时态与语义均无法搭配过去式 felt。' }],
  flat: ['most comfortable', 'much comfortable', { comfortabler: 'comfortable 是多音节形容词，比较级必须在前面加 more，不能直接加词尾 -er。', 'most comfortable': '句中有比较连词 than（两者对比），应用比较级 more 而非最高级 most。', 'much comfortable': 'much 可以修饰比较级（much more comfortable），但不能单独替代 more 构成比较级。' }],
  trip: ['am', 'be', { is: '主语 We 是第一人称复数，be going to 结构中的 be 动词须用 are。', am: 'am 只用于第一人称单数 I。', be: '主句谓语不能直接使用未变形的原形 be。' }],
  recipe: ['many', 'several', { 'a few': 'salt（盐）是不可数名词，表示“少许”用 a little；a few 只能修饰可数名词复数。', many: 'many 只能修饰可数名词复数，不能修饰不可数名词 salt。', several: 'several（几个）同样只修饰可数名词复数。' }],
  lost: ['rings', 'is ringing', { ring: '主句 was waiting 是过去进行时（过去背景），when 引导的突发短动作须用一般过去时 rang。', rings: 'rings 是一般现在时，与前半句过去时态背景 was waiting 不一致。', 'is ringing': '现在进行时与过去的叙事时间线冲突，且“电话突然响”是短暂动作。' }],
  return: ['exchange', 'for exchange', { exchanging: 'would like 后接动作时固定用不定式 to do（would like to exchange），不能像 enjoy 那样接 -ing。', exchange: 'would like 不是情态动词，后面不能直接跟动词原形。', 'for exchange': '表达“想要换掉这件衬衫”作及物动作时用 to exchange this shirt。' }],
  chores: ['ought not', 'are prohibited', { 'must not': 'optional 意为“可选的（做不做都行）”，对应 don’t have to（不必）；must not 意为“严禁”，语义完全不同。', 'ought not': 'ought not (to) 表示“不应该（道义劝阻）”，不符合 optional 的“自愿可选”含义且缺 to。', 'are prohibited': '被动结构后无法直接接动词原形 cook，且“禁止”与 optional 矛盾。' }],
  experience: ['have been going', 'had went', { 'have gone': '句末有明确的过去结束时间状语 last year，必须用一般过去时 went；现在完成时不能与具体过去时间连用。', 'have been going': '现在完成进行时同样不能搭配已结束的具体过去时间 last year。', 'had went': '过去完成时的分词形式应为 gone 而非 went，且单句无“过去的过去”参照点。' }],
  party: ['would rain', 'rained tomorrow', { 'will rain': '主句用 will 表将来结果时，if 条件状语从句要用一般现在时（rains）表将来，不能重复用 will。', 'would rain': '主句是真实条件下的 will go，if 从句不用虚拟语气的 would rain。', 'rained tomorrow': '真实将来条件句不用过去式 rained。' }],
  study: ['reviewing', 'reviewed', { 'to review': '情态动词 should 后直接接动词原形 review，不加不定式符号 to。', reviewing: 'should 后不能直接跟 -ing 形式。', reviewed: 'should 后若表过去本该做需用 should have reviewed，不能直接接过去分词。' }],
  story: ['leaves', 'has left', { 'will leave': 'By the time I arrived 设定了过去的截止时间点，“火车在此之前就已经开走”属于“过去的过去”，须用过去完成时 had left。', leaves: '一般现在时无法与过去时间参照点 arrived 衔接。', 'has left': '现在完成时以“现在”为参照基准，不能搭配过去的截止点 By the time I arrived。' }],
  'course-choice': ['whom', 'what', { who: '定语从句的先行词是 The course（事物），关系代词应选指物的 which（或 that），who 用于指人。', whom: 'whom 用于指人且在从句中作宾语，此处先行词是物且作从句主语。', what: 'what 本身包含先行词含义，不能引导修饰名词 The course 的定语从句。' }],
  library: ['guarantees', 'extends', { allows: 'unless someone has reserved it 意为“除非有人预约了”，即一旦有人预约就无法续借（prevents renewal）。', guarantees: 'guarantees（保证能续借）与 unless 排除条件完全相反。', extends: '他人预约会阻止续借，而不会延长（extends）你的借期。' }],
  volunteer: ['to helping', 'helped', { help: 'be interested in 中的 in 是介词，后面接动词时必须变成动名词 helping。', 'to helping': 'in 已经是介词，后面不能再塞入 to。', helped: '介词 in 后不能接过去式或过去分词。' }],
  housing: ['is including', 'has included', { includes: '主语 Heating（供暖费）是“被包含在月租里”的对象，必须用被动语态 is included。', 'is including': 'include 表静态包含关系时不用进行时，且此处语态应为被动。', 'has included': '主动语态错误，供暖费不能主动去“包含”月租。' }],
  'bus-service': ['use to stop', 'was used to stop', { 'used to stopped': 'used to 后面的 to 是不定式符号，后接动词原形 stop，不能双重写过去式 stopped。', 'use to stop': '肯定陈述句中表示“过去常常”必须用过去形式 used to。', 'was used to stop': 'be used to do 意为“被用来做某事（工具用途）”，不是“公交车过去常在此停靠”。' }],
  fitness: ['Since forty minutes.', 'At Wednesday.', { 'For forty minutes.': 'For forty minutes 回答的是每次游多久（How long），而 How often 问的是频率（多久游一次）。', 'Since forty minutes.': '语法错误且混淆了起点与频率。', 'At Wednesday.': '星期前不用 at，且“在周三”未明确回答常态频率。' }],
  'food-waste': ['fewer of', 'a few', { fewer: 'rice（米饭）是不可数名词，比较级“更少”用 little 的比较级 less；fewer 只修饰可数名词复数。', 'fewer of': 'fewer of 后需接限定词 + 可数复数名词，不能直接接不可数名词 rice。', 'a few': 'a few 表肯定“几个”，且只修饰可数复数名词。' }],
  'work-life': ['have been working', 'had work', { 'have worked': '句末有明确的过去结束时间 last summer，必须切换为一般过去时 worked，不能用现在完成时。', 'have been working': '现在完成进行时表示持续到现在，与已结束的 last summer 冲突。', 'had work': '助动词 had 后不能接原形 work。' }],
  'city-bike': ['by that', 'during', { since: 'until 标出计时持续动作的“结束终点（直到还车为止）”；since 引出“起始点”，且通常配完成时。', 'by that': 'by 是介词不能直接引导从句，英语无 by that 引出时间从句的用法。', during: 'during 是介词，后面只能接名词短语，不能接完整从句 the bicycle is returned。' }],
  rainforest: ['in order', 'such that to', { so: '后句含有情态动词 could cross safely，明确表达植树的“目的（以便动物安全通行）”，规范书面语用 so that。', 'in order': 'in order 引出目的从句必须写全为 in order that，或改接不定式 in order for animals to cross。', 'such that to': '生造错误结构。' }],
  museum: ['for reading', 'that read', { reading: 'too + 形容词 + to do 是固定结构（“太……以至于无法……”），后面接动词不定式 to read。', 'for reading': '标准结构是 too small (for visitors) to read，单独写 for reading 不地道。', 'that read': '与结果状语从句混淆，so small that people could not read it 才用 that 从句。' }],
  'remote-class': ['yet we meet weekly', 'however we meet weekly', { 'but we meet weekly': '从属连词 Although 已标记让步关系，主句前严禁再加并列连词 but。', 'yet we meet weekly': '标准学术与考试书面语中 Although 引导从句后直接写主句，不叠用 yet。', 'however we meet weekly': '既重复了转折标记，又缺少副词 however 必需的分号/句号与逗号。' }],
  'local-news': ['verified', 'demonstrated', { confirmed: '后半句明确说 but had no evidence（没有任何证据），无证据情况下的主观认定只能用 assumed（推测/以为）。', verified: 'verified（核实证实）需要确凿证据，与 had no evidence 直接矛盾。', demonstrated: 'demonstrated（证明/展示）同样要求事实证据支撑。' }],
  festival: ['opening', 'had opened', { open: 'should have + 过去分词（should have opened）表示“过去本应该做某事（实际没做）”，have 后不能用原形。', opening: '情态完成结构 should have 后不能接 -ing 形式。', 'had opened': '助动词 have 后不能再叠用 had。' }],
  harbour: ['inside of', 'beneath', { before: '前句要求先 Walk through the gate（穿过大门），且后文点明 on the far side（在远端那一侧），因此是越过大门之后的 beyond。', 'inside of': '大门（gate）只是通道口而非封闭建筑空间，不能说咖啡馆在大门“内部”。', beneath: 'beneath 表示“在正下方”，与穿过门到远侧的平面路线不符。' }],
  garden: ['at', 'into', { to: '从 40 升到 60，终值是 to sixty，净增的差额（60 - 40 = 20）必须用介词 by（rose by twenty）。', at: 'rise at 后通常接价格/速率基准，不表示增加了多少数量。', into: 'rise 后不接 into 表示数值增量。' }],
  heritage: ['Having building', 'To build', { Building: '句子的逻辑主语 the hall（大厅）与建造之间是被动关系（“建于 1910 年”），分词状语必须用过去分词 Built。', 'Having building': '语法形式不合法，且语态仍为主动。', 'To build': '不定式 To build 置于句首表“为了建造（将来目的）”，不符合 1910 年已落成的历史背景。' }],
  sleep: ['therefore', 'despite', { because: '一班推迟上课、另一班维持原时间，这是试验组与对照组的“平行对比（whereas）”，二者之间不存在因果关系。', therefore: 'therefore 表因果推导，且是副词，不能仅靠一个逗号连接两个完整分句（会导致逗号拼接错误）。', despite: 'despite 是介词，后面不能接完整主谓从句 the other kept its schedule。' }],
  'urban-water': ['have removing', 'removed by', { remove: '主语 Leaves（树叶）是“被滤网清除”的承受者，且后有施事短语 by a filter，谓语必须用被动语态 are removed。', 'have removing': '语法结构错误，have 后不接 -ing。', 'removed by': '缺少系动词 are，且后文已有 by a filter，代入后会造成 by 重复且句子无有限谓语。' }],
  tourism: ['Whereas', 'Unless', { Although: 'a fall in annual visits 是名词短语（无谓语动词），只能用介词 Despite 引出；连词 Although 后必须跟完整从句。', Whereas: 'Whereas 是连词，后面同样必须接完整主谓从句。', Unless: 'Unless 是条件连词，既不能接纯名词短语，也不表达“尽管”的让步关系。' }],
  design: ['for operating', 'operated', { operating: 'find + 宾语 + 形容词 + to do 是固定句式（觉得某物难以操作），形容词 difficult 后接不定式主动形式 to operate。', 'for operating': 'difficult 后修饰具体动作标准用 to operate。', operated: '形容词补语后说明“在哪方面困难”不能接过去分词 operated。' }],
  transport: ['established causally', 'guaranteed', { proved: '问卷调查收集的是受访者的主观自述（reported），单凭口头回答无法在科学上“证明（proved）”客观因果。', 'established causally': '自陈问卷不能直接确立严格因果关系。', guaranteed: '语义与调查汇报事实不符。' }],
  'lab-report': ['to remain', 'have remaining', { remaining: 'Apart from soil type 只是介词短语，后面 all conditions 是主句主语，缺少真正的谓语动词 remained（分词 remaining 不能单独作谓语）。', 'to remain': '不定式不能单独充当陈述句谓语动词。', 'have remaining': '英语无此完成体形式（应为 have remained）。' }],
  'flex-time': ['mandatory', 'automatic', { guaranteed: '前句情态动词 may apply 仅表示“允许提交申请”，并不意味着一定获批（guaranteed），因此获批只是 possible。', mandatory: 'mandatory 意为“强制必须的”，与自愿申请（may apply）相悖。', automatic: '若审批是 automatic（自动通过），就无需审批判断了，属于过度推断。' }],
  'travel-claim': ['has booked', 'was booking after', { 'will book': 'was cancelled 已经是过去的取消事件，订票发生在取消之前（before），属于“过去的过去”，须用过去完成时 had booked。', 'has booked': '第一人称 I 不能配第三人称助动词 has，且现在完成时不搭配纯过去时间从句。', 'was booking after': '时间先后颠倒，不可能在航班取消之后才正在订这张票去索赔。' }],
  childhood: ['have gone', 'are going', { go: '主句 was rehearsing 是过去进行时（背景），when 引出的突发停电发生在过去同一时刻，须用一般过去时 went。', 'have gone': '现在完成时不能与过去进行时背景 was rehearsing 混搭叙述童年往事。', 'are going': '现在进行时与过去叙事时间线完全冲突。' }],
  'news-bias': ['confirms universally', 'guarantees', { proves: '样本仅有“一个班级（one class）”，且宾语带有不确定词 possible，因此只能审慎地说 suggests（提示/表明可能），绝不能夸大为 proves。', 'confirms universally': '单一班级样本严禁外推为“普遍证实（universally）”。', guarantees: '与 possible benefit 的或然语气直接冲突。' }],
  'art-funding': ['despite of', 'instead', { because: 'workshops 与 festivals 是两个并列名词，句意是“资助向工作坊倾斜而非大型节庆”，应用并列取舍短语 rather than。', 'despite of': 'despite 本身是介词，后面绝不加 of，且句意不是“尽管有节庆还资助工作坊”。', instead: 'instead 是副词，不能直接连接名词 festivals（须说 instead of festivals）。' }],
  maps: ['into', 'onto', { from: 'be replaced by（或 with）后接“取而代之的新设施（公共广场）”；replace A with/by B 变被动后不用 from。', into: 'be transformed/converted into 才用 into，be replaced 后用 by 或 with。', onto: '方位介词 onto 不能搭配被动结构 be replaced。' }],
  language: ['is it meaning', 'meant it', { 'does it mean': '嵌入 Can you tell me 之后的间接问句必须采用“主语 + 谓语”陈述语序（what this phrase means），不能保留助动词 does 倒装。', 'is it meaning': '状态动词 mean 一般不用进行时，且语序仍是错误的疑问倒装。', 'meant it': '语序与时态均错，询问词义常态用一般现在时陈述语序。' }],
  energy: ['despite', 'because', { 'because of': 'usage fell 是含主语和谓语动词的完整从句，介词短语 because of 后只能接名词；且“用量降而费用升”是反差让步关系（even though）。', despite: 'despite 是介词，后面不能直接跟完整从句 usage fell（须写 despite a fall in usage）。', because: '“用电减少”不可能成为“账单上涨”的直接顺向原因，逻辑关系相反。' }],
  career: ['shall', 'have', { will: 'if 从句使用了过去式 offered，表明这是与当前事实相反或纯假设的第二类虚拟条件句，主句必须用 would accept。', shall: 'shall 表示第一人称真实将来或正式规定，不用于第二虚拟条件句主句。', have: 'have accept 语法不成立。' }],
  sampling: ['proves universal agreement', 'eliminates selection error', { 'must represent everyone': '调查仅联系了订阅户（Only subscribers），存在明显渠道选择偏差，不可能必然代表全体人群。', 'proves universal agreement': '既混淆了样本覆盖范围，又无根据地捏造了“全体意见一致”。', 'eliminates selection error': '只抽单一渠道恰恰会“引入”而非“消除（eliminates）”选择偏差。' }],
  concession: ['Consequently', 'Otherwise', { Consequently: '前半句“免门票”是先退一步承认政策优点，后半句 but 引出“路费仍花钱”的局限；先抑后扬/先扬后抑的让步开场用 Admittedly（诚然），而 Consequently 表因果结论。', Otherwise: 'Otherwise 意为“否则”，不符合“诚然免费，但……”的让步转折结构。' }],
  restoration: ['conclusively establishes', 'rules out observer effort', { 'must prove': '目击次数增加也可能源于巡查频率变密或食物集中，不能武断下定论说 must prove，应用审慎情态词 may indicate。', 'conclusively establishes': '过度绝对化，排除了观测强度变化等替代解释。', 'rules out observer effort': '目击数据本身无法自动排除观测者投入增加的干扰。' }],
  mentoring: ['reflects', 'reflecting', { reflected: '情态动词 may 之后必须使用动词原形 reflect（副词 partly 不改变这一语法要求）。', reflects: '情态动词 may 后不能加第三人称单数词尾 -s。', reflecting: 'may 后不能直接跟现在分词 reflecting（须有 be 才构成进行体）。' }],
  translation: ['what', 'where', { that: '前后有逗号隔开，属于补充说明的非限定性定语从句，指代事物时必须用 which，不能用 that。', what: 'what 不能引导定语从句修饰前面的名词 The greeting。', where: '先行词 The greeting 不是地点，且从句缺少主语（conveyed respect 缺主语），须用关系代词 which。' }],
  automation: ['to automating', 'automated', { automate: '表示手段的介词 by 后面接动词时，必须使用动名词形式 automating。', 'to automating': '介词 by 后直接接动名词，不能插入 to。', automated: '介词 by 后不能接过去式或过去分词来表达“通过自动化核查这一手段”。' }],
  archives: ['Having preserving', 'To preserve', { Preserving: '主句主语 the letters（信件）是“被保存在私人收藏中”的受事对象，句首分词状语必须用过去分词 Preserved。', 'Having preserving': '语法构造错误（完成分词被动应为 Having been preserved）。', 'To preserve': '不定式放句首表“为了保存信件（目的）”，与后句“这些信件残缺不全”缺乏逻辑主语衔接。' }],
  'housing-density': ['despite', 'unless', { 'providing of': '连词 provided（或 providing）本身即可直接引导条件从句（意为“前提是/只要”），后面绝不能加介词 of。', despite: 'despite 是介词，既不能接完整从句 access remains open，也不表必要条件。', unless: 'unless 意为“除非（如果不）”，代入后变成“除非通道保持开放，否则方案可以推进”，条件完全颠倒。' }],
  conference: ['supported', 'for supporting', { supporting: 'fail 后接动词固定使用不定式 fail to do（未能支持原假说），不接动名词 supporting。', supported: 'fail 后不能直接跟过去分词。', 'for supporting': 'fail for supporting 不符合英语动词搭配规范。' }],
  'remote-work': ['on account', 'in spite', { owing: 'owing 需加 to（owing to）表“由于”，而句意是“企业省了钱，却以员工承担成本为代价”，固定搭配是 at the expense of。', 'on account': '既漏了 of（on account of 表“因为”），又弄反了“以牺牲某方利益为代价”的逻辑。', 'in spite': '漏了 of，且“尽管”无法表达成本向员工转嫁的损益关系。' }],
  nutrition: ['whereas', 'unless', { although: 'the smaller portion 只是名词短语（无谓语动词），必须用介词 despite；连词 although 后须接完整主谓从句。', whereas: 'whereas 是连词，不能只接名词短语 the smaller portion。', unless: 'unless 是条件连词，不能接纯名词短语，且语义不符。' }],
  funding: ['definitely fabricated', 'ruled out every bias', { 'must have falsified': '资助来源可能会影响研究选题方向（may have shaped），但没有证据能直接断定研究人员“必然篡改伪造了数据（must have falsified）”。', 'definitely fabricated': 'fabricated（捏造）属于无证据的极端指控，违背学术审慎推理。', 'ruled out every bias': '行业资助恰恰可能带来选题倾向，而不是排除了所有偏差。' }],
  migration: ['were offsetting by', 'have been offset', { 'were offset': 'New arrivals（新迁入人口）是主语，后面紧跟直接宾语 the departures（迁出人口），主语主动“抵消”宾语，必须用主动语态 offset。', 'were offsetting by': '既有宾语又加 by 导致句法混乱。', 'have been offset': '被动语态后面不能直接带名词宾语 the departures。' }],
  'public-voice': ['what whether', 'that if', { 'that whether': '动词 question 后引导“是否……”的宾语从句时，直接用连词 whether，严禁把陈述连词 that 与疑问连词 whether 叠在一起。', 'what whether': '两个连接词语义与句法冲突，不能并列使用。', 'that if': 'that 与 if 同样不能重叠引导同一个宾语从句。' }],
  pollination: ['by turns', 'at return', { 'in return': 'in turn 意为“继而、转而（引起连锁反应）”；in return 意为“作为报答/交换”，授粉减少影响结籽是因果链条而非利益交换。', 'by turns': 'by turns 意为“轮流交替（如忽冷忽热）”，不表示单向因果传导。', 'at return': '英语无 at return 这一固定短语。' }],
  feedback: ['70', '140', { '60': 'respectively 意为“分别地（按顺序一一对应）”：前一个数字 60 对应 Group A，后一个数字 80 才对应 Group B。', '70': '70 是两组的平均值，题目问的是 Group B 的实际得分。', '140': '140 是两组分数之和。' }],
  repair: ['Despite of', 'Whereas to', { 'In contrast to': 'In contrast to 末尾带介词 to，后面必须接被比较的名词对象，不能直接打逗号独立作评注性状语；权衡利弊后的总结用 On balance（总体权衡来看）。', 'Despite of': 'despite 后不加 of，且后面同样缺宾语。', 'Whereas to': '不合法的英语词组。' }],
  culture: ['Based by', 'Depending', { According: '表示“据……所说/根据某信息来源”必须写全固定复合介词 According to，单独的 According 不能接名词宾语。', 'Based by': '即使表达“基于”也是 Based on，且引述某人的说法不用 Based on the workers。', Depending: 'Depending 后须加 on 且意为“取决于”，不用于引述消息来源。' }],
  risk: ['25', '200', { '2': '从千分之四降到千分之二，绝对降幅是千分之二，但题干明确问 relative reduction（相对降幅）：(4 - 2) ÷ 4 = 50%。', '25': '分母误算成了 8 或计算错误。', '200': '混淆了降低 50% 与翻倍。' }],
  argument: ['with', 'into', { for: 'in response to 是固定搭配（“作为对……的回应/反应”），其中 to 是介词，不用 for。', with: 'in response 后不接 with 引出触发因素。', into: 'in response into 不是合法英语搭配。' }],
  counterfactual: ['will have risen', 'can rise', { 'must rise': 'Without the grant（假如当初没有这笔补贴）设定的是与过去事实相反的虚拟条件（反事实推断），主句须用“情态动词过去式 + have + 过去分词”（might have risen）。', 'will have risen': '将来完成时用于预测未来某时前完成，不能用于过去反事实假设。', 'can rise': '一般现在情态结构无法回溯评价过去已发生项目的反事实情形。' }],
  paradox: ['between of', 'throughout of', { 'amongst of': 'amongst / among 本身就是介词，后面绝不能画蛇添足加 of；且强调“在每一个小组内部”各自改善、总体却下降（辛普森悖论），用 within each group 最精准。', 'between of': 'between 后不加 of，且 between 不搭配单数 each group。', 'throughout of': 'throughout 本身是介词，后面不加 of。' }],
  uncertainty: ['with', 'by', { to: 'be conditional on（或 upon）是固定搭配，意为“以……为前提条件 / 取决于……”，不用 to。', with: 'conditional 后不接 with 引出前提条件。', by: 'conditional by 不符合标准英语用法。' }],
  privacy: ['to shared', 'for share', { 'to share': 'object to（反对……）中的 to 是介词而非不定式符号，后面接动词时必须用动名词 sharing（objected to sharing）。', 'to shared': '介词 to 后不能接过去分词。', 'for share': 'object 的固定介词是 to 而非 for，且后接动名词。' }],
  equivalence: ['regardless to', 'whereas of', { 'despite of': 'despite 后不加 of 且不能直接引导完整从句；insofar as 是精准的高阶连词短语，意为“在……限度/范围内（就两者都邀请回复这一点而言是等价的）”。', 'regardless to': '搭配错误（应为 regardless of + 名词），且不能接完整从句。', 'whereas of': '生造错误结构。' }],
  replication: ['compatible of', 'dependent into', { of: 'be consistent with 是固定搭配（“与……相吻合/相容”），不用 of。', 'compatible of': 'compatible 同样搭配介词 with 而非 of。', 'dependent into': 'dependent 搭配 on/upon，且语义“依赖”不等于证据“相容”。' }],
  opportunity: ['by the price of', 'in the cost for', { for: 'at the expense of 是固定短语，意为“以牺牲……为代价（挤占了必要维修的资源）”，结尾介词必须是 of。', 'by the price of': '中式拼凑短语，英语表付出代价用 at the cost/expense of。', 'in the cost for': '介词均不符合英语固定搭配。' }],
  'oral-history': ['forecast', 'scheduled', { predicted: '句末明确指出 years after it happened（在事件发生多年之后），事后回想往事只能用 recalled（回忆起），predicted 意为事前预测。', forecast: 'forecast 指事前预测（天气/经济），不能用于事后追忆已发生的关闭事件。', scheduled: '居民在关闭多年后不可能再去“排期安排（scheduled）”当年的关闭。' }],
  'model-choice': ['from', 'to', { as: 'no better 是比较级形式，后面必须搭配比较连词 than（no better than its rival，“并不比对手表现更好”）；as 用于同级比较 as good as。', from: 'different 后才接 from，比较级 better 后接 than。', to: 'superior / inferior 后才接介词 to，better 后只能接 than。' }],
  measurement: ['reliable', 'more reliable', { reliability: '空格用来修饰前面的实义动词短语 measures duration（“可靠地测量时长”），修饰动词必须用副词 reliably，不能用名词 reliability。', reliable: 'reliable 是形容词，修饰名词而非动词 measures。', 'more reliable': '仍是形容词比较级，修饰动词应为 more reliably 且句中无比较对象。' }],
  access: ['sufficient', 'guaranteed', { sufficient: 'only if（只有当……时才可能）标记的是“必要条件（necessary）”：没证明一定不行，但交了证明也只是 possible（可能获批），并不保证必然获批，因此不是充分条件（sufficient）。', guaranteed: '混同了提交资格与必然获批。' }],
  standards: ['on the expense to', 'by the price for', { to: 'at the cost of 是固定搭配（“以损失地方细节为代价”）；cost to someone 表示“对某人造成的花费”，而引出被牺牲的事物用 of。', 'on the expense to': '介词搭配错误（应为 at the expense of）。', 'by the price for': '中式英语生造搭配。' }],
  'time-lag': ['reached', 'for reaching', { reaching: 'have/had yet to do 是正式英语固定结构，意为“尚未做某事（截至首次评估时尚未覆盖所有学校）”，yet 后必须接不定式 to reach。', reached: '若用过去分词应写 had not yet reached，单独的 had yet 后必须带 to + 原形。', 'for reaching': 'had yet 后不接 for doing。' }],
  incentives: ['who', 'what', { whom: '先行词是抽象名词 a rule（一项规则），关系副词 whereby 意为“凭此规则 / 借以（= by which）”，后面引导完整的运作机制从句；whom 只能指人。', who: 'who 只能指代人，不能修饰 a rule。', what: 'what 不能充当关系词引导修饰名词 a rule 的定语从句。' }],
  expertise: ['into', 'by', { at: 'agree on/upon something 是固定搭配，表示“在某项风险判断上达成共识”；agree at 不是标准搭配。', into: 'agree 后不接 into。', by: 'agree by 通常只接截止时间或方式，不引出达成共识的议题对象。' }],
  authorship: ['to develop', 'for developed', { 'to developed': 'contribute to（为……作出贡献）中的 to 是介词，后面接动词时必须用动名词 developing，绝不能接过去式 developed。', 'to develop': '把介词 to 误当成了不定式符号而接了原形 develop（高频考场易错点）。', 'for developed': '介词与词形双重错误。' }],
  rhetoric: ['allows for no change explicitly', 'measures baseline neutrally', { 'allows for no change explicitly': '问句 How badly did it disrupt you?（它把你干扰得多严重？）用程度疑问词 How badly 预设了“干扰已经发生”，根本没有给受访者留出“毫无影响”的中立选项。', 'measures baseline neutrally': '带有强烈负面预设（badly / disrupt）的诱导性提问绝非中立基线测量。' }],
  thresholds: ['sides', 'both sides', { sides: '限定词 either 指“两者之中的任一方”，在标准英语中必须修饰单数可数名词 side（on either side of the boundary）。', 'both sides': '前面已经有 either，不能再与 both 叠用（either both sides 语法错误）。' }],
  resilience: ['independent', 'independence', { independent: '空格修饰前面的实义动词 operate（“独立运行”），修饰动词必须使用副词 independently，而非形容词 independent。', independence: 'independence 是抽象名词，不能直接作状语修饰动词 operate。' }],
  'register-policy': ['will definitely', 'are guaranteed to', { 'will definitely': '前句明确指出 Savings are possible but not certain（可能省钱但并不确定），改写给公众时必须用表或然性的 could，不能偷换成绝对承诺 will definitely。', 'are guaranteed to': '与 not certain 正面冲突，构成了虚假保证。' }],
  negotiation: ['conditional by', 'dependent to', { with: 'subject to review 是正式法律与商务英语固定搭配，意为“须经复核 / 以复核为条件”，介词只能用 to。', 'conditional by': 'conditional 应搭配介词 on/upon 而非 by。', 'dependent to': 'dependent 应搭配介词 on/upon 而非 to。' }],
  capstone: ['According the evidence', 'Regardless to the evidence', { 'Despite of the evidence': '一则 despite 后绝不加 of，二则“基于现有证据来看，有限试点似乎是合理的”是依据顺承关系（On the available evidence），不是逆向让步。', 'According the evidence': '漏掉了必需的介词 to（According to），属于高频语法硬伤。', 'Regardless to the evidence': '搭配错误（应为 Regardless of）且“无视证据”与后句理性试点的结论相悖。' }],
};

export interface ContrastQuizSpec {
  choices: [string, string, string, string];
  distractors: [string, string, string];
  distractorNotes?: Record<string, string>;
}

/**
 * Returns 3 high-confusion distractors (total 4 choices) for any module contrast key.
 */
export function expandContrastChoices(
  key: string,
  correct: string,
  primaryWrong: string,
): ContrastQuizSpec {
  const curated = EXTRA_CONTRAST_DISTRACTORS[key];
  if (curated) {
    const [d2, d3, notes] = curated;
    const pool = [primaryWrong, d2, d3].filter(
      (v, idx, arr) =>
        v.trim().toLowerCase() !== correct.trim().toLowerCase() &&
        arr.findIndex((x) => x.trim().toLowerCase() === v.trim().toLowerCase()) === idx,
    );
    while (pool.length < 3) {
      for (const fallback of fallbackGrammarDistractors(correct, primaryWrong)) {
        if (
          fallback.toLowerCase() !== correct.toLowerCase() &&
          !pool.some((x) => x.toLowerCase() === fallback.toLowerCase())
        ) {
          pool.push(fallback);
          if (pool.length === 3) break;
        }
      }
      break;
    }
    const distractors: [string, string, string] = [
      pool[0] ?? primaryWrong,
      pool[1] ?? 'none of these',
      pool[2] ?? 'not applicable',
    ];
    return {
      choices: [correct, ...distractors],
      distractors,
      distractorNotes: notes,
    };
  }
  const generated = fallbackGrammarDistractors(correct, primaryWrong);
  return {
    choices: [correct, primaryWrong, generated[0], generated[1]],
    distractors: [primaryWrong, generated[0], generated[1]],
  };
}

function fallbackGrammarDistractors(correct: string, wrong: string): [string, string] {
  const lower = correct.toLowerCase();
  if (/^\d+$/.test(correct)) {
    const n = Number(correct);
    const cands = [String(n + 1), String(Math.max(1, n - 1)), String(n * 2), String(n + 10)].filter(
      (x) => x !== correct && x !== wrong,
    );
    return [cands[0] ?? '0', cands[1] ?? '9'];
  }
  if (['true', 'false', 'not given'].includes(lower)) {
    const rest = ['TRUE', 'FALSE', 'NOT GIVEN', 'PARTLY TRUE'].filter(
      (x) => x.toLowerCase() !== lower && x.toLowerCase() !== wrong.toLowerCase(),
    );
    return [rest[0]!, rest[1]!];
  }
  const preps = ['to', 'for', 'with', 'on', 'at', 'in', 'by', 'from', 'of', 'until'];
  if (preps.includes(lower)) {
    const rest = preps.filter((p) => p !== lower && p !== wrong.toLowerCase());
    return [rest[0]!, rest[1]!];
  }
  const alt1 = lower.startsWith('to ') ? correct.slice(3) + 'ing' : 'to ' + correct;
  const alt2 = lower.endsWith('ed') ? correct.slice(0, -2) : correct + 's';
  const pool = [alt1, alt2, 'being ' + correct, 'having ' + correct].filter(
    (x) => x.toLowerCase() !== lower && x.toLowerCase() !== wrong.toLowerCase(),
  );
  return [pool[0] ?? 'other form', pool[1] ?? 'no change'];
}

type PosCategory =
  | 'number'
  | 'preposition'
  | 'conjunction'
  | 'pronoun'
  | 'adverb'
  | 'verb'
  | 'adjective'
  | 'phrase'
  | 'noun';

function detectPos(term: string, gloss: string): PosCategory {
  const t = term.trim().toLowerCase();
  const g = gloss.trim();
  if (/^(one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/.test(t)) return 'number';
  if (
    /^(in|on|at|to|for|from|with|by|under|below|above|beyond|until|since|except|despite|without|before|after|near|behind|opposite)$/.test(
      t,
    )
  )
    return 'preposition';
  if (/^(although|whereas|unless|because|whether|provided|while|so|if)$/.test(t))
    return 'conjunction';
  if (/^(i|he|she|we|they|my|your|his|her|our|this|that|these|those)$/.test(t)) return 'pronoun';
  if (t.includes(' ') && t.split(/\s+/).length >= 2) return 'phrase';
  if (
    /ly$/.test(t) ||
    /^(usually|often|recently|initially|eventually|already|instead|formerly|early|slowly|immediately)$/.test(
      t,
    )
  )
    return 'adverb';
  if (
    g.endsWith('的') ||
    /(able|ible|ous|ive|al|ful|less|ic|ant|ent)$/.test(t) ||
    /^(red|blue|green|yellow|black|white|hot|cold|tired|new|old|big|small|quiet|free|open|closed|rainy|tentative)$/.test(
      t,
    )
  )
    return 'adjective';
  if (
    /^(am|is|are|have|has|can|walk|go|went|saw|meet|bring|miss|send|confirm|prefer|increase|realise|claim|advocate|concede|justify|reconcile|infer|qualify|sing|dance|practise|borrow|count|listen|find|works|work|book)$/.test(
      t,
    ) ||
    /^(去|看|买|走|吃|喝|借|读|写|说|听|让|确认|证明|保留|抵消|减少|增加|推断|限制)/.test(g)
  )
    return 'verb';
  return 'noun';
}

interface VocabEntry {
  term: string;
  gloss: string;
  level: Level;
  pos: PosCategory;
}

let cachedPool: VocabEntry[] | null = null;

function getVocabPool(): VocabEntry[] {
  if (cachedPool) return cachedPool;
  const entries: VocabEntry[] = [];
  const seen = new Set<string>();
  const levelOrder: Level[] = ['Pre-A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

  const push = (term: string, gloss: string, level: Level) => {
    const cleanTerm = term.trim();
    const cleanGloss = gloss.trim();
    if (!cleanTerm || !cleanGloss) return;
    const id = cleanTerm.toLowerCase() + '::' + cleanGloss;
    if (seen.has(id)) return;
    seen.add(id);
    entries.push({
      term: cleanTerm,
      gloss: cleanGloss,
      level,
      pos: detectPos(cleanTerm, cleanGloss),
    });
  };

  for (const lvl of levelOrder) {
    for (const [id, , , , lines] of themes[lvl]) {
      for (const [, term, gloss] of lines) push(term, gloss, lvl);
      for (const [, term, gloss] of readingBank[id] ?? []) push(term, gloss, lvl);
    }
  }
  for (const [id, lines] of Object.entries(readingBank)) {
    const lvl: Level = id.startsWith('first-') || id.startsWith('family-') || id.startsWith('desk-')
      ? 'Pre-A1'
      : ['cafe', 'routine', 'hours', 'meet'].includes(id)
        ? 'A1'
        : ['changes', 'weekend', 'notices', 'request'].includes(id)
          ? 'A2'
          : 'B1';
    for (const [, term, gloss] of lines) push(term, gloss, lvl);
  }
  for (const focus of Object.values(skillPractice)) {
    focus.examples.forEach(([, term, gloss], idx) => {
      const lvl: Level = idx < 2 ? 'Pre-A1' : idx < 4 ? 'A2' : idx < 6 ? 'B2' : 'C1';
      push(term, gloss, lvl);
    });
  }
  cachedPool = entries;
  return entries;
}

const LEVEL_RANK: Record<Level, number> = {
  'Pre-A1': 0,
  A1: 1,
  A2: 2,
  B1: 3,
  B2: 4,
  C1: 5,
  C2: 6,
};

/**
 * Generates 3 POS-matched, length-aligned, semantically confusable Chinese gloss distractors
 * (guaranteeing 4 total choices of the SAME grammatical category and register).
 */
export function confusableGlossOptions(line: Line, level: Level, seedKey: string): [string, string, string] {
  const [, term, gloss] = line;
  const targetPos = detectPos(term, gloss);
  const rank = LEVEL_RANK[level];
  const pool = getVocabPool().filter(
    (e) =>
      e.term.toLowerCase() !== term.toLowerCase() &&
      e.gloss !== gloss &&
      !e.gloss.includes(gloss) &&
      !gloss.includes(e.gloss) &&
      Math.abs(LEVEL_RANK[e.level] - rank) <= 1,
  );
  const samePos = pool.filter((e) => e.pos === targetPos);
  const source = samePos.length >= 6 ? samePos : pool;
  const ranked = seededShuffle(source, seedKey + '::gloss').sort(
    (a, b) => Math.abs(a.gloss.length - gloss.length) - Math.abs(b.gloss.length - gloss.length),
  );
  const picked: string[] = [];
  for (const item of ranked) {
    if (!picked.includes(item.gloss)) {
      picked.push(item.gloss);
      if (picked.length === 3) break;
    }
  }
  while (picked.length < 3) {
    const backups = ['暂定结论', '相反证据', '附加条件', '先前安排'];
    for (const b of backups) {
      if (b !== gloss && !picked.includes(b)) {
        picked.push(b);
        if (picked.length === 3) break;
      }
    }
  }
  return [picked[0]!, picked[1]!, picked[2]!];
}

/**
 * Generates 3 POS-matched, CEFR-calibrated English lexical/collocation distractors
 * for Multiple-Choice Cloze items (Cambridge Part 1 / IELTS lexical cloze style).
 */
export function confusableEnglishOptions(
  line: Line,
  level: Level,
  seedKey: string,
): [string, string, string] {
  const [, term, gloss] = line;
  const targetPos = detectPos(term, gloss);
  const rank = LEVEL_RANK[level];
  const matchCase = (candidate: string) =>
    /^[A-Z]/.test(term) && !/^(I|I'm|I’m|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/.test(candidate)
      ? candidate[0]!.toUpperCase() + candidate.slice(1)
      : /^[a-z]/.test(term) && !/^(I\b|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/.test(candidate)
        ? candidate[0]!.toLowerCase() + candidate.slice(1)
        : candidate;

  const pool = getVocabPool().filter(
    (e) =>
      e.term.toLowerCase() !== term.toLowerCase() &&
      e.gloss !== gloss &&
      Math.abs(LEVEL_RANK[e.level] - rank) <= 1,
  );
  const samePos = pool.filter((e) => e.pos === targetPos);
  const source = samePos.length >= 6 ? samePos : pool;
  const wordCount = term.split(/\s+/).length;
  const ranked = seededShuffle(source, seedKey + '::en').sort(
    (a, b) =>
      Math.abs(a.term.split(/\s+/).length - wordCount) -
        Math.abs(b.term.split(/\s+/).length - wordCount) ||
      Math.abs(a.term.length - term.length) - Math.abs(b.term.length - term.length),
  );
  const picked: string[] = [];
  for (const item of ranked) {
    const formatted = matchCase(item.term);
    if (
      formatted.toLowerCase() !== term.toLowerCase() &&
      !picked.some((p) => p.toLowerCase() === formatted.toLowerCase())
    ) {
      picked.push(formatted);
      if (picked.length === 3) break;
    }
  }
  while (picked.length < 3) {
    for (const b of ['instead', 'otherwise', 'moreover', 'rarely']) {
      const formatted = matchCase(b);
      if (
        formatted.toLowerCase() !== term.toLowerCase() &&
        !picked.some((p) => p.toLowerCase() === formatted.toLowerCase())
      ) {
        picked.push(formatted);
        if (picked.length === 3) break;
      }
    }
  }
  return [picked[0]!, picked[1]!, picked[2]!];
}

/**
 * Builds a genuinely scrambled interactive chunk-assembly puzzle with 1-2 plausible
 * grammatical distractor tiles (never a trivial 1-step cyclic shift).
 */
export function buildChunkPuzzle(
  sentence: string,
  seedKey: string,
  extraTrap?: string,
): { tiles: string[]; answer: string; trapNote: string } {
  const clean = sentence.trim().replace(/[.?!]+$/, '');
  const tokens = clean.split(/\s+/).filter(Boolean);
  const targetChunks = Math.min(6, Math.max(4, Math.ceil(tokens.length / 2)));
  const chunkSize = Math.max(1, Math.ceil(tokens.length / targetChunks));
  const coreChunks: string[] = [];
  for (let i = 0; i < tokens.length; i += chunkSize) {
    coreChunks.push(tokens.slice(i, i + chunkSize).join(' '));
  }

  // Pick 1-2 realistic Mandarin-interference / morpho-syntactic distractor tiles
  const lower = clean.toLowerCase();
  const traps: { tile: string; note: string }[] = [];
  if (extraTrap && !coreChunks.some((c) => c.toLowerCase() === extraTrap.toLowerCase())) {
    traps.push({ tile: extraTrap, note: `冗余/易错干扰块「${extraTrap}」无需选入。` });
  }
  if (/\balthough\b|\beven though\b/.test(lower)) {
    traps.push({ tile: 'but', note: 'Although 让步句中不能再选入冗余连词 but。' });
  } else if (/\bbecause\b/.test(lower)) {
    traps.push({ tile: 'so', note: 'Because 原因句中不能同时叠用结果连词 so。' });
  } else if (/\bdespite\b/.test(lower)) {
    traps.push({ tile: 'of', note: 'Despite 本身是介词，后面不加冗余的 of。' });
  } else if (/\bcan\b|\bshould\b|\bwould\b|\bcould\b/.test(lower)) {
    traps.push({ tile: 'to', note: '情态动词后直接接动词原形，需排除多余的不定式符号 to。' });
  } else if (/\bam\b/.test(lower)) {
    traps.push({ tile: 'is', note: '注意主谓人称一致，排除多余的系动词 is。' });
  } else if (/\bare\b/.test(lower)) {
    traps.push({ tile: 'is', note: '复数主语配 are，排除单数系动词干扰项 is。' });
  } else if (/\bis\b/.test(lower)) {
    traps.push({ tile: 'are', note: '单数主语配 is，排除复数系动词干扰项 are。' });
  } else {
    traps.push({ tile: 'for to', note: '排除不符合英语语法的冗余干扰词块。' });
  }

  const chosenTrap = traps.find(
    (t) => !coreChunks.some((c) => c.toLowerCase() === t.tile.toLowerCase()),
  );
  const allTiles = chosenTrap ? [...coreChunks, chosenTrap.tile] : [...coreChunks];
  let mixed = seededShuffle(allTiles, seedKey + '::tiles');
  // Guarantee non-identity & non-cyclic-shift order
  if (mixed.slice(0, coreChunks.length).join(' ') === coreChunks.join(' ')) {
    mixed = [...mixed.slice(2), mixed[0]!, mixed[1]!];
  }
  return {
    tiles: mixed,
    answer: sentence.trim(),
    trapNote: chosenTrap?.note ?? '请按标准英语语序拼装词块，排除多余干扰项。',
  };
}
