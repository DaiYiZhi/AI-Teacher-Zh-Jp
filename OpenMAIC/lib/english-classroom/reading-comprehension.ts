import type { Item, Level, Pack, Track } from './course';
import { answerKey } from './course';
import type { Line, Theme } from './themes';
import { readingBank } from './reading-bank';
import { contrasts } from './contrasts';
import { evidence } from './evidence';
import { perspectives } from './perspectives';
import {
  buildChunkPuzzle,
  confusableEnglishOptions,
  confusableGlossOptions,
  expandContrastChoices,
  seededShuffle,
} from './confusables';

function clozeWord([text, word]: Line): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp('\\b' + escaped + '\\b', 'i'), '___');
}

function singleWordLine(candidates: Line[]): Line {
  return (
    candidates.find(([, w]) => /^[A-Za-z0-9-]+$/.test(w.trim())) ?? [
      candidates[0]![0],
      candidates[0]![1].split(/\s+/)[0]!,
      candidates[0]![2],
      candidates[0]![3],
    ]
  );
}

function cleanZh(s: string): string {
  return s.trim().replace(/[。！？.!?]+$/, '');
}

function hashKey(key: string): number {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function mcq4(
  prompt: string,
  answer: string,
  distractors: string[],
  why: string,
  seed: string,
  distractorNotes?: Record<string, string>,
): Item {
  const opts: string[] = [answer.trim()];
  const seen = new Set([answerKey(answer)]);
  for (const d of distractors) {
    const t = d.trim();
    const k = answerKey(t);
    if (t && k && !seen.has(k)) {
      seen.add(k);
      opts.push(t);
      if (opts.length === 4) break;
    }
  }
  const hasHan = /\p{Script=Han}/u.test(answer);
  const backups = hasHan
    ? [
        '这一说法混用了另一段落中的前提条件',
        '该选项对应的是文章尚未测量的延伸情形',
        '表述把局部观察扩大到了文中未覆盖的范围',
        '选项保留了原文主题词但改变了两者的对应关系',
      ]
    : [
        'To extrapolate the finding to groups omitted from the record',
        'To treat a secondary constraint as the main stated conclusion',
        'To combine details from separate paragraphs into one claim',
        'To present a plausible background factor as directly proven',
      ];
  for (const b of backups) {
    if (opts.length >= 4) break;
    const k = answerKey(b);
    if (!seen.has(k)) {
      seen.add(k);
      opts.push(b);
    }
  }
  // Keep only distractor notes matching the final 3 distractors
  const filteredNotes: Record<string, string> = {};
  if (distractorNotes) {
    const finalSet = new Set(opts.slice(1).map((o) => o.trim()));
    for (const [k, v] of Object.entries(distractorNotes)) {
      if (finalSet.has(k.trim()) && v.trim().length >= 2) {
        filteredNotes[k.trim()] = v.trim();
      }
    }
  }
  return {
    kind: 'choice',
    prompt,
    answer: opts[0]!,
    choices: seededShuffle(opts.slice(0, 4), seed),
    why,
    ...(Object.keys(filteredNotes).length ? { distractorNotes: filteredNotes } : {}),
  };
}

/**
 * Picks lines from `extra` that are NOT included in the current passage paragraphs,
 * creating genuine same-theme "unmentioned" traps instead of cartoonish fake sentences.
 */
function pickUnshownLines(allExtra: Line[], shownTexts: string[], fallback: Line[]): Line[] {
  const joined = shownTexts.join(' ').toLowerCase();
  const unshown = allExtra.filter((l) => !joined.includes(l[0].toLowerCase()));
  if (unshown.length >= 2) return unshown;
  return unshown.length ? [...unshown, ...fallback] : fallback;
}

/**
 * Builds a coherent 3-paragraph Reading Comprehension passage tailored to CEFR level
 * and Academic vs General Training genre.
 */
function buildLocatePassage(
  level: Level,
  track: Track,
  lines: Line[],
  extra: Line[],
  variant: number,
  themeId = '',
): {
  passage: string;
  p1: string;
  p2: string;
  p3: string;
  focusA: Line;
  focusB: Line;
  focusC: Line;
  gapTarget: Line;
  unshown: Line[];
} {
  const foundation = ['Pre-A1', 'A1', 'A2'].includes(level);
  const academic = track === 'Academic';
  const [a, b, c, d] = lines as [Line, Line, Line, Line];
  const [e, f, g, h] = (extra.length >= 4 ? extra : lines) as [Line, Line, Line, Line];
  const styleIdx = (hashKey(themeId) + variant) % 3;

  const focusA = variant === 0 ? a : c;
  const focusB = variant === 0 ? e : g;
  const focusC = variant === 0 ? d : b;
  const gapTarget = singleWordLine(variant === 0 ? [f, g, b] : [h, e, d]);

  let p1: string;
  let p2: string;
  let p3: string;

  if (foundation) {
    const headers = ['Neighbourhood Bulletin', 'Visitor Information Card', 'Weekly Club Newsletter'];
    p1 =
      variant === 0
        ? `${headers[styleIdx]}. ${a[0]} ${b[0]}`
        : `${headers[(styleIdx + 1) % 3]}. ${c[0]} ${d[0]}`;
    p2 =
      variant === 0
        ? `Practical details to keep in mind: ${e[0]} ${f[0]}`
        : `Here is what else you should know: ${g[0]} ${h[0]}`;
    p3 =
      variant === 0
        ? `Before you go, remember this closing note: ${c[0]} ${d[0]}`
        : `Quick recap of the main points: ${a[0]} ${b[0]}`;
  } else if (academic) {
    const openers = [
      `Field Study Digest. ${a[0]} ${b[0]} Together, these observations illustrate why analysts examine multiple indicators side by side.`,
      `Journal Brief. ${a[0]} ${b[0]} Early commentators often focused on only one of these points while overlooking the other.`,
      `Comparative Report. ${a[0]} ${b[0]} Documenting both factors establishes a reliable baseline for evaluation.`,
    ];
    const altOpeners = [
      `Case Evaluation. ${c[0]} ${d[0]} Separating confirmed patterns from assumptions is essential before drawing broader conclusions.`,
      `Research Note. ${c[0]} ${d[0]} A closer look at how these conditions interact clarifies the underlying trend.`,
      `Empirical Summary. ${c[0]} ${d[0]} Reviewers first verified these core details across the available records.`,
    ];
    p1 = variant === 0 ? openers[styleIdx]! : altOpeners[styleIdx]!;
    p2 =
      variant === 0
        ? `Supplementary evidence adds a practical layer. ${e[0]} ${f[0]} Taking these constraints into account prevents readers from overstating how widely a single finding applies.`
        : `Follow-up records highlight a further dimension. ${g[0]} ${h[0]} Balancing immediate effects against longer-term trade-offs therefore remains central to the debate.`;
    p3 =
      variant === 0
        ? `Finally, reviewers highlighted the remaining boundary conditions: ${c[0]} ${d[0]}`
        : `These observations should still be read alongside the baseline findings: ${a[0]} ${b[0]}`;
  } else {
    const gtOpeners = [
      `Workplace Handbook Update. ${a[0]} ${b[0]} Please check both points before responding to routine enquiries.`,
      `Public Service Notice. ${a[0]} ${b[0]} Residents and visitors should review the details below ahead of time.`,
      `Operations Memo. ${a[0]} ${b[0]} Following this guidance helps avoid common scheduling mix-ups.`,
    ];
    const gtAlt = [
      `Service Review Circular. ${c[0]} ${d[0]} Team members should verify each requirement rather than relying on older habits.`,
      `Customer Guidance Note. ${c[0]} ${d[0]} Checking these rules early saves time during peak hours.`,
      `Local Advisory. ${c[0]} ${d[0]} Clear communication ensures everyone knows what to expect.`,
    ];
    p1 = variant === 0 ? gtOpeners[styleIdx]! : gtAlt[styleIdx]!;
    p2 =
      variant === 0
        ? `On-the-ground feedback also noted two practical details: ${e[0]} ${f[0]}`
        : `Day-to-day coordination involves two additional points: ${g[0]} ${h[0]}`;
    p3 =
      variant === 0
        ? `Please keep this final reminder in view as well: ${c[0]} ${d[0]}`
        : `For reference, the baseline rules still apply: ${a[0]} ${b[0]}`;
  }

  const unshown = pickUnshownLines(extra, [p1, p2, p3], lines);
  return {
    passage: [p1, p2, p3].join('\n\n'),
    p1,
    p2,
    p3,
    focusA,
    focusB,
    focusC,
    gapTarget,
    unshown,
  };
}

/**
 * 1) `{id}-locate`: Exam-grade Multi-Paragraph Reading Comprehension (5 questions).
 *    Zero cartoon/extreme distractors & zero title-keyword giveaways:
 *    - Q1: Rhetorical Purpose / Main Idea among 4 equally realistic, balanced exam purposes
 *    - Q2: Paragraph-1 Boundary Check (uses real sentences from P2, P3, and unincluded same-theme notes as traps!)
 *    - Q3: IELTS Paraphrase / Evidence Alignment (B1+ uses evidence.ts paraphrase vs contradiction vs NOT GIVEN!)
 *    - Q4: Summary Completion (single verbatim word)
 *    - Q5: Closing-Paragraph Qualification / Scope Check (4 balanced interpretations, zero caricatures)
 */
export function buildReadingLocatePacks(
  level: Level,
  theme: Theme,
  track: Track,
): Pack[] {
  const [id, title, , rule, lines] = theme;
  const extra = readingBank[id] ?? lines;
  const foundation = ['Pre-A1', 'A1', 'A2'].includes(level);
  const academic = track === 'Academic';
  const ev = evidence[id];

  return [0, 1].map((v) => {
    const { passage, focusA, focusB, focusC, gapTarget, unshown } = buildLocatePassage(
      level,
      track,
      lines,
      extra,
      v,
      id,
    );
    const seed = `${id}-locate-${foundation ? 'f' : track}-${v}`;
    const missingLine = unshown[0]!;

    // Q1: Overall rhetorical purpose — 4 symmetric, realistic options with NO topic-title giveaway
    const q1 = foundation
      ? (() => {
          const ans = 'To share core facts and practical notes in one short guide';
          const d1 = 'To report a change in ticket prices for next summer';
          const d2 = 'To compare feedback from two different neighbourhoods';
          const d3 = 'To explain how to apply for a refund after cancelling';
          return mcq4(
            'What is the main purpose of this short text?',
            ans,
            [d1, d2, d3],
            '全文三段依次给出核心信息、实际细节与结尾提醒，属于简明实用指南（guide/facts and practical notes）。其余三项听起来都是常见公告主题，但文中并未涉及票价变动、跨社区反馈对比或退款流程。',
            seed + '-q1',
            {
              [d1]: '无中生有（常见公告主题干扰）：短文没有谈到明年夏天的票价调整。',
              [d2]: '无中生有：短文只围绕单一场景展开，没有做两个街区的反馈对比。',
              [d3]: '无中生有：文中并未提及取消或申请退款的步骤。',
            },
          );
        })()
      : academic
        ? (() => {
            const ans = 'To pair core findings with the boundaries that shape how they apply';
            const d1 = 'To trace changes in public spending across several decades';
            const d2 = 'To compare two competing surveys using identical sample sizes';
            const d3 = 'To propose a new schedule replacing an earlier arrangement';
            return mcq4(
              'What is the primary purpose of the passage?',
              ans,
              [d1, d2, d3],
              '主旨题看篇章结构：首段呈现核心观察（baseline observations），第二段补充制约条件（limiting conditions），末段收束判断边界。其余三项均属高频学术文章目的，但本文未追踪多年财政支出、未对比两组同规模问卷，也未发布新日程表。',
              seed + '-q1',
              {
                [d1]: '错位主旨干扰：本文没有跨数十年的公共开支数据走势。',
                [d2]: '张冠李戴干扰：文中并未将两项样本量相同的调查做平行对比。',
                [d3]: '过度推断干扰：作者是在界定评估条件，并非提出替代性的新时间表。',
              },
            );
          })()
        : (() => {
            const ans = 'To combine confirmed rules with practical reminders for readers';
            const d1 = 'To explain how a past complaint was resolved by management';
            const d2 = 'To summarise annual budget adjustments across several branches';
            const d3 = 'To invite readers to submit proposals for a future policy';
            return mcq4(
              'What is the main purpose of this notice?',
              ans,
              [d1, d2, d3],
              '第一段交代已确认的核心规则，第二段补充一线实用细节，末段给出提醒，目的正是将核实规则与实操提示合并呈现。其余三项均为职场/公共通知常见目的，但本文未处理投诉纠纷、未通报年度预算，也未征集新政策提案。',
              seed + '-q1',
              {
                [d1]: '常见通知干扰：本文并非投诉处理结果通报。',
                [d2]: '范围错位干扰：文中未出现各分支机构的年度预算调整。',
                [d3]: '目的混淆干扰：本文重在告知现行安排，未向读者征集新提案。',
              },
            );
          })();

    // Q2: Strict Paragraph-1 Boundary Check — traps come from P2, P3, and an unincluded SAME-THEME line!
    // Every option is calm, natural, and on-topic, so skimming for topic words fails!
    const q2 = mcq4(
      '只看文章【第一段】，以下哪条信息确实出现在第一段中？（段落边界定位）',
      focusA[3],
      [focusB[3], focusC[3], missingLine[3]],
      `定位第一段原句：${focusA[0]}（${focusA[3]}）。本题四个选项全部属于“${title}”同一主题，光扫关键词极易误选：其中两项分别藏在第二段与第三段（错位段陷阱），另一项虽主题相关但并未收录进本篇短文。`,
      seed + '-q2',
      {
        [focusB[3]]: `错位段陷阱（原话词陷阱）：该信息确实写在原文里，但它出现在【第二段】（${focusB[0]}），而非第一段。`,
        [focusC[3]]: `错位段陷阱（原话词陷阱）：该信息写在【第三段】结尾提醒中（${focusC[0]}），不属于第一段内容。`,
        [missingLine[3]]: `同主题未提及陷阱：这是本主题常见表述，但当前这篇短文并未包含该句子。`,
      },
    );

    // Q3: For B1+ with evidence.ts → real IELTS Paraphrase Alignment (zero verbatim copying!).
    //     For Foundation → Paragraph-2 Boundary Check with same-theme cross-paragraph traps!
    const q3 = !foundation && ev
      ? (() => {
          const [supported, opposite, missing, reason] = ev;
          const fourthTrap =
            'The passage uses the supplementary note to set aside the point introduced in Paragraph 1.';
          return mcq4(
            'Which statement best aligns with the evidence presented in the passage?',
            supported,
            [opposite, missing, fourthTrap],
            `同义替换核对：正确答案将原文证据改写为「${supported}」（${reason}）。做题时注意区分“原文反证”“同主题未提及”与“曲解段落关系”三类干扰。`,
            seed + '-q3',
            {
              [opposite]: `反证矛盾陷阱（FALSE）：与原文事实/限定条件相冲突（${reason}）。`,
              [missing]: '未提及过度推断（NOT GIVEN）：沿用了本文话题，但文中并没有提供确认该细节的证据。',
              [fourthTrap]: '段落关系误读：第二段是在补充和限定第一段，而非否定或抛弃第一段的事实。',
            },
          );
        })()
      : mcq4(
          '只看文章【第二段】，下列哪条补充细节确实写在第二段中？（跨段边界核对）',
          focusB[3],
          [focusA[3], focusC[3], missingLine[3]],
          `定位第二段原句：${focusB[0]}（${focusB[3]}）。其余选项分别位于第一段、第三段或根本未收录在本卡中，必须核对段落位置作答。`,
          seed + '-q3',
          {
            [focusA[3]]: `错位段陷阱：这条信息写在【第一段】（${focusA[0]}），不是第二段的补充细节。`,
            [focusC[3]]: `错位段陷阱：这条信息出现在【第三段】（${focusC[0]}），不是第二段。`,
            [missingLine[3]]: '同主题未提及陷阱：本卡没有收录这条补充信息。',
          },
        );

    const q4: Item = {
      kind: 'gap',
      prompt: `Summary Completion (write ONE WORD from the passage):\n${clozeWord(gapTarget)}`,
      answer: gapTarget[1],
      why: `定位原文句子：${gapTarget[0]}（${gapTarget[3]}）。空格处应填入原文词汇 ${gapTarget[1]}（“${gapTarget[2]}”）。`,
    };

    // Q5: Closing-paragraph rhetorical role & scope inference — 4 balanced interpretations
    const q5 = foundation
      ? (() => {
          return mcq4(
            '根据文章最后一段的提醒，读者应当怎样理解整张信息卡？',
            `把结尾提醒「${cleanZh(focusC[3])}」与前文信息结合起来看`,
            [
              `以结尾信息为准，忽略第一段的「${cleanZh(focusA[3])}」`,
              `重点依据卡片未写出的「${cleanZh(missingLine[3])}」作决定`,
              `把第二段的「${cleanZh(focusB[3])}」当成整张卡片唯一有效的规则`,
            ],
            `定位末段：${focusC[0]}（${focusC[3]}）。末段的作用是汇总提醒（recap / closing note），需要与前文共同成立，而非相互替代或引入卡外信息。${rule}`,
            seed + '-q5',
            {
              [`以结尾信息为准，忽略第一段的「${cleanZh(focusA[3])}」`]: '段落关系误读：末段并未否定第一段的事实。',
              [`重点依据卡片未写出的「${cleanZh(missingLine[3])}」作决定`]: '无依据外推陷阱：该信息并未出现在本张卡片中。',
              [`把第二段的「${cleanZh(focusB[3])}」当成整张卡片唯一有效的规则`]: '以偏概全陷阱：第二段只是补充细节，不能替代首尾信息。',
            },
          );
        })()
      : (() => {
          const ans =
            'To keep earlier observations bounded by the closing condition rather than over-generalising';
          const d1 =
            'To replace the empirical record in Paragraph 1 with a separate case from Paragraph 2';
          const d2 =
            'To suggest that the supplementary factor makes baseline verification unnecessary';
          const d3 =
            'To signal that future revisions will rely mainly on unrecorded outside indicators';
          return mcq4(
            'What does the final paragraph most strongly imply about interpreting the passage?',
            ans,
            [d1, d2, d3],
            `定位末段：${focusC[0]}（${focusC[3]}）。三段结构强调“把基线观察与末段边界条件并列审视”，防止过度外推。其余三项都微妙曲解了段与段之间的逻辑主次。${rule}`,
            seed + '-q5',
            {
              [d1]: '张冠李戴/替代陷阱：末段没有用第二段取代第一段，而是要求合并考量。',
              [d2]: '逻辑反转陷阱：补充条件恰恰提醒需核对基线，而非省略核验。',
              [d3]: '过度推断陷阱：文中没有预告未来修订会依赖哪些未记录的外部指标。',
            },
          );
        })();

    return {
      task: `精读关于“${title}”的三段短文，完成写作目的判断、跨段边界定位、同义证据核对、摘要填空与推理判断（共 5 题）。`,
      source: passage,
      items: [q1, q2, q3, q4, q5],
    };
  });
}

/**
 * 2) `{id}-context`: Multi-Paragraph Reading Comprehension focusing on
 *    Vocabulary-in-Context, Rhetorical Function (symmetric academic English choices),
 *    Measured Writer Register, Structural Contrast & Gap (5 questions).
 */
export function buildReadingContextPacks(
  level: Level,
  theme: Theme,
  track: Track,
): Pack[] {
  const [id, title, , rule, lines] = theme;
  const extra = readingBank[id] ?? lines;
  const foundation = ['Pre-A1', 'A1', 'A2'].includes(level);
  const academic = track === 'Academic';
  const [marked, contrastReason] = contrasts[id] ?? ['[is/am]', rule, ''];
  const match = marked.match(/\[([^\]/]+)\/([^\]]+)\]/);
  const correctForm = match?.[1] ?? lines[0]![1];
  const wrongForm = match?.[2] ?? 'other';
  const expanded = expandContrastChoices(id, correctForm, wrongForm);
  const contrastModel = marked.replace(/\[([^\]/]+)\/([^\]]+)\]/, '$1');
  const contrastStem = marked.replace(/\[([^\]/]+)\/([^\]]+)\]/, '___');

  return [0, 1].map((v) => {
    const lexTarget = v === 0 ? lines[1]! : extra[1]!;
    const secondTarget = v === 0 ? extra[2]! : lines[2]!;
    const thirdTarget = v === 0 ? lines[3]! : extra[3]!;
    const gapLine = singleWordLine(
      [thirdTarget, secondTarget, lines[0]!].filter(
        (l) => l[1].toLowerCase() !== lexTarget[1].toLowerCase(),
      ),
    );
    const seed = `${id}-context-${foundation ? 'f' : track}-${v}`;

    const passage = foundation
      ? [
          `Reader's Mini-Article: ${title}. ${lines[v]![0]} ${lexTarget[0]} Readers can understand the situation better when they look at the words around “${lexTarget[1]}”.`,
          `Let us compare another detail from the same setting. ${secondTarget[0]} ${thirdTarget[0]} Notice also how standard English expresses a key point clearly: ${contrastModel}`,
        ].join('\n\n')
      : academic
        ? [
            `Analytical Review: ${title}. When examining this topic, commentators first point to concrete evidence in context. ${lines[v]![0]} ${lexTarget[0]} Interpreting the precise force of “${lexTarget[1]}” requires attending to the surrounding claims rather than relying on an isolated dictionary gloss.`,
            `A second perspective qualifies how far that observation extends. ${secondTarget[0]} ${thirdTarget[0]} Careful academic prose maintains measured precision—for instance, noting that ${contrastModel} Rather than making sweeping promises, the author weighs how each factor interacts with the rest of the case.`,
          ].join('\n\n')
        : [
            `Practical Case Review: ${title}. Everyday reports on this issue start with what people actually experience on the ground. ${lines[v]![0]} ${lexTarget[0]} Paying attention to how “${lexTarget[1]}” connects with nearby details prevents common misunderstandings.`,
            `Looking further ahead, practical planning requires balancing a second set of facts. ${secondTarget[0]} ${thirdTarget[0]} Clear communication also depends on accurate phrasing—as in the reminder: ${contrastModel} Keeping the tone factual helps everyone respond appropriately.`,
          ].join('\n\n');

    const glossDists = confusableGlossOptions(lexTarget, level, seed + '-lex');
    const glossNotes = Object.fromEntries(
      glossDists.map((d) => [
        d,
        `同词性易混词干扰：「${d}」字面可作相近词类，但代入原句「${lexTarget[0]}」后与上下文搭配不合。`,
      ]),
    );
    const q1 = mcq4(
      `结合第一段上下文，文中出现的“${lexTarget[1]}”最贴近下列哪项同词性含义？（语境词义推断）`,
      lexTarget[2],
      glossDists,
      `原句：${lexTarget[0]}（${lexTarget[3]}）。结合前后句搭配可知，${lexTarget[1]} 在此处表示“${lexTarget[2]}”。其余三个选项虽属同词性易混概念，但代入原句会导致语义不通。`,
      seed + '-q1',
      glossNotes,
    );

    const q2 = foundation
      ? mcq4(
          '作者在第二段补充新句子的主要作用是什么？（段落功能）',
          '补充同一场景下的另一条具体细节，帮助理解前文',
          [
            '对比另一座城市的同类场所，说明两地费用差别',
            '回顾去年的旧规则，解释为什么今天换成了新制度',
            '列出读者需要提前填写并递交的书面申请步骤',
          ],
          `第二段引入 ${secondTarget[0]} 与 ${thirdTarget[0]}，目的在于补充同场景下的附加信息并示范准确表达。其余三项虽都是常见段落写法，但本文并未提及他城费用、去年旧规或书面申请表。`,
          seed + '-q2',
          {
            '对比另一座城市的同类场所，说明两地费用差别': '无中生有：文中没有跨城市或费用对比。',
            '回顾去年的旧规则，解释为什么今天换成了新制度': '时间与主题错位：文章没有回顾去年的旧规则。',
            '列出读者需要提前填写并递交的书面申请步骤': '常见功能干扰：文中不含申请表格或递交流程。',
          },
        )
      : (() => {
          const ans = 'To add a qualifying angle that refines the opening observation';
          const d1 = 'To illustrate the opening point through a regional cost breakdown';
          const d2 = 'To contrast two rival groups surveyed in separate calendar years';
          const d3 = 'To outline the step-by-step timetable for an upcoming replacement';
          return mcq4(
            'Why does the author introduce the second paragraph?',
            ans,
            [d1, d2, d3],
            '第二段以 A second perspective qualifies… / practical planning requires balancing… 起头，功能是“补充限定（Qualification）”，精炼并界定首段观察的适用边界。其余三项均为高频学术段落功能，但第二段并无区域成本拆分、跨年度团体对比或替代方案时间表。',
            seed + '-q2',
            {
              [d1]: '修辞功能错位：第二段没有展开区域性的成本明细拆解。',
              [d2]: '张冠李戴干扰：文中并未比较两个不同年份受访群体的观点冲突。',
              [d3]: '过度推断干扰：段落并没有列出后续替代方案的实施时间表。',
            },
          );
        })();

    const q3 = foundation
      ? mcq4(
          '从全文用词和语气来看，这段文字最接近哪一种表达风格？（语气与文体）',
          '平实说明具体信息并提示留意细节',
          [
            '热情发出活动邀请并请对方确认出席人数',
            '讲述一次意外经历并总结当时的教训',
            '礼貌提出服务投诉并请求对方给予回复',
          ],
          '本文直接陈述当下事实与语言提醒，属于客观平实的说明性短文，并非邀请函、个人叙事或投诉信。',
          seed + '-q3',
          {
            '热情发出活动邀请并请对方确认出席人数': '文体错位：短文没有发出邀请或询问是否参加。',
            '讲述一次意外经历并总结当时的教训': '文体错位：本文不是回顾某次意外事件的记叙文。',
            '礼貌提出服务投诉并请求对方给予回复': '文体错位：文中没有表达不满或提出投诉要求。',
          },
        )
      : (() => {
          const ans = 'Careful and even-handed, framing findings through specific criteria';
          const d1 = 'Prescriptive and urgent, urging immediate adoption of one rule';
          const d2 = 'Narrative and chronological, recounting past events step by step';
          const d3 = 'Personal and reflective, evaluating choices through private memory';
          return mcq4(
            'Which description best captures the writer’s tone and approach?',
            ans,
            [d1, d2, d3],
            '学术与实务短评题中，四个语气选项都会听起来很正式专业：本文注重语境核对、分寸表达与多因素权衡（even-handed and careful），区别于“呼吁立即推行某规定”“按时间顺序叙事”或“以个人回忆作反思”。',
            seed + '-q3',
            {
              [d1]: '语气错位：文章没有使用敦促立即采纳某规则的指令性口吻。',
              [d2]: '体裁错位：全文并非按时间脉络记录历史事件经过的记叙文。',
              [d3]: '视角错位：作者采用分析性客观视角，而非基于个人回忆的自述。',
            },
          );
        })();

    const q4 = mcq4(
      `请选出符合本文标准英语语法与语境逻辑的一项补全句子：\n${contrastStem}`,
      correctForm,
      expanded.distractors,
      `${contrastReason}`,
      seed + '-q4',
      expanded.distractorNotes,
    );

    const q5: Item = {
      kind: 'gap',
      prompt: `根据第二段信息补全关键词（限填原文一词）：\n${clozeWord(gapLine)}`,
      answer: gapLine[1],
      why: `定位第二段原句：${gapLine[0]}（${gapLine[3]}），应填 ${gapLine[1]}。`,
    };

    return {
      task: `阅读关于“${title}”的双段评述短文，完成语境词义推断、段落功能分析、作者态度判断、语法结构辨析与细节填空（共 5 题）。`,
      source: passage,
      items: [q1, q2, q3, q4, q5],
    };
  });
}

