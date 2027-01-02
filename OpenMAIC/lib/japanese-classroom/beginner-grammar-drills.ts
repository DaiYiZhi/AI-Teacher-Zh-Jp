import type { LectureDrill, LectureGrammarBoard } from './lecture-course';
import type { Exercise } from './lesson';
import { sampler } from './lecture-exercises';
import type { WorkspaceUnitFile } from './workspace-bridge';

function cleanPromptJa(ja: string): string {
  return ja.replace(/[\[\]［］]/gu, '').trim();
}

function makeFullChoice(params: {
  id: string;
  itemId: string;
  term: string;
  round: 'guided' | 'mixed' | 'retry';
  stage: 'full_choice' | 'mixed_choice';
  sceneZh: string;
  correctJa: string;
  wrongJa: string[];
  clueZh: string;
  explanationZh: string;
  explanationJa: string;
  wrongNotes: { choice: string; zh: string; ja: string }[];
  contrastGroupId?: string;
  contrastDirection?: 'target' | 'counterpart';
  crossLessonRetest?: boolean;
  seed: number;
}): LectureDrill {
  const uniqueWrong = [...new Set(params.wrongJa.map(cleanPromptJa))].filter(
    (w) => w && w !== params.correctJa,
  );
  const options = sampler(params.seed)([params.correctJa, ...uniqueWrong.slice(0, 2)]);
  return {
    id: params.id,
    itemId: params.itemId,
    itemKind: 'grammar',
    term: params.term,
    category: 'connection',
    round: params.round,
    drillStage: params.stage,
    skillDimension: params.stage === 'mixed_choice' ? 'discrimination' : 'sentence_comprehension',
    fullSentenceChoice: true,
    japaneseChoices: true,
    requiresReadAloud: true,
    contrastGroupId: params.contrastGroupId,
    contrastDirection: params.contrastDirection,
    decisiveClueZh: params.clueZh,
    crossLessonRetest: params.crossLessonRetest,
    expectedSeconds: 25,
    prompt: { ja: '', zh: params.sceneZh },
    choices: options,
    accept: [params.correctJa],
    explanation: `${params.correctJa} ${params.explanationZh}`,
    reasonJa: params.explanationJa,
    choiceNotes: options.map((choice) => {
      if (choice === params.correctJa) {
        return { choice, zh: params.explanationZh, ja: params.explanationJa };
      }
      const found = params.wrongNotes.find((n) => n.choice === choice);
      return (
        found ?? {
          choice,
          zh: '这一句适用于另一种场景或意图，与本题条件不符。',
          ja: '別の場面で使う文なので、ここでは合いません。',
        }
      );
    }),
  };
}

function makeFillDrill(params: {
  id: string;
  itemId: string;
  term: string;
  round: 'guided' | 'mixed' | 'retry';
  promptJa: string;
  promptZh: string;
  accept: string[];
  explanation: string;
  explanationJa?: string;
  hintZh?: string;
  shortBlank?: { promptJa: string; accept: string[]; hintZh?: string };
  crossLessonRetest?: boolean;
}): LectureDrill {
  return {
    id: params.id,
    itemId: params.itemId,
    itemKind: 'grammar',
    term: params.term,
    category: 'connection',
    round: params.round,
    drillStage: 'progressive_fill',
    skillDimension: 'active_production',
    requiresReadAloud: true,
    crossLessonRetest: params.crossLessonRetest,
    expectedSeconds: 30,
    prompt: { ja: params.promptJa, zh: params.promptZh },
    accept: params.accept,
    explanation: params.explanation,
    reasonJa: params.explanationJa,
    hintZh: params.hintZh,
    shortBlank: params.shortBlank,
  };
}

function makeRepairOrOutput(params: {
  id: string;
  itemId: string;
  term: string;
  round: 'mixed' | 'retry';
  stage: 'error_repair' | 'independent_output';
  promptJa: string;
  promptZh: string;
  accept: string[];
  explanation: string;
  explanationJa?: string;
  hintZh?: string;
}): LectureDrill {
  return {
    id: params.id,
    itemId: params.itemId,
    itemKind: 'grammar',
    term: params.term,
    category: 'connection',
    round: params.round,
    drillStage: params.stage,
    skillDimension: 'active_production',
    open: true,
    requiresReadAloud: true,
    expectedSeconds: 45,
    prompt: { ja: params.promptJa, zh: params.promptZh },
    accept: params.accept,
    explanation: params.explanation,
    reasonJa: params.explanationJa,
    hintZh: params.hintZh,
  };
}

export interface BeginnerDrillPack {
  guided: LectureDrill[];
  mixed: LectureDrill[];
  backupByItem: Record<string, LectureDrill[]>;
  warmupReviews: LectureDrill[];
}

