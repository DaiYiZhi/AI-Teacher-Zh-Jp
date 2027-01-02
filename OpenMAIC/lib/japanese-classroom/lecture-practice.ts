import { buildBeginnerGrammarPack } from './beginner-grammar-drills';
import { isBeginnerGrammarLevel } from './lesson';
import { speakingScene } from './lecture-roles';
import { coreRecall, isWordGap } from './lecture-recall';
import type {
  LectureCourse,
  LectureDrill,
  LectureGrammarBoard,
  LectureSlide,
  LectureVocabCard,
  LectureStepId,
} from './lecture-course';
import { lectureExamples } from './lecture-examples';
import { sampler } from './lecture-exercises';
import { cue, ja, quizCues, vocabularyCue, zh } from './lecture-narration';
import { cleanModel, practiceModels } from './lecture-variations';

export const periods = [
  ['导入复测', 5],
  ['核心词汇', 8],
  ['语法精讲', 13],
  ['交错练习', 10],
  ['听读理解', 8],
  ['情景实战', 11],
  ['独立测验', 5],
] as const;
export const beginnerPeriods = [
  ['热身复测', 5],
  ['核心词汇', 10],
  ['新语法与整句选择', 25],
  ['混合辨析与独立作答', 30],
  ['听读理解', 7],
  ['情景输出', 8],
  ['独立测验与复盘', 5],
] as const;
export function periodsForLevel(level?: string) {
  return isBeginnerGrammarLevel(level) ? beginnerPeriods : periods;
}
export function question(s: LectureSlide) {
  return s.kind === 'quiz_board' ? s.drill : s.kind === 'dialogue_blind' ? s.check : undefined;
}
export function period(s: LectureSlide) {
  const round = question(s)?.round;
  if (round === 'speaking') return 5;
  if (round === 'retry' && s.kind === 'quiz_board' && s.drill.retryPeriod !== undefined)
    return s.drill.retryPeriod;
  if (round === 'exit') return 6;
  return { warmup: 0, vocab: 1, grammar: 2, drills: 3, dialogue: 4, summary: 6 }[s.step];
}
function shuffleFor(key: string, answers: string[]) {
  const seed = Array.from(key).reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 13);
  return sampler(seed)([...new Set(answers)]);
}
export const labelFor = (g: LectureGrammarBoard) => g.title.replace(/[〜～]/gu, '').trim();
function grammar(
  g: LectureGrammarBoard,
  key: string,
  zhPrompt: string,
  jaPrompt: string,
  answer: string,
  explanation: string,
): LectureDrill {
  return {
    id: key + '-' + g.id,
    itemId: g.id,
    itemKind: 'grammar',
    term: g.title,
    meaningZh: g.meaningZh,
    category: 'connection',
    prompt: { ja: jaPrompt, zh: zhPrompt },
    accept: [answer],
    explanation,
  };
}
const contrasts = [
  ['動詞の原形 + 前に', '在某动作开始之前', '前に'],
  ['名詞 + によって', '表示所依据的方法或情况', 'によって'],
  ['動詞のて形 + から', '前一动作完成后再做下一件事', 'てから'],
  ['名詞 + だけ', '限定范围或数量', 'だけ'],
  ['動詞のた形 + ことがある', '表达过去有过某种经历', 'たことがある'],
  ['名詞 + のように', '用另一事物作比喻', 'のように'],
];
export function ruleDrill(
  g: LectureGrammarBoard,
  all: LectureGrammarBoard[],
  kind: 'structure' | 'meaning' | 'identify',
  neighbors: LectureCourse['neighbors'] = [],
) {
  const index = kind === 'structure' ? 0 : kind === 'meaning' ? 1 : 2;
  const fields = (b: Pick<LectureGrammarBoard, 'title' | 'structure' | 'meaningZh'>) => [
    b.structure,
    b.meaningZh,
    b.title,
  ];
  const answer = fields(g)[index];
  const id = kind + '-' + g.id;
  const others = all
    .filter((a) => a.id !== g.id)
    .map(fields)
    .concat(
      neighbors.map(fields),
      shuffleFor(
        id,
        contrasts.map((a) => a.join('|')),
      ).map((a) => a.split('|')),
    );
  const choices = shuffleFor(
    id,
    [
      ...new Set([
        answer,
        ...others
          .filter((a) => !a[2].includes(labelFor(g)) && !labelFor(g).includes(a[2]))
          .map((a) => a[index]),
      ]),
    ].slice(0, 4),
  );
  const prom =
    index === 0
      ? '按本课用法，哪项接续与「' + g.title + '」相符？'
      : index === 1
        ? '「' + g.title + '」在本讲用来表达什么？'
        : '只看意思选出本讲学过的表达。' + g.meaningZh;
  return {
    ...grammar(
      g,
      kind,
      prom,
      '',
      answer,
      g.structure + '。' + g.usageNoteZh + ' ' + g.examples[0].ja,
    ),
    choices,
  };
}

const specialWords = [
  ['機械', '動く', '切符', '故障', '初めて', '場所', '道に迷う', '案内所', '案内', '急ぐ'],
  ['駅', 'なくす', '探す', '乗り換える', '注意', '教える', '調べる', '手伝う', '待つ', '助かる'],
];
export function orderedWords(c: LectureCourse) {
  const cards = c.vocab.clusters.flatMap((group) => group.items);
  const words = specialWords[c.part - 1] ?? [];
  const text = c.dialogue.lines
    .map((l) => l.ja)
    .concat(c.grammar.points.flatMap((p) => p.examples.map((e) => e.ja)))
    .join(' ');
  function rank(v: LectureVocabCard) {
    const aiRank = c.program?.design?.core.indexOf(v.id) ?? -1;
    if (aiRank >= 0) return aiRank - 50;
    if (c.unitId === 'N4-01' && words.includes(v.word)) return words.indexOf(v.word) - 20;
    return text.includes(v.word) ? -2 : v.forms ? -1 : 0;
  }
  return cards.sort((a, b) => rank(a) - rank(b));
}

