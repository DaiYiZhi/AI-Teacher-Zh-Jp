import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { extractText } from 'unpdf';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { POST } from '@/app/api/english-classroom/route';
import {
  course,
  levels,
  tracks,
  packSchema,
  skills,
  itemSchema,
} from '@/lib/english-classroom/course';
import { themes } from '@/lib/english-classroom/themes';
import {
  check,
  sheetId,
  words,
  localSheet,
  localPart,
  offlineAdvice,
  selectLessons,
  record,
  progressMap,
  progressBook,
  readProgress,
  writeProgress,
  generatedPack,
  authoringPlan,
  lexicon,
  storedSheet,
} from '@/lib/english-classroom/practice';
import { englishPdf } from '@/app/english/pdf';
const { callLLM } = vi.hoisted(() => ({ callLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));
const academic = course('Academic');
const general = course('General Training');
const unit = (id: string) => academic.find((l) => l.id === id)!;
const cfg = { id: 'first-numbers', track: 'Academic', variant: 1 };
beforeEach(() => {
  callLLM.mockReset();
});

describe('English learning sequence', () => {
  it('covers all skills at every stage with independently usable original material', () => {
    for (const track of tracks) {
      const all = course(track);
      expect(all).toHaveLength(1200);
      expect(new Set(all.map((l) => l.module)).size).toBe(106);
      expect(all.flatMap((l) => l.packs)).toHaveLength(2477);
      expect(all.flatMap((l) => l.packs.flatMap((p) => p.items))).toHaveLength(4278);
      expect(new Set(all.map((l) => l.id)).size).toBe(all.length);
      for (const [i, level] of levels.entries()) {
        const lessons = all.filter((l) => l.level === level);
        expect(lessons).toHaveLength([60, 100, 136, 172, 220, 244, 268][i]);
        expect(lessons.map((l) => l.number)).toEqual(lessons.map((_, i) => i + 1));
        for (const name of new Set(lessons.map((l) => l.module))) {
          const group = lessons.filter((l) => l.module === name);
          expect(new Set(group.map((l) => l.skill))).toEqual(new Set(Object.keys(skills)));
        }
        expect(new Set(lessons.map((l) => l.skill))).toEqual(new Set(Object.keys(skills)));
        expect(lessons.every((l) => !!l.exam === levels.indexOf(level) >= 3)).toBe(true);
      }
      for (const l of all) {
        expect(l.task.length, l.id).toBeGreaterThanOrEqual(16);
        expect(l.method.length, l.id).toBeGreaterThanOrEqual(20);
        expect(l.meaning).toMatch(/\p{Script=Han}/u);
        expect(l.contrast).not.toEqual(l.demo);
        expect(l.note).toMatch(/\p{Script=Han}/u);
        expect(l.packs.length).toBeGreaterThanOrEqual(2);
        expect(localPart(l, 0)).not.toEqual(localPart(l, 1));
        for (const p of l.packs) {
          packSchema.parse(p);
          if (l.skill === 'reading' || l.skill === 'listening')
            expect(p.source.length).toBeGreaterThan(0);
          for (const q of p.items) {
            expect(check(q, q.answer)).toBe(q.kind === 'open' ? null : true);
            if (q.kind === 'gap') expect([l.demo, l.contrast]).not.toContain(q.answer);
          }
        }
        const sheet = localSheet(track, [l], 17);
        expect(storedSheet.parse(sheet)).toEqual(sheet);
        expect(sheetId(sheet)).toEqual(sheetId(storedSheet.parse(sheet)));
        expect(localSheet(track, [l], 17)).toEqual(sheet);
      }
    }
  }, 20000);
  it('uses real words from each original passage for the two versions of the cloze exercises', () => {
    for (const level of levels)
      for (const [id, , , , material] of themes[level]) {
        expect(new Set(material.map((row) => row[1])).size).toBe(4);
        for (const [sentence, word] of material)
          expect(words(sentence.toLowerCase()), id).toContain(word.toLowerCase());
        for (const task of ['restore', 'notes']) {
          for (const pack of unit(id + '-' + task).packs)
            for (const q of pack.items) {
              const original = q.prompt.split('\n').at(-1)!.replace('___', q.answer);
              expect(
                material.some((row) => row[0].toLowerCase() === original.toLowerCase()),
                id + ' ' + q.prompt,
              ).toBe(true);
            }
        }
      }
  });
  it('distinguishes academic data and GT letters without changing the speaking or listening syllabus', () => {
    for (const [i, l] of academic.entries()) {
      const other = general[i];
      expect(other.id).toBe(l.id);
      if (
        l.id === 'task-one' ||
        (l.exam && l.id.endsWith('-message')) ||
        (l.skill === 'reading' && l.exam && l.id !== 'synthesis')
      )
        expect(other?.packs).not.toEqual(l.packs);
      else expect(other).toEqual(l);
    }
    expect(unit('task-one').minWords).toBe(150);
    expect(unit('essay').minWords).toBe(250);
    expect(unit('task-one').packs[1].source).toContain('|');
    expect(general.find((l) => l.id === 'task-one')!.packs[1].items[0].prompt).toContain('friend');
  });
  it('isolates progress and selects only attempted earlier work for review', () => {
    const p1 = record({}, 'first-numbers', true, true);
    const p2 = record(p1, 'essay', true);
    expect(progressMap.parse(p2)).toEqual(p2);
    expect(selectLessons('Academic', 'cafe', 'weak', p2).map((l) => l.id)).toEqual([
      'first-numbers',
    ]);
    expect(selectLessons('Academic', 'cafe', 'review', p2).map((l) => l.id)).toEqual([
      'first-numbers',
      'cafe',
    ]);
    const p3 = record(p2, 'first-numbers', false);
    expect(p3['first-numbers']).toEqual({ done: true, misses: 1, attempts: 2, review: false });
    expect(selectLessons('Academic', 'cafe', 'weak', p3)).toEqual([unit('cafe')]);
    expect(p1['first-numbers'].review).toBe(true);
    const mixed = record(p1, 'first-objects', false);
    expect(selectLessons('Academic', 'cafe', 'review', mixed).map((l) => l.id)).toEqual([
      'first-numbers',
      'cafe',
      'first-objects',
    ]);
  });
  it('keeps a module paper within the current topic, one practised lesson per skill and no future work', () => {
    let progress = {};
    for (const id of [
      'first-hello',
      'pets-detail',
      'pets-reply',
      'pets-locate',
      'pets-restore',
      'pets-speakers',
      'pets-present',
      'food-notes',
    ])
      progress = record(progress, id, false, true);
    const selected = selectLessons('Academic', 'pets-message', 'module', progress);
    expect(selected.map((l) => l.id)).toEqual([
      'pets-speakers',
      'pets-reply',
      'pets-locate',
      'pets-message',
    ]);
    expect(storedSheet.safeParse(localSheet('Academic', selected, 1)).success).toBe(true);
  });
  it('covers advanced evidence checks and separate full Task 1 workshops', () => {
    for (const track of tracks) {
      const lessons = course(track);
      const checks = lessons.filter((l) => l.exam && l.id.endsWith('-scope'));
      expect(checks).toHaveLength(74);
      for (const lesson of checks) {
        const pack = localPart(lesson, 0).pack;
        expect(new Set(pack.items.filter((q) => q.kind === 'choice').map((q) => q.answer))).toEqual(
          new Set(['TRUE', 'FALSE', 'NOT GIVEN']),
        );
        if (['C1', 'C2'].includes(lesson.level)) {
          expect(words(pack.source).length).toBeGreaterThan(80);
          expect(pack.source.split('\n\n')[1].toLowerCase()).toContain(pack.items[3].answer);
        }
        expect(localPart(lesson, 1).pack.task).not.toBe(lesson.task);
      }
      const taskOne = lessons.filter((l) => l.exam === 'Writing Task 1');
      expect(taskOne).toHaveLength(15);
      for (const lesson of taskOne) {
        expect(lesson.minWords).toBe(150);
        for (const p of lesson.packs) expect(p.source.includes('|')).toBe(track === 'Academic');
      }
    }
  });
  it('shares foundation work and keeps later tasks and weak points specific to each track', () => {
    const empty = progressBook.parse({ foundation: {}, Academic: {}, 'General Training': {} });
    const common = record({}, 'first-numbers', false, true);
    const a = writeProgress(
      empty,
      'Academic',
      record(common, 'task-one', true, true, ['Compare the two years.']),
    );
    const g = readProgress(a, 'General Training');
    expect(g).toEqual(common);
    const next = writeProgress(a, 'General Training', record(g, 'task-one', false, true));
    expect(readProgress(next, 'Academic')['task-one'].missed).toEqual(['Compare the two years.']);
    expect(readProgress(next, 'General Training')['task-one'].review).toBe(false);
    const ok = record(readProgress(next, 'Academic'), 'task-one', false);
    expect(ok['task-one'].missed).toBeUndefined();
    expect(authoringPlan('Academic', unit('first-numbers'), 2, true).track).toBeUndefined();
  });
  it('keeps judgement choices in standard order across variants', () => {
    for (const id of ['evidence', 'stance']) {
      const expected =
        id === 'evidence' ? ['TRUE', 'FALSE', 'NOT GIVEN'] : ['YES', 'NO', 'NOT GIVEN'];
      for (const i of [0, 1, 2])
        for (const item of localPart(unit(id), i).pack.items)
          expect(item.choices).toEqual(expected);
    }
  });
  it('only reuses vocabulary from the current lesson and practiced earlier lessons', () => {
    const lesson = unit('first-objects');
    expect(lexicon('Academic', lesson)).toContain('red');
    expect(lexicon('Academic', lesson)).not.toContain('room');
    const known = lexicon('Academic', lesson, ['first-numbers', 'cafe']);
    expect(known).toContain('room');
    expect(known).not.toContain('coffee');
    expect(known).not.toContain('morning');
    expect(authoringPlan('Academic', unit('interview'), 2, true).allowed).toBeUndefined();
  });
  it('normalizes simple answers and gives self-check prompts without inventing scores', () => {
    const q = unit('first-sentence').packs[0].items[1];
    expect(check(q, ' THIS is   a red bag! ')).toBe(true);
    expect(check(q, 'This is a blue bag.')).toBe(false);
    expect(check(q, ' Ｔｈｉｓ IS　a  RED bag 。')).toBe(true);
    expect(check({ ...q, answer: 'I’m ready.' }, "I'M  ready!")).toBe(true);
    expect(check({ ...q, answer: '17.5' }, '175')).toBe(false);
    expect(check({ ...q, answer: 'books' }, 'book')).toBe(false);
    expect(check(q, '')).toBe(false);
    const choice = unit('first-numbers').packs[0].items[0];
    expect(itemSchema.parse({ ...choice, answer: 'sAM.' }).answer).toBe('Sam');
    expect(itemSchema.safeParse({ ...choice, choices: ['Sam', 'ＳＡＭ!'] }).success).toBe(false);
    expect(itemSchema.safeParse({ ...q, answer: '...' }).success).toBe(false);
    const item = unit('essay').packs[0].items[0];
    expect(check(item, 'anything')).toBeNull();
    expect(words("It's a well-known fact.")).toHaveLength(4);
    const advice = offlineAdvice(unit('essay'), item, 'I think so.');
    expect(advice.tip).toContain('247');
    expect(advice.review).toBe(true);
    expect(advice.tip).not.toContain('分数');
  });
});

async function ask(body: object) {
  return POST(
    new NextRequest('http://localhost/api/english-classroom', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
}
describe('English teacher', () => {
  it('grades legacy objective submissions without resolving a model and only calls AI for a follow-up', async () => {
    const pack = unit(cfg.id).packs[0];
    const input = { ...cfg, action: 'coach', pack, history: [], ask: false };
    for (const [index, answer, review] of [
      [0, 'SAM', false],
      [0, 'Jo', true],
      [1, '３', false],
      [1, '13', true],
    ] as const) {
      const res = await ask({ ...input, index, answer });
      expect((await res.json()).result).toMatchObject({
        review,
        tip: pack.items[index].why,
        example: pack.items[index].answer,
      });
    }
    expect(callLLM).not.toHaveBeenCalled();
    const feedback = offlineAdvice(unit(cfg.id), pack.items[0], 'Jo');
    callLLM.mockResolvedValue({ text: JSON.stringify(feedback) });
    await ask({
      ...input,
      index: 0,
      ask: true,
      answer: '如何听出名字？',
      history: [{ student: 'PREVIOUS_PICK', advice: feedback, ask: false }],
    });
    expect(callLLM).toHaveBeenCalledOnce();
    expect(callLLM.mock.calls[0][0].prompt).not.toContain('PREVIOUS_PICK');
  });
  it('generates a governed explanation and question set together and rejects invalid material', async () => {
    const input = { ...cfg, action: 'generate', withGuide: true, review: false };
    const guide = {
      method: '听完第一句先标出人名，接着把房间号与其他数字分开，第二遍检查人名和数字是否对应。',
      demo: 'I am Sam.',
      meaning: '我是萨姆，名字跟在 am 后面。',
      contrast: 'I am Jo.',
      note: '把人名换成乔，前面两个词保持不变。',
    };
    const pack = {
      ...unit(cfg.id).packs[1],
      task: '先听一遍自我介绍，再按要求选名字和填写房间号。',
    };
    callLLM.mockResolvedValue({ text: JSON.stringify({ guide, pack }) });
    const res = await ask(input);
    expect((await res.json()).result).toEqual({ guide, pack });
    const plan = JSON.parse(callLLM.mock.calls[0][0].prompt);
    expect(plan).toMatchObject({ task: unit(cfg.id).task, module: unit(cfg.id).module });
    for (const invalid of [
      { guide: { ...guide, demo: 'An interstellar expedition.' }, pack },
      { guide, pack: { ...pack, items: [pack.items[0], { ...pack.items[1], answer: '' }] } },
      { guide, pack: { ...pack, task: undefined } },
    ]) {
      callLLM.mockResolvedValue({ text: JSON.stringify(invalid) });
      expect((await ask(input)).status).toBe(502);
    }
  });
  it('rejects unknown lessons, bogus references and unexpected exam types before calling a model', async () => {
    const request = { action: 'generate', ...cfg, review: true };
    expect((await ask({ ...request, id: 'N4-01' })).status).toBe(400);
    expect((await ask({ ...request, track: 'N5' })).status).toBe(400);
    expect(
      (
        await ask({
          ...request,
          action: 'coach',
          index: 3,
          pack: unit(cfg.id).packs[0],
          history: [],
          answer: 'Sam',
          ask: false,
        })
      ).status,
    ).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();
  });
  it('constrains beginner vocabulary and checks answer options, listening evidence and task types', () => {
    const plan = authoringPlan('Academic', unit('first-objects'), 1, false);
    const schema = generatedPack(plan);
    const next = unit('first-objects').packs[1];
    expect(schema.parse(next)).toEqual(next);
    expect(schema.safeParse({ ...next, source: 'A blue spaceship. A red bag.' }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...next, source: 'A red bag.' }).success).toBe(false);
    expect(
      schema.safeParse({ ...next, items: [{ ...next.items[0], answer: 'black' }, next.items[1]] })
        .success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...next,
        items: [{ ...next.items[0], choices: ['red', 'RED'] }, next.items[1]],
      }).success,
    ).toBe(false);
    const chart = generatedPack(authoringPlan('Academic', unit('task-one'), 1, true));
    expect(chart.safeParse(general.find((l) => l.id === 'task-one')!.packs[0]).success).toBe(false);
    expect(chart.safeParse(unit('task-one').packs[1]).success).toBe(true);
    expect(
      chart.safeParse({
        ...unit('task-one').packs[1],
        source: 'Visitors\nYear | 2019 | 2020\nMuseum | 100\nLibrary | 95 | 102',
      }).success,
    ).toBe(false);
    const listening = generatedPack(authoringPlan('Academic', unit('first-numbers'), 1, false));
    const pair = unit('first-numbers').packs[1];
    expect(
      listening.safeParse({ ...pair, items: [pair.items[0], { ...pair.items[1], answer: '3' }] })
        .success,
    ).toBe(false);
  });
  it('validates model output, shares only the selected task and carries the learner’s follow-up', async () => {
    callLLM.mockResolvedValue({ text: JSON.stringify(unit(cfg.id).packs[1]) });
    const generated = await ask({
      ...cfg,
      action: 'generate',
      review: true,
      missed: ['听到的房间号是多少？'],
      ledger: 'PRIVATE',
      history: ['PRIVATE'],
    });
    expect((await generated.json()).result).toEqual(unit(cfg.id).packs[1]);
    expect(callLLM.mock.calls[0][0].prompt).not.toContain('PRIVATE');
    expect(callLLM.mock.calls[0][0].prompt).toContain('听到的房间号是多少？');
    const advice = {
      tip: '注意主语和动词的对应。',
      example: 'My name is Jo.',
      followUp: 'And you?',
      review: false,
    };
    callLLM.mockResolvedValue({ text: JSON.stringify(advice) });
    const res = await ask({
      ...cfg,
      id: 'first-hello',
      action: 'coach',
      answer: '这里能用缩写吗？',
      ask: true,
      index: 0,
      pack: unit('first-hello').packs[0],
      history: [{ student: 'Hi, I am Jo.', advice, ask: false }],
    });
    expect((await res.json()).result).toEqual(advice);
    expect(callLLM.mock.calls[1][0].prompt).toContain('Hi, I am Jo.');
    expect(callLLM.mock.calls[1][0].system).toContain('禁止评价实际发音');
    callLLM.mockResolvedValue({ text: '{"source":"x","items":[]}' });
    expect((await ask({ ...cfg, action: 'generate', review: false })).status).toBe(502);
    callLLM.mockRejectedValue(new Error('offline'));
    expect((await ask({ ...cfg, action: 'generate', review: false })).status).toBe(503);
  });
});

describe('English paper', () => {
  it('prints an A4 handout with a matching key while keeping listening scripts and answers private', async () => {
    const sheet = localSheet('Academic', [unit('booking'), unit('task-one')], 1);
    const font = readFileSync(
      'node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
    );
    const student = await englishPdf(sheet, false, font);
    const key = await englishPdf(sheet, true, font);
    const text = (await extractText(student.slice())).text.join('\n');
    const solution = (await extractText(key)).text.join('\n');
    expect(text).toContain('At least 150 words');
    expect(text).toContain('ONE WORD OR A NUMBER');
    expect(text).toContain('Museum');
    expect(text).not.toContain('Friday');
    expect(solution).toContain('Friday');
    expect(solution).toContain('Transcript');
    expect(solution).toContain(sheetId(sheet));
    expect(text).toContain(sheetId(sheet));
    for (const page of (await PDFDocument.load(student)).getPages())
      expect([page.getWidth(), page.getHeight()]).toEqual(PageSizes.A4);
  }, 15000);
});
