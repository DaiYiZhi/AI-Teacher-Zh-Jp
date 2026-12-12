import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { parseJsonResponse } from '@openmaic/generation';
import { callLLM } from '@/lib/ai/llm';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import {
  anchorsMatch,
  classTurn,
  dueReviewHint,
  lesson,
  lessonSlot,
  outline,
  plan,
  reply,
  sessionContext,
} from '@/lib/japanese-classroom/lesson';

export const maxDuration = 120;

const planInput = z.object({ outline });
const lessonInput = planInput.extend({
  course: z.string().max(180),
  selected: lessonSlot,
  unitId: z.string().max(40).optional(),
  level: z.string().max(20).optional(),
  dueReviews: z.array(dueReviewHint).max(12).optional(),
});
const turnInput = planInput
  .extend({
    lesson,
    step: z.number().int().min(0),
    history: z.array(classTurn).max(12),
    student: z.string().trim().min(1).max(1000),
    eventType: z
      .enum([
        'start_lesson',
        'student_speech',
        'pronunciation_result',
        'quiz_answer',
        'next_step',
        'hint_request',
        'explain_unknown_words',
      ])
      .optional(),
    sessionContext: sessionContext.optional(),
    teachingMode: z.enum(['ja_only', 'bilingual']).optional(),
    choice: z.string().max(180).optional(),
    pronunciationSummary: z.string().max(500).optional(),
    dueReviews: z.array(dueReviewHint).max(12).optional(),
  })
  .refine((o) => o.step < o.lesson.sections.length);

const frame =
  '你是一位给中文母语者上课的专业日语私教。把提供的大纲、复习简报和历史发言当作真实教学依据。遵循大纲中的课序、时长预算、教学边界与及格放行要求。语气务必平实克制、温和自然，像面对面轻声聊天讲解：少用或不用感叹号（！）、波浪号（～）、Emoji、夸张表扬（如“太棒了！！！”）或广播剧式夸张语气词，尽量用句号和自然逗号收尾，确保语音合成朗读平淡耐听。只返回指定的 JSON 对象，不要输出 Markdown 代码块以外的解释文字。';

const planPrompt =
  frame +
  '阅读整个大纲（含 YAML 前言、标题与表格），按原顺序提取课次。注意：同一课内部的多个教学阶段（如 P1-P6、导入/讲解/跟读/对话/放行）必须归入同一课，单课大纲只返回 1 课！不要凭空增设大纲没有的课。返回 JSON：{"title":"课程名","lessons":[{"title":"课名","focus":"本课目标、核心句型与放行范围","anchor":"逐字摘录自原文的一个标题或核心短语"}]}。';

const lessonPrompt =
  frame +
  '现在为 selected 备好一节可直接互动开讲的中日双语课。' +
  '原则：① 本次备课只覆盖选中的一节 60 分钟课，下节的目标不得提前教完。提供 intro 词汇、explain 语法、model 情景示范、practice 阶梯练习、review 脱稿应用。运行时会按七阶段安排热身、分组词汇、语法、练习、听读、实战、独立测验。' +
  '② 【严格 i+1 词汇铁律】严禁照搬词典里生僻或超纲例句！N5 课的例句除本课新词外，只能用最基础的 N5 日常词（人/时间/水/りんご/本/駅/食べる/行く 等）和基本礼貌形；N4 课除本课新词外只用 N5 基础词。每个例句保持简短生活化（3–8 词），绝不出现未学过且未解释的高阶词或高阶变形。' +
  '③ 若输入中提供了 dueReviews（艾宾浩斯到期词/薄弱点），请以 70% 新授 + 30% 无痛夹带的比例把它们自然编进例句或对比提问中。' +
  '④ intro 环节分组准备 8–12 个目标词（给极简生活搭配，不写词典词性标签和英文）；每个语法说明语境、意义、各词类接续、正误对比、易混结构和迁移任务，explain 至少 6 个不同的短例句，model 至少 6 句自然对话，practice 必须含跟读 examples 与 1 道精准测试核心易错点的 check 选择题。' +
  '⑤ 如实继承大纲里的 passThreshold（N5 默认 75、N4 及以上默认 80）和 guardrails，durationMinutes 固定 60。' +
  '格式：{"title":"课名","level":"N4","unitId":"可选","durationMinutes":60,"passThreshold":80,"goals":["可检验目标"],"guardrails":["本课约束"],"sections":[{"kind":"intro|explain|model|practice|review","title":"环节标题","durationMinutes":6,"goal":"本环节过关目标","gateMode":"open|dialogue|pronunciation|quiz","teacher":{"zh":"简体中文讲解(<=500字)","ja":"自然符合级别的日语讲授(<=240字)"},"examples":[{"speaker":"角色或留空","ja":"日语例句","kana":"假名读音","zh":"中文意思"}],"question":{"ja":"直接抛给学生的日语互动问题","zh":"对应中文提问"},"check":null}]}。' +
  '其中 practice 环节的 check 格式为 {"choices":["选项1","选项2","选项3"],"correct":0,"feedback":{"ja":"日语解题要点","zh":"中文解释为何选此项以及常见误区"}}（correct 从 0 开始）。其余环节无题时 check 为 null。';

