import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { parseJsonResponse } from '@openmaic/generation';
import { callLLM } from '@/lib/ai/llm';
import { resolveClassroomModel } from '@/lib/server/teacher-provider';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('ClassroomModel');

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

function englishValidationIssue(error: z.ZodError) {
  const issue = error.issues[0];
  const path = issue.path;
  const record = path.indexOf('distractorNotes');
  const field = path.slice(0, record === -1 ? path.length : record + 1).join('.') || 'root';
  const message =
    issue.code === 'custom'
      ? issue.message
      : issue.code === 'too_small'
        ? `至少需要 ${issue.minimum} ${issue.origin === 'array' ? '项' : '个字符'}`
        : issue.code === 'too_big'
          ? `最多允许 ${issue.maximum} ${issue.origin === 'array' ? '项' : '个字符'}`
          : '字段缺失或格式错误';
  return { field, message, code: issue.code };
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

export interface ClassroomCorrection {
  system: string;
  prompt: string;
  apply: (reply: unknown) => unknown;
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
  prepareCorrection?: (draft: unknown, error: z.ZodError) => ClassroomCorrection | undefined,
) {
  const english = classroom === 'english-classroom';
  const { model, thinkingConfig } = await resolveClassroomModel(
    req,
    rawBody,
    stage,
    english ? 'en' : 'ja',
  );
  const prompt = JSON.stringify(input);
  let lastReason = '';
  let correction: ClassroomCorrection | undefined;
  let activeThinking = thinkingConfig;
  const startedAt = Date.now();

  for (let attempt = 0; attempt < 2; attempt++) {
    req.signal.throwIfAborted();
    const { answer, effectiveThinking } = await callWithThinkingFallback(
      {
        model,
        system: correction?.system ?? system,
        prompt:
          correction?.prompt ??
          (attempt
            ? `${prompt}\n\n上次输出的 JSON 校验未通过（原因：${lastReason || invalidHint}）。请严格输出完整、合法且符合字段长度与结构要求的纯 JSON 对象。`
            : prompt),
        abortSignal: req.signal,
      },
      `${classroom}-${stage}`,
      activeThinking,
    );
    activeThinking = effectiveThinking;

    if (english && answer.finishReason === 'length') {
      lastReason = '生成内容达到模型输出上限，请缩短解析和示例，保留完整的课程结构。';
      log.warn(`${classroom}-${stage} attempt ${attempt + 1}: output truncated`);
      continue;
    }
    let rawJson: unknown;
    try {
      rawJson = parseJsonResponse(answer.text);
    } catch (parseErr) {
      lastReason = !english && parseErr instanceof Error ? parseErr.message : '无法解析为合法 JSON';
      continue;
    }

    // A correction must pass the same full schema as the original lesson.
    const parsed = schema.safeParse(correction ? correction.apply(rawJson) : rawJson);
    if (!parsed.success) {
      if (attempt === 0) correction = prepareCorrection?.(rawJson, parsed.error);
      if (english) {
        const { field, message, code } = englishValidationIssue(parsed.error);
        log.warn(`${classroom}-${stage} attempt ${attempt + 1}: ${field} (${code})`);
        lastReason =
          rawJson == null
            ? '模型没有返回可解析的 JSON 对象'
            : attempt === 0
              ? formatZodError(parsed.error)
              : `${field}，${message}`;
      } else {
        lastReason = formatZodError(parsed.error);
      }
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

  if (english) {
    return apiError('PARSE_FAILED', 502, `模型已重试，内容仍未通过检查（${lastReason}）。`);
  }
  return apiError(
    'PARSE_FAILED',
    502,
    `教学模型返回的内容未通过结构校验（${lastReason || '格式不完整'}）。原大纲已保留，请重试或切换更稳定的对话模型。`,
  );
}