function vocabDrill(
  v: LectureVocabCard,
  words: LectureVocabCard[],
  mode: 'sense' | 'recall' | 'spell' | 'use' | 'exit',
): LectureDrill {
  const context = v.collocation.ja;
  const ex = context + ' · ' + v.collocation.zh;
  const d: LectureDrill = {
    id: 'word-' + mode + '-' + v.id,
    term: v.word,
    reading: v.reading,
    itemKind: 'vocab',
    itemId: v.id,
    category: 'connection',
    meaningZh: v.meaningZh,
    prompt: { ja: v.word, zh: '这个词在本课中是什么意思？' },
    accept: [v.meaningZh],
    explanation: v.word + '（' + v.reading + '） · ' + v.meaningZh + '。' + ex,
  };
  if (mode === 'spell')
    return {
      ...d,
      category: 'kana',
      testsReading: true,
      accept: [v.reading],
      prompt: { ja: v.word, zh: '不看注音，写出假名读音。' },
    };
  if (mode === 'use')
    return {
      ...d,
      open: true,
      prompt: { ja: v.word, zh: '用这个词说一个自然的搭配，再把它用进自己的句子。' },
      accept: [context],
      hintZh: v.meaningZh,
      explanation: '可用搭配「' + context + '」。核对词义和助词，再换一个人或地点说一遍。',
    };
  if (mode === 'exit')
    return {
      ...d,
      testsReading: true,
      category: 'kana',
      prompt: { ja: '', zh: '不看词卡，写出本课表示「' + v.meaningZh + '」的词。可用假名。' },
      accept: [...new Set([v.word, v.reading])],
    };
  const sense = mode === 'sense';
  const value = (w: LectureVocabCard) => (sense ? w.meaningZh : w.word);
  const alternatives = shuffleFor(
    d.id,
    words.filter((w) => w.word !== v.word && w.meaningZh !== v.meaningZh).map(value),
  ).slice(0, 3);
  const masked =
    context !== v.word && context.includes(v.word) ? context.replace(v.word, '（　）') : '';
  return {
    ...d,
    prompt: sense ? d.prompt : { ja: masked, zh: '找出本课中表示「' + v.meaningZh + '」的词。' },
    accept: [value(v)],
    japaneseChoices: !sense,
    choices: shuffleFor(d.id + '-choices', [value(v), ...alternatives]),
  };
}

function openGrammar(
  g: LectureGrammarBoard,
  key: string,
  instruction: string,
  model = g.examples[0],
): LectureDrill {
  return {
    ...grammar(g, key, instruction, '', model.ja, model.zh + ' ' + g.pitfallZh),
    open: true,
    hintZh: g.structure + '。' + g.usageNoteZh,
  };
}
function independent(
  g: LectureGrammarBoard,
  all: LectureGrammarBoard[],
  neighbors: LectureCourse['neighbors'],
) {
  const final = practiceModels(g).find((m) => m.ja.includes('['));
  if (final) {
    const answer = final.ja.match(/\[(.+?)\]/u)![1];
    return grammar(
      g,
      'independent',
      '根据意思补出缺少的日语。' + final.zh,
      final.ja.replace(/\[.+?\]/u, '（　）'),
      answer,
      cleanModel(final).ja + ' ' + g.structure + '。' + g.pitfallZh,
    );
  }
  return ruleDrill(g, all, 'identify', neighbors);
}
function extra(g: LectureGrammarBoard, idx: number): LectureDrill | undefined {
  const e = lectureExamples[g.id]?.[idx];
  if (!e) return;
  const id = 'variant-' + idx + '-' + g.id;
  return {
    ...e,
    id,
    term: g.title,
    itemKind: 'grammar',
    itemId: g.id,
    category: 'connection',
    choices: e.choices ? shuffleFor(id, e.choices) : undefined,
  };
}

