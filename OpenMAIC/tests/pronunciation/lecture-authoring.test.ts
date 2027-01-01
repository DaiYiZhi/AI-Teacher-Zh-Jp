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
  it('writes context gaps, rejecting clues that reveal the missing word or its reading', () => {
    const slot = slots.find((s) => s.kind === 'word' && s.drill.term === '機械')!;
    const data = {
      n: slot.n,
      ja: '駅の機械で切符を買います。',
      key: '機械',
      say: 'お金を入れると切符が出ます。',
      zh: '放入钱后会出票。',
      why: '用机器买票。',
      wrong: ['今朝', '薄い'],
    };
    const item = acceptActivity(local, slot, data, new Set());
    expect(item).toMatchObject({
      accept: ['機械', 'きかい'],
      prompt: { ja: '駅の（　）で切符を買います。' },
      wordClue: { ja: data.say, zh: data.zh },
    });
    expect(item).not.toHaveProperty('choices');
    for (const say of ['機械を入れます。', 'きかいです。', '正しい言葉を選んでください。']) {
      expect(typeof acceptActivity(local, slot, { ...data, say }, new Set())).toBe('string');
    }
  });
  it('turns cached word choices into blanks without changing the lesson cache or reading out old clues', () => {
    const slot = slots.find((s) => s.kind === 'word' && s.drill.term === '機械')!;
    const cached = {
      ...slot.drill,
      ai: true,
      accept: ['機械'],
      prompt: { ja: '駅の（　）で切符を買います。', zh: '用机器买票。请选择正确的词。' },
      instructionJa: '正しい答えを選びましょう。',
      choices: ['機械', '昨日', '薄い'],
    };
    const c: LectureCourse = {
      ...local,
      aiEnhanced: true,
      program: { version: 2, groups: [], retries: {}, tasks: { [cached.id]: cached } },
    };
    const before = lessonVersion(c);
    const slide = buildLectureSlides(c).find((s) => question(s)?.id === cached.id)!;
    expect(question(slide)).toMatchObject({
      prompt: { ja: cached.prompt.ja },
      accept: ['機械', 'きかい'],
    });
    expect(question(slide)?.choices).toBeUndefined();
    expect(question(slide)?.prompt.zh).not.toMatch(/选择|机器/);
    expect(JSON.stringify(slide.cues[0])).not.toMatch(/選|选择|機械|机器|きかい/);
    expect(slide.cues[1].jaOnlyText).toContain('駅の機械で切符を買います。');
    expect(cached.choices).toHaveLength(3);
    expect(lessonVersion(c)).toBe(before);
  });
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
  it('explains a cached reference without sending the learner answer and retries a missing phrase', async () => {
    call.mockReset();
    const guide = {
      translation: '在车站等家人。',
      kana: 'えきでかぞくをまちます。',
      chunks: [
        { ja: '駅で', zh: '动作发生地点。' },
        { ja: '家族を', zh: '等候的对象。' },
        { ja: '待ちます', zh: '礼貌地说等候。' },
      ],
      pointZh: '动作地点用「で」。',
      pointJa: '場所には「で」を使います。',
      variation: { ja: '学校で家族を待ちます。', zh: '把车站换成学校。' },
    };
    call
      .mockResolvedValueOnce({ text: JSON.stringify({ ...guide, chunks: guide.chunks.slice(1) }) })
      .mockResolvedValueOnce({ text: JSON.stringify(guide) });
    const response = await make('lecture-ask', {
      unitId: 'N5-04',
      part: 1,
      task: 'で',
      prompt: '在车站等家人。',
      sentence: '駅で家族を待ちます。',
      explainReference: true,
      answer: 'PRIVATE',
    });
    expect((await response.json()).result).toEqual(guide);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0][0].prompt).not.toContain('PRIVATE');
    call.mockReset();
  });
  it('asks for a Japanese guide and retries a Chinese-only phrase breakdown', async () => {
    call.mockReset();
    const base = {
      translation: '我去车站。',
      pointZh: '说明方向。',
      pointJa: '行き先を表します。',
      chunks: [
        { ja: '駅へ', zh: '前往车站。' },
        { ja: '行きます', zh: '礼貌体。' },
      ],
      variation: { ja: '学校へ行きます。', zh: '改去学校。' },
    };
    const fixed = {
      ...base,
      chunks: [
        { ...base.chunks[0], noteJa: '「へ」は方向を表します。' },
        { ...base.chunks[1], noteJa: '丁寧な言い方です。' },
      ],
      variation: { ...base.variation, noteJa: '行き先が学校に変わりました。' },
    };
    call
      .mockResolvedValueOnce({ text: JSON.stringify(base) })
      .mockResolvedValueOnce({ text: JSON.stringify(fixed) });
    const response = await make('lecture-ask', {
      unitId: 'N5-04',
      part: 2,
      task: 'へ',
      sentence: '駅へ行きます。',
      prompt: '说明去向',
      explainReference: true,
      teachingMode: 'ja_only',
    });
    expect(call.mock.calls).toHaveLength(2);
    expect(JSON.parse(call.mock.calls[0][0].prompt).teachingMode).toBe('ja_only');
    expect(call.mock.calls[0][0].system).toContain('日本語だけ');
    expect((await response.json()).result).toEqual(fixed);
    call.mockReset();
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
      const reviewedTwice = new Set<number>();
      call.mockImplementation(async ({ prompt }: { prompt: string }) => {
        const data = JSON.parse(prompt);
        if (data.phase === 'compare') {
          return {
            text: JSON.stringify({
              items: [
                {
                  id: 'gr-n4-235',
                  comparisons: [
                    {
                      left: { ja: '今日は仕事です。', zh: '陈述今天有工作。', focus: 'です' },
                      right: {
                        ja: '今日は仕事なんです。',
                        zh: '解释不能赴约的原因。',
                        focus: 'なんです',
                      },
                      differenceZh: '名词说明原因要接「なんです」，直接陈述用「です」。',
                      differenceJa: '事情を説明するときは「なんです」を使います。',
                    },
                  ],
                },
              ],
            }),
          };
        }
        if (data.phase === 'grammar-review') {
          expect(data.questions.every((q: { accept?: string[] }) => !q.accept)).toBe(true);
          const items = data.questions.map((q: { n: number; options: { choice: string }[] }) => ({
            n: q.n,
            fair: q.n !== gap.n + 1 || reviewedTwice.has(q.n),
            repair: q.n === gap.n + 1 ? '两个选项在现有条件下均可成立。' : undefined,
            options: q.options.map(({ choice }) => ({
              choice,
              fits: choice === 'んです' || choice === 'から',
              plausible: true,
              zh:
                choice === 'のが'
                  ? '名词化后用主格，后面还需要评价谓语。'
                  : choice === 'みたいな'
                    ? '这是修饰名词的连体形式，后面需要名词。'
                    : '用普通形承接，符合本句说明理由的语境。',
              ja:
                choice === 'のが'
                  ? '主語を示すので述語が必要です。'
                  : choice === 'みたいな'
                    ? '次に名詞が必要な形です。'
                    : '普通形に付いて理由を伝えます。',
            })),
          }));
          data.questions.forEach(({ n }: { n: number }) => reviewedTwice.add(n));
          return { text: JSON.stringify({ items }) };
        }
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
            const zh =
              '第' +
              n +
              '位旅客想了解下一步该怎么做。' +
              (slot.reason ? '请向工作人员礼貌解释情况。' : '');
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
      expect(drafts.at(-1)).toEqual([gap.n, gap.n + 1]);
      const slides = buildLectureSlides(c),
        qs = slides.map(question);
      const changed = qs.find((d) => d?.id === gap.drill.id)!;
      expect(changed.ai).toBe(true);
      expect(changed.choiceNotes).toHaveLength(changed.choices!.length);
      expect(slides.some((s) => s.kind === 'paired_examples')).toBe(true);
      expect(c.program?.review?.approved).toBe(10);
      expect(c.program?.review?.rewritten).toBe(2);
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