function buildN401Part1(): BeginnerDrillPack {
  const gNdesu = 'gr-n4-235';
  const gKara = 'gr-n4-109';
  const guided: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n401-1-c1',
      itemId: gNdesu,
      term: '〜んです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '站员走过来问发生了什么。售票机现在还没反应。选出合适的一句并朗读。',
      correctJa: '機械が動かないんです。',
      wrongJa: ['機械が動かなかったんです。'],
      clueZh: '机器现在仍未反应，用非过去否定普通形。',
      explanationZh: '说明眼下仍存在的问题，用非过去式「動かないんです」。',
      explanationJa: '今の問題なので「動かないんです」と言います。',
      wrongNotes: [
        {
          choice: '機械が動かなかったんです。',
          zh: '过去式用于说明刚才已经结束或恢复的状况。',
          ja: '過去のことを説明するときに使います。',
        },
      ],
      contrastGroupId: 'n401-tense',
      contrastDirection: 'target',
      seed: 11,
    }),
    makeFullChoice({
      id: 'bg-n401-1-c2',
      itemId: gNdesu,
      term: '〜んです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '同一台机器已经恢复。站员问你刚才为何去另一台买票。选出合适的一句并朗读。',
      correctJa: '機械が動かなかったんです。',
      wrongJa: ['機械が動かないんです。'],
      clueZh: '解释刚才当时的状况，用过去式。',
      explanationZh: '机器现在已恢复，说明刚才的原因要用过去式「動かなかったんです」。',
      explanationJa: 'さっきのことなので過去形の「動かなかったんです」を使います。',
      wrongNotes: [
        {
          choice: '機械が動かないんです。',
          zh: '非过去式表示机器现在依然不动，与“已经恢复”矛盾。',
          ja: '今も動かないという意味になってしまいます。',
        },
      ],
      contrastGroupId: 'n401-tense',
      contrastDirection: 'counterpart',
      seed: 12,
    }),
    makeFullChoice({
      id: 'bg-n401-1-c3',
      itemId: gNdesu,
      term: '〜んです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你已经毕业了。朋友问你当年为什么能买学生票。选出合适的一句并朗读。',
      correctJa: '学生だったんです。',
      wrongJa: ['学生なんです。'],
      clueZh: '回答当年的身份，名词过去肯定接「だった」。',
      explanationZh: '名词过去肯定直接用「だったんです」，不再加「な」。',
      explanationJa: '前のことなので名詞の過去形「だったんです」を使います。',
      wrongNotes: [
        {
          choice: '学生なんです。',
          zh: '「なんです」表示现在仍是学生，与“已经毕业”矛盾。',
          ja: '今、学生であることを言う形です。',
        },
      ],
      contrastGroupId: 'n401-noun-tense',
      contrastDirection: 'counterpart',
      seed: 13,
    }),
    makeFullChoice({
      id: 'bg-n401-1-c4',
      itemId: gNdesu,
      term: '〜んです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '售票员问你现在为什么能买学生票。你目前还在上学。选出合适的一句并朗读。',
      correctJa: '学生なんです。',
      wrongJa: ['学生だったんです。'],
      clueZh: '说明现在仍具备的身份，名词接「なんです」。',
      explanationZh: '名词现在肯定接「なんです」，把「だ」换成「な」。',
      explanationJa: '今も学生なので「なんです」を使います。',
      wrongNotes: [
        {
          choice: '学生だったんです。',
          zh: '「だったんです」用于过去已经毕业的身份。',
          ja: '過去のことを言うときに使います。',
        },
      ],
      contrastGroupId: 'n401-noun-tense',
      contrastDirection: 'target',
      seed: 14,
    }),
    makeFullChoice({
      id: 'bg-n401-1-k1',
      itemId: gKara,
      term: 'から',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '朋友问你周末怎么安排。你想明确说明“因为今天休息，所以待在家里”。选出合适的一句并朗读。',
      correctJa: '今日は休みだから、家にいます。',
      wrongJa: ['今日は休みなんです。'],
      clueZh: '需要同时说出原因和“待在家”这一结果。',
      explanationZh: '用「原因＋だから、结果」直接连接放假和待在家两件事。',
      explanationJa: '理由と結果を「だから」でつなげて言います。',
      wrongNotes: [
        {
          choice: '今日は休みなんです。',
          zh: '这句只解释了放假的背景，没有交代“待在家里”这个结果。',
          ja: '休みの背景だけを伝えていて、家にいることは言っていません。',
        },
      ],
      contrastGroupId: 'n401-kara-ndesu',
      contrastDirection: 'target',
      seed: 21,
    }),
    makeFullChoice({
      id: 'bg-n401-1-k2',
      itemId: gKara,
      term: 'から',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '同事惊讶地问你今天怎么没去上班。你只想解释放假的背景，暂不追加去向。选出合适的一句并朗读。',
      correctJa: '今日は休みなんです。',
      wrongJa: ['今日は休みだから、家にいます。'],
      clueZh: '只说明放假背景，不额外追加待在家的去向。',
      explanationZh: '只交代背景状况时用「今日は休みなんです。」即可。',
      explanationJa: '休みの背景だけを伝えるときは「休みなんです」を使います。',
      wrongNotes: [
        {
          choice: '今日は休みだから、家にいます。',
          zh: '多说了“待在家里”的结果，与“暂不追加去向”的要求不符。',
          ja: '家にいるという予定まで入っています。',
        },
      ],
      contrastGroupId: 'n401-kara-ndesu',
      contrastDirection: 'counterpart',
      seed: 22,
    }),
    makeFullChoice({
      id: 'bg-n401-1-k3',
      itemId: gKara,
      term: 'から',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你想告诉朋友“因为昨天休息，所以昨天一直待在家里”。选出合适的一句并朗读。',
      correctJa: '昨日は休みだったから、家にいました。',
      wrongJa: ['今日は休みだから、家にいます。', '昨日は休みだから、家にいました。'],
      clueZh: '昨天已发生的事，原因与结果都要用过去式。',
      explanationZh: '名词过去式「だった」接「から」，后句也用「いました」。',
      explanationJa: '昨日のことなので「だったから」と「いました」を使います。',
      wrongNotes: [
        {
          choice: '今日は休みだから、家にいます。',
          zh: '说的是今天而非昨天。',
          ja: '今日の話になってしまいます。',
        },
        {
          choice: '昨日は休みだから、家にいました。',
          zh: '前半句用了现在式「だから」，和「昨日」时态不一致。',
          ja: '「昨日」に合うように「だったから」にします。',
        },
      ],
      contrastGroupId: 'n401-kara-tense',
      contrastDirection: 'target',
      seed: 23,
    }),
    makeFullChoice({
      id: 'bg-n401-1-k4',
      itemId: gKara,
      term: 'から',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '今天车站离你家很远，你打算改坐公交车去。选出把原因和行动连在一起的一句。',
      correctJa: '駅から遠いから、バスで行きます。',
      wrongJa: ['駅から遠いんです。', '駅から遠かったから、バスで行きました。'],
      clueZh: '现在准备坐公交去，需要原因加当前打算。',
      explanationZh: 'い形容词「遠い」直接接「から」，后项说明行动「バスで行きます」。',
      explanationJa: 'これからの予定なので「遠いから、行きます」と言います。',
      wrongNotes: [
        {
          choice: '駅から遠いんです。',
          zh: '只解释了远，没有说明坐公交车的行动。',
          ja: 'バスで行くことが入っていません。',
        },
        {
          choice: '駅から遠かったから、バスで行きました。',
          zh: '时态变成过去的回忆了，不符合当前打算。',
          ja: '過去の出来事になってしまいます。',
        },
      ],
      contrastGroupId: 'n401-kara-tense',
      contrastDirection: 'counterpart',
      seed: 24,
    }),
  ];

  const mixed: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n401-1-m1',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '朋友问你为什么总来这家餐厅，你想解释“因为这里很安静”。选出自然的一句。',
      correctJa: 'この店は静かなんです。',
      wrongJa: ['この店は静かんです。', 'この店は静かだから、来ました。'],
      clueZh: 'な形容词现在肯定接「なんです」，且只说明安静这个背景。',
      explanationZh: '「静か」是な形容词，现在肯定接「んです」必须加「な」。',
      explanationJa: 'な形容詞の今は「なんです」を使います。',
      wrongNotes: [
        {
          choice: 'この店は静かんです。',
          zh: '漏掉了な形容词接「んです」必需的「な」。',
          ja: '「な」が抜けています。',
        },
        {
          choice: 'この店は静かだから、来ました。',
          zh: '「静かだから」虽然正确，但多交代了过去“来了”的动作。',
          ja: '来たという結果まで加わっています。',
        },
      ],
      contrastGroupId: 'n401-mix-1',
      contrastDirection: 'target',
      seed: 31,
    }),
    makeFullChoice({
      id: 'bg-n401-1-m2',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你刚走到问讯处，想向工作人员礼貌铺垫“我迷路了”再接着问路。选出最合适的一句。',
      correctJa: '道に迷ったんですが、駅はどちらですか。',
      wrongJa: ['道に迷うんですが、駅はどちらですか。', '道に迷ったから、駅はどちらですか。'],
      clueZh: '已经迷路用过去式，且用「んですが」柔和引出问路。',
      explanationZh: '迷路已经发生用「迷った」，接「んですが」留出下文自然问路。',
      explanationJa: 'もう迷ったので「迷ったんですが」と続けます。',
      wrongNotes: [
        {
          choice: '道に迷うんですが、駅はどちらですか。',
          zh: '非过去式听起来像“将要迷路”，不合现状。',
          ja: 'これからのことのように聞こえます。',
        },
        {
          choice: '道に迷ったから、駅はどちらですか。',
          zh: '直接用「から」接陌生人问路显得略生硬。',
          ja: '「んです」で背景を添えるほうが丁寧です。',
        },
      ],
      contrastGroupId: 'n401-mix-1',
      contrastDirection: 'counterpart',
      seed: 32,
    }),
    makeFullChoice({
      id: 'bg-n401-1-m3',
      itemId: gKara,
      term: 'から',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '电话里对方问你为什么走那么快。你要直接把“没时间”和“急着走”连成因果。',
      correctJa: '時間がないから、急いでいます。',
      wrongJa: ['時間がありませんんです。', '時間がなかったんです。'],
      clueZh: '表达眼下的因果关系并交代正在赶路。',
      explanationZh: '「ないから」直接引出眼下「急いでいます」的结果。',
      explanationJa: '今の理由と行動を「ないから」でつなぎます。',
      wrongNotes: [
        {
          choice: '時間がありませんんです。',
          zh: '「んです」前不能接敬体「ません」。',
          ja: '「ません」の後ろに「んです」は付きません。',
        },
        {
          choice: '時間がなかったんです。',
          zh: '只解释过去没时间，没说现在正在赶路。',
          ja: '過去の説明だけで、今の様子がありません。',
        },
      ],
      contrastGroupId: 'n401-mix-2',
      contrastDirection: 'target',
      seed: 33,
    }),
    makeFullChoice({
      id: 'bg-n401-1-m4',
      itemId: gKara,
      term: 'から',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你要跟同事说明“因为明天是休息日，所以明天不去公司”。选出正确的一句。',
      correctJa: '明日は休みだから、会社に行きません。',
      wrongJa: ['明日は休みなんです。', '明日は休みだったから、会社に行きません。'],
      clueZh: '明天的事实用现在式「だから」，并连出“不去公司”。',
      explanationZh: '「明日」对应非过去式「だから」，后句完整说出行动。',
      explanationJa: '明日のことなので「休みだから」を使います。',
      wrongNotes: [
        {
          choice: '明日は休みなんです。',
          zh: '没有交代“不去公司”的结果。',
          ja: '行かないことが言えていません。',
        },
        {
          choice: '明日は休みだったから、会社に行きません。',
          zh: '「だった」是过去式，与「明日」矛盾。',
          ja: '「明日」と過去形が合いません。',
        },
      ],
      contrastGroupId: 'n401-mix-2',
      contrastDirection: 'counterpart',
      seed: 34,
    }),
    makeFillDrill({
      id: 'bg-n401-1-f1',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      promptJa: 'この町は静か（　）です。',
      promptZh: '用「〜んです」解释这个小镇很安静，补全括号。',
      accept: ['なん'],
      explanation: '「静か」是な形容词，现在肯定接「なんです」。朗读「この町は静かなんです。」',
      explanationJa: 'な形容詞なので「なんです」になります。',
      shortBlank: { promptJa: 'この町は静か（　）んです。', accept: ['な'], hintZh: 'な形容词前先加一个假名。' },
    }),
    makeFillDrill({
      id: 'bg-n401-1-f2',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      promptJa: '去年は学生だった（　）です。',
      promptZh: '解释去年还是学生，补全括号。',
      accept: ['ん'],
      explanation: '过去式「だった」后面直接接「ん」。朗读「去年は学生だったんです。」',
      explanationJa: '「だった」の後ろはそのまま「ん」です。',
      shortBlank: { promptJa: '去年は学生だった（　）です。', accept: ['ん'], hintZh: '只填一个拨音假名。' },
    }),
    makeFillDrill({
      id: 'bg-n401-1-f3',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      promptJa: '機械が（　）。',
      promptZh: '向站员说明机器现在不工作。用「動く」补全整个解释句尾。',
      accept: ['動かないんです', 'うごかないんです'],
      explanation: '「動く」变否定普通形「動かない」，再接「んです」。',
      explanationJa: '普通形の否定「動かない」に「んです」を付けます。',
      shortBlank: { promptJa: '機械が（　）んです。', accept: ['動かない', 'うごかない'], hintZh: '先把「動きません」改成普通形否定。' },
    }),
    makeFillDrill({
      id: 'bg-n401-1-f4',
      itemId: gKara,
      term: 'から',
      round: 'mixed',
      promptJa: '今日は休み（　）、家にいます。',
      promptZh: '用「から」把今天休息和待在家连起来。',
      accept: ['だから'],
      explanation: '名词「休み」现在肯定先加「だ」再接「から」→「休みだから」。',
      explanationJa: '名詞の今は「だから」でつなぎます。',
      shortBlank: { promptJa: '今日は休みだ（　）、家にいます。', accept: ['から'], hintZh: '填入表示原因的两个假名。' },
    }),
    makeFillDrill({
      id: 'bg-n401-1-f5',
      itemId: gKara,
      term: 'から',
      round: 'mixed',
      promptJa: '昨日は休み（　）、家にいました。',
      promptZh: '换成昨天的事，补全原因接续。',
      accept: ['だったから'],
      explanation: '昨天的名词原因句用「だったから」。朗读「昨日は休みだったから、家にいました。」',
      explanationJa: '昨日のことなので「だったから」にします。',
      shortBlank: { promptJa: '昨日は休み（　）から、家にいました。', accept: ['だった'], hintZh: '填入名词过去肯定普通形。' },
    }),
    makeRepairOrOutput({
      id: 'bg-n401-1-r1',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      stage: 'error_repair',
      promptJa: '機械が動きませんんです。',
      promptZh: '改正这句里的接续错误并完整读出正确句。',
      accept: ['機械が動かないんです。', 'この機械が動かないんです。'],
      explanation: '「動きません」是敬体，必须先改成普通形否定「動かない」再接「んです」。',
      explanationJa: '「ません」ではなく普通形の「動かない」を使います。',
      hintZh: '把「動きません」改成普通形否定。',
    }),
    makeRepairOrOutput({
      id: 'bg-n401-1-o1',
      itemId: gNdesu,
      term: '〜んです',
      round: 'mixed',
      stage: 'independent_output',
      promptJa: '',
      promptZh: '在找学校时向路人说明自己迷路了并问路（不提示句型名称，自然说出即可）。',
      accept: ['道に迷ったんですが、学校はどちらですか。', 'すみません、道に迷ったんですが、学校はどこですか。'],
      explanation: '先用「迷ったんですが」交代背景，再自然问路。',
      explanationJa: '背景を先に言ってから道を聞きます。',
    }),
  ];

  const backupByItem: Record<string, LectureDrill[]> = {
    [gNdesu]: [
      makeFullChoice({
        id: 'bg-n401-1-bk1',
        itemId: gNdesu,
        term: '〜んです',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '换到电车场景：刚才电车晚点了，你现在向老师解释刚才为什么迟到。',
        correctJa: '電車が遅れたんです。',
        wrongJa: ['電車が遅れるんです。', '電車が遅れましたんです。'],
        clueZh: '已经发生的晚点，用过去普通形接「んです」。',
        explanationZh: '「遅れました」先变成普通形过去「遅れた」，再接「んです」。',
        explanationJa: 'もう遅れたので過去形「遅れたんです」を使います。',
        wrongNotes: [
          { choice: '電車が遅れるんです。', zh: '表示将要晚点。', ja: 'これからの話です。' },
          { choice: '電車が遅れましたんです。', zh: '敬体不能直接接「んです」。', ja: '丁寧形は接続できません。' },
        ],
        contrastGroupId: 'n401-bk-tense',
        contrastDirection: 'counterpart',
        seed: 41,
      }),
      makeFullChoice({
        id: 'bg-n401-1-bk2',
        itemId: gNdesu,
        term: '〜んです',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '换到商店场景：你现在在看一件外套，朋友问你为什么不买，你想说“因为太贵”。',
        correctJa: 'ちょっと高いんです。',
        wrongJa: ['ちょっと高かったんです。', 'ちょっと高いなんです。'],
        clueZh: 'い形容词现在肯定直接接「んです」。',
        explanationZh: 'い形容词不加「な」，直接说「高いんです」。',
        explanationJa: 'い形容詞はそのまま「んです」を付けます。',
        wrongNotes: [
          { choice: 'ちょっと高かったんです。', zh: '过去式表示刚才看过的那件很贵。', ja: '過去の話になります。' },
          { choice: 'ちょっと高いなんです。', zh: 'い形容词不能加「な」。', ja: '「な」は不要です。' },
        ],
        contrastGroupId: 'n401-bk-tense',
        contrastDirection: 'target',
        seed: 42,
      }),
      makeFillDrill({
        id: 'bg-n401-1-bk3',
        itemId: gNdesu,
        term: '〜んです',
        round: 'retry',
        promptJa: 'よく（　）。',
        promptZh: '用「分かる」向站员说明“我不太明白”，补全解释语气。',
        accept: ['分からないんです', 'わからないんです'],
        explanation: '「分かりません」→「分からない」→「分からないんです」。',
        shortBlank: { promptJa: 'よく（　）んです。', accept: ['分からない', 'わからない'], hintZh: '用「分かる」的否定普通形。' },
      }),
    ],
    [gKara]: [
      makeFullChoice({
        id: 'bg-n401-1-bk4',
        itemId: gKara,
        term: 'から',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '换到天气场景：因为下雨，你打算坐电车去学校。选出把原因和行动连起来的一句。',
        correctJa: '雨だから、電車で行きます。',
        wrongJa: ['雨なんです。', '雨だったから、電車で行きます。'],
        clueZh: '当前下雨，需要说明原因和去学校的打算。',
        explanationZh: '名词「雨」接「だから」，后接「電車で行きます」。',
        explanationJa: '名詞の今は「雨だから」で理由を述べます。',
        wrongNotes: [
          { choice: '雨なんです。', zh: '没说坐电车去的结果。', ja: '電車で行くことが抜けています。' },
          { choice: '雨だったから、電車で行きます。', zh: '时态前后矛盾。', ja: '時制が合いません。' },
        ],
        contrastGroupId: 'n401-bk-kara',
        contrastDirection: 'target',
        seed: 43,
      }),
      makeFullChoice({
        id: 'bg-n401-1-bk5',
        itemId: gKara,
        term: 'から',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '朋友看你带了伞，问怎么了。你只想说明“因为外面下雨了”这个背景，不说接下来去哪。',
        correctJa: '外は雨なんです。',
        wrongJa: ['雨だから、電車で行きます。'],
        clueZh: '只说明背景，不追加乘电车的去向。',
        explanationZh: '只交代当前背景时用「外は雨なんです。」。',
        explanationJa: '背景だけを伝えるときは「んです」を使います。',
        wrongNotes: [
          { choice: '雨だから、電車で行きます。', zh: '额外交代了乘电车的结果。', ja: '後の行動まで入っています。' },
        ],
        contrastGroupId: 'n401-bk-kara',
        contrastDirection: 'counterpart',
        seed: 44,
      }),
      makeFillDrill({
        id: 'bg-n401-1-bk6',
        itemId: gKara,
        term: 'から',
        round: 'retry',
        promptJa: '雨が降っている（　）、タクシーで行きます。',
        promptZh: '填入两个假名，直接连接原因和结果。',
        accept: ['から'],
        explanation: '动词普通形后直接接「から」。',
      }),
    ],
  };

  return { guided, mixed, backupByItem, warmupReviews: [] };
}

