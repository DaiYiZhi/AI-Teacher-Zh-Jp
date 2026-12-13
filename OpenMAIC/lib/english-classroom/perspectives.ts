// Companion passages for evaluating a second perspective on an advanced case.
type Perspective = { source: string; prompt: string; answer: string; why: string };
export const perspectives: Record<string, Perspective> = {
  sampling: {
    source:
      'The housing office suggested weighting the replies to reflect the proportion of new residents in each district. This would make the visible groups more representative on paper. A statistician pointed out that the adjustment could not reveal the views of people who had never seen the survey. She proposed comparing the original findings with a smaller set of interviews conducted through several channels.',
    prompt: '请从第二段摘出表示“统计调整”的单个英文名词。',
    answer: 'adjustment',
    why: '原文指出单靠重新加权无法反映从未见过问卷者的意见。',
  },
  concession: {
    source:
      'One museum experimented with vouchers distributed through neighbourhood associations. Attendance rose among households that had previously visited only rarely. However, applying for the voucher involved disclosing personal information, and some residents declined to take part. The museum must now decide whether the additional reach justifies a process that requires visitors to demonstrate eligibility at the door.',
    prompt: 'At the door, applicants must demonstrate their ___.',
    answer: 'eligibility',
    why: '最后一句点明兑换程序要求证明自己符合资格。',
  },
  restoration: {
    source:
      'A neighbouring team recorded a rapid rise in bird sightings after installing feeding stations. Its director was reluctant to interpret the figures as evidence of ecological recovery. Birds might simply have moved from nearby habitats to an unusually convenient source of food. She recommended monitoring nesting success and the availability of natural food across several seasons before making a public claim.',
    prompt: 'One additional outcome proposed for monitoring was ___ success.',
    answer: 'nesting',
    why: '观察次数可能受喂食站影响，因而还要测量筑巢繁殖结果。',
  },
  mentoring: {
    source:
      'A second office offered mentoring to entire departments in a sequence determined by the availability of senior staff. Employees could still decline. Comparing departments at the same point in the recruitment cycle might reduce one source of bias, although differences in management style would remain. The director also requested evidence about the time mentors spent away from their usual duties.',
    prompt: 'The sequence of the offer depended on senior staff ___.',
    answer: 'availability',
    why: '第二个办公室按资深员工是否有空来安排先后。',
  },
  translation: {
    source:
      'During a playback session, younger listeners described the translated dialogue as friendly but oddly contemporary. Older listeners recognised the underlying hierarchy, yet several felt that the central character sounded too familiar with a stranger. The editor faced a choice between a phrase that carried the historical relationship and one that conveyed warmth to a present-day audience.',
    prompt: 'Older listeners recognised the underlying ___.',
    answer: 'hierarchy',
    why: '礼貌称呼的社会功能体现在对身份等级的识别。',
  },
  automation: {
    source:
      'Staff interviews revealed that the remaining cases were harder to resolve and often required consultation with another department. The number of transactions processed per clerk therefore fell, even as the organisation completed more checks in total. A proposed performance measure would account for the complexity of each case and the consequences of failing to detect an error.',
    prompt: 'The proposed performance measure would account for case ___.',
    answer: 'complexity',
    why: '调查难度上升，单看处理数量不能反映每个案例的复杂度。',
  },
  archives: {
    source:
      'A researcher attempting to estimate the scale of informal exchange encountered a further difficulty. The families whose correspondence survived were generally wealthier than those represented in local court records. Letters could establish that particular practices existed, but their frequency in a private collection offered little guidance about how widespread those practices were across the town.',
    prompt:
      'Compared with the families in court records, those whose letters survived were generally ___.',
    answer: 'wealthier',
    why: '留存信件的家庭通常更富有，样本不一定具有代表性。',
  },
  'housing-density': {
    source:
      'In a comparable development, the courtyard was legally open but reached only through a passage that resembled the entrance to a private residence. Few people from surrounding streets used it. A community group proposed measuring the diversity of visitors at several times of day and asking nearby residents whether they knew they were entitled to enter.',
    prompt: 'Access to the courtyard was through a ___ resembling a private entrance.',
    answer: 'passage',
    why: '法律上可进入不等于人们知道能进入，通道的外观造成了误解。',
  },
  conference: {
    source:
      'The audience asked whether changing crop varieties could account for the observed pattern. The lecturer acknowledged that farmers had begun planting a different variety midway through the study. A neighbouring district retained its original crop and experienced a similar decline, although differences in drainage made a direct comparison difficult. The speaker proposed testing both varieties under controlled irrigation.',
    prompt: 'A direct comparison was complicated by differences in ___.',
    answer: 'drainage',
    why: '两地排水条件不同，限制了比较的解释力。',
  },
  'remote-work': {
    source:
      'A payroll manager noted that detailed claims would be expensive to process and might reveal information about employees’ living arrangements. Staff representatives suggested a standard payment with an optional route for exceptional costs. Evaluating that proposal would require comparing the administrative expense with the number of workers whose additional bills exceed the standard payment.',
    prompt: 'Detailed expense claims might reveal employees’ living ___.',
    answer: 'arrangements',
    why: '员工的居住安排可能随报销单披露。',
  },
  nutrition: {
    source:
      'A supermarket then displayed both figures side by side. Customers comparing different products tended to consult the standardised column, while those planning a single meal preferred the serving estimate. Researchers did not observe how much food shoppers actually ate. They cautioned against using the label experiment alone to predict a change in daily sugar intake.',
    prompt: 'Shoppers comparing products tended to consult the ___ column.',
    answer: 'standardised',
    why: '比较商品时，顾客倾向采用统一口径的那一列。',
  },
  funding: {
    source:
      'A university committee suggested allocating part of each grant to questions proposed by community organisations. Sponsors could still support technical improvements, while an independent panel would select broader research topics. Critics of the proposal asked whether a small parallel fund could meaningfully change priorities if most laboratory positions remained tied to industry projects.',
    prompt: 'The critics referred to the source of funding for ___ positions.',
    answer: 'laboratory',
    why: '关键是多数实验室岗位仍与行业项目挂钩。',
  },
  migration: {
    source:
      'The regional average also concealed contrasting patterns within the area. Two towns near a railway line continued to attract families, even as villages further inland lost school-age residents. The authority considered relocating services towards the towns. Residents of smaller settlements argued that removing the remaining facilities could itself accelerate the departure of younger households.',
    prompt: 'The two towns that continued to attract families were near a ___ line.',
    answer: 'railway',
    why: '靠近铁路的两座城镇人口变化与内陆村庄不同。',
  },
  'public-voice': {
    source:
      'Library staff explained that the disputed branch served many users who stayed for several hours. A visit count gave each of those sessions the same weight as a brief collection at the central desk. Committee members requested estimates of time spent on site and asked how many residents would be unable to reach an alternative independently.',
    prompt: 'A long session counted as much as a brief ___ at the central desk.',
    answer: 'collection',
    why: '到访次数把长时间停留与短暂领取赋予相同权重。',
  },
  pollination: {
    source:
      'In an experimental plot, researchers introduced plants that flowered at several different times. Visits became more evenly distributed across the season. The team nevertheless observed that the most frequent visitors were not always the most effective pollinators. Measuring the amount of pollen transferred during each visit could help distinguish a busy plot from a productive one.',
    prompt: 'Researchers could measure the amount of ___ transferred per visit.',
    answer: 'pollen',
    why: '访花次数不能单独衡量授粉效率，需进一步检查花粉转移量。',
  },
  feedback: {
    source:
      'A teacher suggested that the extra attempt, rather than the timing of the comments, might explain the later advantage. In the next trial both groups would complete the same number of revisions. The teacher also proposed a new task on an unfamiliar topic, so that success would depend less on remembering the wording of the original exercise.',
    prompt: 'Which quantity will be held constant? The number of ___.',
    answer: 'revisions',
    why: '下一次试验控制修改次数，以排除练习次数差异的影响。',
  },
  repair: {
    source:
      'An alternative proposal would require manufacturers to publish compatible specifications after a product left the market. Independent suppliers could then produce replacements when demand justified the expense. Consumer representatives welcomed the flexibility but wanted a clear statement of who would be responsible for checking that substituted parts met the original performance requirements.',
    prompt: 'Manufacturers could be required to publish compatible ___.',
    answer: 'specifications',
    why: '公开兼容规格可以让第三方有条件生产配件。',
  },
  culture: {
    source:
      'The curators discovered that visitors often treated the printed ledger as a neutral record and the interviews as personal opinions. A new caption explained why the ledger had been produced and whose activities it omitted. The interviews were also dated, allowing visitors to consider how much time had passed between an event and its recollection.',
    prompt: 'The reason for producing the ledger is explained in a new ___.',
    answer: 'caption',
    why: '新展签交代账簿的编制目的和遗漏的人群。',
  },
  risk: {
    source:
      'A reader comparing two models asked how many units would need to be upgraded to prevent one additional failure. The calculation depends on the period over which the rates were measured and on whether the two groups were exposed to similar conditions. A description of the testing environment was therefore added alongside the chart.',
    prompt: 'The chart was supplemented with a description of the testing ___.',
    answer: 'environment',
    why: '参照测试环境才能评估两组条件是否可比。',
  },
  argument: {
    source:
      'Supervisors sampled cases that had been marked as complete and found that some staff were directing customers to a separate department. These transfers shortened the original call without necessarily resolving the complaint. A new proposal would follow each issue across departments until the customer confirmed a resolution, even if several employees contributed to it.',
    prompt: 'Which noun refers to directing customers to another department?',
    answer: 'transfers',
    why: '第二段用 transfers 指代上一句把顾客转给别的部门。',
  },
  counterfactual: {
    source:
      'A second analyst objected that the neighbouring districts had supplied many of the workers recruited under the scheme. If hiring in one place affected employment prospects in another, the supposedly independent comparison would itself reflect the intervention. She recommended tracing where successful applicants had previously worked and comparing several alternative districts. Her colleagues noted that longer commuting patterns might also have changed independently of the subsidy.',
    prompt: 'A further possible independent change concerned ___ patterns.',
    answer: 'commuting',
    why: '通勤模式本身也可能发生变化，需要和补贴影响分开。',
  },
  paradox: {
    source:
      'To illustrate the arithmetic, consider two centres with initial completion rates of ninety and fifty percent respectively. If most entrants originally attended the first centre, its high rate would dominate the combined figure. A subsequent expansion of places at the second centre could lower the combined rate even if both centres improved. Whether to hold enrolment weights constant depends on whether the question concerns teaching performance or the experience of the entire student population.',
    prompt: 'The author introduces two hypothetical centres to illustrate the ___.',
    answer: 'arithmetic',
    why: '给出两组完成率是为了说明权重如何改变加总结果。',
  },
  uncertainty: {
    source:
      'The finance committee initially asked for a single figure on which to base its decision. Engineers responded that a project built in stages could retain the option to expand if demand materialised. That flexibility had a price, since repeated construction would cost more than building the full facility at once. The decision therefore depended partly on the value of information expected to become available before the next stage.',
    prompt: 'Which noun describes the ability to expand the project later?',
    answer: 'flexibility',
    why: '分阶段施工保留以后扩建的选择，下一句用 flexibility 概括。',
  },
  privacy: {
    source:
      'Several former participants welcomed research that might improve local housing policy. Others had supplied their journeys on the understanding that individual travel patterns would never be interpreted alongside family circumstances. Removing names from a linked dataset might reduce some risks without resolving this difference in expectations. The panel distinguished the technical difficulty of identifying a person from the separate question of whether that person had agreed to the proposed use.',
    prompt: 'Removing names might leave a difference in participants’ ___ unresolved.',
    answer: 'expectations',
    why: '去掉姓名不能解决参与者对于授权用途的不同预期。',
  },
  equivalence: {
    source:
      'An early reader understood the invitation as a polite opportunity to decline. Another interpreted it as an instruction that allowed little room for negotiation. Both readings could be defended by pointing to different moments in the surrounding scene. Before choosing between them, the translator asked whether the uncertainty itself revealed something important about the relationship between the characters. A clearer sentence might inadvertently resolve a tension that the author had deliberately left open.',
    prompt: 'A clearer translation might resolve a ___ deliberately left open.',
    answer: 'tension',
    why: '最后一句提到译得过于明确可能消除作者有意保留的张力。',
  },
  replication: {
    source:
      'One investigator proposed pooling the two estimates to obtain a narrower interval. A colleague argued that a combined result would be difficult to interpret if familiarity altered the mechanism under investigation. They agreed to specify in advance how experience would be measured in a further study. That decision would allow them to examine a possible interaction without selecting a convenient definition of experience after inspecting the results.',
    prompt: 'A predefined measure of experience would enable the team to examine a possible ___.',
    answer: 'interaction',
    why: '预先定义经验变量是为了考察可能的交互作用。',
  },
  opportunity: {
    source:
      'The facilities team distinguished repairs that could safely wait from those whose cost tended to rise sharply once a defect spread. Its preliminary estimate suggested that a small reserve might prevent the most expensive delays. The committee requested a comparison between a reduced extension with a protected reserve and the original design. Both options were to be assessed over the same period, including the time during which existing rooms might be unavailable.',
    prompt: 'A protected ___ was proposed alongside a smaller extension.',
    answer: 'reserve',
    why: '缩小扩建规模可以留出专门用于维修的资金储备。',
  },
  'oral-history': {
    source:
      'One interpretation is that the closure changed how residents understood alterations that had been taking place for years. A gradual loss of smaller employers became a visible break when a familiar landmark ceased to function. An alternative interpretation is that planning documents record decisions long before their effects become noticeable. Distinguishing between the two would require evidence of when particular changes actually altered daily routines, rather than simply when they were authorised.',
    prompt: 'The proposed evidence concerns when changes affected daily ___.',
    answer: 'routines',
    why: '要区分规划决定与生活感受到变化的时间，应查日常活动何时受到影响。',
  },
  'model-choice': {
    source:
      'A transport officer described a practical difficulty with the larger model. A change in one assumption could alter several outputs through relationships that were difficult to explain at public meetings. Yet some of those relationships might become important under conditions absent from the historical record. The evaluation team proposed stress testing both models on plausible exceptional scenarios before deciding whether the gains in transparency justified adopting the simpler alternative.',
    prompt: 'Both models would be tested using plausible exceptional ___.',
    answer: 'scenarios',
    why: '要检验模型在历史中未见过的条件下是否仍然可靠。',
  },
  measurement: {
    source:
      'A proposed replacement combined desk time with short reports in which participants described what they had been thinking about. This introduced difficulties of its own. Frequent interruptions might alter the very experience being measured, while reports completed at the end of the day depended on memory. The researchers decided to compare the two methods against independent assessments of completed work, acknowledging that the quality of a product was also an imperfect indicator of the process behind it.',
    prompt: 'What might change the experience being measured if reports are requested frequently?',
    answer: 'interruptions',
    why: '频繁中断可能改变被观察的注意状态。',
  },
  access: {
    source:
      'An adviser welcomed the extension policy but noted that obtaining proof of a delay might itself require a translated certificate. People most likely to need additional time could therefore face the greatest difficulty in establishing eligibility. A proposed alternative would make a short extension available on request and reserve documentary checks for longer delays. The committee asked how that approach might affect the timetable for applicants who had already completed every step.',
    prompt: 'Proof of a delay might require a translated ___.',
    answer: 'certificate',
    why: '提供延迟证明的过程本身可能也要翻译证书。',
  },
  standards: {
    source:
      'The statistical office considered retaining the original categories in a supplementary table. In small settlements, however, a very specific occupation could make an individual identifiable, even if personal names were removed. Officials suggested grouping several years of observations to increase the number of people in each published category. Local historians warned that this would make rapid changes in employment harder to detect and could obscure the moment at which a particular trade disappeared.',
    prompt: 'Publishing a very specific occupation could make an individual ___.',
    answer: 'identifiable',
    why: '即便隐去姓名，具体职业仍可能使个人身份可以被识别。',
  },
  'time-lag': {
    source:
      'Another explanation was that early adopters differed systematically from schools that introduced the curriculum later. A comparison based solely on calendar year could therefore mix the effect of experience with differences in school resources. The evaluation team proposed aligning schools by the date on which teaching actually changed. It would still need to establish whether unrelated developments, such as changes in assessment practice, occurred at roughly the same time.',
    prompt: 'Comparing schools by ___ year might mix duration of experience with resources.',
    answer: 'calendar',
    why: '以自然年对齐可能混淆课程实施时长与资源差异。',
  },
  incentives: {
    source:
      'Cooperation presented a further problem. An operator assigned to a quiet period might lose revenue even if the new timetable increased the total number of passengers. The authority proposed sharing a portion of ticket income according to hours of service. Several operators argued that this could weaken incentives to attract new passengers. A trial would compare punctuality and passenger numbers across comparable routes before a permanent payment formula was introduced.',
    prompt: 'The trial would compare passenger numbers and ___.',
    answer: 'punctuality',
    why: '最后一句给出两个比较指标，另一个是准点率。',
  },
  expertise: {
    source:
      'When the authors rewrote the briefing, they placed the common assessment of risk first. They then presented the ranking obtained under each set of assumptions and identified measures that remained attractive across the full range. One reviewer worried that the new format would make the remaining disagreement appear trivial. She suggested explaining how the choice of rate affected the weight assigned to consequences experienced by future generations.',
    prompt: 'The reviewer wanted an explanation of the effects on future ___.',
    answer: 'generations',
    why: '折现率体现了对未来世代所受影响的权重。',
  },
  authorship: {
    source:
      'The project had originally used a convention under which senior staff represented the work of the laboratory as a whole. That convention made it difficult for readers to recover the distribution of responsibility from the published article alone. The institution began collecting individual contribution statements. Some team members nevertheless argued that listing discrete tasks could conceal the importance of informal discussions in which several people developed an idea together.',
    prompt: 'Listing separate tasks may conceal the contribution of ___ discussions.',
    answer: 'informal',
    why: '对话协作难以被离散的贡献清单完整体现。',
  },
  rhetoric: {
    source:
      'The research team considered placing the original and revised questions in a single questionnaire. Doing so would allow direct comparison, but the first question might influence how respondents understood the second. An alternative design would randomly assign different versions to comparable groups. Even then, differences in the responses could reflect the range of options offered as well as the assumptions built into the wording of the question.',
    prompt: 'How would the alternative design assign the versions to comparable groups?',
    answer: 'randomly',
    why: '随机分配不同版本可以减少前一道问题的引导效应。',
  },
  thresholds: {
    source:
      'Teachers understood that a judgement near the boundary could determine whether a student received several months of assistance. Some responded by recommending support whenever the evidence was uncertain. Others reserved recommendations for cases they considered unambiguous. A second review could reduce these differences, although the additional delay might matter most to students whose need was immediate. A trial was proposed for applicants within a narrow band around the threshold.',
    prompt: 'A second review could introduce a ___ affecting students in immediate need.',
    answer: 'delay',
    why: '复核可能增加等待时间，对急需帮助的学生影响较大。',
  },
  resilience: {
    source:
      'A proposed compromise would retain a limited number of local facilities that could resume distribution at short notice. The proposal appeared attractive until a review found that staff at several sites depended on the same scheduling system as the central depot. An interruption affecting that system could disable every site simultaneously. Estimating the value of a backup therefore required identifying which failures it could withstand independently of the primary operation.',
    prompt: 'Several facilities relied on the same ___ system as the central depot.',
    answer: 'scheduling',
    why: '共用调度系统意味着多个站点仍可能同时失效。',
  },
  'register-policy': {
    source:
      'In a reader test, the longer version improved understanding of why individual savings varied. Fewer readers, however, could identify the first practical step they were expected to take. The editors separated the immediate action from a short explanation of the conditions and offered a worked example for readers who wanted more detail. They planned to test whether the shorter format still discouraged people from treating an illustrative figure as a personal entitlement.',
    prompt: 'Editors wished to avoid readers treating an illustrative figure as a personal ___.',
    answer: 'entitlement',
    why: '示例数字不能理解成个人一定能得到的金额。',
  },
  negotiation: {
    source:
      'During the trial, researchers would record how often a digital image supplied all the information needed for their work. Conservators would separately document instances in which the physical texture of a page was essential to interpretation. Neither side wanted a temporary arrangement to establish a permanent entitlement. They agreed to specify in advance which observations would justify continuing the arrangement and which would require a return to supervised consultation of the originals.',
    prompt: 'The physical ___ of a page could be essential to interpretation.',
    answer: 'texture',
    why: '纸页的实际质地在数字影像中可能无法充分呈现。',
  },
  capstone: {
    source:
      'The project team argued that the administrative burden might diminish as users became familiar with the new procedure. Rural representatives pointed out that some applicants had already stopped visiting the service. If the waiting-time figures excluded people who abandoned an application, the apparent improvement could partly reflect a change in who remained in the queue. The next phase would therefore track unsuccessful applications and record the time spent completing forms away from the branch.',
    prompt: 'Which noun describes the line of people still waiting for the service?',
    answer: 'queue',
    why: '已经放弃申请的人可能退出队列，改变了平均等待时间。',
  },
};