type Turn = [string, string, string, string, string];
const stationTurns: Turn[][] = [
  [
    [
      'どうしましたか。',
      '发生什么事了？',
      '向站员说明售票机不动了。',
      'この機械が動かないんです。',
      '否定普通形后直接接「んです」。',
    ],
    [
      'よくここに来ますか。',
      '你常来这里吗？',
      '说明今天第一次来东京。',
      '東京は今日が初めてなんです。',
      '「初めて」在这里接「なんです」。',
    ],
    [
      '何を買いたいですか。',
      '想买什么？',
      '说明想买票，但不知道怎么买。',
      '切符を買いたいんですが、買い方が分からないんです。',
      '说清愿望，再说明困难。',
    ],
    [
      '隣の窓口で買えますよ。',
      '在旁边的窗口可以买。',
      '现在很赶，解释为什么要马上去窗口。',
      '急いでいるから、今すぐ窓口に行きます。',
      '理由放在「から」前面，行动在后面。',
    ],
    [
      'ほかに何かありますか。',
      '还有其他问题吗？',
      '你又迷路了，说明处境并问问讯处在哪。',
      '道に迷ったんですが、案内所はどこですか。',
      '已发生的事保留过去形。',
    ],
    [
      '窓口はもう閉まりました。',
      '窗口已经关了。',
      '临时变化。说明为什么不能等，提出自己的下一步。',
      '時間がないから、駅の人に聞きます。',
      '答案可以不同，要有理由和下一步行动。',
    ],
  ],
  [
    [
      '何かお困りですか。',
      '需要帮助吗？',
      '你弄丢了车票，向站员说明。',
      '切符をなくしたんです。',
      '过去形交代已经发生的事情。',
    ],
    [
      'どこでなくしましたか。',
      '在哪里丢的？',
      '不确定地点，请站员帮忙寻找。',
      'よく分からないんですが、一緒に探していただけませんか。',
      '请对方行动，用て形加请求。',
    ],
    [
      'まず、駅の事務室に行ってください。',
      '请先到车站办公室。',
      '询问应该往哪边走。',
      'どちらへ行ったらいいですか。',
      '行く → 行った → 行ったら。',
    ],
    [
      '電車の時間は分かりますか。',
      '知道列车时间吗？',
      '请对方查一下下一班车。',
      '次の電車の時間を調べていただけませんか。',
      '行动的人是站员。',
    ],
    [
      'ここで少し休みますか。',
      '在这里稍微休息吗？',
      '征求允许，想在这里等朋友。',
      'ここで友だちを待たせていただけますか。',
      '这次行动的人是你。',
    ],
    [
      'お店はもう閉まります。',
      '店要关门了。',
      '换到餐厅。想取回忘在里面的包，请求允许进店。',
      'かばんを忘れたんですが、少し入らせていただけますか。',
      '先说背景，再请求允许自己进去。',
    ],
  ],
];
const stationFollowUps: [string, string, string, string][][] = [
  [
    [
      'いつからですか。',
      '从什么时候开始的？',
      '告诉站员，刚才开始就没有反应。',
      'さっきから動かないんです。',
    ],
    ['東京で何をしますか。', '来东京做什么？', '说明要和朋友见面。', '友だちに会うんです。'],
    [
      'どこまでですか。',
      '要到哪里？',
      '说明想去新宿，再问票价。',
      '新宿まで行きたいんです。いくらですか。',
    ],
    [
      'どうしてそんなに急いでいるんですか。',
      '为什么这么赶？',
      '说出一个具体理由，解释你要赶时间。',
      'もうすぐ電車が来るから、急いでいるんです。',
    ],
    [
      '東口は分かりますか。',
      '知道东出口在哪里吗？',
      '你第一次来，请对方指一下方向。',
      '初めてなんです。東口はどちらですか。',
    ],
    [
      '次の電車でもいいですか。',
      '坐下一班可以吗？',
      '你和朋友约好了，解释不能等的原因。',
      '友だちが待っているから、次の電車では遅いんです。',
    ],
  ],
  [
    [
      '最後に切符を見たのはどこですか。',
      '最后一次看见票是在哪里？',
      '说明最后是在车站入口看到的。',
      '駅の入口で見たんです。',
    ],
    [
      '何時ごろですか。',
      '大概几点？',
      '给出一个大概的时间，再请对方确认。',
      '九時ごろです。調べていただけませんか。',
    ],
    [
      '出口は分かりますか。',
      '知道出口在哪吗？',
      '询问要从哪个出口出去。',
      'どの出口から出たらいいですか。',
    ],
    [
      '何時までに着きたいですか。',
      '希望几点前到？',
      '你想十点前到，问哪一班车合适。',
      '十時までに着きたいんですが、どの電車に乗ったらいいですか。',
    ],
    [
      '少し時間がかかります。',
      '可能要花一点时间。',
      '想借用座位，征求对方许可。',
      'ここに座らせていただけますか。',
    ],
    [
      'かばんはどこにありますか。',
      '包在哪里？',
      '说明可能在桌子下面，请对方看一下。',
      '机の下だと思います。見ていただけませんか。',
    ],
  ],
];
function followUp(c: LectureCourse, d: LectureDrill, i: number): LectureDrill {
  const target = c.grammar.points.find((g) => g.id === d.itemId) ?? c.grammar.points[0];
  if (c.unitId === 'N4-01') {
    const [ja, zh, job, model] = stationFollowUps[c.part - 1][i];
    const point = i === 3 && c.part === 1 ? c.grammar.points[1] : target;
    return {
      ...openGrammar(point, 'follow-' + i, job),
      partner: { ja, zh },
      accept: [model],
      explanation: '先回应「' + zh + '」，再检查句尾和动作主体。',
      hintZh: model.slice(0, Math.min(5, Math.floor(model.length / 2))) + '…',
      expectedSeconds: 40,
    };
  }
  const scene = speakingScene(c);
  const tasks = [
    '如果对方没听清，把刚才的回答拆成短句再说一遍。',
    '改变一个关键信息，要求同伴听出哪个词改变了。',
    '把这次商量的结果用一句话告诉第三个人。',
    '不用看原句，改用更礼貌的方式问同一个问题。',
    '跟对方核对一个刚才没有说清楚的细节，再确认回答。',
    '说一个与原场景不同的结尾，说明理由。',
  ];
  const prompts = [
    ['もう一度お願いします。', '请再说一次。'],
    ['ほかには？', '还有别的吗？'],
    ['どうなりましたか。', '最后怎么样了？'],
    ['先生にはどう言いますか。', '你会怎么跟老师说？'],
    ['何を確認したいですか。', '还想确认什么？'],
    ['どうしてですか。', '为什么呢？'],
  ];
  const [ja, zh] = prompts[i];
  return {
    ...openGrammar(target, 'follow-' + i, scene.name + ' · ' + tasks[i]),
    partner: { ja, zh },
    referenceLabel: '对照上一轮的表达',
    accept: d.accept,
    explanation: '先检查是否回应了追问，再比较人物、条件和语气的变化。' + d.explanation,
    expectedSeconds: 40,
  };
}