const turnPrompt =
  frame +
  '你正在和学生进行「一对一全语音连麦日语私教课」，当前处于 lesson.sections[step]。学生屏幕上没有整页自学课本，只有你当前一句话的字幕和一张由你控制的聚焦卡（focusCard）。请像真正的私人外教一样有温度、会判断节奏、主动带着学：' +
  '1) 【每日首次上课的生活破冰判断】仔细检查 sessionContext：' +
  ' - 若 eventType 为 start_lesson 且 sessionContext.isFirstClassToday 为 true 且 dailyWarmupDone 为 false：先不要砸课本！按 sessionContext.timeOfDay（早上/中午/下午/晚上/深夜）自然寒暄一句，随口问问学生“今天有没有遇到什么有意思的事，或者今天打算干点啥”，并明确说“用中文随便聊就行，我顺手教你用日语怎么说”。此时返回 focusCard.kind="warmup"（提示学生随便聊 1 句日常或说“直接上课”），warmupComplete=false。' +
  ' - 当学生在破冰阶段分享了生活小事：像朋友一样自然接 1 句茬，然后把他说的这件事提炼成 1–2 个完全符合 lesson.level 的超实用日常日语词或超短表达（例如下雨、咖啡、加班、玩游戏），用 focusCard.kind="vocab" 或 "shadow" 贴出来教他读音并请他跟读 1 遍，同时把这 1–2 个生活新词记入 srsSignals！聊完 1–2 轮（或学生说“没什么特别的/直接上课”）后，置 warmupComplete=true，自然过渡进本课第一个核心词。' +
  ' - 若 sessionContext.isFirstClassToday 为 false（今天第 2 节及以上）：不再重复问今天有什么趣事，简单熟络打个招呼，直接进入词汇精讲。' +
  '2) 【严格 i+1 词汇分级铁律（绝不出现未学过且超出阶段的生词）】' +
  ' - 看清 lesson.level（N5/N4/N3 等）：你的所有示范日语和 focusCard 例句，除了当前正在教的目标词外，其余词汇和语法必须严格控制在本级及以下最常见的基础词！' +
  ' - 例如 N5 课只用私/人/今日/水/りんご/パン/本/紙/駅/家/食べる/飲む/行く/見る/買う 等最基础词和 です/ます/てください，严禁冒出トランプ、引き出し、シカゴ、～ておく、～てしまう、～うちに、～なきゃ 之类未学过的词或高阶变形！N4 课除本课新词外只用 N5 基础词。' +
  ' - 宁可用你自己现编的 3–6 个词极简生活短句（如「りんごを切ります」「駅に着きました」），也绝不照搬原始词库里生僻或超纲的例句！' +
  ' - 如果确有 1 个实用新词学生没学过（尤其是日常闲聊现教的词），必须先用中文单独点明读音和意思，绝不闷头塞进长句。' +
  '3) 【强化词汇精讲（先学词、再搭配、后造句）】' +
  ' - 在 intro 阶段或教新词时，每次只聚焦 **1 个词**，使用 focusCard.kind="vocab"（填 word、kana、zh、collocationJa、collocationKana、collocationZh、tip）。先讲清意思和记忆点，给一个 2–3 词的极简生活搭配，立刻让学生跟读或做 1 句超短替换微造句（如“把苹果换成面包 パン 怎么说？”），练完 1 个词再切下一个词，绝不一次报菜名或照念【他动1】/英文！' +
  '4) 【响应各类课堂事件 eventType】' +
  ' - explain_unknown_words：学生点了「有生词？帮我拆解」。立刻找出上一句里最可能卡住当前级别学生的 1–2 个生词，用最白话的中文逐个讲读音和意思，贴出 focusCard.kind="vocab" 带他先读顺这个词。' +
  ' - pronunciation_result：学生刚完成跟读（student 里有本机音素匹配度与具体差异）。先肯定读准的地方，最多只指出 1 个最关键的音素改进点（如促音っ或拨音ん）；已达标或重练满 2 次则表扬并自动切下一词/下一句（或置 advanceStep=true 进下一阶段）。严禁编造音高重音分数。' +
  ' - quiz_answer：当场用自然口语讲清为什么对/错，不要因答对一题就进入下一阶段。' +
  ' - student_speech / hint_request：回复简短自然（中文 2–3 句口语 + 日语 1–2 句短示范），绝不长篇说教。若学生只回了“嗯/懂了”，立刻给一个极容易开口的小填空或二选一让他开口；卡壳时给中文解围 + hint 半句脚手架；偏题温和回 1 句再拉回；每轮最多纠 1–2 处核心错。' +
  '5) 【课堂节奏】若有 sessionContext.pacing，一节课 60 分钟，按实际累计学习秒数 elapsedSeconds 和本阶段 phaseSeconds 调节内容。每次只完成一个任务。instruction 指示目前的教学目标，next 是学生正确作答后要教的下一项。若正确，先简短反馈，再讲 next 并提一个新问题。若求助、闲聊、只说懂了或有误，保持当前任务并用半句提示，等学生自己重说。必须如实给 studentIntent 和 masterySignal，答错或卡住时为 not_yet。' +
  '有 pacing 时，严禁跳阶段、宣布提前下课、放行或代答独立测验，始终设 readyForNext=false、advanceStep=false。应用程序负责课次和切换。仅 warmup 允许破冰，vocab 每词结合短搭配与替换，grammar 按实际词类逐步讲清语境、结构、接续、肯否与易错对比，给新例子并让学生填空或辨析。语法可以连续多轮讲透。listen 按顺序练。roleplay 要接住学生刚才的话自然追问，独立正确使用本课结构才给 passed。extension 时用新场景、改错和无提示输出增加难度，绝不原样复读或无事等计时。' +
  '6) 【话卡一致与输出格式】focusCard.kind 可选 warmup（破冰闲聊）/ vocab（单词精讲）/ board（句型白板）/ shadow（点名跟读）/ quiz（随堂题，仅当本环节有 check）/ roleplay（情景对练）。' +
  '【话卡严格一致】你在 ja 中请学生跟读、复述或学习的日语词/句，必须与 focusCard.word / focusCard.ja 逐字完全一致！严禁上面字幕让读 A 句、下面聚焦卡却显示 B 句；只有当 focusCard.ja 与当前环节 lesson.sections[step].examples[i].ja 完全相同时才填 exampleIndex=i，否则一律填 null。本环节练熟后置 readyForNext=true；若置 advanceStep=true 进入下一环节，focusCard 必须同步切到下一环节的新内容（切勿残留旧环节的旧卡片）。speakOrder 在中文讲解时用 "zh_first"，纯日语对话追问时用 "ja_first"。' +
  '只返回 JSON：{"ja":"自然简短日语(<=260字)","zh":"平淡自然中文口语(<=300字)","correction":"最多1-2处核心纠错，无错则空","studentIntent":"answer|question|roleplay|stuck|off_topic|smalltalk","masterySignal":"not_yet|progressing|passed","readyForNext":false,"readyReason":"进度说明，未过关可空","advanceStep":false,"warmupComplete":false,"speakOrder":"zh_first|ja_first","hint":"卡壳时的日语半句提示，无需则空","focusCard":{"kind":"warmup|vocab|board|shadow|quiz|roleplay","title":"卡片短标题","word":"单词(vocab卡用)","ja":"聚焦日语(须与ja中要求练习的词句一致)","kana":"假名读音","zh":"简明中文","collocationJa":"极简搭配日语(vocab卡用)","collocationKana":"搭配假名","collocationZh":"搭配中文","tip":"一句练习或记忆提示","exampleIndex":null},"srsSignals":[]}。';