/**
 * 3) `{id}-scope`: Evidence Boundaries, TRUE / FALSE / NOT GIVEN & Multi-Paragraph Synthesis.
 *    Preserves exact IELTS T/F/NG choice-set & C1/C2 perspective paragraph invariants on Pack 0,
 *    while upgrading Pack 1, Pack 2, and Foundation packs to zero-caricature, passage-anchored items!
 */
export function buildReadingScopePacks(
  level: Level,
  theme: Theme,
  track: Track,
): { packs: Pack[]; task: string; method: string } {
  const [id, title, , rule, lines] = theme;
  const extra = readingBank[id] ?? lines;
  const foundation = ['Pre-A1', 'A1', 'A2'].includes(level);
  const academic = track === 'Academic';
  const second = perspectives[id];

  if (!foundation) {
    const [supported, opposite, missing, reason] = evidence[id]!;
    const p1 = lines.map(([s]) => s).join(' ');
    const p2 = second
      ? second.source
      : academic
        ? `Supplementary evaluation records add further context to these observations. ${extra.map(([s]) => s).join(' ')} Analysts emphasise that conclusions apply only to the documented conditions.`
        : `Practical site notes provide additional guidance for staff and residents. ${extra.map(([s]) => s).join(' ')} Coordinators should check what is explicitly stated before giving advice.`;
    const extendedPassage = p1 + '\n\n' + p2;

    const claims = [
      { prompt: supported, answer: 'TRUE' as const, why: reason },
      { prompt: opposite, answer: 'FALSE' as const, why: reason },
      {
        prompt: missing,
        answer: 'NOT GIVEN' as const,
        why: '材料中没有交代这一信息，现有证据既不能确认也不能否定。',
      },
    ];
    const order = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;
    if (order >= 3) claims.reverse();
    const offset = order % 3;
    const rotated = [...claims.slice(offset), ...claims.slice(0, offset)];

    const pack0Items: Item[] = rotated.map((q) => ({
      ...q,
      kind: 'choice',
      choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
    }));

    const extraGap = singleWordLine(extra);
    if (second) {
      pack0Items.push({
        kind: 'gap',
        prompt: second.prompt,
        answer: second.answer,
        why: second.why,
      });
      pack0Items.push({
        kind: 'gap',
        prompt: `Complete the observation from Paragraph 1 (ONE WORD):\n${clozeWord(singleWordLine(lines))}`,
        answer: singleWordLine(lines)[1],
        why: `${singleWordLine(lines)[0]}\n第一段对应关键词为 ${singleWordLine(lines)[1]}。`,
      });
    } else {
      pack0Items.push({
        kind: 'gap',
        prompt: `Complete the supplementary note from Paragraph 2 (ONE WORD):\n${clozeWord(extraGap)}`,
        answer: extraGap[1],
        why: `${extraGap[0]}\n第二段对应关键词为 ${extraGap[1]}（“${extraGap[2]}”）。`,
      });
      const g2 = singleWordLine(
        lines.filter((l) => l[1].toLowerCase() !== extraGap[1].toLowerCase()),
      );
      pack0Items.push({
        kind: 'gap',
        prompt: `Complete the baseline detail from Paragraph 1 (ONE WORD):\n${clozeWord(g2)}`,
        answer: g2[1],
        why: `${g2[0]}\n第一段对应关键词为 ${g2[1]}（“${g2[2]}”）。`,
      });
    }

    const pack0Task = `精读“${title}”的双段材料。前 3 题按雅思阅读标准判断 TRUE / FALSE / NOT GIVEN；后 2 题从对应段落摘录单个英文关键词完成摘要填空。`;

    // Pack 1: Distinct 5-question multi-paragraph reading comprehension & evidence boundary exam set
    const seed1 = `${id}-scope-${track}-1`;
    const p1Alt = academic
      ? `Comparative Case Report: ${title}. ${lines[2]![0]} ${lines[3]![0]} Researchers noted these details first, yet cautioned against drawing inferences beyond what was directly recorded.`
      : `Service Review Notice: ${title}. ${lines[1]![0]} ${lines[0]![0]} Please rely strictly on the confirmed details below rather than informal assumptions.`;
    const p2Alt = second
      ? second.source
      : `${extra[0]![0]} ${extra[1]![0]} ${extra[2]![0]} Analysts confirmed that points outside these written notes were not measured here.`;
    const altPassage = p1Alt + '\n\n' + p2Alt;

    const pack1Task = `阅读“${title}”的对比核查材料，完成证据支持项辨析、未提及项甄别、T/F/NG、摘要填空与段落逻辑题（共 5 题）。`;
    const targetSupported = academic ? lines[2]! : lines[1]!;
    const unmentioned = academic ? lines[0]! : lines[3]!;
    const gapP2 = second
      ? { prompt: second.prompt, answer: second.answer, why: second.why }
      : {
          prompt: `Complete the second-paragraph note (ONE WORD):\n${clozeWord(singleWordLine([extra[0]!, extra[1]!]))}`,
          answer: singleWordLine([extra[0]!, extra[1]!])[1],
          why: `${singleWordLine([extra[0]!, extra[1]!])[0]}`,
        };
    const sameThemeNotGiven = extra[3] ?? unmentioned;

    const pack1: Pack = {
      task: pack1Task,
      source: altPassage,
      items: [
        mcq4(
          'Which statement is directly supported by the text above?',
          targetSupported[3],
          [missing, opposite, unmentioned[3]],
          `定位第一段原句：${targetSupported[0]}（${targetSupported[3]}）。其余选项分别属于同主题未提及项（NOT GIVEN）或与原文限定相反的矛盾项（FALSE）。`,
          seed1 + '-q1',
          {
            [missing]: '未提及陷阱（NOT GIVEN）：文中未提供确认该陈述的依据。',
            [opposite]: `反证矛盾陷阱（FALSE）：与原文事实或条件相悖（${reason}）。`,
            [unmentioned[3]]: '同主题跨篇陷阱：这是本单元另一句常见信息，但并未写在这篇变体短文里。',
          },
        ),
        mcq4(
          'Which point is NOT mentioned in this specific passage?',
          unmentioned[3],
          [targetSupported[3], extra[0]![3], second ? '第二段关于评估方法或样本局限的补充讨论' : extra[1]![3]],
          `当前短文明确包含了“${targetSupported[3]}”和第二段补充信息，但省略了“${unmentioned[3]}”。`,
          seed1 + '-q2',
          {
            [targetSupported[3]]: `原文已有依据：见第一段「${targetSupported[0]}」。`,
            [extra[0]![3]]: `原文已有依据：第二段明确提到这一信息。`,
            [extra[1]![3]]: `原文已有依据：第二段明确包含这一补充细节。`,
            '第二段关于评估方法或样本局限的补充讨论': '原文已有依据：第二段正是针对样本/方法的延伸讨论。',
          },
        ),
        {
          kind: 'choice',
          prompt: `Do the following statements agree with the passage? ${sameThemeNotGiven[0]}`,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: altPassage.toLowerCase().includes(sameThemeNotGiven[0].toLowerCase())
            ? 'TRUE'
            : 'NOT GIVEN',
          why: altPassage.toLowerCase().includes(sameThemeNotGiven[0].toLowerCase())
            ? `原文第二段明确包含此句：${sameThemeNotGiven[0]}。`
            : `虽同属“${title}”话题，但这篇变体短文并未收录该句信息，不能靠印象判 TRUE，应选 NOT GIVEN。`,
        },
        { kind: 'gap', ...gapP2 },
        mcq4(
          'How does the second paragraph function in relation to the opening report?',
          'It adds parallel observations while keeping the scope limited to recorded facts',
          [
            'It compares annual expenditure across three unrelated regions',
            'It updates the opening statement by replacing an earlier timetable',
            'It summarises interview quotes supporting a wider national forecast',
          ],
          `第二段通过平行补充记录来界定已知信息边界，并不涉及跨区域年度开销、新时间表替换或全国预测。${rule}`,
          seed1 + '-q5',
          {
            'It compares annual expenditure across three unrelated regions':
              '无中生有干扰：文中并无跨区域年度支出数据。',
            'It updates the opening statement by replacing an earlier timetable':
              '逻辑错位干扰：第二段是平行补充，并未替代旧日程表。',
            'It summarises interview quotes supporting a wider national forecast':
              '过度外推干扰：本文未做出全国性的延伸预测。',
          },
        ),
      ],
    };

    const pack2: Pack = {
      task: pack1Task,
      source:
        (academic
          ? `Follow-up Audit: ${title}. ${lines[0]![0]} ${lines[1]![0]} Investigators emphasised that only directly observed variables can support a firm conclusion.`
          : `Updated Practical Guidance: ${title}. ${lines[2]![0]} ${lines[3]![0]} Staff should distinguish confirmed rules from unverified assumptions.`) +
        '\n\n' +
        (second
          ? second.source
          : `${extra[2]![0]} ${extra[3]![0]} Details outside these records remain unconfirmed.`),
      items: [
        {
          kind: 'choice',
          prompt: supported,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'TRUE',
          why: reason,
        },
        {
          kind: 'choice',
          prompt: opposite,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'FALSE',
          why: reason,
        },
        {
          kind: 'choice',
          prompt: missing,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'NOT GIVEN',
          why: '材料中没有交代这一信息，现有证据既不能确认也不能否定。',
        },
        { kind: 'gap', ...gapP2 },
        mcq4(
          'What main caution do the two paragraphs share when framing conclusions?',
          'Separating directly documented findings from untested assumptions outside the record',
          [
            'Replacing written records with short-term impressions from informal surveys',
            'Combining findings from separate decades to establish a single fixed average',
            'Focusing on overall totals rather than checking individual operating conditions',
          ],
          `两段文本共同强调严守直接证据边界、区分已记录事实与未核实假设。${rule}`,
          seed1 + '-p2q5',
          {
            'Replacing written records with short-term impressions from informal surveys':
              '方向反转陷阱：文章强调依据正式记录，而非非正式印象。',
            'Combining findings from separate decades to establish a single fixed average':
              '无中生有陷阱：文中未跨数十年求固定平均值。',
            'Focusing on overall totals rather than checking individual operating conditions':
              '逻辑相反陷阱：文章正是提醒关注具体前提与边界条件。',
          },
        ),
      ],
    };

    return {
      packs: [{ task: pack0Task, source: extendedPassage, items: pack0Items }, pack1, pack2],
      task: pack0Task,
      method:
        '先圈出题干中的比较对象、数量范围与限定词，回原文逐项核对：有同义证据支持选 TRUE，有直接反证选 FALSE，既无支持也无反证选 NOT GIVEN。' +
        rule,
    };
  }

  // Foundation (Pre-A1..A2): Multi-paragraph KET-style evidence & unmentioned-detail reading sets
  const packs = [0, 1].map((v) => {
    const shown = v === 0 ? [lines[0]!, lines[1]!, extra[0]!] : [lines[2]!, lines[3]!, extra[2]!];
    const hidden = v === 0 ? lines[3]! : lines[0]!;
    const extraHidden = (v === 0 ? extra[3] : extra[1]) ?? hidden;
    const gapRow = singleWordLine(shown);
    const seed = `${id}-scope-f-${v}`;
    const passage = [
      `Short Fact Sheet: ${title}. ${shown[0]![0]} ${shown[1]![0]}`,
      `One more confirmed note is listed below. ${shown[2]![0]} Other details are not included on this card today.`,
    ].join('\n\n');

    return {
      task: `阅读“${title}”的双段信息卡，分清文中明确写出的事实与未提及的同主题信息（共 5 题）。`,
      source: passage,
      items: [
        mcq4(
          '只看第一段，下列哪条信息在第一段中有明确依据？',
          shown[0]![3],
          [shown[2]![3], hidden[3], extraHidden[3]],
          `定位第一段首句：${shown[0]![0]}（${shown[0]![3]}）。其余选项来自第二段或并未列入这张信息卡。`,
          seed + '-q1',
          {
            [shown[2]![3]]: `错位段陷阱：这条信息写在【第二段】（${shown[2]![0]}），不是第一段。`,
            [hidden[3]]: '同主题未提及陷阱：这张卡片没有写出这条信息。',
            [extraHidden[3]]: '同主题未提及陷阱：虽然相关，但未收入本次短文。',
          },
        ),
        mcq4(
          '下面哪条同主题信息在整张信息卡中并没有提及？',
          hidden[3],
          [shown[0]![3], shown[1]![3], shown[2]![3]],
          `本文只给出了“${shown.map((s) => s[3]).join('')}”，并未提及“${hidden[3]}”。`,
          seed + '-q2',
          {
            [shown[0]![3]]: `原文已有：第一段写明了 ${shown[0]![0]}。`,
            [shown[1]![3]]: `原文已有：第一段写明了 ${shown[1]![0]}。`,
            [shown[2]![3]]: `原文已有：第二段写明了 ${shown[2]![0]}。`,
          },
        ),
        {
          kind: 'choice' as const,
          prompt: `判断正误（基于本文证据）：${shown[2]![0]}`,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'TRUE',
          why: `第二段明确写出了原句证据：${shown[2]![0]}。`,
        },
        {
          kind: 'choice' as const,
          prompt: `判断正误（基于本文证据）：${extraHidden[0]}`,
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: passage.toLowerCase().includes(extraHidden[0].toLowerCase())
            ? 'TRUE'
            : 'NOT GIVEN',
          why: passage.toLowerCase().includes(extraHidden[0].toLowerCase())
            ? `信息卡中确实写出了这句证据：${extraHidden[0]}。`
            : '短文虽然属于同一主题，但没有列出这句信息，不能靠印象判断，应选 NOT GIVEN。',
        },
        {
          kind: 'gap' as const,
          prompt: `从短文中找出恰当的单个英文词补全句子：\n${clozeWord(gapRow)}`,
          answer: gapRow[1],
          why: `原句：${gapRow[0]}（${gapRow[3]}）。`,
        },
      ],
    };
  });

  return {
    packs,
    task: packs[0]!.task,
    method:
      '只以当前短文写出的内容为准：有明确原句支持选 TRUE，未写出的同主题信息选 NOT GIVEN，切勿把前课印象带入本题。' +
      rule,
  };
}