function roleplay(c: LectureCourse) {
  const points = c.grammar.points;
  const turns = stationTurns[c.part - 1];
  const scene = speakingScene(c);
  const advanced = /^N[123]$/.test(c.level);
  const tasks = [
    '先听清对方的意图。',
    '补充一个具体信息。',
    '确认或提出下一步。',
    '交换角色，主动开场。',
    '换一个条件再追问。',
    '听取答复，达成新的约定。',
  ];
  return tasks.map((task, i) => {
    if (c.unitId === 'N4-01') {
      const [ja, zh, question, answer, why] = turns[i];
      const g = points[(c.part === 1 ? [0, 0, 0, 1, 0, 1] : [0, 0, 1, 0, 2, 2])[i]] ?? points[0];
      return {
        ...openGrammar(g, 'talk-' + i, question),
        accept: [answer],
        partner: { ja, zh },
        explanation: why,
        hintZh: why,
      };
    }
    const g = points[i % points.length];
    const swapped = i >= 3;
    const index = (i % 3) * 2;
    const partner = scene.lines[index + (swapped ? 1 : 0)];
    const example = scene.lines[index + (swapped ? 0 : 1)];
    const taskZh = swapped
      ? '你来提问。听到的是对方原来的回答，推想上一句，再改编。' + scene.change
      : '听对方说话，给出自己的回应。' + (i === 0 ? '先用自然的说法试一次。' : '');
    const target = advanced
      ? ' 再以第三人称转述，用「' + g.title + '」另造一句，注意语气是否适用。'
      : '';
    return {
      ...openGrammar(g, 'talk-' + i, scene.name + ' · ' + task + ' ' + taskZh + target, example),
      partner,
      explanation:
        example.zh +
        ' ' +
        (swapped ? '先对照原场景，再检查新条件有没有说清。' : '可根据自己的实际情况替换。') +
        (advanced ? ' 迁移示例「' + g.examples.at(-1)!.ja + '」' + g.usageNoteZh : ''),
      hintZh: example.ja.slice(0, Math.max(2, Math.floor(example.ja.length / 2))) + '…',
      referenceLabel: swapped ? '原场景的问法' : '对话示例',
    };
  });
}
type Round = NonNullable<LectureDrill['round']>;
const names: Record<Round, string> = {
  diagnosis: '先试一试',
  words: '听辨与提取',
  guided: '随讲随练',
  mixed: '交错复测',
  listening: '听力理解',
  speaking: '角色对话',
  exit: '独立测验',
  retry: '薄弱点加练',
};
export function practicePage(
  d: LectureDrill,
  step: LectureStepId,
  round: Round,
  title: string,
): LectureSlide {
  const drill = { ...d, round };
  return {
    id: 'work-' + drill.id,
    kind: 'quiz_board',
    step,
    drill,
    phaseLabel: names[round],
    title,
    badgeLabel: names[round],
    cues: quizCues(drill, '練習', names[round]),
  };
}