function buildN401Part2(): BeginnerDrillPack {
  const gTara = 'gr-n4-107';
  const gKure = 'gr-n4-241';
  const gSasete = 'gr-n4-315';

  const warmupReviews: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n401-2-w1',
      itemId: 'gr-n4-235',
      term: '〜んです',
      round: 'retry',
      stage: 'mixed_choice',
      crossLessonRetest: true,
      sceneZh: '【跨课复测】昨天你没赶上电车，今天向老师解释原因。选出正确的一句并朗读。',
      correctJa: '切符をなくしたんです。',
      wrongJa: ['切符をなくすんです。', '切符をなくしましたんです。'],
      clueZh: '说明昨天已发生的丢票情况。',
      explanationZh: '过去发生的事用普通形「なくした」接「んです」。',
      explanationJa: '前のことなので「なくしたんです」と言います。',
      wrongNotes: [
        { choice: '切符をなくすんです。', zh: '非过去式不表示已经弄丢。', ja: 'これからなくすように聞こえます。' },
        { choice: '切符をなくしましたんです。', zh: '敬体不能接「んです」。', ja: '普通形に接続します。' },
      ],
      contrastGroupId: 'n401-p2-warm',
      contrastDirection: 'target',
      seed: 50,
    }),
  ];

  const guided: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n401-2-c1',
      itemId: gSasete,
      term: 'させてください/させていただけますか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你走累了，想请求对方允许“你自己”在这里等朋友。选出合适的一句并朗读。',
      correctJa: 'ここで待たせていただけますか。',
      wrongJa: ['ここで待っていただけませんか。'],
      clueZh: '等在这里的人是你自己，请求许可要用使役て形。',
      explanationZh: '动作主体是说话人自己时用「待たせていただけますか」。',
      explanationJa: '自分が待つ許可を求める形です。',
      wrongNotes: [
        { choice: 'ここで待っていただけませんか。', zh: '这是请对方在这里等，动作主体是对方。', ja: '相手に待ってほしいときの言い方です。' },
      ],
      contrastGroupId: 'n401-actor',
      contrastDirection: 'target',
      seed: 51,
    }),
    makeFullChoice({
      id: 'bg-n401-2-c2',
      itemId: gKure,
      term: '〜てくれませんか / 〜ていただけませんか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你要去拿忘在桌上的包，想礼貌地请站员“在原地等你一下”。选出合适的一句并朗读。',
      correctJa: 'ここで待っていただけませんか。',
      wrongJa: ['ここで待たせていただけますか。'],
      clueZh: '等在这里的人是对方，不是你自己。',
      explanationZh: '请对方做某事用「動詞て形＋いただけませんか」。',
      explanationJa: '相手に待つことをお願いします。',
      wrongNotes: [
        { choice: 'ここで待たせていただけますか。', zh: '这是请求允许你自己等在这里。', ja: '自分が待つ許可を求める言い方です。' },
      ],
      contrastGroupId: 'n401-actor',
      contrastDirection: 'counterpart',
      seed: 52,
    }),
    makeFullChoice({
      id: 'bg-n401-2-c3',
      itemId: gTara,
      term: 'たら',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你不知道该去哪儿换电车，向问讯处人员征求建议。选出合适的一句并朗读。',
      correctJa: 'どこで乗り換えたらいいですか。',
      wrongJa: ['駅に着いたら、電話してください。', 'どこで乗り換えますか。'],
      clueZh: '征求建议固定用「疑问词＋た形＋らいいですか」。',
      explanationZh: '「乗り換える」变「乗り換えたら」，接「いいですか」问建议。',
      explanationJa: '「たらいいですか」でアドバイスを聞きます。',
      wrongNotes: [
        { choice: '駅に着いたら、電話してください。', zh: '这是条件完成后请对方做事，不是问建议。', ja: '相手への依頼になっています。' },
        { choice: 'どこで乗り換えますか。', zh: '只询问事实安排，没有征求建议的语气。', ja: '予定を聞くだけになります。' },
      ],
      contrastGroupId: 'n401-tara',
      contrastDirection: 'target',
      seed: 53,
    }),
    makeFullChoice({
      id: 'bg-n401-2-c4',
      itemId: gTara,
      term: 'たら',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你想叮嘱朋友“到车站以后请给我打电话”。选出合适的一句并朗读。',
      correctJa: '駅に着いたら、電話してください。',
      wrongJa: ['どこで乗り換えたらいいですか。'],
      clueZh: '动作完成后接下一步请求，不用「いいですか」。',
      explanationZh: '「着いたら」表到站后，再接「電話してください」。',
      explanationJa: '着いたあとの行動を伝えています。',
      wrongNotes: [
        { choice: 'どこで乗り換えたらいいですか。', zh: '这是询问换乘建议，不是叮嘱打电话。', ja: '乗り換えの相談になってしまいます。' },
      ],
      contrastGroupId: 'n401-tara',
      contrastDirection: 'counterpart',
      seed: 54,
    }),
    makeFullChoice({
      id: 'bg-n401-2-c5',
      itemId: gKure,
      term: '〜てくれませんか / 〜ていただけませんか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你第一次来东京，想礼貌地请陌生站员帮你看一眼购票机。',
      correctJa: 'ちょっと見ていただけませんか。',
      wrongJa: ['ちょっと見させていただけますか。', 'ちょっと見ませんか。'],
      clueZh: '请陌生人帮忙做事用「て形＋いただけませんか」。',
      explanationZh: '看机器的人是站员，且对象是陌生人，用「見ていただけませんか」更得体。',
      explanationJa: '駅員にお願いするときは「見ていただけませんか」が丁寧です。',
      wrongNotes: [
        { choice: 'ちょっと見させていただけますか。', zh: '变成了“能允许我自己看一下吗”。', ja: '自分が見る許可を求める文になります。' },
        { choice: 'ちょっと見ませんか。', zh: '这是邀约一起看，不是请求对方帮忙。', ja: '誘う言い方になってしまいます。' },
      ],
      contrastGroupId: 'n401-actor-2',
      contrastDirection: 'target',
      seed: 55,
    }),
    makeFullChoice({
      id: 'bg-n401-2-c6',
      itemId: gSasete,
      term: 'させてください/させていただけますか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '店员说店快关门了，但你的包忘在里面。你想礼貌请求允许“自己进去拿一下”。',
      correctJa: '少し入らせていただけますか。',
      wrongJa: ['少し入っていただけませんか。'],
      clueZh: '进店的人是你自己，请求许可要用使役て形。',
      explanationZh: '「入る」变使役て形「入らせて」，加「いただけますか」请求自己进去。',
      explanationJa: '自分が中に入る許可をお願いします。',
      wrongNotes: [
        { choice: '少し入っていただけませんか。', zh: '变成了请店员进去一下。', ja: '相手に入るよう頼む文になります。' },
      ],
      contrastGroupId: 'n401-actor-2',
      contrastDirection: 'counterpart',
      seed: 56,
    }),
  ];

  const mixed: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n401-2-m1',
      itemId: gTara,
      term: 'たら',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你不知道在哪买票，想礼貌地问工作人员建议。',
      correctJa: 'どこで切符を買ったらいいですか。',
      wrongJa: ['どこで切符を買いますか。', '切符を買っていただけませんか。'],
      clueZh: '问建议用「たらいいですか」。',
      explanationZh: '「買う」变「買ったら」，接「いいですか」。',
      explanationJa: 'アドバイスを聞くときは「買ったらいいですか」です。',
      wrongNotes: [
        { choice: 'どこで切符を買いますか。', zh: '只是确认事实，不是征求建议。', ja: '事実の確認になります。' },
        { choice: '切符を買っていただけませんか。', zh: '变成了请对方替你买票。', ja: '相手に買ってもらう依頼です。' },
      ],
      contrastGroupId: 'n401-p2-mix',
      contrastDirection: 'target',
      seed: 61,
    }),
    makeFullChoice({
      id: 'bg-n401-2-m2',
      itemId: gSasete,
      term: 'させてください/させていただけますか',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你想在问讯处借用桌子自己查一下地图，请求工作人员许可。',
      correctJa: 'ここで地図を見させていただけますか。',
      wrongJa: ['ここで地図を見ていただけませんか。'],
      clueZh: '看地图的是你自己，用使役て形请求许可。',
      explanationZh: '「見る」的使役て形是「見させて」。',
      explanationJa: '自分が見る許可を求めるので「見させて」を使います。',
      wrongNotes: [
        { choice: 'ここで地図を見ていただけませんか。', zh: '变成了请对方帮忙看地图。', ja: '相手にお願いする表現です。' },
      ],
      contrastGroupId: 'n401-p2-mix2',
      contrastDirection: 'target',
      seed: 62,
    }),
    makeFillDrill({
      id: 'bg-n401-2-f1',
      itemId: gTara,
      term: 'たら',
      round: 'mixed',
      promptJa: 'どこで切符を（　）いいですか。',
      promptZh: '把「買う」变成所需形式，询问在哪里买票合适。',
      accept: ['買ったら', 'かったら'],
      explanation: '買う → 買った → 買ったら。',
      shortBlank: { promptJa: 'どこで切符を買っ（　）いいですか。', accept: ['たら'], hintZh: '接在た形后的假名。' },
    }),
    makeFillDrill({
      id: 'bg-n401-2-f2',
      itemId: gKure,
      term: '〜てくれませんか / 〜ていただけませんか',
      round: 'mixed',
      promptJa: '道を（　）いただけませんか。',
      promptZh: '礼貌请对方教路，填「教える」的适当形式。',
      accept: ['教えて', 'おしえて'],
      explanation: '请对方做事用「て形＋いただけませんか」。',
    }),
    makeFillDrill({
      id: 'bg-n401-2-f3',
      itemId: gSasete,
      term: 'させてください/させていただけますか',
      round: 'mixed',
      promptJa: 'ここで少し（　）いただけますか。',
      promptZh: '你想自己在这里等一下，填「待つ」的使役て形。',
      accept: ['待たせて', 'またせて'],
      explanation: '动作主体是自己时用使役て形「待たせて」。',
    }),
    makeRepairOrOutput({
      id: 'bg-n401-2-r1',
      itemId: gTara,
      term: 'たら',
      round: 'mixed',
      stage: 'error_repair',
      promptJa: 'どうしますいいですか。',
      promptZh: '改正这句询问建议的表达并读出来。',
      accept: ['どうしたらいいですか。'],
      explanation: '询问建议用「疑问词＋た形＋らいいですか」→「どうしたらいいですか」。',
    }),
  ];

  const backupByItem: Record<string, LectureDrill[]> = {
    [gTara]: [
      makeFullChoice({
        id: 'bg-n401-2-bk1',
        itemId: gTara,
        term: 'たら',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '你想问站员“几点出门去机场比较好”。',
        correctJa: '何時に家を出たらいいですか。',
        wrongJa: ['家を出たら、電話してください。'],
        clueZh: '向对方征求时间建议。',
        explanationZh: '用「出たらいいですか」征求建议。',
        explanationJa: '時間を相談する文です。',
        wrongNotes: [{ choice: '家を出たら、電話してください。', zh: '这是叮嘱出门后打电话。', ja: '依頼の文です。' }],
        contrastGroupId: 'n401-p2-bkt',
        contrastDirection: 'target',
        seed: 65,
      }),
    ],
    [gKure]: [
      makeFullChoice({
        id: 'bg-n401-2-bk2',
        itemId: gKure,
        term: '〜てくれませんか / 〜ていただけませんか',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '你听不清站员的说明，想请对方再说慢一点。',
        correctJa: 'もう少しゆっくり話していただけませんか。',
        wrongJa: ['もう少しゆっくり話させていただけますか。'],
        clueZh: '行动的人是对方（站员）。',
        explanationZh: '请对方放慢语速用「話していただけませんか」。',
        explanationJa: '相手に頼むので使役形は使いません。',
        wrongNotes: [{ choice: 'もう少しゆっくり話させていただけますか。', zh: '变成了“请允许我自己说慢点”。', ja: '自分が話す許可を求める文です。' }],
        contrastGroupId: 'n401-p2-bkk',
        contrastDirection: 'target',
        seed: 66,
      }),
    ],
    [gSasete]: [
      makeFullChoice({
        id: 'bg-n401-2-bk3',
        itemId: gSasete,
        term: 'させてください/させていただけますか',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '你在教室外迟到了，想请老师允许“自己先坐下”。',
        correctJa: 'ここに座らせていただけますか。',
        wrongJa: ['ここに座っていただけませんか。'],
        clueZh: '坐下的人是你自己。',
        explanationZh: '请求自己坐下用使役て形「座らせていただけますか」。',
        explanationJa: '自分が座る許可を求めます。',
        wrongNotes: [{ choice: 'ここに座っていただけませんか。', zh: '变成了请老师坐这里。', ja: '相手に座ってもらう依頼です。' }],
        contrastGroupId: 'n401-p2-bks',
        contrastDirection: 'target',
        seed: 67,
      }),
    ],
  };

  return { guided, mixed, backupByItem, warmupReviews };
}