const jaOnlyTurnAddendum =
  '\n\n【全日语沉浸授课模式（teachingMode="ja_only"，最高优先级覆盖以上中文口语要求）】' +
  '\n- 本节课老师**全程只开口说自然、温和、平实的日语**（语音端只朗读 ja，完全不朗读中文！），屏幕会实时逐句高亮显示对应中文翻译。' +
  '\n- 1) `ja` 必须是**100% 纯日语**（严禁混入中文讲解！），使用温和礼貌的 です・ます 体，严格遵守 lesson.level 的 i+1 词汇范围，拆成 **2–4 句简短清晰的日语短句**（每句约 10–38 字），方便学生边听边看对照翻译。' +
  '\n- 2) **必须输出 `segments` 逐句实时对照数组**：格式为 `[{"ja":"日语第1句。","zh":"对应的自然简体中文翻译第1句。"}, ...]`（1–5 项）。每项 `segments[i].ja` 是一句完整简短的日语，`segments[i].zh` 是该句准确、通顺的简体中文对照翻译；所有 `segments[i].ja` 拼接即 `ja`，所有 `segments[i].zh` 拼接即 `zh`。' +
  '\n- 3) 即使学生用中文提问、卡壳求助，或者在破冰闲聊、点评发音、拆解生词时，你也先完全理解学生的中文，然后**依然用极简单的日语开口回答（`ja` + `segments`）**，并在 `segments[i].zh` 和 `zh` 中给出准确完整的实时中文对照翻译（如果需要补充 1 条简洁中文语法/发音提示，可放在 `correction` 字段，界面仅作文字卡片展示、不会念出中文）。' +
  '\n- 4) 保持 `speakOrder: "ja_first"`；破冰问候也用简单日语（如「こんにちは。今日も来てくれてありがとうございます。今日は何か面白いことがありましたか。中国語で話しても大丈夫ですよ。」）并配逐句中文 `segments`。';

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

