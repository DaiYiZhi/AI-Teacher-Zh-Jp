import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { parseJsonResponse } from '@openmaic/generation';
import { callLLM } from '@/lib/ai/llm';
import { resolveClassroomModel } from '@/lib/server/teacher-provider';
import { apiError, apiSuccess } from '@/lib/server/api-response';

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

async function callWithThinkingFallback(
  params: Parameters<typeof callLLM>[0],
  source: string,
  initialThinking: Awaited<ReturnType<typeof resolveClassroomModel>>['thinkingConfig'],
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

export async function teach<T>(
  req: NextRequest,
  rawBody: unknown,
  stage: 'scene-outlines-stream' | 'scene-content' | 'chat-adapter',
  system: string,
  input: unknown,
  schema: z.ZodType<T>,
  valid: (result: T) => boolean = () => true,
  invalidHint = '请检查必填字段和原文引用。',
  classroom = 'japanese-classroom',
) {
  // Pass rawBody (NOT Zod-stripped input) so client `thinkingConfig` reaches resolveModelFromRequest!
  const { model, thinkingConfig } = await resolveClassroomModel(req, rawBody, stage,
    classroom==='english-classroom'?'en':'ja');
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
      `${classroom}-${stage}`,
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
