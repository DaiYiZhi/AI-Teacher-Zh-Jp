import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractText } from 'unpdf';
import { englishPdf } from '@/app/english/pdf';
import { itemSchema, packSchema } from '@/lib/english-classroom/course';
import { check, selectLessons, storedSheet } from '@/lib/english-classroom/practice';
import {
  automatic,
  exerciseSchema,
  listeningMaterials,
  listeningQuestions,
  nextExercise,
  readingMaterials,
  readingQuestions,
  type Exercise,
} from '@/lib/english-classroom/ielts';
import { correctExercise, exercisePlan, plannedOutput } from '@/lib/english-classroom/ielts-author';

const lecture = { mode: 'listening', material: 'lecture', question: 'notes' } as const;
const headings = { mode: 'reading', material: 'article', question: 'headings' } as const;
const paragraphs = [
  'A boat takes families to the island early in the morning. The first boat leaves at seven and the last one at noon.',
  'Children often stop at a small farm to see the animals. They can feed the goats and play with the dogs.',
  'There is a tall tower on the hill. From the top you can see the whole town and the railway bridge.',
  'In the evening, everyone goes down to the beach to watch the sun go down before taking the bus home.',
];
const source = paragraphs.join('\n\n');
const why = '根据文中提供的细节作答。';
const choices = ['The boats', 'The cars', 'The railway', 'The hotel', 'The gardens'];
const multi = { kind: 'multi', prompt: 'Which two are mentioned?', answer: 'C,A', choices, why };
const titles = ['Ferry timetable', 'Meeting animals', 'A view from above', 'Sunset by the sea'];
const extraHeadings = ['A meal with friends', 'The price of tickets'];
const original = { source, extraHeadings, items: titles.map((answer) => ({ answer, why })) };
const gaps = ['island', 'goats', 'tower', 'beach'].map((answer, i) => ({
  kind: 'gap',
  prompt: 'Point ' + (i + 1) + ': ___',
  answer,
  why,
}));

function makeSchema(exercise: Exercise, count = 4) {
  return plannedOutput(packSchema, exercisePlan(exercise, 'Pre-A1', count), 'pack');
}

