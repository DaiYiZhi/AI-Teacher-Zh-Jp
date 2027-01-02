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
  it('checks other possible gap answers with the classroom assistant and rejects an empty response', async () => {
    const check = (answer: string) =>
      POST(
        new NextRequest('http://localhost/api/japanese-classroom/lecture-ask', {
          method: 'POST',
          body: JSON.stringify({
            judge: true,
            kind: 'word',
            classroom: true,
            teachingMode: 'ja_only',
            task: '今日は（　）で行きます。',
            reference: '地下鉄',
            answer,
            private: 'PRIVATE',
          }),
        }),
        { params: Promise.resolve({ action: 'lecture-ask' }) },
      );
    expect((await check('')).status).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();
    const judgment = { verdict: 'correct', noteJa: 'バスも使えます。', noteZh: '巴士也可以。' };
    callLLM.mockResolvedValue({ text: JSON.stringify(judgment) });
    expect((await (await check('バス')).json()).result).toEqual(judgment);
    const { system, prompt } = callLLM.mock.calls[0][0];
    expect(system).toContain('自然替代词');
    expect(JSON.parse(prompt)).toMatchObject({
      answer: 'バス',
      reference: '地下鉄',
      classroom: true,
    });
    expect(prompt).not.toContain('PRIVATE');
  });
  it('directs a lesson using bounded personal context and rejects Chinese-only classroom speech', async () => {
    const direct = (stage = 2) =>
      POST(
        new NextRequest('http://localhost/api/japanese-classroom/lecture-ask', {
          method: 'POST',
          body: JSON.stringify({
            direct: true,
            unitId: 'N4-01',
            part: 1,
            stage,
            teachingMode: 'ja_only',
            recent: [],
            remainingSeconds: 120,
            previousQuestions: [],
            upcoming: ['次の場面'],
            current: {
              term: 'んです',
              task: 'どうしたんですか。',
              answer: '今日は休みだんです。',
              mark: 'again',
              hint: false,
              reference: '今日は休みなんです。',
              rationale: '名词接续',
            },
            profile: 'PRIVATE',
          }),
        }),
        { params: Promise.resolve({ action: 'lecture-ask' }) },
      );
    expect((await direct(6)).status).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();
    const activity = {
      action: 'extend',
      board: [],
      question: { ja: '明日は何の日ですか。', zh: '明天是什么日子？' },
      example: { ja: '明日は休みなんです。', zh: '明天休息。' },
      reason: { ja: '休みは名詞です。', zh: '休息是名词。' },
    };
    callLLM
      .mockResolvedValueOnce({
        text: JSON.stringify({ ...activity, reason: { ja: '这里要用な。', zh: '这里要用な。' } }),
      })
      .mockResolvedValueOnce({ text: JSON.stringify(activity) });
    expect((await (await direct()).json()).result).toEqual(activity);
    const prompt = JSON.parse(callLLM.mock.calls[0][0].prompt);
    expect(prompt).toMatchObject({
      teachingMode: 'ja_only',
      level: 'N4',
      current: { mark: 'again' },
      phase: '新语法与整句选择',
    });
    expect(prompt.grammar.length).toBeGreaterThan(0);
    expect(JSON.stringify(prompt)).not.toContain('PRIVATE');
    expect(callLLM).toHaveBeenCalledTimes(2);
    callLLM.mockResolvedValueOnce({ text: '{"action":"continue"}' });
    expect((await (await direct()).json()).result).toEqual({ action: 'continue' });
  });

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