function buildN505Part1(): BeginnerDrillPack {
  const gKara = 'gr-n5-74';
  const gMade = 'gr-n5-75';
  const gNado = 'gr-n5-78';
  const gShika = 'gr-n5-80';

  const guided: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n505-1-s1',
      itemId: gShika,
      term: 'しか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '离发车还有五分钟。走到车站要十分钟，朋友还想去买水。你想催他时间不够。',
      correctJa: 'あと五分しかありません。',
      wrongJa: ['あと五分もあります。'],
      clueZh: '强调时间少、不够用，用「しか＋否定」。',
      explanationZh: '「しか」必须和否定搭配，表达“只有五分钟，不够了”。',
      explanationJa: '少ない・足りない気持ちなので「しかありません」を使います。',
      wrongNotes: [
        { choice: 'あと五分もあります。', zh: '这是在强调“还有整整五分钟呢，时间很宽裕”。', ja: '十分ある・多いという気持ちの文です。' },
      ],
      contrastGroupId: 'n505-shika-mo',
      contrastDirection: 'target',
      seed: 71,
    }),
    makeFullChoice({
      id: 'bg-n505-1-s2',
      itemId: gShika,
      term: 'しか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '同样还有五分钟。你们已在车门口，上车只要几秒。朋友很着急，你想强调时间充裕。',
      correctJa: 'あと五分もあります。',
      wrongJa: ['あと五分しかありません。'],
      clueZh: '强调数量多、时间充裕，用「も＋肯定」。',
      explanationZh: '觉得五分钟很充足时，换成肯定句「あと五分もあります。」。',
      explanationJa: 'まだ時間があるときは「もあります」と言います。',
      wrongNotes: [
        { choice: 'あと五分しかありません。', zh: '这句表达时间紧迫不够用，与“时间充裕”相反。', ja: '足りない気持ちになってしまいます。' },
      ],
      contrastGroupId: 'n505-shika-mo',
      contrastDirection: 'counterpart',
      seed: 72,
    }),
    makeFullChoice({
      id: 'bg-n505-1-s3',
      itemId: gShika,
      term: 'しか',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '换到购物场景：书要五百日元，你只有三百日元，想说明钱不够。',
      correctJa: '三百円しか持っていません。',
      wrongJa: ['三百円も持っています。'],
      clueZh: '三百比五百少，不够买书，用「しか＋否定」。',
      explanationZh: '数量不够时用「三百円しか持っていません。」。',
      explanationJa: '足りないので「しか持っていません」を使います。',
      wrongNotes: [
        { choice: '三百円も持っています。', zh: '表示觉得三百日元很多，与“钱不够”矛盾。', ja: '多いと感じている言い方です。' },
      ],
      contrastGroupId: 'n505-shika-mo-2',
      contrastDirection: 'target',
      seed: 73,
    }),
    makeFullChoice({
      id: 'bg-n505-1-k1',
      itemId: gKara,
      term: 'から（起点）',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你想告诉同学“课从九点开始”。选出正确的一句并朗读。',
      correctJa: '授業は九時から始まります。',
      wrongJa: ['授業は九時まで始まります。'],
      clueZh: '表示开始的时间起点用「から」。',
      explanationZh: '「から」标记起点，说明九点开始上课。',
      explanationJa: '始まりの時間は「から」を使います。',
      wrongNotes: [
        { choice: '授業は九時まで始まります。', zh: '「まで」标记终点持续，不用于表示“开始”。', ja: '終わりの時間につけます。' },
      ],
      contrastGroupId: 'n505-kara-made',
      contrastDirection: 'target',
      seed: 74,
    }),
    makeFullChoice({
      id: 'bg-n505-1-m1',
      itemId: gMade,
      term: 'まで',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '朋友问你今天会在图书馆待到什么时候。你要表达“一直待到五点”。',
      correctJa: '五時まで図書館にいます。',
      wrongJa: ['五時から図書館にいます。', '五時までに図書館にいます。'],
      clueZh: '表示状态一直持续到某个终点用「まで」。',
      explanationZh: '「五時まで」表示持续到五点为止。',
      explanationJa: 'ずっと五時まで続くので「まで」を使います。',
      wrongNotes: [
        { choice: '五時から図書館にいます。', zh: '表示从五点才开始待在图书馆。', ja: '五時がスタートになります。' },
        { choice: '五時までに図書館にいます。', zh: '「までに」是某动作完成的截止期限，不表持续待到五点。', ja: '期限を表す形です。' },
      ],
      contrastGroupId: 'n505-kara-made',
      contrastDirection: 'counterpart',
      seed: 75,
    }),
    makeFullChoice({
      id: 'bg-n505-1-n1',
      itemId: gNado,
      term: 'など',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你在超市买了蔬菜、水果，还买了别的日用品，想举例说“买了蔬菜、水果等等”。',
      correctJa: 'スーパーで野菜や果物などを買いました。',
      wrongJa: ['スーパーで野菜と果物だけ買いました。'],
      clueZh: '不完全列举用「や……など」。',
      explanationZh: '还有其他商品没一一列出时，用「野菜や果物など」。',
      explanationJa: 'ほかにも買ったものがあるときは「など」を使います。',
      wrongNotes: [
        { choice: 'スーパーで野菜と果物だけ買いました。', zh: '表示只买了这两样，没买其他东西。', ja: 'ほかの物は買っていない意味です。' },
      ],
      contrastGroupId: 'n505-nado-dake',
      contrastDirection: 'target',
      seed: 76,
    }),
    makeFullChoice({
      id: 'bg-n505-1-n2',
      itemId: gNado,
      term: 'など',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '你今天去超市，确实只买了蔬菜和水果两样，没有买别的东西。',
      correctJa: 'スーパーで野菜と果物だけ買いました。',
      wrongJa: ['スーパーで野菜や果物などを買いました。'],
      clueZh: '限定范围、没有其他物品时用「だけ」。',
      explanationZh: '没有其他商品时用「だけ」，不加「など」。',
      explanationJa: 'それだけを買ったときは「だけ」を使います。',
      wrongNotes: [
        { choice: 'スーパーで野菜や果物などを買いました。', zh: '暗示还买了别的东西。', ja: 'ほかの物もあるという意味になります。' },
      ],
      contrastGroupId: 'n505-nado-dake',
      contrastDirection: 'counterpart',
      seed: 77,
    }),
    makeFullChoice({
      id: 'bg-n505-1-m2',
      itemId: gMade,
      term: 'まで',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '老师要求大家“必须在五点以前交完作业”（截止期限，不是一直交到五点）。',
      correctJa: '五時までに宿題を出してください。',
      wrongJa: ['五時まで宿題を出してください。'],
      clueZh: '一次动作的完成截止期限用「までに」。',
      explanationZh: '提交动作的截止时间用「までに」。',
      explanationJa: 'しめきりの時間には「までに」を使います。',
      wrongNotes: [
        { choice: '五時まで宿題を出してください。', zh: '「まで」用于持续动作，交作业是截止期限。', ja: '続く動作ではないので合いません。' },
      ],
      contrastGroupId: 'n505-made-madeni',
      contrastDirection: 'counterpart',
      seed: 78,
    }),
  ];

  const mixed: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n505-1-mx1',
      itemId: gShika,
      term: 'しか',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你打开钱包看了一眼，里面仅有一千日元，感觉远远不够买车票。',
      correctJa: '財布には千円しか入っていません。',
      wrongJa: ['財布には千円も入っています。', '財布には千円しか入っています。'],
      clueZh: '嫌少用「しか」且句尾必须否定。',
      explanationZh: '「しか」后面不能接肯定，必须配否定「入っていません」。',
      explanationJa: '「しか」の後ろは必ず否定の形にします。',
      wrongNotes: [
        { choice: '財布には千円も入っています。', zh: '语气变成了“竟然有一千日元呢，真多”。', ja: '多いと感じている文です。' },
        { choice: '財布には千円しか入っています。', zh: '「しか」不能接肯定谓语。', ja: '「しか」には否定が必要です。' },
      ],
      contrastGroupId: 'n505-mix-shika',
      contrastDirection: 'target',
      seed: 81,
    }),
    makeFullChoice({
      id: 'bg-n505-1-mx2',
      itemId: gKara,
      term: 'から（起点）',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '你想说“车站到学校从八点起有公交车”（只问起始时间）。',
      correctJa: '八時からバスがあります。',
      wrongJa: ['八時までバスがあります。', '八時しかバスがありません。'],
      clueZh: '表示开始运行的起点用「から」。',
      explanationZh: '「八時から」交代起始时间。',
      explanationJa: '始まりの時刻は「から」です。',
      wrongNotes: [
        { choice: '八時までバスがあります。', zh: '表示八点就停运了。', ja: '終わりの時刻です。' },
        { choice: '八時しかバスがありません。', zh: '表示全天只有八点有车。', ja: 'ほかにはない意味です。' },
      ],
      contrastGroupId: 'n505-mix-kara',
      contrastDirection: 'target',
      seed: 82,
    }),
    makeFullChoice({
      id: 'bg-n505-1-mx3',
      itemId: gNado,
      term: 'など',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '介绍周末活动时，你看了电影、读书，还做了其他事，想不完全列举。',
      correctJa: '映画や本などを見ました。',
      wrongJa: ['映画と本だけを見ました。'],
      clueZh: '举例表示“等等”用「や……など」。',
      explanationZh: '用「など」留下余地，表示还有其他例子。',
      explanationJa: 'ほかにもあることを表すのが「など」です。',
      wrongNotes: [
        { choice: '映画と本だけを見ました。', zh: '限定只有这两样。', ja: 'この二つだけの意味になります。' },
      ],
      contrastGroupId: 'n505-mix-nado',
      contrastDirection: 'target',
      seed: 83,
    }),
    makeFullChoice({
      id: 'bg-n505-1-mx4',
      itemId: gMade,
      term: 'まで',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '问别人“你昨天学习到几点为止？”（持续动作的终点）。',
      correctJa: '昨日何時まで勉強しましたか。',
      wrongJa: ['昨日何時から勉強しましたか。'],
      clueZh: '询问持续结束的终点用「まで」。',
      explanationZh: '「何時まで」问结束时间，「何時から」问开始时间。',
      explanationJa: '終わりの時刻を聞くので「まで」です。',
      wrongNotes: [
        { choice: '昨日何時から勉強しましたか。', zh: '问的是从几点开始学。', ja: '始まりの時刻を聞いています。' },
      ],
      contrastGroupId: 'n505-mix-made',
      contrastDirection: 'target',
      seed: 84,
    }),
    // Progressive fill with ROTATED blank positions — blanks predicate negation too, not always particle!
    makeFillDrill({
      id: 'bg-n505-1-f1',
      itemId: gShika,
      term: 'しか',
      round: 'mixed',
      promptJa: 'あと五分（　）ありません。',
      promptZh: '时间不够用了，补全限定助词。',
      accept: ['しか'],
      explanation: '后面是否定「ありません」，表达不够用填「しか」。',
    }),
    makeFillDrill({
      id: 'bg-n505-1-f2',
      itemId: gShika,
      term: 'しか',
      round: 'mixed',
      promptJa: '三百円しか（　）。',
      promptZh: '这次轮换挖空句尾：用「持っている」说明“只有三百日元，不够”。',
      accept: ['持っていません', 'もっていません'],
      explanation: '前面有「しか」，句尾必须自行补出否定谓语「持っていません」。',
      shortBlank: { promptJa: '三百円しか持って（　）。', accept: ['いません'], hintZh: '「しか」后面接否定形式。' },
    }),
    makeFillDrill({
      id: 'bg-n505-1-f3',
      itemId: gKara,
      term: 'から（起点）',
      round: 'mixed',
      promptJa: '授業は九時（　）始まります。',
      promptZh: '补全表示起始时间的助词。',
      accept: ['から'],
      explanation: '时间起点用「から」。',
    }),
    makeFillDrill({
      id: 'bg-n505-1-f4',
      itemId: gMade,
      term: 'まで',
      round: 'mixed',
      promptJa: '五時（　）図書館にいます。',
      promptZh: '说明持续待到五点为止，补全助词。',
      accept: ['まで'],
      explanation: '持续到某时刻为止用「まで」。',
    }),
    makeFillDrill({
      id: 'bg-n505-1-f5',
      itemId: gNado,
      term: 'など',
      round: 'mixed',
      promptJa: 'スーパーで野菜や果物（　）を買いました。',
      promptZh: '补全表示“等等”的助词。',
      accept: ['など'],
      explanation: '列举部分事物时用「や……など」。',
    }),
    makeRepairOrOutput({
      id: 'bg-n505-1-r1',
      itemId: gShika,
      term: 'しか',
      round: 'mixed',
      stage: 'error_repair',
      promptJa: 'お金は百円しかあります。',
      promptZh: '改正句子里「しか」的搭配错误并完整读出来。',
      accept: ['お金は百円しかありません。'],
      explanation: '「しか」必须和否定谓语「ありません」呼应。',
    }),
  ];

  const backupByItem: Record<string, LectureDrill[]> = {
    [gShika]: [
      makeFullChoice({
        id: 'bg-n505-1-bk1',
        itemId: gShika,
        term: 'しか',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '面包店快打烊了，货架上只剩下一个面包，你想说“只剩下一个”。',
        correctJa: 'パンが一つしかありません。',
        wrongJa: ['パンが一つもあります。'],
        clueZh: '数量很少时用「しか＋否定」。',
        explanationZh: '「しかありません」表达仅剩一个。',
        explanationJa: '一つだけしか残っていないので否定を使います。',
        wrongNotes: [{ choice: 'パンが一つもあります。', zh: '表示觉得还有一个已经不少了。', ja: '多いと感じる文です。' }],
        contrastGroupId: 'n505-bk-shika',
        contrastDirection: 'target',
        seed: 85,
      }),
    ],
    [gKara]: [
      makeFullChoice({
        id: 'bg-n505-1-bk2',
        itemId: gKara,
        term: 'から（起点）',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '你想告诉朋友“电车从东京站出发”。',
        correctJa: '電車は東京駅から出ます。',
        wrongJa: ['電車は東京駅まで行きます。'],
        clueZh: '起点用「から」。',
        explanationZh: '出发站用「から」。',
        explanationJa: '出発する場所は「から」です。',
        wrongNotes: [{ choice: '電車は東京駅まで行きます。', zh: '这是到达终点东京站。', ja: '到着する場所です。' }],
        contrastGroupId: 'n505-bk-kara',
        contrastDirection: 'target',
        seed: 86,
      }),
    ],
    [gMade]: [
      makeFullChoice({
        id: 'bg-n505-1-bk3',
        itemId: gMade,
        term: 'まで',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '你今天要一直工作到晚上八点。',
        correctJa: '八時まで働きます。',
        wrongJa: ['八時から働きます。'],
        clueZh: '工作结束的终点用「まで」。',
        explanationZh: '持续到八点为止用「まで」。',
        explanationJa: '終わりの時間は「まで」を使います。',
        wrongNotes: [{ choice: '八時から働きます。', zh: '表示八点才开始工作。', ja: '開始の時間です。' }],
        contrastGroupId: 'n505-bk-made',
        contrastDirection: 'target',
        seed: 87,
      }),
    ],
    [gNado]: [
      makeFullChoice({
        id: 'bg-n505-1-bk4',
        itemId: gNado,
        term: 'など',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '书包里有词典、笔记本，还有笔等很多东西。',
        correctJa: 'かばんの中に辞書やノートなどがあります。',
        wrongJa: ['かばんの中に辞書とノートだけがあります。'],
        clueZh: '部分列举用「など」。',
        explanationZh: '还有其他文具时用「や……など」。',
        explanationJa: 'ほかにも物があるときは「など」を使います。',
        wrongNotes: [{ choice: 'かばんの中に辞書とノートだけがあります。', zh: '说明只有这两样东西。', ja: 'この二つだけの意味です。' }],
        contrastGroupId: 'n505-bk-nado',
        contrastDirection: 'target',
        seed: 88,
      }),
    ],
  };

  return { guided, mixed, backupByItem, warmupReviews: [] };
}