describe('selectable IELTS listening and reading', () => {
  it('rotates all materials and tasks independently and keeps a pinned preference', () => {
    for (const mode of ['listening', 'reading'] as const) {
      const questions = mode === 'reading' ? readingQuestions : listeningQuestions;
      const materials = mode === 'reading' ? readingMaterials : listeningMaterials;
      expect(questions.map((_, i) => nextExercise(mode, automatic, i).question)).toEqual(questions);
      expect(materials.map((_, i) => nextExercise(mode, automatic, i).material)).toEqual(materials);
      expect(nextExercise(mode, automatic, questions.length).question).toBe(questions[0]);
    }
    const pinned = {
      ...automatic,
      listening: { material: 'interview', question: 'auto' },
    } as const;
    expect(nextExercise('listening', pinned, 1)).toEqual({
      mode: 'listening',
      material: 'interview',
      question: 'matching',
    });
    expect(exerciseSchema.safeParse({ ...lecture, question: 'headings' }).success).toBe(false);
    expect(exerciseSchema.safeParse({ ...headings, material: 'tour' }).success).toBe(false);
    expect(
      selectLessons('Academic', 'first-numbers', 'current', {}, 'exam_mix').map((l) => l.skill),
    ).toEqual(['listening', 'reading']);
  });

  it('builds a single shuffled heading bank and rejects missing, duplicate and misaligned headings', () => {
    const schema = makeSchema(headings);
    const result = schema.parse(original);
    expect(result.source).toContain('[D] In the evening');
    expect(result.items.map((q) => q.prompt)).toEqual([
      'Paragraph A',
      'Paragraph B',
      'Paragraph C',
      'Paragraph D',
    ]);
    expect(result.items.map((q) => q.answer)).toEqual(titles);
    const bank = result.items[0].choices!;
    expect(bank).toHaveLength(6);
    expect(new Set(bank)).toEqual(new Set([...titles, ...extraHeadings]));
    expect(result.items.every((q) => q.bank && q.choices?.join() === bank.join())).toBe(true);
    expect(schema.safeParse({ ...original, extraHeadings: [titles[0], titles[1]] }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...original, extraHeadings: undefined }).success).toBe(false);
    expect(schema.safeParse({ ...original, source: paragraphs.join(' ') }).success).toBe(false);
    expect(
      schema.safeParse({ ...original, source: 'Text 1. ' + source + '\nText 2. A short note.' })
        .success,
    ).toBe(false);
  });

  it('scores exactly two distinct choices regardless of order, and rejects incomplete keys', () => {
    const item = itemSchema.parse(multi);
    expect(item.answer).toBe('A, C');
    expect(check(item, 'c，a')).toBe(true);
    for (const bad of ['A', 'A,A', 'A,D', 'C,Z', 'A,B,C']) expect(check(item, bad)).toBe(false);
    const schema = makeSchema({ ...lecture, question: 'multiple' });
    const items = gaps.map((q, i) => ({
      ...multi,
      prompt: 'Which two for group ' + i + '?',
      answer: ['A', 'C'],
    }));
    expect(schema.parse({ source, items }).items[0].answer).toBe('A, C');
    expect(
      schema.safeParse({ source, items: [{ ...multi, answer: 'D,F' }, ...items.slice(1)] }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        source,
        items: [{ ...multi, choices: choices.slice(0, 4) }, ...items.slice(1)],
      }).success,
    ).toBe(false);
  });

  it('keeps evidence, exact count, speaker and gap checks on a targeted retry', () => {
    const schema = makeSchema(lecture);
    const bad = { source, items: gaps.map((q, i) => (i === 1 ? { ...q, answer: 'missing' } : q)) };
    const parsed = schema.safeParse(bad);
    if (parsed.success) throw Error('invalid gap accepted');
    const correction = correctExercise(exercisePlan(lecture, 'Pre-A1', 4), 'pack')(
      bad,
      parsed.error,
    )!;
    expect(JSON.parse(correction.prompt).questions).toHaveLength(1);
    expect(
      schema.safeParse(correction.apply({ items: [{ ...gaps[1], answer: 'missing' }] })).success,
    ).toBe(false);
    expect(
      schema.parse(correction.apply({ items: [{ section: '', question: gaps[1] }] })).items[1]
        .answer,
    ).toBe('goats');
    expect(schema.safeParse({ source, items: gaps.slice(0, 3) }).success).toBe(false);
    expect(
      schema.safeParse({ source, items: [{ ...gaps[0], prompt: 'How?' }, ...gaps.slice(1)] })
        .success,
    ).toBe(false);
    const script = ['A', 'B', 'C', 'A', 'B', 'C']
      .map((id, i) => id + ': ' + paragraphs[i % 4])
      .join('\n');
    const discussion = makeSchema({ ...lecture, material: 'discussion' });
    expect(discussion.safeParse({ source, items: gaps }).success).toBe(false);
    expect(discussion.safeParse({ source: script, items: gaps }).success).toBe(true);
    expect(schema.safeParse({ source: script, items: gaps }).success).toBe(false);
  });

  it('distinguishes field labels, sentence gaps, short questions and ordered mixed tasks', () => {
    const field = { label: 'Island attraction', answer: 'tower', why };
    for (const question of ['notes', 'form'] as const) {
      const result = makeSchema({ ...lecture, question }).parse({
        source,
        items: [field, ...gaps.slice(1)],
      });
      expect(result.items[0].prompt).toBe('Island attraction: ___');
    }
    const questions = gaps.map((item, i) => ({ ...item, prompt: 'Where is location ' + i + '?' }));
    expect(
      makeSchema({ ...lecture, question: 'short' }).safeParse({ source, items: questions }).success,
    ).toBe(true);
    expect(
      makeSchema({ ...headings, question: 'sentence' }).safeParse({ source, items: questions })
        .success,
    ).toBe(false);
    const single = {
      kind: 'choice',
      prompt: 'Where do people go?',
      choices: choices.slice(0, 4),
      answer: 'A',
      why,
    };
    const result = makeSchema({ ...lecture, question: 'mixed' }, 3).parse({
      source,
      items: [single, multi, field],
    });
    expect(result.items.map((q) => q.kind)).toEqual(['choice', 'multi', 'gap']);
    expect(result.items[0].answer).toBe(choices[0]);
    expect(
      makeSchema({ ...headings, question: 'mixed' }, 3).safeParse({
        source,
        items: [single, multi, field],
      }).success,
    ).toBe(false);
  });

  it('builds distinct judgement, location and reusable matching choices', () => {
    const pack = (answers: string[]) => ({
      source,
      items: answers.map((answer, i) => ({ prompt: 'Statement ' + i, answer, why })),
    });
    for (const [question, answers] of [
      ['views', ['YES', 'NO', 'NOT GIVEN']],
      ['facts', ['TRUE', 'FALSE', 'NOT GIVEN']],
    ] as const) {
      const schema = makeSchema({ ...headings, question });
      expect(schema.parse(pack([...answers, answers[0]])).items[0].choices).toEqual(answers);
      expect(schema.safeParse(pack(Array(4).fill(answers[0]))).success).toBe(false);
    }
    const location = makeSchema({ ...headings, question: 'locate' }).parse(
      pack(['C', 'C', 'A', 'D']),
    );
    expect(location.items[0].choices).toEqual(['A', 'B', 'C', 'D']);
    const matching = makeSchema({ ...headings, question: 'matching' }).parse({
      ...pack(['A', 'A', 'C', 'D']),
      bank: titles,
    });
    expect(matching.items[0].answer).toBe(titles[0]);
    expect(matching.items[1].answer).toBe(titles[0]);
  });

  it('prints the bank once and protects the listening script even with a reading lesson anchor', async () => {
    const sheet = storedSheet.parse({
      track: 'Academic',
      variant: 1,
      parts: [
        {
          id: 'first-objects',
          ai: true,
          pack: {
            exercise: { ...lecture, question: 'multiple' },
            source: 'A confidential recording.',
            items: [multi],
          },
        },
        { id: 'first-objects', ai: true, pack: makeSchema(headings).parse(original) },
      ],
    });
    const font = readFileSync(
      'node_modules/@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
    );
    const pdf = async (teacher: boolean) =>
      (await extractText(await englishPdf(sheet, teacher, font))).text.join('\n');
    const student = await pdf(false);
    const teacher = await pdf(true);
    expect(student).toContain('Choose TWO');
    expect(student.match(/Ferry timetable/g)).toHaveLength(1);
    expect(student).not.toContain('confidential');
    expect(teacher).toContain('confidential');
    expect(teacher).toContain('A. The boats / C. The railway');
  }, 15000);
});
