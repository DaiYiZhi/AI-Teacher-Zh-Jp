import { speakingScene } from './lecture-roles';
import type { LectureDialogueLine, LectureDrill } from './lecture-course';
import type { WorkspaceGrammarItem, WorkspaceUnitFile } from './workspace-bridge';
import { sampler } from './lecture-exercises';

type Script = [string, string, ...string[]];
const scripts: Record<string, Script> = {
  'N5-04:1': [
    '下课后找东西',
    '林和佐藤正准备离开教室。',
    '私の本はどこですか。|我的书在哪里？|用「どこ」问位置。',
    '机の上に赤い本がありますよ。|桌上有一本红色的书。|存在的地点用「に」，新发现的事物用「が」。',
    'あ、それは私の本です。|啊，那是我的书。|「それ」指听者身边的东西。',
    'このかばんに本を入れますか。|把书放到这个包里吗？|去向用「に」，放入的对象用「を」。',
    'はい、お願いします。|好，麻烦你了。|接受帮助。',
    'これからどこで勉強しますか。|接下来在哪里学习？|学习是动作，场所用「で」。',
    '図書館で勉強します。|在图书馆学习。|和「図書館にいます」比较。',
    'じゃあ、一緒に行きましょう。|那一起去吧。|提出邀请。',
  ],
  'N5-08:1': [
    '周末的安排',
    '两人在商量星期六的安排。',
    '土曜日は何をしますか。|星期六做什么？|把日期作为话题。',
    '弟と公園へ行きます。|我和弟弟去公园。|「と」表示一起行动的人。',
    '何をしに行きますか。|去做什么呢？|「に」引出目的。',
    '弟がサッカーをしたがっています。|弟弟想踢足球。|说第三人称表现出的愿望。',
    '何時に行きますか。|几点去？|「に」标记明确时间。',
    '九時に行きます。一緒に行きませんか。|九点去。要一起去吗？|说出时间并邀请对方。',
    'はい、九時に公園で会いましょう。|好，九点在公园见吧。|时间「に」与地点「で」。',
  ],
  'N4-05:1': [
    '放学后',
    '两位同学放学后准备交报告。',
    '先生はまだ学校にいますか。|老师还在学校吗？|人的存在用「いる」。',
    'さっきは教室で本を読んでいましたよ。|刚才还在教室看书呢。|回忆刚才正在进行的动作。',
    'よかった。今、レポートを書き終わりました。|太好了。我刚写完报告。|「書き」接「終わる」。',
    'じゃあ、一緒に行きましょう。|那我们一起去吧。|提出行动。',
    'あれ、教室にはだれもいませんね。|咦，教室里没人啊。|「だれも」与否定搭配。',
    '先生に電話してみましょう。|试着给老师打个电话吧。|换一种解决办法。',
  ],
};

// For units without an authored scene, the two partners work together on one
// real source text. Never splice unrelated dictionary sentences into a conversation.
export function sharedReading(
  unit: WorkspaceUnitFile,
  part: number,
  points: WorkspaceGrammarItem[],
) {
  const advanced = /^N[12]$/.test(unit.level);
  const point = points[(part - 1) % points.length];
  const quote = point.example_jp,
    translation = point.example_zh;
  const prompt = advanced
    ? '两名编辑核对一段引文，听清原话和转述要求。'
    : '林和佐藤一起准备日语课的朗读练习。';
  const quoteLine = quote + '|' + translation + '|' + point.usage_note_zh;
  const texts: Script[] = advanced
    ? [
        [
          '核对引文',
          prompt,
          '発表で使う引用を一つ確認させてください。|请让我核对一处发言中要用的引文。|先交代核对目的。',
          'どの部分でしょうか。|是哪一部分？|要求明确范围。',
          '最後の一文です。読み上げますね。|是最后一句。我读一下。|请聚焦下一句。',
          quoteLine,
          'そのまま載せますか。それとも短くしますか。|照原样刊登，还是缩短？|「それとも」提出两个方案。',
          '意味が変わると困るので、原文を残してください。|意思变了就麻烦了，请保留原文。|先解释再提出决定。',
          '分かりました。出典も確認しておきます。|好的，我也会事先核对出处。|明确后续行动。',
        ],
        [
          '录音复核',
          '两人正在核对采访的录音和文字稿。',
          '録音と原稿で、一か所だけ違うんです。|录音与稿子有一处不同。|用「だけ」限定数量。',
          '実際には何と言っていますか。|实际说了什么？|询问原话。',
          'その部分を再生します。|我播放那一段。|留意下面的措辞。',
          quoteLine,
          '確かに、最後の表現が少し違いますね。|的确，最后的表达略有不同。|对照书面材料和原声。',
          'では、録音に合わせて直しましょう。|那就按录音改吧。|确认以哪个版本为准。',
          '修正したら、もう一度送ってください。|修改后请再发给我一次。|提出下一步要求。',
        ],
      ]
    : [
        [
          '两人朗读',
          prompt,
          '明日、二人で読みますか。|明天两个人一起读吗？|确认要做的事。',
          'はい。どこからですか。|是的。从哪里开始？|用「から」询问起点。',
          'この文からです。聞いてください。|从这句开始。请听。|下一句是要练的内容。',
          quoteLine,
          'もう一度、ゆっくりお願いします。|请再慢一点说一遍。|听不清时主动求助。',
          'はい。今度は一緒に読みましょう。|好。这次一起读吧。|商量如何重试。',
          'じゃあ、私が先に読みます。|那我先读。|分配先后顺序。',
        ],
        [
          '给同学的录音',
          '两人要给同学发一条语音。',
          '今、少しいいですか。|现在方便吗？|先询问对方是否方便。',
          'はい、何ですか。|可以，怎么了？|让对方说明来意。',
          '私の日本語を聞いてください。|请听听我的日语。|请对方听下面的录音。',
          quoteLine,
          '少し速いですね。|有一点快。|反馈朗读速度。',
          'じゃあ、もう一度読みます。|那我再读一遍。|决定重试。',
          'はい、今度はゆっくり読んでください。|好，这次请慢点读。|调整第二次的读法。',
        ],
      ];
  const scene = speakingScene(unit);
  const natural: Script = [
    scene.name,
    '先判断两人的关系，再听他们如何商量。',
    ...scene.lines.map(
      (l, i) =>
        l.ja +
        '|' +
        l.zh +
        '|' +
        (i % 2 ? '对照对方的问题，注意回答里新增的信息。' : '听清说话人希望对方提供什么信息。'),
    ),
  ];
  const authored =
    scripts[unit.unit_id + ':' + part] ??
    (unit.level === 'N5' || (unit.level === 'N4' && part === 1) ? natural : undefined);
  const [title, sceneZh, ...rows] = authored ?? texts[(unit.order + part) % texts.length];
  const lines: LectureDialogueLine[] = rows.map((row, i) => {
    const [ja, zh, grammarNote] = row.split('|');
    const a = authored ? i % 2 === 0 : [0, 2, 3, 5].includes(i);
    const g = authored
      ? points.find((p) =>
          grammarNote.includes('「' + p.title.replace(/[〜～]/g, '').split('（')[0] + '」'),
        )
      : row === quoteLine
        ? point
        : undefined;
    return {
      speaker: a ? '林' : '佐藤',
      role: a ? 'A' : 'B',
      ja,
      zh,
      grammarNote,
      patternBadge: g?.title,
      itemId: g?.id,
    };
  });
  return { title, sceneZh, lines };
}

