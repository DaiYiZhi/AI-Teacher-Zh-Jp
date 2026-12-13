import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { partCount } from '@/lib/japanese-classroom/hour-lesson';
import { section } from '@/lib/japanese-classroom/lesson';
import {
  buildLecturePaper,
  lectureMaterial,
  lectureSources,
  type LectureConfig,
} from '@/lib/japanese-classroom/lecture-exercises';
import { lectureResponse, planLectureAI } from '@/lib/japanese-classroom/lecture-ai';
import { checkAnswer } from '@/lib/japanese-classroom/study';
import { loadLecture, lectureStart } from '@/lib/japanese-classroom/lecture-workspace';
import type {
  WorkspaceUnitFile,
  WorkspaceUnitSummary,
} from '@/lib/japanese-classroom/workspace-bridge';

const read = (file: string) => JSON.parse(readFileSync('../' + file, 'utf8'));
const index: WorkspaceUnitSummary[] = read('curriculum/index.json').units;
const start: LectureConfig = { unitId: 'N4-01', part: 1, count: 20, variant: 1, scope: 'lesson' };
const station: WorkspaceUnitFile = read('curriculum/N4/N4-01.json');
const units = new Map([[start.unitId, station]]);
const paper = buildLecturePaper(start, index, units);
const plan = planLectureAI(paper, index, units);

describe('lecture progress and offline papers', () => {
  it('follows the open class, bounds review to earlier parts of the same level and rejects invalid requests', async () => {
    expect(await lectureStart({ root: '..', units: index }, 'N2-29', 23)).toMatchObject({
      unitId: 'N2-29',
      part: 23,
    });
    const config = { ...start, scope: 'cumulative' as const };
    expect(lectureSources(config, index)).toEqual([{ unitId: start.unitId, part: 1 }]);
    const second = buildLecturePaper({ ...config, part: 2 }, index, units);
    expect(second.reviewCount).toBe(6);
    expect(second.questions.filter((q) => q.part === 1)).toHaveLength(6);
    const late = await loadLecture('..', index, { ...config, unitId: 'N2-29', part: 15 });
    expect(late.units.size).toBeLessThanOrEqual(4);
    for (const q of late.paper.questions) {
      expect(q.unitId.startsWith('N2-')).toBe(true);
      expect(q.unitId < 'N2-29' || (q.unitId === 'N2-29' && q.part <= 15)).toBe(true);
    }
    for (const bad of [
      { unitId: 'N5-00' },
      { unitId: '../N4-01' },
      { unitId: 'N5-99' },
      { part: 0 },
      { part: 3 },
      { variant: 0 },
      { variant: 1.5 },
      { count: 100 },
      { scope: 'personal' },
    ]) {
      expect(() => lectureSources({ ...start, ...bad } as LectureConfig, index)).toThrow();
    }
  });

  it('produces one reproducible key, with alternate kana answers and stable lecture content', () => {
    expect(buildLecturePaper(start, index, units)).toEqual(paper);
    expect(buildLecturePaper({ ...start, variant: 2 }, index, units).questions).not.toEqual(
      paper.questions,
    );
    expect(paper.questions).toHaveLength(20);
    expect(new Set(paper.questions.map((q) => q.kind)).size).toBe(5);
    expect(paper.questions.some((q) => q.testsReading && q.choices?.length === 4)).toBe(true);
    expect(paper.questions.some((q) => q.prompt.zh === '选择对应的日语写法。')).toBe(true);
    expect(paper.questions.every((q) => !q.choices || q.choices.length === 4)).toBe(true);
    const positions = paper.questions.flatMap((q) =>
      q.choices ? [q.choices.indexOf(q.accept[0])] : [],
    );
    const totals = [0, 1, 2, 3].map((i) => positions.filter((p) => p === i).length);
    expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(1);
    const verb = paper.questions.find((q) => q.kind === 'verb' && q.accept.length === 2)!;
    expect(checkAnswer(verb, verb.accept[1] + '。')).toBe(true);
    const changed = structuredClone(station);
    const later = lectureMaterial(changed, 2);
    later.vocab.forEach((v) => {
      v.word = '後続課の語';
    });
    later.grammar.forEach((g) => {
      g.title = '後続課の文型';
    });
    const altered = new Map([[start.unitId, changed]]);
    expect(buildLecturePaper(start, index, altered)).toEqual(paper);
    expect(planLectureAI(paper, index, altered)).toEqual(plan);
  });

  it('checks every regular part against the actual class split, with no private quiz dependency', () => {
    for (const meta of index.filter((m) => m.order > 0)) {
      const unit: WorkspaceUnitFile = read(meta.file);
      const files = new Map([[unit.unit_id, unit]]);
      for (let part = 1; part <= partCount(unit.counts); part++) {
        const cfg = { ...start, unitId: unit.unit_id, part, count: 30 as const };
        const sheet = buildLecturePaper(cfg, index, files);
        const material = lectureMaterial(unit, part);
        const ids = new Set([...material.grammar, ...material.words].map((w) => w.id));
        const tasks = planLectureAI(sheet, index, files).tasks;
        expect(tasks.every((t) => ids.has(t.itemId) && t.part === part)).toBe(true);
        expect(
          tasks.some((t) => t.itemId.startsWith('gr-')),
          unit.unit_id + '/' + part,
        ).toBe(true);
        expect(sheet.questions.every((q) => ids.has(q.itemId) && q.part === part)).toBe(true);
        expect(sheet.questions.some((q) => q.itemId.startsWith('gr-'))).toBe(true);
        expect(sheet.questions.length).toBeLessThanOrEqual(30);
        expect(new Set(sheet.questions.map((q) => JSON.stringify(q.prompt))).size).toBe(
          sheet.questions.length,
        );
        expect(
          sheet.questions.every((q) => !q.testsReading || !q.prompt.ja.includes(q.accept[0])),
        ).toBe(true);
        const readings = sheet.questions.filter((q) => q.testsReading);
        const tested = new Set(readings.map((q) => q.accept[0]));
        const known = new Set(material.words.map((w) => w.kana));
        for (const q of readings) {
          if (!q.choices) continue;
          expect(q.choices).toHaveLength(4);
          expect(q.choices.every((c) => known.has(c))).toBe(true);
          expect(q.choices.filter((c) => tested.has(c))).toEqual(q.accept);
        }
        section.shape.exercises.parse(sheet.questions);
      }
    }
  }, 20000);
});