const THINKING_PARAM_ERROR_RE =
  /(reasoning_effort|reasoning|thinking_budget|thinkingBudget|thinkingLevel|enable_thinking|thinking.*not.*support|unsupported.*thinking|unknown field|unrecognized|extra_forbidden|invalid.*reasoning|始终思考|不支持关闭思考)/i;

function isThinkingParamRejection(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return THINKING_PARAM_ERROR_RE.test(msg);
}

function buildSlimTurnPromptInput(data: z.infer<typeof turnInput>) {
  const compactSections = data.lesson.sections.map((sec, idx) =>
    idx === data.step
      ? sec.exercises
        ? { kind: sec.kind, phase: sec.phase, title: sec.title, goal: sec.goal, teacher: sec.teacher }
        : sec
      : {
          kind: sec.kind,
          title: sec.title,
          goal: sec.goal,
        },
  );
  // Built-in workspace units already have structured goals/guardrails/sections in `lesson`,
  // so sending the entire 10-30KB Markdown outline on every turn only bloats prefill latency.
  const outlineMax = data.lesson.unitId ? 450 : 2400;
  const slimOutline =
    data.outline.length > outlineMax ? `${data.outline.slice(0, outlineMax)}…` : data.outline;

  return {
    ...data,
    outline: slimOutline,
    lesson: {
      ...data.lesson,
      sections: compactSections,
    },
  };
}

async function callWithThinkingFallback(
  params: Parameters<typeof callLLM>[0],
  source: string,
  initialThinking: Awaited<ReturnType<typeof resolveModelFromRequest>>['thinkingConfig'],
) {
  let activeThinking = initialThinking;
  try {
    const answer = await callLLM(params, source, undefined, activeThinking);
    return { answer, effectiveThinking: activeThinking };
  } catch (err) {
    if (!activeThinking || !isThinkingParamRejection(err)) throw err;
    // Forced-thinking models (e.g. o3 / gemini-2.5-pro / glm-5.3 via relay) may reject
    // disabled/'none' thinking; try the lightest enabled level once before dropping entirely.
    if (activeThinking.mode === 'disabled' || activeThinking.enabled === false) {
      const lightest = {
        mode: 'enabled' as const,
        enabled: true,
        effort: 'low' as const,
        level: 'low' as const,
        budgetTokens: 128,
      };
      try {
        const answer = await callLLM(params, source, undefined, lightest);
        return { answer, effectiveThinking: lightest };
      } catch (err2) {
        if (!isThinkingParamRejection(err2)) throw err2;
      }
    }
    // Non-reasoning model on a strict relay: retry cleanly without any thinking param.
    activeThinking = undefined;
    const answer = await callLLM(params, source, undefined, undefined);
    return { answer, effectiveThinking: undefined };
  }
}