export function assembleLecture(c: LectureCourse, base: LectureSlide[]): LectureSlide[] {
  const out: LectureSlide[] = [];
  const words = orderedWords(c);
  const core = words.slice(0, 10);
  const points = c.grammar.points;
  const fundamental = c.fundamentals;
  const add = (d: LectureDrill, step: LectureStepId, round: Round, title: string) =>
    out.push(practicePage(d, step, round, title));
  const first = points[0];
  const station = c.unitId === 'N4-01';
  const intro = station
    ? c.part === 1
      ? '售票机没有反应。请向旁边的站员解释情况，保留你的第一句话。'
      : '不看笔记，向站员说明车票丢了，再问下一步怎么办。'
    : (c.part === 2 ? '先用上一讲的表达说一句，再试着' : '先试着') +
      '表达「' +
      first.meaningZh +
      '」。保留你的原句，收尾时再比较。';
  out.push(base[0], base[1]);
  if (c.previous?.length) {
    const before = c.previous.at(-1)!;
    add(
      {
        ...grammar(
          first,
          'previous',
          '上讲回忆 · 用日语表达「' + before.zh + '」并换掉一个条件。',
          '',
          before.ja,
          '核对上讲的「' + before.title + '」，能否在换词后保持接续？',
        ),
        term: before.title,
        itemId: before.id,
        open: true,
      },
      'warmup',
      'diagnosis',
      '上讲复测 · 先回忆再核对',
    );
  }
  add(
    openGrammar(first, 'start', intro, first.examples[1]),
    'warmup',
    'diagnosis',
    '不开讲义，试着说一句',
  );
  for (const s of base)
    if (s.step === 'warmup' && s.kind === 'quiz_board')
      out.push({ ...s, drill: { ...s.drill, round: 'diagnosis' } });
  // Two encounters per core word: retrieval after the group, then after grammar.
  const sentences = [
    ...c.dialogue.lines.map((line) => line.ja),
    ...c.grammar.points.flatMap((point) => point.examples.map((e) => e.ja)),
  ];
  const chunks = base.filter((s) => s.kind === 'vocab_chunk');
  for (let i = 0; i < core.length; i += 4) {
    const items = core.slice(i, i + 4);
    const page = chunks[i / 4];
    if (!page) continue;
    out.push({
      ...page,
      phaseLabel: '核心生词',
      title: '核心词 · 第 ' + (i + 1) + '–' + (i + items.length) + ' 词',
      clusterName: '先听搭配，再替换一个词',
      cards: items,
      cues: [...(i === 0 ? page.cues.slice(0, 1) : []), ...items.map(vocabularyCue)],
    });
    items.forEach((v, j) => {
      const id = 'word-' + (j % 2 ? 'recall' : 'sense') + '-' + v.id;
      add(
        coreRecall(v, id, sentences, items, c.program?.tasks[id]),
        'vocab',
        'words',
        '语境填空 · 回忆核心词',
      );
    });
    add(vocabDrill(items[0], words, 'use'), 'vocab', 'words', '搭配换成自己的话');
  }
  out.push(...base.filter((s) => s.kind === 'kanji_board'));
  // All remaining words stay in the workbook. Rapid recognition by meaningful pairs.
  for (let i = core.length; i < words.length; i += 4) {
    const items = words.slice(i, i + 4);
    out.push({
      ...chunks[0],
      id: 'recognize-' + i,
      title: '辨认词 · 听懂即可',
      phaseLabel: '辨认词',
      clusterName: '不要求逐词造句',
      cards: items,
      cues: items.map((v, index) =>
        cue([ja(v.word + '。', v.meaningZh)], [ja(v.word + '。', v.meaningZh), zh(v.meaningZh)], {
          focusIndex: index,
        }),
      ),
    });
  }
  const isBeginner = isBeginnerGrammarLevel(c.level);
  const beginnerPack = isBeginner
    ? buildBeginnerGrammarPack(
        {
          unit_id: c.unitId,
          level: c.level,
          order: 1,
          theme: c.theme,
          title: c.unitTitle,
          counts: { vocab: 0, grammar: points.length, kanji: 0 },
          grammar: [],
          vocab: [],
          kanji: [],
        },
        c.part,
        points,
      )
    : null;
  if (beginnerPack?.warmupReviews.length) {
    beginnerPack.warmupReviews.forEach((wr, idx) =>
      add(wr, 'warmup', 'diagnosis', `跨课复测 · 整句选择 ${idx + 1}`),
    );
  }
  for (const g of points) {
    const boards = base.filter((s) => s.kind === 'grammar_board' && s.board.id === g.id);
    out.push(...boards);
    for (const [i, pair] of (g.comparisons ?? []).entries()) {
      out.push({
        id: 'compare-' + g.id + '-' + i,
        kind: 'paired_examples',
        step: 'grammar',
        title: g.title + ' · 易混点对比 ' + (i + 1),
        phaseLabel: '同一场景 · 换个说法',
        pair,
        cues: [
          ...[pair.left, pair.right].map((e, focusIndex) =>
            cue([ja(e.ja, e.zh)], [ja(e.ja, e.zh), zh(e.zh)], { focusIndex, pauseKind: 'repeat' }),
          ),
          cue([ja(pair.differenceJa, pair.differenceZh)], [zh(pair.differenceZh)], {
            focusIndex: 2,
          }),
        ],
      });
    }
    const beginnerGuided = beginnerPack?.guided.filter((d) => d.itemId === g.id) ?? [];
    if (beginnerGuided.length) {
      beginnerGuided.forEach((bg, bgIdx) =>
        add(
          bg,
          'grammar',
          'guided',
          `整句双向选择 · 第 ${bgIdx + 1}/${beginnerGuided.length} 题`,
        ),
      );
    }
    const d = extra(g, 0) ?? ruleDrill(g, points, 'meaning', c.neighbors);
    add(d, 'grammar', 'guided', '第一轮 · 理解用法');
    add(
      extra(g, 1) ?? ruleDrill(g, points, 'structure', c.neighbors),
      'grammar',
      'guided',
      '第二轮 · 接续与形式',
    );
    const pair = g.comparisons?.[0];
    const [original, contrast] = pair ? [pair.left, pair.right] : g.examples;
    const targets = [original, contrast].filter(Boolean);
    if (contrast) {
      const example = targets[(g.order + c.part) % 2];
      const variants = shuffleFor(
        g.id,
        targets.map((a) => a.zh),
      );
      if (variants.length === 2)
        add(
          {
            ...grammar(
              g,
              'audio',
              '不看原文。哪项与录音中的信息一致？',
              '',
              example.zh,
              example.ja + ' ' + example.zh + ' ' + g.usageNoteZh,
            ),
            choices: variants,
            choiceNotes: pair
              ? targets.map((t) => ({
                  choice: t.zh,
                  zh:
                    example.ja === t.ja
                      ? '录音里说的是「' + t.ja + '」。' + pair.differenceZh
                      : '这一项对应「' + t.ja + '」。留意它和录音中「' + example.ja + '」的差异。',
                  ja:
                    example.ja === t.ja
                      ? '音声は「' + t.ja + '」です。' + pair.differenceJa
                      : 'こちらは「' + t.ja + '」の意味です。音声と形が違います。',
                }))
              : undefined,
            audioOnly: example.ja,
          },
          'grammar',
          'guided',
          '对比两句 · 听出变化',
        );
      if (points.length <= 2) {
        add(
          {
            ...openGrammar(
              g,
              'explain',
              '两种说法分别适合什么情况？指出一个共同点和一个变化，再读一遍。',
              contrast,
            ),
            prompt: {
              ja: original.ja + ' ／ ' + contrast.ja,
              zh: '指出共同结构和变化的部分。分别解释两句适用的语境。',
            },
            expectedSeconds: 65,
            explanation: original.zh + ' ' + contrast.zh + ' ' + g.usageNoteZh,
          },
          'grammar',
          'guided',
          '拆解例句 · 比较语境',
        );
      }
      if (points.length === 1) {
        add(
          {
            ...openGrammar(g, 'register', ''),
            prompt: { ja: contrast.ja, zh: '不用原句中的目标表达，改用更简单的日语解释这句话。' },
            expectedSeconds: 75,
            referenceLabel: '重听原句',
            explanation:
              '原意为「' + contrast.zh + '」。保留原来的肯否、态度和语气。' + g.pitfallZh,
            accept: [contrast.ja],
          },
          'grammar',
          'guided',
          '改述原意 · 语气有变化吗',
        );
        add(
          {
            ...openGrammar(
              g,
              'dialogue',
              '和同伴设计一个能自然引出「' + g.title + '」的两轮对话。交换角色，修改前一句。',
              contrast,
            ),
            expectedSeconds: 90,
          },
          'grammar',
          'guided',
          '补全前文 · 同伴问答',
        );
      }
    }
    add(
      openGrammar(
        g,
        'recast',
        '用「' + g.title + '」表达下面的意思，先说后写。' + g.examples.at(-1)!.zh,
        g.examples.at(-1),
      ),
      'grammar',
      'guided',
      '第三轮 · 由意思说出整句',
    );
  }
  out.push(...base.filter((s) => s.kind === 'contrast_board'));
  // Avoid a repeated connection quiz, even in a single-point unit.
  const interleave = core.map((v, i) =>
    vocabDrill(
      v,
      words,
      i % 2 ? 'sense' : /[一-龯]/u.test(v.word) && v.word !== v.reading ? 'spell' : 'recall',
    ),
  );
  const mix = (d: LectureDrill, title: string) => add(d, 'drills', 'mixed', title);
  if (beginnerPack?.mixed.length) {
    beginnerPack.mixed.forEach((bm, bmIdx) =>
      mix(
        bm,
        bm.drillStage === 'mixed_choice'
          ? `混合整句辨析 · ${bmIdx + 1}`
          : bm.drillStage === 'progressive_fill'
            ? `渐进撤选项填空 · ${bmIdx + 1}`
            : bm.drillStage === 'error_repair'
              ? '改错 · 读出正确句'
              : '撤模板 · 独立表达',
      ),
    );
  }
  for (const [i, v] of interleave.entries()) {
    mix(v, v.testsReading ? '遮住注音，回忆读音' : '隔题复现 · 换个方向');
    const g = points[i];
    if (g)
      mix(
        extra(g, 2) ?? (extra(g, 0) ? ruleDrill(g, points, 'meaning', c.neighbors) : g.microDrill),
        '语境判断 · 不看规则',
      );
    if (i === 3 || i === 6 || i === 9)
      mix(fundamental.inflection[Math.floor(i / 3) - 1], '动词变形 · 独立写出');
    if (i === 4 || i === 8) {
      const order = fundamental.scramble[i === 4 ? 0 : 1];
      if (order) mix(order, '还原句子 · 选出星号处的词块');
    }
  }
  for (const g of [...points].reverse()) {
    const instruction =
      station && g.id === 'gr-n4-235'
        ? '有人说「動きませんんです」。请改正并解释原因。'
        : '有人把「' +
          g.title +
          '」用错了。根据下面的提醒，造一个正确的句子并指出易错处。' +
          g.pitfallZh;
    if (g.id === 'gr-n4-235')
      mix(
        {
          ...openGrammar(g, 'correct-error', instruction),
          accept: ['この機械が動かないんです。'],
          explanation: '動きません → 動かない。先改成否定普通形，再加「んです」。',
        },
        '改错 · 哪一处接续有问题？',
      );
    mix(extra(g, 3) ?? openGrammar(g, 'repair', instruction), '判断和改写');
    if (points.length <= 2)
      mix(
        openGrammar(
          g,
          'transfer',
          '用「' +
            g.title +
            '」描述自己的经历。替换例句中的人、时间或地点，再让同伴说出改变了哪里。',
          g.examples[1],
        ),
        '换条件 · 造一个新句子',
      );
  }
  const listen = base.find((s) => s.kind === 'dialogue_blind');
  if (listen?.kind === 'dialogue_blind') {
    c.dialogue.listeningChecks.slice(0, 3).forEach((d, i) => {
      const check: LectureDrill = { ...d, round: 'listening' };
      const lines = c.dialogue.lines;
      const playback = lines.flatMap((l, n) => {
        if (i === 2 && Math.abs(n - (d.focusLine ?? 0)) > 1) return [];
        const speech = [ja(l.ja, null)];
        return [
          cue(speech, speech, {
            blindLabel: l.speaker + ' · 第 ' + (n + 1) + ' 句',
            voiceRole: l.role,
            focusIndex: n,
          }),
        ];
      });
      out.push({
        ...listen,
        id: listen.id + '-' + i,
        check,
        phaseLabel: '听辨 · ' + (i + 1) + '/3',
        title: ['听关键信息', '再听一遍，核对细节', '截取片段，听清原话'][i],
        cues: [
          cue([ja('質問を読んでから聞いてください。', '先读问题再听。')], [zh(check.prompt.zh)]),
          ...playback,
          ...quizCues(check, '聞き取り', '听辨'),
        ],
      });
    });
  }
  out.push(...base.filter((s) => s.kind === 'dialogue_study'));
  const finalLine = c.dialogue.lines.at(-1)!;
  add(
    {
      ...openGrammar(
        first,
        'retell',
        '关掉字幕，用两三句话说明谁遇到了什么事、对方怎么回答、最后做了什么。',
      ),
      accept: [finalLine.ja],
      referenceLabel: '核对原文结尾',
      explanation: '核对结尾。' + finalLine.zh + ' 复述时可以换词，保留人物、转折和结果。',
      expectedSeconds: 75,
    },
    'dialogue',
    'listening',
    '不看台词 · 复述经过',
  );
  roleplay(c).forEach((d, i) => {
    add(d, 'dialogue', 'speaking', '情景实战 · ' + (i + 1) + ' / 6');
    add(followUp(c, d, i), 'dialogue', 'speaking', '接住追问 · ' + (i + 1) + ' / 6');
  });
  for (const [i, g] of points.entries())
    add(independent(g, points, c.neighbors), 'summary', 'exit', '不看笔记 · 第 ' + (i + 1) + ' 题');
  const count = Math.max(1, 4 - points.length);
  words
    .slice(0, count)
    .forEach((v, i) =>
      add(
        vocabDrill(v, words, 'exit'),
        'summary',
        'exit',
        '独立提取 · 第 ' + (points.length + i + 1) + ' 题',
      ),
    );
  const exit = openGrammar(
    first,
    'exit-output',
    station
      ? c.part === 1
        ? '现在车票找不到了。向另一位站员说明情况，解释为什么很急，再提出一个问题。'
        : '你把手机忘在餐厅了。说明背景，请对方帮忙，再请求允许进店。'
      : '不再照读讲义。换一个生活或工作场景，独立说两句，表达「' +
          first.meaningZh +
          '」。对照开头的回答，指出一个改进。',
    first.examples[1],
  );
  if (station) {
    exit.accept = [
      c.part === 1
        ? '切符が見つからないんです。もう時間がないから、急いでいます。窓口はどこですか。'
        : '店に携帯を忘れたんですが、探していただけませんか。中に入らせていただけますか。',
    ];
    exit.explanation =
      c.part === 1
        ? '说清车票找不到、着急的理由和问题。可以换成询问站员或问讯处。'
        : '对方帮你找，用「探していただけませんか」。请求允许自己进去，用「入らせていただけますか」。';
  }
  add(exit, 'summary', 'exit', '独立表达 · 新情境');
  out.push(base.at(-1)!);
  if (!c.aiEnhanced && !c.program) return out;
  const active = out.map((slide) => {
    const d = question(slide);
    if (!d || !d.round || slide.kind !== 'quiz_board') return slide;
    if (isWordGap(d)) return slide;
    const authored = c.program?.tasks[d.id];
    const candidate = authored ?? d;
    if (
      c.aiEnhanced &&
      candidate.itemKind === 'grammar' &&
      candidate.category === 'connection' &&
      candidate.choices &&
      !candidate.choiceNotes
    ) {
      if (candidate.audioOnly) {
        const line = candidate.audioOnly;
        const alternative = {
          ...candidate,
          choices: undefined,
          open: true,
          accept: [line],
          prompt: { ja: '', zh: '先听整句，复述后解释这里用了哪一种语法形式。' },
        };
        return {
          ...practicePage(alternative, slide.step, d.round, '听辨 · 复述并指出接续'),
          id: slide.id,
        };
      }
      const point = c.grammar.points.find((g) => g.id === d.itemId);
      if (point) {
        const fallback = productionInstead(point, d);
        return { ...practicePage(fallback, slide.step, d.round, slide.title), id: slide.id };
      }
    }
    if (!authored) return slide;
    const replacement = practicePage(authored, slide.step, d.round, slide.title);
    return { ...replacement, id: slide.id };
  });
  return !c.aiEnhanced ? active : active.map((s) => completeDebrief(c, s));
}

