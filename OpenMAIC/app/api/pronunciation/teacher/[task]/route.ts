import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { parseJsonResponse } from '@openmaic/generation';
import { callLLM } from '@/lib/ai/llm';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';

const line = z.string().trim().min(1).max(180);
const topic = z.string().trim().min(1).max(240);
const draftInput = z.object({ topic });
const turn = z.object({
  role: z.enum(['student', 'teacher']),
  text: z.string().trim().min(1).max(600),
});
const dialogueInput = z.object({
  topic,
  examples: z.array(line).max(6),
  turns: z.array(turn).min(1).max(12),
});
const draftOutput = z.object({
  targets: z
    .array(z.object({ text: line, reading: line, translation: line }))
    .min(1)
    .max(12),
});
const dialogueOutput = z.object({ japanese: line, correction: z.string().trim().max(320) });

export async function POST(req: NextRequest, { params }: { params: Promise<{ task: string }> }) {
  const { task } = await params;
  if (task !== 'draft' && task !== 'dialogue')
    return apiError('NOT_FOUND', 404, 'Unknown teaching task');
  const body = await req.json().catch(() => null);
  const input = (task === 'draft' ? draftInput : dialogueInput).safeParse(body);
  if (!input.success) return apiError('INVALID_REQUEST', 400, '课堂主题或对话内容无效。');
  const system =
    task === 'draft'
      ? 'You teach Japanese to Mandarin speakers. Design 3–6 short utterances for the requested level and real-world task, progressing from a simple phrase to a practical exchange. Return only JSON {"targets":[{"text":"natural Japanese","reading":"kana reading","translation":"简体中文释义"}]}. Keep each field on one line, without pipe characters.'
      : 'Role-play the Japanese interlocutor in the given lesson. Respond naturally and ask one short follow-up in Japanese. In simplified Chinese briefly correct a grammar, wording or register issue in the last student turn, giving a natural Japanese reformulation. If already natural leave correction empty. If the student asked for help in Chinese, teach them how to say it. You have only text; never judge the recording or pitch accent. Return only JSON {"japanese":"...","correction":"..."}.';
  try {
    const { model, thinkingConfig } = await resolveModelFromRequest(
      req,
      body,
      task === 'draft' ? 'scene-content' : 'chat-adapter',
    );
    const answer = await callLLM(
      { model, system, prompt: JSON.stringify(input.data), abortSignal: req.signal },
      `japanese-${task}`,
      undefined,
      thinkingConfig,
    );
    const output = (task === 'draft' ? draftOutput : dialogueOutput).safeParse(
      parseJsonResponse(answer.text),
    );
    if (!output.success)
      return apiError('PARSE_FAILED', 502, '模型返回的教学内容格式无效，请重试。');
    return apiSuccess(output.data);
  } catch {
    return apiError(
      'UPSTREAM_ERROR',
      502,
      '教学模型未响应，请检查 OpenMAIC 设置中的模型、密钥或本地模型地址。',
    );
  }
}