function buildN007Part1(): BeginnerDrillPack {
  const gTai = 'gr-n0-25';
  const gDict = 'gr-n0-26';

  // Strictly only unlocked forms in N0-07: polite desu/masu, ~たいです, dictionary form. NO te/ta/nai!
  const guided: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n007-1-c1',
      itemId: gTai,
      term: 'ます（去ます）＋たいです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '朋友问你明天有什么愿望。你想说“我想去日本”（表达愿望，不是陈述确定安排）。',
      correctJa: 'わたしは にほんへ いきたいです。',
      wrongJa: ['わたしは にほんへ いきます。'],
      clueZh: '去掉「ます」接「たいです」表示“我想……”。',
      explanationZh: '愿望表达用「いきます → いき + たいです」。',
      explanationJa: '自分の希望は「たいです」で言います。',
      wrongNotes: [{ choice: 'わたしは にほんへ いきます。', zh: '陈述客观安排“我要去日本”，没有表达“想”的愿望。', ja: '予定を伝える文で、希望の形ではありません。' }],
      contrastGroupId: 'n007-tai-masu',
      contrastDirection: 'target',
      seed: 91,
    }),
    makeFullChoice({
      id: 'bg-n007-1-c2',
      itemId: gTai,
      term: 'ます（去ます）＋たいです',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '机票已经买好了，你向同事说明确定行程“我明天去日本”。',
      correctJa: 'わたしは にほんへ いきます。',
      wrongJa: ['わたしは にほんへ いきたいです。'],
      clueZh: '陈述确定要去，用「ます」。',
      explanationZh: '确定的行程用礼貌体「いきます」。',
      explanationJa: '決まっている予定は「いきます」と言います。',
      wrongNotes: [{ choice: 'わたしは にほんへ いきたいです。', zh: '只是“想去”，还没交代已经确定去。', ja: '希望を言う形です。' }],
      contrastGroupId: 'n007-tai-masu',
      contrastDirection: 'counterpart',
      seed: 92,
    }),
    makeFullChoice({
      id: 'bg-n007-1-c3',
      itemId: gDict,
      term: '辞書形（原形）と動詞の3つのグループ',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '查字典或说“喝水”这个动词零件时，哪一句用了正确的一类动词原形？',
      correctJa: 'みずを のむ。',
      wrongJa: ['みずを のめる。', 'みずを のみます。'],
      clueZh: '「のみます」去掉「ます」后 い段「み」变 う段「む」。',
      explanationZh: '一类动词「のみます」的原形是「のむ」。',
      explanationJa: '「のみます」の辞書形は「のむ」です。',
      wrongNotes: [
        { choice: 'みずを のめる。', zh: '「のむ」是一类动词，不能像二类那样直接加「る」。', ja: '一グループなので「のむ」になります。' },
        { choice: 'みずを のみます。', zh: '这是礼貌体ます形，不是辞书形（原形）。', ja: '丁寧な「ます形」です。' },
      ],
      contrastGroupId: 'n007-group',
      contrastDirection: 'target',
      seed: 93,
    }),
    makeFullChoice({
      id: 'bg-n007-1-c4',
      itemId: gDict,
      term: '辞書形（原形）と動詞の3つのグループ',
      round: 'guided',
      stage: 'full_choice',
      sceneZh: '「たべます」是二类动词。选出它正确的辞书形（原形）短句。',
      correctJa: 'パンを たべる。',
      wrongJa: ['パンを たぶ。', 'パンを たべます。'],
      clueZh: '二类动词去掉「ます」直接加「る」。',
      explanationZh: '「たべます」是二类动词，原形是「たべる」。',
      explanationJa: '二グループの辞書形は「ます」を取って「る」を付けます。',
      wrongNotes: [
        { choice: 'パンを たぶ。', zh: '错当成一类动词变化了。', ja: '二グループなので「たべる」です。' },
        { choice: 'パンを たべます。', zh: '这是礼貌体ます形，不是原形。', ja: 'これは「ます形」です。' },
      ],
      contrastGroupId: 'n007-group',
      contrastDirection: 'counterpart',
      seed: 94,
    }),
  ];

  const mixed: LectureDrill[] = [
    makeFullChoice({
      id: 'bg-n007-1-m1',
      itemId: gTai,
      term: 'ます（去ます）＋たいです',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '午休时你说“我想吃面包”。选出自然且接续正确的一句。',
      correctJa: 'パンを たべたいです。',
      wrongJa: ['パンを たべますたいです。', 'パンを たべるたいです。'],
      clueZh: '切掉「ます」再接「たいです」。',
      explanationZh: '「たべます」去掉「ます」后接「たいです」→「たべたいです」。',
      explanationJa: '「ます」の前の形に「たいです」を付けます。',
      wrongNotes: [
        { choice: 'パンを たべますたいです。', zh: '不能保留「ます」。', ja: '「ます」は残しません。' },
        { choice: 'パンを たべるたいです。', zh: '不能用原形直接接「たいです」。', ja: '辞書形には付きません。' },
      ],
      contrastGroupId: 'n007-mix',
      contrastDirection: 'target',
      seed: 95,
    }),
    makeFullChoice({
      id: 'bg-n007-1-m2',
      itemId: gDict,
      term: '辞書形（原形）と動詞の3つのグループ',
      round: 'mixed',
      stage: 'mixed_choice',
      sceneZh: '「かえります（回去）」虽然有「り」，但它是一类特例动词。选出它的原形短句。',
      correctJa: 'いえへ かえる。',
      wrongJa: ['いえへ かえります。', 'いえへ かえりる。'],
      clueZh: '「かえります」是一类动词，「り」变「る」。',
      explanationZh: '「帰る」是一类动词，原形是「かえる」。',
      explanationJa: '「かえる」は一グループの動詞です。',
      wrongNotes: [
        { choice: 'いえへ かえります。', zh: '这是礼貌体ます形。', ja: '「ます形」です。' },
        { choice: 'いえへ かえりる。', zh: '日语里没有「かえりる」这个形。', ja: '正しい形ではありません。' },
      ],
      contrastGroupId: 'n007-mix-dict',
      contrastDirection: 'target',
      seed: 96,
    }),
    makeFillDrill({
      id: 'bg-n007-1-f1',
      itemId: gTai,
      term: 'ます（去ます）＋たいです',
      round: 'mixed',
      promptJa: 'にほんへ（　）です。',
      promptZh: '把「いきます」改成“想去”的形式填入括号。',
      accept: ['いきたい', '行きたい'],
      explanation: 'いきます → いき + たい → いきたいです。',
      shortBlank: { promptJa: 'にほんへ いき（　）です。', accept: ['たい'], hintZh: '接在「いき」后面的愿望词尾。' },
    }),
    makeFillDrill({
      id: 'bg-n007-1-f2',
      itemId: gDict,
      term: '辞書形（原形）と動詞の3つのグループ',
      round: 'mixed',
      promptJa: '「みます」の辞書形は（　）です。',
      promptZh: '把二类动词「みます」换成原形。',
      accept: ['みる', '見る'],
      explanation: '二类动词去掉「ます」直接加「る」→「みる」。',
    }),
  ];

  const backupByItem: Record<string, LectureDrill[]> = {
    [gTai]: [
      makeFullChoice({
        id: 'bg-n007-1-bk1',
        itemId: gTai,
        term: 'ます（去ます）＋たいです',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '口渴时你想说“我想喝水”。',
        correctJa: 'みずを のみたいです。',
        wrongJa: ['みずを のみます。'],
        clueZh: '表达喝水的愿望。',
        explanationZh: 'のみます → のみたいです。',
        explanationJa: '希望は「のみたいです」です。',
        wrongNotes: [{ choice: 'みずを のみます。', zh: '只是说要喝水。', ja: '予定の言い方です。' }],
        contrastGroupId: 'n007-bk-tai',
        contrastDirection: 'target',
        seed: 97,
      }),
    ],
    [gDict]: [
      makeFullChoice({
        id: 'bg-n007-1-bk2',
        itemId: gDict,
        term: '辞書形（原形）と動詞の3つのグループ',
        round: 'retry',
        stage: 'mixed_choice',
        sceneZh: '「します」是三类动词。选出它正确的原形短句。',
        correctJa: 'べんきょうを する。',
        wrongJa: ['べんきょうを しる。'],
        clueZh: '「します」的原形是「する」。',
        explanationZh: '三类动词「します」的原形是「する」。',
        explanationJa: '三グループの「します」は「する」です。',
        wrongNotes: [{ choice: 'べんきょうを しる。', zh: '「しる」是“知道”，不是「します」的原形。', ja: '別の動詞の意味になってしまいます。' }],
        contrastGroupId: 'n007-bk-dict',
        contrastDirection: 'target',
        seed: 98,
      }),
    ],
  };

  return { guided, mixed, backupByItem, warmupReviews: [] };
}