// A rejected AI task must not silently reintroduce the easy glossary distractors.
export function productionInstead(g: LectureGrammarBoard, d: LectureDrill): LectureDrill {
  const first = g.examples[0];
  if (d.round === 'exit' || d.round === 'retry') {
    const sample = d.round === 'exit' ? g.examples.at(-1)! : first;
    const target = g.title
      .replace(/（[^）]*）/gu, '')
      .split(/[〜～・／/]/u)
      .map((t) => t.trim())
      .filter((t) => t && sample.ja.split(t).length === 2)
      .sort((a, b) => b.length - a.length)[0];
    const answer = target ?? sample.ja.replace(/[。！？]+$/u, '');
    const prompt = target ? sample.ja.replace(target, '（　）') : '（　）';
    return {
      ...d,
      choices: undefined,
      japaneseChoices: undefined,
      prompt: { ja: prompt, zh: '不看选项，按本课原句补写。' + sample.zh },
      accept: [answer],
      explanation: sample.ja + ' ' + g.usageNoteZh,
    };
  }
  const instructions =
    d.round === 'mixed'
      ? '自己用这个句型说一个新例子，解释换成近似表达后哪里不同。'
      : d.id.startsWith('structure-') || d.id.startsWith('variant-1-')
        ? '保持意思不变，换一种语体再说一遍，并解释接续变化。'
        : '先不看讲义，说明说话人的意图，再用这个句型造句。';
  return {
    ...openGrammar(g, 'fallback', instructions),
    id: d.id,
    round: d.round,
    referenceLabel: '课本例句',
    prompt: { ja: d.round === 'mixed' ? g.title : first.ja, zh: instructions },
  };
}

