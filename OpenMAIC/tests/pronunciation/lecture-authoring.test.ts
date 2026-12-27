import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { it, expect, describe, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/japanese-classroom/[action]/route';
import {
  buildLectureSlides,
  buildLectureCourse,
  type LectureCourse,
} from '@/lib/japanese-classroom/lecture-course';
import {
  acceptActivity,
  planWriting,
  writeProgram,
} from '@/lib/japanese-classroom/lecture-authoring';
import { partCount } from '@/lib/japanese-classroom/hour-lesson';
import { orderedWords, question } from '@/lib/japanese-classroom/lecture-practice';
import { lessonVersion, retryFor } from '@/lib/japanese-classroom/lecture-progress';

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM: call }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));
const root = resolve('..');
const read = (file: string) =>
  JSON.parse(readFileSync(join(root, 'curriculum', file + '.json'), 'utf8'));
const catalog = read('index').units;
const local = buildLectureCourse(read('N4/N4-01'), 1, catalog);
const slots = planWriting(local).flatMap((g) => g.slots);
const gap = slots.find((s) => s.kind === 'gap')!;
const listen = slots.find((s) => s.kind === 'listen')!;
const design = {
  openingJa: '空港で困ったことがありますか。',
  openingZh: '你在机场遇到过困难吗？',
  closeJa: '困ったことを説明しましょう。',
  closeZh: '试着把困难解释清楚。',
  goalZh: '在机场解释行李丢失的情况。',
  core: [local.vocab.clusters[0].items[1].id],
};
const make = (action: string, body: object) =>
  POST(
    new NextRequest('http://localhost/api/japanese-classroom/' + action, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ action }) },
  );