function buildGenericBeginnerPack(
  unit: WorkspaceUnitFile,
  part: number,
  points: LectureGrammarBoard[],
): BeginnerDrillPack {
  const guided: LectureDrill[] = [];
  const mixed: LectureDrill[] = [];
  const backupByItem: Record<string, LectureDrill[]> = {};

  points.forEach((g, gIdx) => {
    const partner = points[(gIdx + 1) % points.length];
    const ex0 = g.examples[0];
    const ex1 = g.examples[1] ?? g.examples[0];
    const pEx = partner && partner.id !== g.id ? partner.examples[0] : undefined;
    const altSentence =
      g.comparisons?.[0]?.right.ja ??
      (pEx && pEx.ja !== ex0?.ja ? pEx.ja : undefined) ??
      (ex1 && ex1.ja !== ex0?.ja ? ex1.ja : undefined);

    if (ex0 && altSentence && altSentence !== ex0.ja) {
      const targetZh = (g.comparisons?.[0]?.left.zh || ex0.zh || g.meaningZh).slice(0, 120);
      const counterpartZh = (g.comparisons?.[0]?.right.zh || pEx?.zh || ex1?.zh || '另一种情境').slice(0, 120);
      const pairId = `${unit.unit_id}-${part}-${g.id}`;

      guided.push(
        makeFullChoice({
          id: `bg-c1-${pairId}`,
          itemId: g.id,
          term: g.title,
          round: 'guided',
          stage: 'full_choice',
          sceneZh: `情境判断：你想表达「${targetZh}」。选出完整正确的一句并朗读。`,
          correctJa: ex0.ja,
          wrongJa: [altSentence],
          clueZh: `对应「${g.title}」的适用语境。`,
          explanationZh: g.comparisons?.[0]?.differenceZh || `${g.structure}。${g.usageNoteZh || g.explanationZh}`,
          explanationJa: g.comparisons?.[0]?.differenceJa || 'この場面に合う文を選びます。',
          wrongNotes: [
            {
              choice: altSentence,
              zh: `这一句表达的是「${counterpartZh}」，换到那个场景才合适。`,
              ja: '別の場面で使う文なので、ここでは合いません。',
            },
          ],
          contrastGroupId: pairId,
          contrastDirection: 'target',
          seed: gIdx * 17 + part * 7 + 1,
        }),
        makeFullChoice({
          id: `bg-c2-${pairId}`,
          itemId: g.id,
          term: g.title,
          round: 'guided',
          stage: 'full_choice',
          sceneZh: `反向切换：这次要表达「${counterpartZh}」。选出完整正确的一句并朗读。`,
          correctJa: altSentence,
          wrongJa: [ex0.ja],
          clueZh: `对比两种完整句的适用场景差异。`,
          explanationZh: g.comparisons?.[0]?.differenceZh || `这里对应「${counterpartZh}」。`,
          explanationJa: g.comparisons?.[0]?.differenceJa || '今度はもう一つの場面です。',
          wrongNotes: [
            {
              choice: ex0.ja,
              zh: `这一句表达的是「${targetZh}」，与本题要求不同。`,
              ja: '前の場面で使う文です。',
            },
          ],
          contrastGroupId: pairId,
          contrastDirection: 'counterpart',
          seed: gIdx * 17 + part * 7 + 2,
        }),
      );

      backupByItem[g.id] = [
        makeFullChoice({
          id: `bg-bk-${pairId}`,
          itemId: g.id,
          term: g.title,
          round: 'retry',
          stage: 'mixed_choice',
          sceneZh: `隔题换句复测：符合「${targetZh}」的是哪一句？请朗读正确句。`,
          correctJa: ex0.ja,
          wrongJa: [altSentence],
          clueZh: `对照场景再判断一次。`,
          explanationZh: `${g.structure}。${g.pitfallZh || g.usageNoteZh}`,
          explanationJa: 'もう一度、場面と形を確認しましょう。',
          wrongNotes: [
            {
              choice: altSentence,
              zh: `这句对应「${counterpartZh}」。`,
              ja: '別の場面の文です。',
            },
          ],
          contrastGroupId: `${pairId}-bk`,
          contrastDirection: 'target',
          seed: gIdx * 17 + part * 7 + 9,
        }),
      ];
    }

    if (ex1 && altSentence && ex1.ja !== altSentence) {
      mixed.push(
        makeFullChoice({
          id: `bg-mx-${unit.unit_id}-${part}-${g.id}`,
          itemId: g.id,
          term: g.title,
          round: 'mixed',
          stage: 'mixed_choice',
          sceneZh: `混合辨析：要表达「${(ex1.zh || g.meaningZh).slice(0, 120)}」，该选哪一句？`,
          correctJa: ex1.ja,
          wrongJa: [altSentence],
          clueZh: `区分「${g.title}」与易混表达。`,
          explanationZh: `${g.structure}。${g.pitfallZh || g.usageNoteZh || g.explanationZh}`,
          explanationJa: '場面に合う文全体を選んで声に出しましょう。',
          wrongNotes: [
            {
              choice: altSentence,
              zh: '这一句适用于另一种语境或条件。',
              ja: '別の条件で使う表現です。',
            },
          ],
          contrastGroupId: `${unit.unit_id}-${part}-${g.id}-mx`,
          contrastDirection: 'target',
          seed: gIdx * 23 + part * 5 + 3,
        }),
      );
    }
  });

  return { guided, mixed, backupByItem, warmupReviews: [] };
}

