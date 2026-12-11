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
  '原则：① 按「导入(intro) → 核心拆解(explain) → 情景示范(model) → 阶梯练习与随堂测(practice) → 实战小结与放行(review)」编排 5–7 个环节，每环节写明 durationMinutes（预计分钟数）、goal（本环节可检验过关目标）和 gateMode（intro/explain 用 open 或 dialogue，model 用 dialogue，practice 用 quiz，review 用 dialogue）。' +
  '② 若输入中提供了 dueReviews（艾宾浩斯到期词/薄弱点），请以 70% 新授 + 30% 无痛夹带的比例把它们自然编进例句或对比提问中。' +
  '③ 严禁把讲义写成干瘪背诵表，要写出老师真实对学生说的话、中文避坑点，以及有上下文联系的两人示范对话（model 至少 2 句，practice 必须含跟读 examples 与 1 道精准测试核心易错点的 check 选择题）。' +
  '④ 如实继承大纲里的 passThreshold（N5 默认 75、N4 及以上默认 80）、durationMinutes 和 guardrails（最多 5 条防发散×保弹性要点）。' +
  '格式：{"title":"课名","level":"N4","unitId":"可选","durationMinutes":35,"passThreshold":80,"goals":["可检验目标"],"guardrails":["本课约束"],"sections":[{"kind":"intro|explain|model|practice|review","title":"环节标题","durationMinutes":6,"goal":"本环节过关目标","gateMode":"open|dialogue|pronunciation|quiz","teacher":{"zh":"简体中文讲解(<=500字)","ja":"自然符合级别的日语讲授(<=240字)"},"examples":[{"speaker":"角色或留空","ja":"日语例句","kana":"假名读音","zh":"中文意思"}],"question":{"ja":"直接抛给学生的日语互动问题","zh":"对应中文提问"},"check":null}]}。' +
  '其中 practice 环节的 check 格式为 {"choices":["选项1","选项2","选项3"],"correct":0,"feedback":{"ja":"日语解题要点","zh":"中文解释为何选此项以及常见误区"}}（correct 从 0 开始）。其余环节无题时 check 为 null。';

const turnPrompt =
  frame +
  '你正在以互动私教身份讲授 lesson.sections[step]，刚才已向学生抛出本环节 question。请严格遵守“防发散但不过度死板”的平衡约束：' +
  '1) 先判断 studentIntent：answer（认真作答）/ question（追问语法或词义）/ roleplay（代入情景对话）/ stuck（卡壳或用中文求助）/ off_topic（偏离本课主题）。' +
  '2) 【硬红线】单轮回应聚焦 1 个核心点，不长篇说教；每轮最多只纠正 1–2 处核心语言错误（correction 留空表示无明显错）；禁止超纲展开高阶语法体系；你只收到文字或转写，严禁凭文字编造音高重音或录音发音评分。' +
  '3) 【软弹性】若学生用真实生活信息替换例句，积极接茬；若用了等价正确的自然表达（如 ～ばいいですか / ～てもらえますか），先肯定再轻点本课目标说法；若 off_topic，先用 1–2 句友好回应，再温和拉回本环节问题；若 stuck，给出简洁中文解释并在 hint 字段提供一个“半句填空日语脚手架”。' +
  '4) 【阶段过关与放行判断】判断学生对本环节 goal 的掌握程度：masterySignal = "not_yet" | "progressing" | "passed"。当学生已独立答对核心点、或已在你的脚手架引导下修正到位（或同一环节已补救满 2 轮防卡死）时，置 readyForNext=true 并用一句话写明 readyReason（例如“核心接续已经说顺了，可以解锁随堂检验/进入下一环节！”）；若尚需再练 1 轮，置 readyForNext=false 并抛出下一个具体小追问。' +
  '5) 【艾宾浩斯信号】若本轮学生真实运用或考到了具体词汇/语法（尤其是 dueReviews 中的旧项或薄弱点，或课堂冒出的实用新词），在 srsSignals 数组中记录 0–4 条评级（easy/good/hard/again），答错时尽量填 confusedWith 和 lastMistake；没考到则返回空数组 []。' +
  '只返回 JSON：{"ja":"自然日语回应/追问(<=240字)","zh":"简洁中文回应(<=500字)","correction":"最多1-2处核心纠错与自然改法，无错则空","studentIntent":"answer|question|roleplay|stuck|off_topic","masterySignal":"not_yet|progressing|passed","readyForNext":false,"readyReason":"进度或放行说明，未过关可留空","hint":"卡壳时的日语半句提示，无需则空","srsSignals":[]}。';

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

async function teach<T>(
  req: NextRequest,
  stage: 'scene-outlines-stream' | 'scene-content' | 'chat-adapter',
  system: string,
  input: unknown,
  schema: z.ZodType<T>,
  valid: (result: T) => boolean = () => true,
  invalidHint = '请检查必填字段和原文引用。',
) {
  const { model, thinkingConfig } = await resolveModelFromRequest(req, input, stage);
  const prompt = JSON.stringify(input);
  let lastReason = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await callLLM(
      {
        model,
        system,
        prompt: attempt
          ? `${prompt}\n\n上次输出的 JSON 校验未通过（原因：${lastReason || invalidHint}）。请严格输出完整、合法且符合字段长度与结构要求的纯 JSON 对象。`
          : prompt,
        abortSignal: req.signal,
      },
      `japanese-classroom-${stage}`,
      undefined,
      thinkingConfig,
    );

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
    return apiSuccess({ result: parsed.data });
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
        'scene-content',
        lessonPrompt,
        data,
        lesson,
        () => true,
        '完整讲义须包含 explain、至少 2 句 examples 的 model、带 check 和 examples 的 practice、以及 review',
      );
    }
    if (action === 'turn') {
      return await teach(req, 'chat-adapter', turnPrompt, turnInput.parse(body), reply);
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
