import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/pronunciation/teacher/[task]/route';

const { callLLM } = vi.hoisted(() => ({ callLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));
function request(task: string, body: unknown) {
  return POST(
    new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify(body) }),
    { params: Promise.resolve({ task }) },
  );
}
beforeEach(() => callLLM.mockReset());
describe('Japanese teacher', () => {
  it('returns editable Japanese, kana and Chinese for standalone authoring', async () => {
    const targets = [
      { text: '切手をください。', reading: 'きってをください。', translation: '请给我邮票。' },
    ];
    callLLM.mockResolvedValue({ text: JSON.stringify({ targets }) });
    expect(await (await request('draft', { topic: 'N5 邮局' })).json()).toEqual({
      success: true,
      targets,
    });
  });
  it('keeps the Japanese reply separate from a Chinese correction', async () => {
    const answer = {
      japanese: '何枚ご入用ですか。',
      correction: '买东西时可以说「切手をください」。',
    };
    callLLM.mockResolvedValue({ text: JSON.stringify(answer) });
    const res = await request('dialogue', {
      topic: '邮局',
      examples: [],
      turns: [{ role: 'student', text: '切手ほしい。' }],
    });
    expect(await res.json()).toEqual({ success: true, ...answer });
    expect((await request('dialogue', { topic: '邮局', examples: [], turns: [] })).status).toBe(
      400,
    );
  });
  it('rejects an incomplete model response without saving a broken exercise', async () => {
    callLLM.mockResolvedValue({ text: '{"targets":[{"text":"切手"}]}' });
    expect((await request('draft', { topic: 'N5' })).status).toBe(502);
  });
});