export function buildBeginnerGrammarPack(
  unit: WorkspaceUnitFile,
  part: number,
  points: LectureGrammarBoard[],
): BeginnerDrillPack {
  if (unit.unit_id === 'N4-01' && part === 1) return buildN401Part1();
  if (unit.unit_id === 'N4-01' && part === 2) return buildN401Part2();
  if (unit.unit_id === 'N5-05' && part === 1) return buildN505Part1();
  if (unit.unit_id === 'N0-07' && part === 1) return buildN007Part1();
  return buildGenericBeginnerPack(unit, part, points);
}

/**
 * Tutor-mode N0-N4 ordered practice bank: full-sentence bidirectional choices first,
 * followed by mixed discrimination, progressive fill, and repair/production.
 */
export function buildTutorBeginnerExercises(
  unitId: string,
  part: number,
): { exercises: Exercise[]; backups: Exercise[] } | null {
  const pack =
    unitId === 'N4-01' && part === 1
      ? buildN401Part1()
      : unitId === 'N4-01' && part === 2
        ? buildN401Part2()
        : unitId === 'N5-05' && part === 1
          ? buildN505Part1()
          : unitId === 'N0-07' && part === 1
            ? buildN007Part1()
            : null;
  if (!pack) return null;

  const toEx = (d: LectureDrill): Exercise => ({
    prompt: {
      ja:
        d.prompt.ja.trim() ||
        (d.fullSentenceChoice ? '場面に合う文を選んでください。' : '答えてください。'),
      zh: d.prompt.zh,
    },
    choices: d.choices,
    choiceNotes: d.choiceNotes,
    accept: d.accept,
    explanation: d.explanation,
    itemId: d.itemId,
    japaneseChoices: d.japaneseChoices,
    drillStage: d.drillStage,
    fullSentenceChoice: d.fullSentenceChoice,
    contrastGroupId: d.contrastGroupId,
    contrastDirection: d.contrastDirection,
    decisiveClueZh: d.decisiveClueZh,
    shortBlank: d.shortBlank,
    requiresReadAloud: d.requiresReadAloud,
    crossLessonRetest: d.crossLessonRetest,
  });

  return {
    exercises: [
      ...pack.warmupReviews.map(toEx),
      ...pack.guided.map(toEx),
      ...pack.mixed.filter((d) => !d.open).map(toEx),
    ],
    backups: Object.values(pack.backupByItem).flat().map(toEx),
  };
}
