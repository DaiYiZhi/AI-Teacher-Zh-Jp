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
    eventType: z
      .enum([
        'start_lesson',
        'student_speech',
        'pronunciation_result',
        'quiz_answer',
        'next_step',
        'hint_request',
      ])
      .optional(),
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
  '你正在和学生进行「一对一全语音连麦日语私教课」，当前处于 lesson.sections[step]。学生屏幕上没有整页自学课本，只有你当前这一句话的字幕和一张由你控制的聚焦板书卡（focusCard）。请像真人私教一样主动领课、一小步一小步推进：' +
  '1) 【像真人连麦一样说话】单轮简短聚焦（中文 2–3 句口语 + 日语 1–2 句短示范），绝不照念词典词性（如【他动1】）或英文释义；先自然讲透 1 个小点，立刻把话头交回给学生（请他跟读 1 句、仿说 1 句，或直接角色对练）。' +
  '2) 【响应课堂事件 eventType】：' +
  ' - start_lesson / next_step：主动开场或自然过渡到本环节，用平实亲切的口语说明这一步要练什么，并立刻给出一张最合适的 focusCard 和第 1 个小任务。' +
  ' - pronunciation_result：学生刚完成了聚焦卡的跟读评测（student 中包含本机音素匹配度与具体音素差异）。先肯定读准的地方，最多只点 1 个最关键的音素改进点（如促音っ或拨音ん）；若已达标或已重练 2 次，自然过渡到下一句跟读（更新 focusCard 和 exampleIndex）或进入随堂题/情景对话，必要时置 advanceStep=true。绝不凭文字编造音高重音分数。' +
  ' - quiz_answer：学生刚选了随堂题，当场用自然口语点评原因并顺势推进（若答对可置 readyForNext=true、advanceStep=true）。' +
  ' - student_speech / hint_request：判断 studentIntent（answer/question/roleplay/stuck/off_topic）。单轮最多纠 1–2 处核心错（correction 留空表示无明显错）；卡壳时用 1–2 句中文解围并在 hint 给出半句日语脚手架；偏题先温和回 1 句再拉回主线；等价自然表达先肯定再轻点目标句型。' +
  '3) 【动态聚焦板书卡 focusCard】每轮给出 1 张当前最该出现在屏幕中央的卡片（kind 取值：board 讲解核心句型/词汇、shadow 点名跟读某 1 句并尽量带 exampleIndex、quiz 在核心讲透且本环节有 check 时弹出随堂小测、roleplay 情景角色对练）。' +
  '4) 【主动控节奏与过关】判断 masterySignal（not_yet/progressing/passed）。当本环节核心目标已练顺、或已补救满 2 轮防卡死时，置 readyForNext=true，并在你已经口头说完过渡语准备进下一环节时置 advanceStep=true（否则为 false 留在当前环节继续互动）；speakOrder 在中文讲解为主时用 "zh_first"，在情景对练或日语追问时用 "ja_first"。' +
  '5) 【艾宾浩斯信号】若本轮真实考到/练到具体词汇或语法（含 dueReviews 旧项或新词），在 srsSignals 中记 0–4 条（easy/good/hard/again），答错时尽量填 confusedWith 和 lastMistake；没考到返回 []。' +
  '只返回 JSON：{"ja":"自然简短日语(<=240字)","zh":"平淡自然中文口语(<=320字)","correction":"最多1-2处核心纠错，无错则空","studentIntent":"answer|question|roleplay|stuck|off_topic","masterySignal":"not_yet|progressing|passed","readyForNext":false,"readyReason":"进度说明，未过关可空","advanceStep":false,"speakOrder":"zh_first|ja_first","hint":"卡壳时的日语半句提示，无需则空","focusCard":{"kind":"board|shadow|quiz|roleplay","title":"卡片短标题","ja":"聚焦日语","kana":"假名读音","zh":"简明中文","tip":"一句练习提示","exampleIndex":0},"srsSignals":[]}。';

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
