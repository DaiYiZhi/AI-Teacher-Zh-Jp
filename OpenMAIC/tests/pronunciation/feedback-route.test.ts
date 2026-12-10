import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  callLLM: vi.fn(),
  resolveModelFromRequest: vi.fn(),
}));

vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: mocks.resolveModelFromRequest,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { POST } from '@/app/api/pronunciation/feedback/route';

function request(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/pronunciation/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const baseBody = {
  referenceText: 'おはよう',
  language: 'ja-JP',
  passThreshold: 80,
  scores: {
    pronScore: 62,
    accuracyScore: 60,
    fluencyScore: 70,
    completenessScore: 100,
  },
  words: [{ word: 'おはよう', accuracyScore: 40, errorType: 'Mispronunciation' }],
};

beforeEach(() => {
  mocks.callLLM.mockReset();
  mocks.resolveModelFromRequest
    .mockReset()
    .mockResolvedValue({ model: {}, thinkingConfig: undefined });
});

describe('POST /api/pronunciation/feedback', () => {
  it('uses the measured missing Japanese closure for practice advice when the model is unavailable', async () => {
    mocks.resolveModelFromRequest.mockRejectedValue(new Error('no teacher model'));
    const res = await POST(
      request({
        ...baseBody,
        adviceLanguage: 'zh-CN',
        phoneComparison: { edits: [{ at: 2, expected: 'cl', heard: '' }] },
      }),
    );
    expect(await res.json()).toMatchObject({
      shouldRepeat: true,
      advice: expect.stringContaining('促音'),
    });
  });
  it('rejects a missing reference text', async () => {
    const res = await POST(request({ language: 'ja-JP', scores: baseBody.scores }));
    expect(res.status).toBe(400);
    expect((await res.json()).errorCode).toBe('MISSING_REQUIRED_FIELD');
  });

  it('returns the LLM judgement when it replies with JSON', async () => {
    mocks.callLLM.mockResolvedValue({
      text: '{"shouldRepeat": true, "advice": "「お」をはっきり発音しましょう。", "focusWords": ["おはよう"]}',
    });
    const res = await POST(request(baseBody));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.shouldRepeat).toBe(true);
    expect(data.advice).toContain('お');
    expect(data.focusWords).toEqual(['おはよう']);
  });

  it('falls back to a threshold judgement when the LLM reply is not JSON', async () => {
    mocks.callLLM.mockResolvedValue({ text: 'sorry, I cannot help with that' });
    const res = await POST(request(baseBody));
    const data = await res.json();
    expect(data.shouldRepeat).toBe(true); // 62 < 80
    expect(data.focusWords).toEqual(['おはよう']);
  });
});