describe('lecture model output', () => {
  const response = lectureResponse(paper, plan);
  const taskFor = (target: string, type: string) =>
    plan.tasks.find((t) => t.type === type && t.target === target)!.n;
  const gap = {
    n: taskFor('初めて', 'gap'),
    ja: '初めて駅で切符を買います。',
    zh: '第一次在车站买票。',
    why: '这里说明买票的经历，不能误解为时间的先后。',
  };
  const meaning = {
    n: taskFor('切符', 'meaning'),
    ja: '駅で切符を買います。',
    zh: '在车站买票。',
    wrong: ['在学校买票。', '在车站卖票。', '在车站买书。'],
    why: '车站是动作发生的地点，买的东西是票。',
  };

  it('accepts original contexts without giving the model control of keys or target IDs', () => {
    const result = response.parse({
      items: [
        { ...gap, itemId: 'invented', accept: ['another'] },
        meaning,
        {
          n: taskFor('なんです', 'scenario'),
          ja: '今日は休みなんです。',
          zh: '今天休息。',
          question: '对方在解释什么？',
          wrong: ['明天休息。', '今天上班。', '昨天休息。'],
          why: '说话人在向对方补充今天的情况。',
        },
        {
          n: taskFor('動いて', 'gap'),
          ja: '機械が動いています。',
          zh: '机器正在运转。',
          why: '这里表示正在进行的动作，注意动词的接续。',
        },
        {
          n: taskFor('んです', 'example'),
          ja: '時間がないんです。',
          zh: '是因为没有时间。',
          why: '动词的普通否定形可以直接接表示说明的句尾。',
        },
      ],
    });
    expect(result.aiCount).toBe(4);
    expect(result.questions).toHaveLength(20);
    expect(result.examples[0].ja).toBe('時間がないんです。');
    expect(
      result.questions.find((q) => q.prompt.ja === '（　）駅で切符を買います。')?.accept,
    ).toEqual(['初めて']);
    expect(checkAnswer(result.questions.find((q) => q.ai && q.kind === 'verb')!, 'ウゴイテ')).toBe(
      true,
    );
    expect(result.questions.find((q) => q.prompt.ja === meaning.ja)?.choices).toContain(meaning.zh);
    section.shape.exercises.parse(result.questions);
  });

  it('rejects kanji and kana outside the lesson, later grammar, missing targets, excessive length and invalid choices independently', () => {
    const invalid = [
      { ...gap, ja: '初めて駅で乗り換えます。' },
      { ...gap, ja: '初めてトロントに来ました。' },
      { ...gap, ja: '初めて駅に着いたら、休みます。' },
      { ...gap, ja: 'ここは学校です。' },
      { ...gap, ja: '初めてです。初めて来ました。' },
      { ...gap, ja: '私の'.repeat(plan.maxWords) + '初めてです。' },
      { ...gap, n: 999 },
      { ...meaning, wrong: [meaning.zh, '另一个选项。', '其他地方。'] },
      { ...meaning, wrong: ['明天买票。', '明天买票', '今天卖票。'] },
      { ...meaning, wrong: ['明天买票。', '在车站卖票。'] },
      { ...meaning, why: '解释中塞入トロント。' },
      null,
      { n: 'bad' },
    ];
    expect(response.parse({ items: invalid })).toEqual(paper);
    expect(response.parse({ items: [...invalid, gap, gap, meaning] }).aiCount).toBe(2);
  });
});
