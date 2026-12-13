import { readFileSync } from 'node:fs';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { extractText } from 'unpdf';
import { it, expect, describe } from 'vitest';
import { loadLecture } from '@/lib/japanese-classroom/lecture-workspace';
import { paperCode, renderLecturePdf } from '@/lib/japanese-classroom/lecture-pdf';

const fonts = [
  'noto-serif-jp/files/noto-serif-jp-japanese-500-normal.woff2',
  'noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
].map((path) => readFileSync('node_modules/@fontsource/' + path));
const index = JSON.parse(readFileSync('../curriculum/index.json', 'utf8')).units;
const base = { unitId: 'N4-01', part: 1, count: 20, scope: 'lesson', variant: 1 } as const;

describe('lecture handouts', () => {
  it('exports searchable A4 sheets and a matching separate key, with no worked answers on the student copy', async () => {
    const { paper } = await loadLecture('..', index, base);
    const written = paper.questions.find((q) => !q.choices)!;
    written.explanation = '只有老师能看到的讲解。';
    written.accept = ['ひみつ'];
    const code = paperCode(paper);
    const student = await renderLecturePdf(paper, 'student', fonts);
    const teacher = await renderLecturePdf(paper, 'teacher', fonts);
    for (const bytes of [student, teacher]) {
      const doc = await PDFDocument.load(bytes);
      expect(doc.getTitle()).toContain(code);
      for (const page of doc.getPages())
        expect([page.getWidth(), page.getHeight()]).toEqual(PageSizes.A4);
    }
    const sheet = (await extractText(student)).text;
    expect(sheet).toHaveLength(3);
    expect(sheet.at(-1)).toContain('解答用紙');
    const text = sheet.join('\n');
    expect(text).toContain('日本語 練習問題');
    expect(text).toContain('说明情况与礼貌求助');
    expect(text).not.toContain(written.accept[0]);
    expect(text).not.toContain(written.explanation);
    expect(text).not.toContain('答案与解析');
    const key = (await extractText(teacher)).text.join('\n');
    expect(key).toContain('答案与解析');
    expect(key).not.toContain('解答用紙');
    expect(key).toContain(written.explanation);
    expect(key).toContain(written.accept[0]);
    const first = paper.questions.find((q) => q.choices)!;
    expect(key).toContain(`${first.choices!.indexOf(first.accept[0]) + 1} ${first.accept[0]}`);
    expect(sheet.every((page) => page.includes(code))).toBe(true);
    expect(key).toContain(code);
  }, 20000);

  it('keeps a short quiz on one question page and attaches a single response sheet even at 30 questions', async () => {
    for (const count of [10, 30] as const) {
      const { paper } = await loadLecture('..', index, {
        ...base,
        part: 2,
        scope: 'cumulative',
        count,
      });
      expect(paper.questions).toHaveLength(count);
      if (count === 30) {
        const long = paper.questions.find((q) => q.kind === 'context')!;
        long.prompt.ja = '学校で友達と話しました。'.repeat(7);
        long.choices = ['公園', '教室', '会社', '案内所'].map(
          (place) => place + 'で友達と一緒に日本語を勉強しました。'.repeat(2),
        );
        long.accept = [long.choices[1]];
      }
      const pages = (await extractText(await renderLecturePdf(paper, 'student', fonts))).text;
      if (count === 10) expect(pages).toHaveLength(2);
      else {
        const page = pages.find((s) => s.includes('学校で友達'))!;
        for (const place of ['公園', '教室', '会社', '案内所'])
          expect(page).toContain(place + 'で友達');
      }
      expect(pages.filter((s) => s.includes('解答用紙'))).toHaveLength(1);
      expect(pages.at(-1)?.replace(/\s+/gu, '')).toContain('/' + count + '题');
    }
  }, 20000);
});