/**
 * 4) `{id}-restore`: Exam Use-of-English Set (Cambridge Multiple-Choice Cloze +
 *    4-Option Grammar/Chinglish Contrast + Interactive Chunk Assembly + Word-Form Cloze — 4 items).
 */
export function buildUseOfEnglishRestorePacks(
  level: Level,
  theme: Theme,
  demoSentence: string,
  contrastSentence: string,
): Pack[] {
  const [id, title, , rule, lines] = theme;
  const extra = readingBank[id] ?? lines;
  const [marked, contrastReason] = contrasts[id] ?? ['[is/am]', rule, ''];
  const match = marked.match(/\[([^\]/]+)\/([^\]]+)\]/);
  const correctForm = match?.[1] ?? lines[0]![1];
  const wrongForm = match?.[2] ?? 'other';
  const expanded = expandContrastChoices(id, correctForm, wrongForm);
  const contrastStem = marked.replace(/\[([^\]/]+)\/([^\]]+)\]/, '___');

  return [0, 1].map((v) => {
    const clozeA = v === 0 ? lines[0]! : lines[2]!;
    const clozeB = singleWordLine(v === 0 ? [extra[0]!, lines[1]!] : [extra[2]!, lines[3]!]);
    const puzzleSource =
      [extra[1]!, extra[3]!, lines[1]!, lines[2]!].find(
        ([s]) =>
          s.toLowerCase() !== demoSentence.toLowerCase() &&
          s.toLowerCase() !== contrastSentence.toLowerCase() &&
          s.split(/\s+/).length >= 3,
      ) ?? extra[0]!;
    const seed = `${id}-restore-${v}`;
    const puzzle = buildChunkPuzzle(puzzleSource[0], seed);

    const engDists = confusableEnglishOptions(clozeA, level, seed + '-mc');
    const q1 = mcq4(
      `完形选词（Multiple-Choice Cloze）· 结合句意从四个同词性混淆项中选出最准确的一项：\n${clozeA[3]}\n${clozeWord(clozeA)}`,
      clozeA[1],
      engDists,
      `${clozeA[0]}\n${clozeA[3]} 此处需填 ${clozeA[1]}（“${clozeA[2]}”），其余三个同词性干扰项代入后搭配或句意不合。`,
      seed + '-q1',
      Object.fromEntries(
        engDists.map((d) => [d, `同词性词义/搭配干扰：「${d}」虽符合槽位词性，但语义与句意不合。`]),
      ),
    );

    const q2 = mcq4(
      `语法与易混结构辨析（4 选 1）：\n${contrastStem}`,
      correctForm,
      expanded.distractors,
      contrastReason,
      seed + '-q2',
      expanded.distractorNotes,
    );

    const q3: Item = {
      kind: 'gap',
      prompt: `语境词形精准还原（限填一词，注意时态与单复数）：\n${clozeB[3]}\n${clozeWord(clozeB)}`,
      answer: clozeB[1],
      why: `${clozeB[0]}\n${clozeB[3]} 空格处填 ${clozeB[1]}（“${clozeB[2]}”）。`,
    };

    const q4: Item = {
      kind: 'gap',
      prompt: `句法重组（点击下方词块拼出地道英文原句，注意排除 1 个冗余语法干扰块）：\n${puzzleSource[3]}`,
      tiles: puzzle.tiles,
      answer: puzzle.answer,
      why: `正确原句：${puzzle.answer}\n避坑要点：${puzzle.trapNote}`,
    };

    return {
      task: `围绕“${title}”完成剑桥/雅思级语言运用练习：同词性四选一完形、高频语法易错四选一、词形还原与含干扰词块的句法重组（共 4 题）。`,
      source: '',
      items: [q1, q2, q3, q4],
    };
  });
}