type Probe = [number, string, string, ...string[]];
const station: Probe[][] = [
  [
    [0, '林一开始遇到了什么问题？', '机器不工作', '车票丢了', '坐错了车', '找不到同伴'],
    [3, '站员建议林在哪里购票？', '旁边的窗口', '东出口外', '问讯处', '列车上'],
    [5, '问讯处在哪里？', '东出口前面', '西出口旁边', '三号站台', '车站外面'],
  ],
  [
    [0, '林最先请人帮忙做什么？', '告诉他换乘地点', '帮他买票', '替他拿行李', '帮他找朋友'],
    [2, '林想先做什么？', '看地图', '买车票', '去洗手间', '打电话'],
    [3, '下楼梯后会看到哪里？', '三号站台', '一号站台', '东出口', '售票窗口'],
  ],
];

export function listeningProbes(
  id: string,
  part: number,
  theme: string,
  lines: LectureDialogueLine[],
  fallback: string,
  seed: number,
): LectureDrill[] {
  if (!lines.length) return [];
  const shuffle = sampler(seed);
  const manual =
    id === 'N4-01' &&
    lines.length === 6 &&
    (part === 1
      ? lines[3].ja.includes('隣の窓口') &&
        lines[5].ja.includes('東出口') &&
        lines[0].ja.includes('機械')
      : lines[3].ja.includes('三番ホーム') &&
        lines[2].ja.includes('地図') &&
        lines[0].ja.includes('乗り換え'));
  const anchor = lines.findIndex((l) => l.itemId || l.patternBadge);
  const indices = [...new Set([anchor < 0 ? 1 : anchor, lines.length - 1, 0, 2, 1])]
    .filter((i) => lines[i])
    .slice(0, 3);
  const probes: Probe[] = manual
    ? station[part - 1]
    : indices.map((index) => {
        const target = lines[index];
        const other = lines.filter(
          (l) =>
            l.speaker !== target.speaker &&
            !lines.some((s) => s.speaker === target.speaker && s.zh === l.zh),
        );
        const alternatives = shuffle([...new Set(other.map((l) => l.zh))]).slice(0, 3);
        return [
          index,
          `第 ${index + 1} 句中，${target.speaker} 说的是什么？`,
          target.zh,
          ...alternatives,
        ];
      });
  return probes.map(([index, question, answer, ...others], i) => {
    const line = lines[index];
    const itemId = line.itemId || fallback;
    return {
      id: `dlg-check-${i + 1}-${id}-${part}`,
      itemId,
      itemKind: itemId.startsWith('gr-') ? 'grammar' : 'vocab',
      term: line.patternBadge || theme,
      category: 'connection',
      prompt: { ja: '', zh: question },
      choices: others.length ? shuffle([answer, ...others]) : undefined,
      open: others.length === 0,
      accept: [answer],
      explanation: `第 ${index + 1} 句 · ${line.speaker}「${line.ja}」。${line.zh} ${line.grammarNote}`,
      listening: true,
      focusLine: index,
    };
  });
}
