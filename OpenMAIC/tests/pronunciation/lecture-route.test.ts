import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve, join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/japanese-classroom/[action]/route';
import LecturePage from '@/app/japanese/exercises/page';

const { callLLM } = vi.hoisted(() => ({ callLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/app/japanese/exercises/lecture-desk', () => ({ LectureDesk: () => null }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));

const config = { unitId: 'N4-01', part: 1, scope: 'lesson', count: 20, variant: 1, engine: 'ai' };
const root = resolve('..');
let dir: string;
beforeEach(async () => {
  callLLM.mockReset();
  dir = await mkdtemp(join(tmpdir(), 'jp-lecture-'));
  vi.stubEnv('JP_CURRICULUM_ROOT', root);
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (dirname(resolve(dir)) === resolve(tmpdir()) && basename(dir).startsWith('jp-lecture-')) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function request(extra: Record<string, unknown> = {}) {
  return POST(
    new NextRequest('http://localhost/api/japanese-classroom/lecture', {
      method: 'POST',
      body: JSON.stringify({ ...config, ...extra }),
    }),
    { params: Promise.resolve({ action: 'lecture' }) },
  );
}

describe('lecture endpoint', () => {
  it('does not call a provider for local papers or malformed ranges', async () => {
    const local = await (await request({ engine: 'local' })).json();
    expect(local.result.paper.questions).toHaveLength(20);
    expect((await request({ unitId: '../../secret' })).status).toBe(400);
    expect((await request({ part: 3 })).status).toBe(400);
    expect((await request({ engine: 'personal' })).status).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();
  });

  it('keeps vetted items, ignores personal data and reuses a saved class paper without another model call', async () => {
    callLLM.mockImplementation(async ({ prompt }: { prompt: string }) => {
      const plan = JSON.parse(prompt);
      const task = plan.tasks.find((t: { target: string }) => t.target === '初めて');
      return {
        text: JSON.stringify({
          items: [
            {
              n: task.n,
              ja: '初めて駅で切符を買います。',
              zh: '第一次在车站买票。',
              why: '这里说明买票的经历，不能误解为时间的先后。',
            },
            {
              n: task.n + 1,
              ja: '宇宙船で旅をします。',
              zh: '乘飞船旅行。',
              why: '这是本课还没有学过的词。',
            },
          ],
        }),
      };
    });
    const body = await (
      await request({ dueReviews: [{ label: 'PRIVATE' }], history: ['PRIVATE'] })
    ).json();
    expect(body.result.paper.aiCount).toBe(1);
    expect(body.result.paper.questions).toHaveLength(20);
    expect(JSON.stringify(body)).not.toContain('宇宙船');
    expect(callLLM.mock.calls[0][0].prompt).not.toContain('PRIVATE');
    const reused = await (await request()).json();
    expect(reused.result.paper).toEqual(body.result.paper);
    const page = await LecturePage({
      searchParams: Promise.resolve({
        ...config,
        part: '1',
        count: '20',
        variant: '1',
      }),
    });
    expect(page.props.initial).toEqual(body.result.paper);
    const missing = await LecturePage({
      searchParams: Promise.resolve({
        ...config,
        part: '1',
        count: '20',
        variant: '2',
      }),
    });
    expect(missing.props.initial.aiCount).toBe(0);
    expect(missing.props.initialNotice).toContain('未找到');
    expect(callLLM).toHaveBeenCalledTimes(1);
    const local = await (await request({ engine: 'local' })).json();
    expect(local.result.paper.aiCount).toBe(0);
  });

  it('reports invalid model output or connection failure and keeps the original paper usable', async () => {
    callLLM.mockResolvedValue({ text: '{"items":[{"n":1}]}' });
    const invalid = await (await request()).json();
    expect(invalid.result.notice).toContain('未通过');
    callLLM.mockRejectedValue(new Error('unavailable'));
    const unavailable = await (await request()).json();
    expect(unavailable.result.notice).toContain('模型暂时不可用');
    expect(unavailable.result.paper).toEqual(invalid.result.paper);
    expect(unavailable.result.paper.aiCount).toBe(0);
  });
});
