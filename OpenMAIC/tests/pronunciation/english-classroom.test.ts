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
  diagnoseObjectiveAttempt,
  lexicon,
  storedSheet,
  inferProgressLevel,
  validateGeneralizedSet,
} from '@/lib/english-classroom/practice';
import {
  buildLiveLessonPlan,
  buildRemediationTasks,
  evaluateEnglishGate,
  validateLiveGeneratedBundle,
} from '@/lib/english-classroom/live-lesson';
import {
  clearAllArchiveRecords,
  deleteArchiveRecord,
  exportArchiveJson,
  formatRecordMarkdown,
  getRecentArchivedTopics,
  importArchiveJson,
  listArchiveRecords,
  saveArchiveRecord,
  toggleStarArchiveRecord,
} from '@/lib/english-classroom/archive';
import { auditMcqQuality } from '@/lib/english-classroom/mcq-quality';
import { LISTENING_BANK } from '@/lib/english-classroom/listening-bank';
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
      expect(all.flatMap((l) => l.packs.flatMap((p) => p.items)).length).toBeGreaterThan(7500);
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
            expect(q.prompt).not.toContain('从原文抄出');
            expect(q.prompt).not.toContain('出现在哪里');
            if (q.kind === 'choice') {
              const isJudgement =
                q.choices!.includes('NOT GIVEN') &&
                (q.choices!.includes('TRUE') || q.choices!.includes('YES'));
              expect(q.choices!.length, `${l.id}: ${q.prompt}`).toBe(isJudgement ? 3 : 4);
            }
          }
        }
        const sheet = localSheet(track, [l], 17);
        expect(storedSheet.parse(sheet)).toEqual(sheet);
        expect(sheetId(sheet)).toEqual(sheetId(storedSheet.parse(sheet)));
        expect(localSheet(track, [l], 17)).toEqual(sheet);
      }
    }
  }, 20000);
  it('provides non-reused long listening scripts and multi-paragraph reading comprehension across every theme module', () => {
    for (const level of levels)
      for (const [id, , , , material] of themes[level]) {
        expect(new Set(material.map((row) => row[1])).size).toBe(4);
        for (const [sentence, word] of material)
          expect(words(sentence.toLowerCase()), id).toContain(word.toLowerCase());

        const listeningLessons = [
          unit(id + '-detail'),
          unit(id + '-speakers'),
          unit(id + '-notes'),
        ];
        const readingLessons = [
          unit(id + '-locate'),
          unit(id + '-context'),
          unit(id + '-scope'),
        ];
        const audioScripts = listeningLessons.flatMap((l) => l.packs.map((p) => p.source));
        const readingPassages = readingLessons.flatMap((l) => l.packs.map((p) => p.source));

        // Zero audio reuse across sibling listening lessons and zero overlap with reading passages
        expect(new Set(audioScripts).size, id + ' unique listening scripts').toBe(
          audioScripts.length,
        );
        for (const script of audioScripts) {
          expect(readingPassages).not.toContain(script);
        }
        for (const l of listeningLessons) {
          for (const p of l.packs) {
            expect(p.items.length, l.id).toBeGreaterThanOrEqual(5);
          }
        }
        for (const l of readingLessons) {
          for (const p of l.packs) {
            expect(p.source.split(/\n\s*\n/).length, l.id).toBeGreaterThanOrEqual(2);
            expect(p.items.length, l.id).toBeGreaterThanOrEqual(4);
          }
        }
        for (const p of unit(id + '-restore').packs) {
          expect(p.items).toHaveLength(4);
          expect(p.items.some((q) => Boolean(q.tiles?.length))).toBe(true);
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
    expect(check({ ...q, answer: 'I’m ready.' }, 'I am ready!')).toBe(true);
    expect(check({ ...q, answer: 'standardised' }, 'standardized')).toBe(true);
    expect(check({ ...q, answer: '17.5' }, '175')).toBe(false);
    expect(check({ ...q, answer: 'books' }, 'book')).toBe(false);
    expect(
      diagnoseObjectiveAttempt({ ...q, answer: 'books' }, 'book').nearMiss,
    ).toBe(true);
    expect(
      diagnoseObjectiveAttempt({ ...q, answer: 'books' }, 'book').socraticHint,
    ).not.toContain('books');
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
  it('checks the requested format before calling the model and repairs only invalid IELTS questions', async () => {
    const exercise = { mode: 'listening', material: 'announcement', question: 'form' };
    const request = {
      action: 'generalize',
      level: 'Pre-A1',
      mode: 'listening',
      track: 'Academic',
      exercise,
      itemCount: 4,
    };
    expect((await ask({ ...request, mode: 'reading' })).status).toBe(400);
    expect(
      (await ask({ ...cfg, action: 'author_live', id: 'first-objects', exercise })).status,
    ).toBe(400);
    expect(
      (
        await ask({
          ...cfg,
          action: 'generate',
          review: false,
          freeExam: true,
          exercise: { ...exercise, question: 'facts' },
        })
      ).status,
    ).toBe(400);
    expect(callLLM).not.toHaveBeenCalled();

    const source =
      'Welcome to our school shop. My name is Kim. The shop is on the first floor, next to the library. We are open on Monday. Please come to our desk at seven in the morning. You can bring a friend with you. Thank you for listening.';
    const items = ['Kim', 'first', 'Monday', 'seven'].map((answer, i) => ({
      kind: 'gap',
      prompt: ['Name', 'Floor', 'Day', 'Time'][i] + ': ___',
      answer,
      why: '根据录音填写。',
    }));
    const pack = { source, items };
    callLLM
      .mockResolvedValueOnce({
        text: JSON.stringify({
          topicTitle: '校园商店',
          difficultyNote: '听清时间和地点。',
          pack: { source, items: items.map((q, i) => (i === 1 ? { ...q, answer: 'second' } : q)) },
        }),
      })
      .mockResolvedValueOnce({ text: JSON.stringify({ items: [items[1]] }) });
    const response = await ask(request);
    expect(response.status).toBe(200);
    const { result, timing } = await response.json();
    expect(timing.attempts).toBe(2);
    expect(result.pack).toMatchObject({ ...pack, exercise });
    expect(JSON.parse(callLLM.mock.calls[1][0].prompt).questions).toHaveLength(1);

    callLLM.mockResolvedValueOnce({ text: JSON.stringify(pack) });
    const paper = await ask({
      ...cfg,
      action: 'generate',
      freeExam: true,
      review: false,
      exercise,
      itemCount: 4,
    });
    expect(paper.status).toBe(200);
    expect((await paper.json()).result.exercise).toEqual(exercise);
  });

  it('accepts stored long missed prompts and a complete model essay in one live lesson', async () => {
    const essay = 'Good public transport can improve access to education and work. '
      .repeat(26)
      .trim();
    const prompt = 'Discuss the benefits of public transport. '.repeat(10).trim();
    const pack = {
      source: '',
      items: [{ kind: 'open', prompt, answer: essay, why: '覆盖了教育与就业两个方面。' }],
    };
    callLLM.mockResolvedValue({
      text: JSON.stringify({
        topicTitle: '公共交通与机会',
        genreLabel: '议论文',
        primaryPack: pack,
      }),
    });
    const request = { ...cfg, id: 'essay', action: 'author_live', weakPrompts: [prompt] };
    const response = await ask(request);
    expect(response.status).toBe(200);
    expect((await response.json()).result.primaryPack.items[0].answer).toBe(essay);
    expect((await ask({ ...request, weakPrompts: ['x'.repeat(651)] })).status).toBe(400);
    expect(callLLM).toHaveBeenCalledOnce();
  });

  it('points a retry at the exact gap and accepts the recorded number thirty as 30', async () => {
    const source =
      'A: Welcome to the class. What is your name?\nB: My name is Kim.\nA: Is your room number thirteen?\nB: No, it is thirty. My desk is near the window.';
    const lesson = (number: string) => ({
      topicTitle: '确认新教室',
      genreLabel: '校园对话',
      primaryPack: {
        source,
        items: [
          { kind: 'gap', prompt: 'Name: ___', answer: 'Kim', why: '对方说了姓名。' },
          { kind: 'gap', prompt: 'Room: ___', answer: number, why: '要听改口后的数字。' },
          { kind: 'gap', prompt: 'Near the ___', answer: 'window', why: '注意最后一句。' },
        ],
      },
    });
    const draft = lesson('21');
    const correction = { items: [lesson('30').primaryPack.items[1]] };
    callLLM
      .mockResolvedValueOnce({ text: JSON.stringify(draft) })
      .mockResolvedValueOnce({ text: JSON.stringify(correction) });
    const response = await ask({ ...cfg, action: 'author_live' });
    expect(response.status).toBe(200);
    const { timing, result } = await response.json();
    expect(timing.attempts).toBe(2);
    expect(result).toEqual(lesson('30'));
    expect(JSON.parse(callLLM.mock.calls[1][0].prompt).questions).toMatchObject([
      { key: 'primaryPack.items.1', item: { answer: '21' } },
    ]);
    callLLM
      .mockResolvedValueOnce({ text: JSON.stringify(draft) })
      .mockResolvedValueOnce({ text: JSON.stringify({ items: [draft.primaryPack.items[1]] }) });
    const rejected = await ask({ ...cfg, action: 'author_live' });
    expect(rejected.status).toBe(502);
    expect((await rejected.json()).error).toContain('primaryPack.items.1.answer');
  });

  it('rejects truncated output even when the JSON parser can repair it', async () => {
    callLLM.mockResolvedValue({ text: '{"topicTitle":"unfinished"', finishReason: 'length' });
    const response = await ask({ ...cfg, action: 'author_live' });
    expect(response.status).toBe(502);
    expect((await response.json()).error).toContain('输出上限');
    expect(callLLM).toHaveBeenCalledTimes(2);
  });

  it('reports upstream model errors without leaking response bodies', async () => {
    callLLM.mockRejectedValue({ lastError: { statusCode: 429, message: 'private data' } });
    const response = await ask({ ...cfg, action: 'author_live' });
    expect(response.status).toBe(429);
    const message = await response.json();
    expect(message.errorCode).toBe('RATE_LIMITED');
    expect(message.error).not.toContain('private data');
  });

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
  it('supports high-freedom multi-question exam generation and live Scheme A 1-on-1 tutor turns', async () => {
    const freePlan = authoringPlan('Academic', unit('evidence'), 1, false, [], [], {
      freeExam: true,
      blueprint: 'long_reading',
      itemCount: 5,
      avoidSources: ['Old reused passage text that must be rejected.'],
    });
    const freeSchema = generatedPack(freePlan);
    const validExamPack = {
      task: '精读双段学术短文，完成五道阅读理解与证据核查题。',
      source:
        'Paragraph one presents a field study of twelve urban roof gardens monitored over two summer months in northern cities.\n\nParagraph two notes that night-time indoor temperatures and winter heating costs were not measured during the pilot phase.',
      items: [
        {
          kind: 'choice',
          prompt: 'What is the main purpose of the passage?',
          choices: [
            'To summarise a pilot study and its measurement scope',
            'To show winter heating costs dropped across northern cities',
            'To compare summer monitoring with a twelve-year baseline',
            'To argue roof gardens lower night-time indoor temperatures',
          ],
          answer: 'To summarise a pilot study and its measurement scope',
          why: '全文第一段介绍试点观测，第二段指出未测量范围。',
        },
        {
          kind: 'choice',
          prompt: 'Twelve urban roof gardens were monitored in summer.',
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'TRUE',
          why: '第一段明确提及 twelve urban roof gardens monitored over two summer months。',
        },
        {
          kind: 'choice',
          prompt: 'Winter heating costs decreased significantly.',
          choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
          answer: 'NOT GIVEN',
          why: '第二段说明冬季供暖成本未被测量。',
        },
        {
          kind: 'gap',
          prompt: 'Night-time indoor ___ were not measured. (ONE WORD)',
          answer: 'temperatures',
          why: '定位第二段 night-time indoor temperatures。',
        },
        {
          kind: 'choice',
          prompt: 'Why does the writer include the second paragraph?',
          choices: [
            'To define the boundaries of what the pilot data can show',
            'To explain why northern cities recorded higher winter heating bills',
            'To summarise extra readings gathered over two summer months',
            'To link indoor night-time warmth directly to roof garden design',
          ],
          answer: 'To define the boundaries of what the pilot data can show',
          why: '第二段界定试点数据的适用边界。',
        },
      ],
    };
    expect(freeSchema.safeParse(validExamPack).success).toBe(true);
    // Rejects 2-option lazy MCQs in freeExam mode
    expect(
      freeSchema.safeParse({
        ...validExamPack,
        items: [
          { ...validExamPack.items[0], choices: ['To summarise a pilot study and its measurement scope', 'Other'] },
          ...validExamPack.items.slice(1),
        ],
      }).success,
    ).toBe(false);

    // Scheme A Live 1-on-1 Tutor: skill-dedicated structures (no forced listening/grammar before reading!)
    const readingLive = buildLiveLessonPlan(unit('evidence'), 'Academic', 0);
    expect(readingLive.tasks[0]!.card.kind).toBe('reading');
    expect(readingLive.tasks.some((t) => t.card.kind === 'listening')).toBe(false);

    const listeningLive = buildLiveLessonPlan(unit('booking'), 'Academic', 0);
    expect(listeningLive.tasks[0]!.card.kind).toBe('listening');
    expect(listeningLive.tasks.some((t) => t.card.kind === 'reading')).toBe(false);
    const listeningAudios = new Set(
      listeningLive.tasks
        .map((t) => t.card.audioText)
        .filter((v): v is string => Boolean(v)),
    );
    expect(listeningAudios.size).toBeGreaterThanOrEqual(2);

    const speakingLive = buildLiveLessonPlan(unit('interview'), 'Academic', 0);
    expect(speakingLive.tasks.some((t) => t.card.kind === 'reading')).toBe(false);
    expect(speakingLive.tasks.some((t) => t.card.kind === 'listening')).toBe(false);

    const writingLive = buildLiveLessonPlan(unit('task-one'), 'Academic', 0);
    expect(writingLive.tasks[0]!.card.kind).toBe('board');
    expect(writingLive.tasks.some((t) => t.card.kind === 'listening')).toBe(false);

    const livePlan = listeningLive;
    expect(livePlan.tasks.length).toBeGreaterThanOrEqual(8);
    const passOutcomes: Record<string, 'open_pass' | 'first_try_pass'> = Object.fromEntries(
      livePlan.tasks.map((t) => [
        t.id,
        t.card.item?.kind === 'open' ? ('open_pass' as const) : ('first_try_pass' as const),
      ]),
    );
    expect(evaluateEnglishGate(livePlan, passOutcomes, 0).decision).toBe('PASS');
    const holdGate = evaluateEnglishGate(livePlan, {}, 0);
    expect(holdGate.decision).toBe('HOLD');
    expect(
      buildRemediationTasks(unit('booking'), livePlan, holdGate.weakestDimension, 1),
    ).toHaveLength(1);

    const turnReply = {
      en: 'Actually, check whether Monday was already full.',
      zh: '注意录音里店员提到周一时的状态词，再排查看看。',
      correction: '',
      nativeUpgrade: '',
      masterySignal: 'not_yet',
      speakOrder: 'zh_first',
    };
    callLLM.mockResolvedValueOnce({ text: JSON.stringify(turnReply) });
    const turnRes = await ask({
      ...cfg,
      id: 'booking',
      action: 'turn',
      phase: 'listening',
      taskTitle: livePlan.tasks[0]!.title,
      taskGoal: livePlan.tasks[0]!.goal,
      card: livePlan.tasks[0]!.card,
      student: 'Monday',
      attemptCount: 1,
      eventType: 'socratic_miss',
      teachingMode: 'bilingual',
    });
    expect(turnRes.status).toBe(200);
    expect((await turnRes.json()).result.masterySignal).toBe('not_yet');

    // Open-world generalized listening & reading generation (no preset scenarios)
    const prog = record(
      record({}, 'booking', true, true, ['Check the revised appointment date']),
      'evidence',
      false,
      true,
    );
    const inferred = inferProgressLevel('Academic', prog, 'A1');
    expect(inferred.completedCount).toBe(2);
    expect(levels.indexOf(inferred.level)).toBeGreaterThanOrEqual(
      levels.indexOf(unit('evidence').level),
    );
    expect(inferred.weakPrompts).toContain('Check the revised appointment date');

    const genReading = {
      topicTitle: 'How coastal kelp farms buffer local ocean acidity',
      genreLabel: 'Popular science article',
      difficultyNote: 'B2 泛化精读：三段科普，正确项全同义改写，干扰项埋入原话词做范围/因果/时序微调。',
      pack: {
        task: '通读三段海洋生态科普短文，完成 3 道英文四选一与 2 道原词填空题。',
        source:
          'A. Along several cool-water coastlines, marine biologists have begun measuring water chemistry inside commercial kelp farms to see whether dense fronds can temporarily ease local ocean acidification. Because rapidly growing seaweed absorbs dissolved carbon dioxide during daylight photosynthesis, sensors placed among the lines often register slightly higher pH readings than instruments anchored two hundred metres outside the farm.\n\nB. However, researchers caution that these daytime gains do not automatically translate into permanent carbon storage. At night, respiration releases a portion of the gas back into surrounding currents, and strong tidal flushing can disperse the buffered water before nearby shellfish larvae benefit. Long-term trials therefore pair chemical sensors with shell-thickness checks on farmed oysters.\n\nC. Even with those limits, coastal planners view kelp corridors as a practical companion to emissions cuts rather than a replacement for them. Farms require no freshwater or fertiliser, and seasonal harvests supply food and bio-packaging while giving ecologists continuous baseline data across changing seasons. Several regional ports have now funded three-year monitoring grants so local harvesters and university laboratories can share open datasets.',
        items: [
          {
            kind: 'choice',
            prompt: 'Why does the writer mention measurements taken two hundred metres outside the farm?',
            choices: [
              'To establish a comparison point showing how local water readings differ',
              'To demonstrate that dense fronds permanently lower acidity across the bay',
              'To explain why commercial kelp farms rely on deeper coastal currents',
              'To argue that sensors inside the lines release dissolved carbon dioxide',
            ],
            answer: 'To establish a comparison point showing how local water readings differ',
            distractorNotes: {
              'To demonstrate that dense fronds permanently lower acidity across the bay': '原话词陷阱+范围偷换：原文强调 temporarily 且仅在局部。',
              'To explain why commercial kelp farms rely on deeper coastal currents': '原话词拼凑：文未提及海带养殖依赖深海洋流。',
              'To argue that sensors inside the lines release dissolved carbon dioxide': '因果/主体错位：释放气体的是海带夜间呼吸，不是传感器。',
            },
            why: '作者提及两百米外的传感器，是为了建立对照基线（comparison point），体现养殖区内部 pH 读数的局部差异。',
          },
          {
            kind: 'choice',
            prompt: 'What problem makes it hard to judge whether oysters truly gain from daytime pH changes?',
            choices: [
              'Water movement may carry improved chemistry away before young shellfish react',
              'Daylight photosynthesis fails to affect water chemistry near oyster lines',
              'Night-time respiration prevents chemical sensors from recording higher readings',
              'Harvesters decline to share baseline data with university laboratories',
            ],
            answer: 'Water movement may carry improved chemistry away before young shellfish react',
            distractorNotes: {
              'Daylight photosynthesis fails to affect water chemistry near oyster lines': '与A段反证矛盾：白天光合作用确实让内部 pH 略升。',
              'Night-time respiration prevents chemical sensors from recording higher readings': '因果扭曲：夜间呼吸会释放部分气体，并非导致传感器失灵。',
              'Harvesters decline to share baseline data with university laboratories': '与C段反证矛盾：港口拨款正是让双方共享开放数据。',
            },
            why: '同义改写定位B段：strong tidal flushing can disperse the buffered water before nearby shellfish larvae benefit。',
          },
          {
            kind: 'gap',
            prompt: 'Because moving currents sweep improved seawater away quickly, local marine life may miss out during periods of strong ___. (ONE WORD)',
            answer: 'flushing',
            why: '摘要改写对应B段：strong tidal flushing can disperse the buffered water before nearby shellfish larvae benefit。',
          },
          {
            kind: 'choice',
            prompt: 'How does paragraph C frame the policy role of coastal kelp corridors?',
            choices: [
              'As a secondary measure worth pairing with broader decarbonisation efforts',
              'As a way to replace emissions cuts across cool-water regional ports',
              'As a temporary project funded mainly through seasonal food and bio-packaging',
              'As a freshwater-intensive initiative awaiting three-year approval grants',
            ],
            answer: 'As a secondary measure worth pairing with broader decarbonisation efforts',
            distractorNotes: {
              'As a way to replace emissions cuts across cool-water regional ports': '范围与逻辑反转：原文是 rather than a replacement for them。',
              'As a temporary project funded mainly through seasonal food and bio-packaging': '张冠李戴：三年资助来自区域港口，食品与包装是季节性产出。',
              'As a freshwater-intensive initiative awaiting three-year approval grants': '事实反转：原文明确说 require no freshwater。',
            },
            why: '同义改写：a practical companion to emissions cuts 对应 pairing with broader decarbonisation efforts。',
          },
          {
            kind: 'gap',
            prompt: 'Cultivation runs cleanly without added irrigation or chemical ___. (ONE WORD)',
            answer: 'fertiliser',
            why: '摘要改写对应C段：Farms require no freshwater or fertiliser。',
          },
        ],
      },
    };
    const genSchema = validateGeneralizedSet('B2', 'reading', 5, []);
    expect(genSchema.safeParse(genReading).success).toBe(true);
    // Rejects duplicate topic in avoidTopics
    expect(
      validateGeneralizedSet('B2', 'reading', 5, ['How coastal kelp farms buffer local ocean acidity'])
        .safeParse(genReading).success,
    ).toBe(false);
    // Rejects Chinese MCQ choices at B2 in generalized reading mode
    expect(
      genSchema.safeParse({
        ...genReading,
        pack: {
          ...genReading.pack,
          items: [
            {
              ...genReading.pack.items[0]!,
              choices: ['提供局部对照基线', '证明海洋永久去酸', '依赖深层洋流', '改变传感器数值'],
              answer: '提供局部对照基线',
            },
            ...genReading.pack.items.slice(1),
          ],
        },
      }).success,
    ).toBe(false);
    // Rejects verbatim keyword-spotting giveaway (5+ word copied passage clause in answer)
    expect(
      genSchema.safeParse({
        ...genReading,
        pack: {
          ...genReading.pack,
          items: [
            {
              ...genReading.pack.items[0]!,
              choices: [
                'Because rapidly growing seaweed absorbs dissolved carbon dioxide',
                'It bans local oyster farming near cool ports',
                'It shifts regional grants toward inland farms',
                'It stops tidal storms along coastal piers',
              ],
              answer: 'Because rapidly growing seaweed absorbs dissolved carbon dioxide',
            },
            ...genReading.pack.items.slice(1),
          ],
        },
      }).success,
    ).toBe(false);
    // Rejects literal Ctrl+F gap prompt copied directly from passage at B2+
    expect(
      genSchema.safeParse({
        ...genReading,
        pack: {
          ...genReading.pack,
          items: [
            ...genReading.pack.items.slice(0, 2),
            {
              kind: 'gap',
              prompt: 'Strong tidal ___ can disperse the buffered water before nearby shellfish larvae benefit. (ONE WORD)',
              answer: 'flushing',
              why: 'literal cloze',
            },
            ...genReading.pack.items.slice(3),
          ],
        },
      }).success,
    ).toBe(false);
    // Rejects literal TRUE T/F/NG judgement copied from passage at B2+
    expect(
      genSchema.safeParse({
        ...genReading,
        pack: {
          ...genReading.pack,
          items: [
            {
              kind: 'choice',
              prompt: 'Rapidly growing seaweed absorbs dissolved carbon dioxide during daylight photosynthesis.',
              choices: ['TRUE', 'FALSE', 'NOT GIVEN'],
              answer: 'TRUE',
              why: 'literal true',
            },
            ...genReading.pack.items.slice(1),
          ],
        },
      }).success,
    ).toBe(false);
    // Rejects 4-word verbatim copy in B2+ MCQ answer
    expect(
      auditMcqQuality(
        genReading.pack.source,
        {
          kind: 'choice',
          prompt: 'What happens to seawater after sunset?',
          choices: [
            'It releases a portion of the gas back into surrounding currents',
            'It eliminates carbon dioxide across every regional coast',
            'It forces harvesters to pause seasonal food sales',
            'It prevents university laboratories from using sensors',
          ],
          answer: 'It releases a portion of the gas back into surrounding currents',
          why: 'test',
        },
        { checkParaphrase: true, level: 'B2' },
      ).ok,
    ).toBe(false);
    // Rejects asymmetric extreme modifiers & absurd distractors
    expect(
      auditMcqQuality(genReading.pack.source, {
        kind: 'choice',
        prompt: 'What does paragraph B conclude?',
        choices: [
          'Daytime gains may vary under shifting currents',
          'Night respiration never releases any gas into currents',
          'All shellfish farms are permanently immune to tides',
          'Every coastal grant completely ignores chemical sensors',
        ],
        answer: 'Daytime gains may vary under shifting currents',
        why: 'test',
      }).ok,
    ).toBe(false);
    expect(
      auditMcqQuality('', {
        kind: 'choice',
        prompt: '写作目的是什么？',
        choices: ['平衡介绍现象与条件', '彻底推翻早期结论', '只罗列财务数字', '忽略第二段限制'],
        answer: '平衡介绍现象与条件',
        why: 'test',
      }).ok,
    ).toBe(false);
    // Rejects glaring length giveaway
    expect(
      auditMcqQuality('', {
        kind: 'choice',
        prompt: 'Why was the trial delayed?',
        choices: [
          'Because coordinating bus schedules across primary schools and evening clubs required approval from transport offices',
          'Cost rose',
          'Rain fell',
          'Staff quit',
        ],
        answer:
          'Because coordinating bus schedules across primary schools and evening clubs required approval from transport offices',
        why: 'test',
      }).ok,
    ).toBe(false);

    // Audit all built-in listening scenarios and reading lessons for zero absurd/asymmetric/keyword-spotting giveaways
    const auditFailures: string[] = [];
    for (const sc of LISTENING_BANK) {
      for (const q of sc.items) {
        const res = auditMcqQuality(sc.source, q);
        if (!res.ok) auditFailures.push(`L:${sc.id}: ${res.reasons.join(',')} | ${q.answer}`);
      }
    }
    for (const track of tracks) {
      for (const l of course(track).filter((x) => x.skill === 'reading')) {
        for (const p of l.packs) {
          for (const q of p.items) {
            const res = auditMcqQuality(p.source, q, { checkParaphrase: true, level: l.level });
            if (!res.ok)
              auditFailures.push(`R:${track}/${l.id}: ${res.reasons.join(',')} | ${q.answer}`);
          }
        }
      }
    }
    expect(auditFailures).toEqual([]);

    callLLM.mockResolvedValueOnce({ text: JSON.stringify(genReading) });
    const genRes = await ask({
      ...cfg,
      id: 'evidence',
      action: 'generalize',
      mode: 'reading',
      level: 'B2',
      itemCount: 5,
      completedCount: 18,
      avoidTopics: ['Ancient Roman concrete recipes'],
      customInterest: 'marine ecology',
    });
    expect(genRes.status).toBe(200);
    const genJson = await genRes.json();
    expect(genJson.result.pack.items).toHaveLength(5);
    expect(genJson.result.topicTitle).toContain('kelp');

    // Full-lesson AI live authoring (`action: 'author_live'`) + persistent local archive
    const liveBundle = {
      topicTitle: '海带养殖走廊对近岸酸化的缓冲与监测局限',
      genreLabel: '海洋生态科普阅读',
      primaryPack: genReading.pack,
      vocabCards: [
        {
          term: 'disperse',
          gloss: '驱散、冲散',
          sentence: 'Strong tidal flushing can disperse the buffered water rapidly.',
          translation: '强劲的潮汐冲洗会迅速冲散缓冲后的海水。',
          distractors: ['accumulate', 'preserve', 'anchor'],
        },
        {
          term: 'companion',
          gloss: '配套补充手段',
          sentence: 'Planners view kelp corridors as a practical companion to emissions cuts.',
          translation: '规划者将海带走廊视为减排措施的实用配套手段。',
          distractors: ['obstacle', 'substitute', 'violation'],
        },
      ],
      exitItem: {
        kind: 'open' as const,
        prompt: '用 2 句自己的英语概括海带养殖场的白天化学作用与夜间/潮汐限制：',
        answer:
          'Kelp absorbs carbon dioxide during daylight, yet respiration and tides limit permanent local storage.',
        why: '涵盖白天缓冲与夜间/潮汐两层边界。',
      },
    };
    const evidenceUnit = unit('evidence');
    expect(
      validateLiveGeneratedBundle(evidenceUnit, 'Academic', []).safeParse(liveBundle).success,
    ).toBe(true);
    expect(
      validateLiveGeneratedBundle(evidenceUnit, 'Academic', [liveBundle.topicTitle]).safeParse(
        liveBundle,
      ).success,
    ).toBe(false);

    callLLM.mockResolvedValueOnce({
      text: JSON.stringify({
        ...liveBundle,
        vocabCards: [...liveBundle.vocabCards, ...liveBundle.vocabCards, liveBundle.vocabCards[0]],
        primaryPack: { ...liveBundle.primaryPack, task: '读短文，答题。' },
        secondaryPack: null,
        grammarTrap: null,
        roleplayTurns: null,
        scenarioZh: '',
      }),
    });
    const liveAuthorRes = await ask({
      id: 'evidence',
      track: 'Academic',
      variant: 1,
      action: 'author_live',
      avoidTopics: ['Old topic'],
      seed: 42,
      thinkingConfig: { mode: 'enabled', enabled: true, effort: 'low', budgetTokens: 1024 },
    });
    expect(liveAuthorRes.status).toBe(200);
    const authored = (await liveAuthorRes.json()).result;
    expect(authored.vocabCards).toHaveLength(4);
    expect(authored.primaryPack.task).toBeUndefined();
    const dynamicPlan = buildLiveLessonPlan(
      evidenceUnit,
      'Academic',
      1,
      undefined,
      undefined,
      authored,
    );
    expect(dynamicPlan.tasks[0]!.card.passage).toContain('commercial kelp farms');
    expect(
      dynamicPlan.tasks.some((t) => t.phase === 'vocab' && t.card.word === 'disperse'),
    ).toBe(true);
    expect(dynamicPlan.tasks.at(-1)!.card.item?.prompt).toContain('海带养殖场');

    // Local archive persistence, dedup topic list, starring, markdown & JSON export/import
    await clearAllArchiveRecords();
    const saved = await saveArchiveRecord({
      id: 'live-evidence-test-1',
      kind: 'live_lesson',
      track: 'Academic',
      level: 'B1',
      skill: 'reading',
      unitId: 'evidence',
      unitTitle: '单元 12 · 核对证据',
      topicTitle: liveBundle.topicTitle,
      genreLabel: liveBundle.genreLabel,
      aiGenerated: true,
      status: 'completed',
      scoreSummary: { correct: 5, total: 5, gate: 'PASS' },
      packs: [packSchema.parse(genReading.pack)],
      answers: { '0-2': 'flushing' },
      liveBundle: authored,
    });
    expect(saved.id).toBe('live-evidence-test-1');
    expect(await getRecentArchivedTopics()).toContain(liveBundle.topicTitle);
    expect(await toggleStarArchiveRecord(saved.id)).toBe(true);
    const md = formatRecordMarkdown((await listArchiveRecords())[0]!);
    expect(md).toContain(liveBundle.topicTitle);
    expect(md).toContain('flushing');
    const exported = await exportArchiveJson();
    await deleteArchiveRecord(saved.id);
    expect(await listArchiveRecords()).toHaveLength(0);
    expect(await importArchiveJson(exported)).toBe(1);
    expect((await listArchiveRecords())[0]!.starred).toBe(true);
    await clearAllArchiveRecords();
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