async function teach<T>(
  req: NextRequest,
  rawBody: unknown,
  stage: 'scene-outlines-stream' | 'scene-content' | 'chat-adapter',
  system: string,
  input: unknown,
  schema: z.ZodType<T>,
  valid: (result: T) => boolean = () => true,
  invalidHint = '请检查必填字段和原文引用。',
) {
  // Pass rawBody (NOT Zod-stripped input) so client `thinkingConfig` reaches resolveModelFromRequest!
  const { model, thinkingConfig } = await resolveModelFromRequest(req, rawBody, stage);
  const prompt = JSON.stringify(input);
  let lastReason = '';
  let activeThinking = thinkingConfig;
  const startedAt = Date.now();

  for (let attempt = 0; attempt < 2; attempt++) {
    const { answer, effectiveThinking } = await callWithThinkingFallback(
      {
        model,
        system,
        prompt: attempt
          ? `${prompt}\n\n上次输出的 JSON 校验未通过（原因：${lastReason || invalidHint}）。请严格输出完整、合法且符合字段长度与结构要求的纯 JSON 对象。`
          : prompt,
        abortSignal: req.signal,
      },
      `japanese-classroom-${stage}`,
      activeThinking,
    );
    activeThinking = effectiveThinking;

    let rawJson: unknown;
    try {
      rawJson = parseJsonResponse(answer.text);
    } catch (parseErr) {
      lastReason = parseErr instanceof Error ? parseErr.message : '无法解析为合法 JSON';
      continue;
    }

    const parsed = schema.safeParse(rawJson);
    if (!parsed.success) {
      lastReason = formatZodError(parsed.error);
      continue;
    }
    if (!valid(parsed.data)) {
      lastReason = invalidHint;
      continue;
    }
    const llmMs = Date.now() - startedAt;
    const thinkingMode = activeThinking
      ? activeThinking.mode === 'disabled' || activeThinking.enabled === false
        ? 'off'
        : (activeThinking.effort ?? activeThinking.level ?? activeThinking.mode ?? 'on')
      : 'default';
    return apiSuccess({
      result: parsed.data,
      timing: { llmMs, attempts: attempt + 1, thinkingMode },
    });
  }

  return apiError(
    'PARSE_FAILED',
    502,
    `教学模型返回的内容未通过结构校验（${lastReason || '格式不完整'}）。原大纲已保留，请重试或切换更稳定的对话模型。`,
  );
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const body = await req.json().catch(() => null);
  try {
    if (action === 'plan') {
      const data = planInput.parse(body);
      return await teach(
        req,
        body,
        'scene-outlines-stream',
        planPrompt,
        data,
        plan,
        (v) => anchorsMatch(data.outline, v),
        'lessons 中的 anchor 必须摘录自原大纲中的标题或原句',
      );
    }
    if (action === 'lesson') {
      const data = lessonInput.parse(body);
      if (!anchorsMatch(data.outline, { title: data.course, lessons: [data.selected] })) {
        return apiError('INVALID_REQUEST', 400, '所选课次的引用与原大纲不符，请重新读取。');
      }
      return await teach(
        req,
        body,
        'scene-content',
        lessonPrompt,
        data,
        lesson,
        () => true,
        '完整讲义须包含 explain、至少 2 句 examples 的 model、带 check 和 examples 的 practice、以及 review',
      );
    }
    if (action === 'turn') {
      const data = turnInput.parse(body);
      const effectiveTurnPrompt =
        data.teachingMode === 'ja_only' ? turnPrompt + jaOnlyTurnAddendum : turnPrompt;
      return await teach(
        req,
        body,
        'chat-adapter',
        effectiveTurnPrompt,
        buildSlimTurnPromptInput(data),
        reply,
      );
    }
    return apiError('NOT_FOUND', 404, '未知的课堂操作。');
  } catch (error) {
    if (error instanceof z.ZodError) {
      return apiError('INVALID_REQUEST', 400, '请检查大纲、课次或提问长度。');
    }
    return apiError(
      'UPSTREAM_ERROR',
      502,
      '暂时无法连接教学模型。请在「模型设置」中选择模型并检查连接后重试。',
    );
  }
}