export function secondsForAnswer(d: LectureDrill) {
  if (d.expectedSeconds) return d.expectedSeconds;
  if (d.round === 'speaking') return 30;
  if (d.open) return d.round === 'exit' ? 75 : 45;
  if (d.category === 'scramble') return 30;
  if (d.round === 'exit') return 30;
  if (d.round === 'guided') return d.choices ? 20 : 30;
  if (d.round === 'mixed') return d.choices ? 12 : 20;
  return d.choices ? 10 : 20;
}
export function repeatSeconds(text: string, speed: number) {
  const clean = text.replace(/[\s、。！？」『「』]/gu, '');
  const weight = Array.from(clean).reduce((n, c) => n + (/[一-龯]/u.test(c) ? 1.8 : 1), 0);
  return Math.max(3, Math.ceil(weight / (4.2 * Math.max(0.5, speed)) + 1));
}

// Optional practice is scheduled at a phase boundary, never on a direct jump.
export function enrichment(c: LectureCourse, stage: number) {
  const points = c.grammar.points;
  const words = orderedWords(c).slice(0, 10);
  const tasks: LectureDrill[] = [];
  const step: LectureStepId =
    stage === 1 ? 'vocab' : stage === 2 ? 'grammar' : stage === 3 ? 'drills' : 'dialogue';
  if (stage === 1) {
    for (const i of [1, 3, 6]) tasks.push(vocabDrill(words[i], words, 'use'));
  } else if (stage === 2 || stage === 3) {
    for (let i = 0; i < 3; i++) {
      const g = points[i % points.length];
      const jobs =
        stage === 2
          ? [
              '把下面的句子放到一段对话里。在前面补一句，让回答听起来自然。',
              '说出这句话适合的对象和场合。换成给朋友发消息，你会怎么说？',
              '把句子里的时间或人物换掉。解释接续会不会变，重新说一遍。',
            ]
          : [
              '任选一个本课生词，试着和「' + g.title + '」放在同一个场景里。可以分成两句。',
              '老师只给出意思「' + g.meaningZh + '」。不要照读原句，给出新例子，再说出接续。',
              '同伴没听清。把长句拆短，保留「' + g.title + '」的语气，再让同伴复述。',
            ];
      const model = g.examples[i % g.examples.length];
      const q = openGrammar(g, 'deepen-' + stage + '-' + i, jobs[i], model);
      if (stage === 2) q.prompt.ja = model.ja;
      tasks.push({ ...q, referenceLabel: '对照原句', expectedSeconds: 60 });
    }
  } else if (stage === 4) {
    const lines = c.dialogue.lines;
    for (const i of [1, 3, lines.length - 1]) {
      const target = lines[i];
      const before = lines[i - 1];
      const q = openGrammar(
        points[0],
        'echo-' + tasks.length,
        '只听上一句，接着扮演' + target.speaker + '。先用自己的话回答，再和课文比较。',
        target,
      );
      tasks.push({
        ...q,
        partner: { ja: before.ja, zh: before.zh },
        explanation: target.zh + ' ' + target.grammarNote,
        expectedSeconds: 50,
      });
    }
  } else if (stage === 5) {
    const scene = speakingScene(c);
    const jobs =
      c.unitId === 'N4-01'
        ? [
            '窗口只收现金，你只有卡。解释困难并询问其他办法。',
            '改到酒店前台。房间钥匙打不开门，向工作人员求助。',
            '替同行的朋友求助。他找不到车票，说明情况并核对下一步。',
          ]
        : [
            scene.change,
            '对方没有听懂，换一种更短的说法。',
            '互换双方身份，重新讲述刚才达成的约定。',
          ];
    const station = [
      'カードしかないんです。どこで切符を買ったらいいですか。',
      'ドアが開かないんです。見ていただけませんか。',
      '友だちの切符が見つからないんです。窓口に行ったらいいですか。',
    ];
    for (const [i, job] of jobs.entries()) {
      const g = points[i % points.length],
        q = openGrammar(g, 'scene-' + i, job, g.examples[1]);
      if (c.unitId === 'N4-01') {
        q.accept = [station[i]];
        q.explanation = '重点是完整交代困难并提出问题。也可以用已经学过的简短问法。';
      }
      tasks.push({
        ...q,
        expectedSeconds: 80,
        referenceLabel: c.unitId === 'N4-01' ? '示范' : '可用句型',
      });
    }
  }
  return tasks.map((q, i) =>
    practicePage(
      { ...q, bonus: true, id: 'plus-' + stage + '-' + q.id },
      step,
      stage === 5
        ? 'speaking'
        : stage === 4
          ? 'listening'
          : stage === 3
            ? 'mixed'
            : stage === 2
              ? 'guided'
              : 'words',
      '拓展 · 换个条件再试 ' + (i + 1),
    ),
  );
}