describe('AI classroom authoring', () => {
  it('has writable objectives for every teaching unit and every grammar retry', () => {
    let lessons = 0;
    for (const u of catalog.filter((x: { order: number }) => x.order > 0)) {
      const unit = read(u.level + '/' + u.unit_id);
      for (let n = 1; n <= partCount(u.counts); n++) {
        const course = buildLectureCourse(unit, n, catalog);
        const plan = planWriting(course).flatMap((g) => g.slots);
        const keys = new Set(plan.filter((s) => !s.backup).map((s) => s.drill.id));
        expect(keys.size).toBe(plan.length - course.grammar.points.length);
        expect(plan.filter((s) => s.kind === 'role')).toHaveLength(12);
        for (const point of course.grammar.points) {
          expect(plan.some((s) => s.drill.itemId === point.id && s.backup)).toBe(true);
          expect(
            plan.some((s) => s.drill.itemId === point.id && s.drill.round === 'exit' && !s.backup),
          ).toBe(true);
        }
        lessons++;
      }
    }
    expect(lessons).toBeGreaterThanOrEqual(520);
  }, 40000);
  it('rejects missing evidence, malformed gaps, duplicate alternatives and examples', () => {
    const data = {
      n: gap.n,
      ja: '今日は休みなんです。',
      key: 'なんです',
      wrong: ['でした', 'です'],
      zh: '向朋友说明放假的情况。',
      why: '名词现在肯定接なんです。',
    };
    const seen = new Set<string>();
    expect(typeof acceptActivity(local, gap, { ...data, key: '無い' }, seen)).toBe('string');
    expect(typeof acceptActivity(local, gap, { ...data, wrong: ['です', 'です'] }, seen)).toBe(
      'string',
    );
    expect(
      typeof acceptActivity(local, listen, { ...data, line: 1, quote: '別の文です。' }, seen),
    ).toBe('string');
    expect(typeof acceptActivity(local, gap, data, seen)).toBe('object');
    expect(typeof acceptActivity(local, gap, data, seen)).toBe('string');
  });
  it('falls back per group and refuses to publish a half pair', async () => {
    const result = await writeProgram(
      local,
      design,
      '',
      async ({ input }) => {
        const first = (input.slots as { n: number; kind: string }[])[0];
        if (first.kind !== 'role') throw Error('provider unavailable');
        return [
          {
            n: first.n,
            ja: '少し急いでいます。',
            zh: '解释情况。',
            why: '先说明你很急。',
            partnerJa: 'どうしましたか。',
            partnerZh: '怎么了？',
          },
        ];
      },
      new AbortController().signal,
    );
    expect(Object.keys(result.program.tasks)).toHaveLength(0);
    expect(
      buildLectureSlides(result).filter((s) => question(s)?.round === 'speaking'),
    ).toHaveLength(12);
  });
  it('returns a new model-authored question for the actual submitted answer', async () => {
    call.mockReset();
    call.mockResolvedValueOnce({
      text: JSON.stringify({
        responseZh: '形容词保留原形。',
        exampleJa: '安いんです。',
        exampleZh: '是因为便宜。',
        nextJa: 'ほかに理由がありますか。',
        nextZh: '请再说出一个理由。',
      }),
    });
    const response = await make('lecture-ask', {
      review: true,
      unitId: 'N4-01',
      part: 1,
      step: 'guided',
      task: 'んです',
      prompt: '说明理由',
      sentence: '安い（　）。',
      answer: '安いなんです。',
    });
    expect((await response.json()).result.nextJa).toContain('理由');
    expect(JSON.parse(call.mock.calls[0][0].prompt).answer).toBe('安いなんです。');
    call.mockReset();
  });
  it('authors a streamed full lesson, repairs only missing items and restores it without a model call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jp-lesson-program-'));
    vi.stubEnv('JP_CURRICULUM_ROOT', root);
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const body = {
      unitId: 'N4-01',
      part: 1,
      fullPrep: true,
      engine: 'ai',
      stream: true,
      focus: '机场求助',
    };
    try {
      const drafts = [] as number[][];
      call.mockImplementation(async ({ prompt }: { prompt: string }) => {
        const data = JSON.parse(prompt);
        if (!data.slots) {
          expect(data.objectives).toContain('P6');
          expect(data.focus).toBe('机场求助');
          return {
            text: JSON.stringify({
              design,
              title: '机场问询',
              sceneZh: '旅客寻找行李。',
              lines: [
                {
                  speaker: '林',
                  ja: 'すみません、荷物がないんです。',
                  zh: '不好意思，行李不见了。',
                },
                { speaker: '森', ja: '何色ですか。', zh: '什么颜色？' },
                { speaker: '林', ja: '赤です。', zh: '是红色的。' },
                { speaker: '森', ja: 'では、一緒に探しましょう。', zh: '那我们一起找吧。' },
              ],
            }),
          };
        }
        const items = data.slots.map(
          (slot: { n: number; kind: string; target: string; reason?: string }) => {
            const { n, kind, target } = slot;
            const why = '请根据真实语境核对用法。';
            const zh = '第' + n + '位旅客想了解下一步该怎么做。';
            if (kind === 'listen')
              return { n, zh, why, line: 3, quote: '赤です', key: '红色', wrong: ['蓝色', '白色'] };
            if (kind === 'role')
              return {
                n,
                zh,
                why,
                partnerJa: n + '番の方ですか。',
                partnerZh: '请确认号码。',
                ja: n + '番の林です。',
              };
            if (kind === 'word')
              return { n, zh, why, key: target, ja: n + '番の言葉は「' + target + '」です。' };
            if (kind === 'open')
              return { n, zh, why, ja: n + '番の窓口が近いから、そこに行くんです。' };
            const key = target.includes('から') ? 'から' : 'んです';
            if (n === gap.n && !slot.reason)
              return { n, zh, why, ja: '別の言葉です。', key: '未使用' };
            return {
              n,
              zh,
              why,
              ja: n + '番に行く' + key + '。',
              key,
              wrong: ['のが', 'みたいな'],
            };
          },
        );
        drafts.push(data.slots.map((v: { n: number }) => v.n));
        return { text: JSON.stringify({ items }) };
      });
      const response = await make('lecture-script', body);
      const events = (await response.text())
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s));
      expect(events.some((e) => e.progress)).toBe(true);
      const c = events.at(-1).result.course as LectureCourse;
      expect(c.program?.design?.goalZh).toContain('机场');
      expect(orderedWords(c)[0].id).toBe(design.core[0]);
      expect(drafts.at(-1)).toEqual([gap.n]);
      const slides = buildLectureSlides(c),
        qs = slides.map(question);
      const changed = qs.find((d) => d?.id === gap.drill.id)!;
      expect(changed.ai).toBe(true);
      expect(changed.prompt.ja).toContain('（　）');
      expect(retryFor(c, changed).ai).toBe(true);
      expect(qs.filter((d) => d?.ai && d.round === 'speaking')).toHaveLength(12);
      expect(qs.filter((d) => d?.ai && d.listening)).toHaveLength(3);
      expect(qs.some((d) => d?.round === 'exit' && d.ai)).toBe(true);
      expect(lessonVersion(c)).not.toBe(lessonVersion(local));
      const calls = call.mock.calls.length;
      const cached = await make('lecture-script', {
        unitId: 'N4-01',
        part: 1,
        engine: 'local',
        preferCachedAi: true,
      });
      const restored = (await cached.json()).result.course as LectureCourse;
      expect(lessonVersion(restored)).toBe(lessonVersion(c));
      expect(restored.dialogue.listeningChecks[0].ai).toBe(true);
      expect(call.mock.calls.length).toBe(calls);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      call.mockReset();
      if (
        dirname(resolve(dir)) === resolve(tmpdir()) &&
        basename(dir).startsWith('jp-lesson-program-')
      )
        await rm(dir, { recursive: true, force: true });
    }
  });
});