// The remaining multiple-choice activities use facts from the actual lesson:
// dictionary pairs, the position in the sentence, or the cited dialogue turn.
function completeDebrief(c: LectureCourse, s: LectureSlide): LectureSlide {
  const d = question(s);
  if (!d?.choices || d.choiceNotes?.length) return s;
  const words = c.vocab.clusters.flatMap((group) => group.items);
  const notes = d.choices.flatMap((choice) => {
    const ok = choice === d.accept[0];
    if (d.starMeta) {
      const pos = d.starMeta.orderedChunks.indexOf(choice) + 1;
      const star = d.starMeta.starIndex + 1;
      return [
        {
          choice,
          zh: '「' + choice + '」在原句第 ' + pos + ' 格，星号在第 ' + star + ' 格。',
          ja: 'この部分は' + pos + '番目に入ります。星は' + star + '番目です。',
        },
      ];
    }
    if (d.listening && d.focusLine !== undefined) {
      const target = c.dialogue.lines[d.focusLine];
      const other = c.dialogue.lines.find((l) => l.zh === choice);
      if (!target) return [];
      const matched = other && other !== target;
      return [
        {
          choice,
          zh: ok
            ? '依据「' + target.ja + '」。' + d.explanation
            : matched
              ? '这是' + other.speaker + '在另一句说的。这里要听的是「' + target.ja + '」。'
              : '这与录音里「' + target.ja + '」的内容不符。对照「' + d.accept[0] + '」。',
          ja: ok
            ? '根拠は「' + target.ja + '」です。'
            : matched
              ? 'これは別の発言です。「' + target.ja + '」を確認しましょう。'
              : '音声では「' + target.ja + '」と言っています。',
        },
      ];
    }
    const w = words.find((v) => (d.japaneseChoices ? v.word === choice : v.meaningZh === choice));
    if (!w) return [];
    return [
      {
        choice,
        zh:
          '「' +
          w.word +
          '」表示「' +
          w.meaningZh +
          '」，常见搭配「' +
          w.collocation.ja +
          '」。' +
          (ok ? '与本题要表达的意思一致。' : '本题要表达的是「' + d.term + '」。'),
        ja:
          '使い方の例は「' +
          w.collocation.ja +
          '」です。' +
          (ok ? 'ここで使います。' : 'ここでは「' + d.term + '」を使います。'),
      },
    ];
  });
  if (notes.length !== d.choices.length) return s;
  const drill = { ...d, choiceNotes: notes };
  if (s.kind === 'quiz_board') return { ...s, drill, cues: quizCues(drill, '練習', s.badgeLabel) };
  if (s.kind === 'dialogue_blind')
    return {
      ...s,
      check: drill,
      cues: [...s.cues.slice(0, -2), ...quizCues(drill, '聞き取り', '听辨')],
    };
  return s;
}
