import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, StandardFonts, grayscale, type PDFPage } from 'pdf-lib';
import decompress from 'woff2-encoder/decompress';
import { course, skills, dataTable, taskInstruction } from '@/lib/english-classroom/course';
import { sheetId, type Sheet } from '@/lib/english-classroom/practice';
import { letters } from '@/lib/english-classroom/ielts';

export async function englishPdf(sheet: Sheet, teacher: boolean, woff: Uint8Array) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const cjk = await doc.embedFont(await decompress(woff), { subset: true });
  const glyphs = new Set(cjk.getCharacterSet());
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [width, height] = PageSizes.A4;
  const start = 45,
    end = width - start;
  const limit = height - 57;
  const id = sheetId(sheet);
  const lessons = course(sheet.track);
  const exam = sheet.parts.some((part) => lessons.find((l) => l.id === part.id)?.exam);
  const subtitle = `${exam ? sheet.track : 'General English'}   /   Set ${sheet.variant}   /   ${id}`;
  doc.setTitle(
    `English practice   /   ${teacher ? 'Teacher notes' : 'Student copy'}   /   ${subtitle}`,
  );
  let page: PDFPage,
    y = 0;
  function line(top: number, from = start, to = end, tone = 0.69) {
    page.drawLine({
      start: { x: from, y: height - top },
      end: { x: to, y: height - top },
      thickness: 0.6,
      color: grayscale(tone),
    });
  }
  function draw(s: string, x: number, top: number, size: number, strong = false, tone = 0.09) {
    for (const run of s.match(/[ -~]+|[^ -~]+/gu) ?? []) {
      const font = /^[ -~]/.test(run) ? (strong ? bold : regular) : cjk;
      page.drawText(run, { x, y: height - top, font, size, color: grayscale(tone) });
      x += font.widthOfTextAtSize(run, size);
    }
  }
  function addPage() {
    page = doc.addPage(PageSizes.A4);
    draw(
      teacher ? 'ENGLISH    /    TEACHER NOTES' : 'ENGLISH    /    PRACTICE',
      start,
      43,
      11,
      true,
    );
    draw(subtitle, end - 206, 43, 9.5);
    line(52, start, end, 0.16);
    y = 74;
  }
  function room(n: number) {
    if (y + n > limit) addPage();
  }
  function wrap(s: string, size: number, inset: number, strong: boolean) {
    const rows: string[] = [];
    const text = s
      .replace(/\t/g, ' ')
      .replace(/\u3000/g, ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/[–—―]/gu, '-')
      .replace(/…/gu, '...')
      .replace(/£/gu, 'GBP ')
      .replace(/€/gu, 'EUR ')
      .replace(/[•◦]/gu, '·')
      .replace(/\r/g, '');
    const latin = strong ? bold : regular;
    for (const paragraph of text.split('\n')) {
      let row = '',
        w = 0;
      const space = end - start - inset;
      for (const part of paragraph.match(/[!-~]+|./gu) ?? []) {
        const english = /^[ -~]/.test(part);
        if (!english && !glyphs.has(part.codePointAt(0)!)) continue;
        const pieces = english && latin.widthOfTextAtSize(part, size) > space ? [...part] : [part];
        for (const word of pieces) {
          const a = (english ? latin : cjk).widthOfTextAtSize(word, size);
          if (w + a > space && row) {
            rows.push(row.trimEnd());
            w = 0;
            row = '';
          }
          if (word === ' ' && !row) continue;
          row += word;
          w += a;
        }
      }
      rows.push(row.trimEnd());
    }
    return rows;
  }
  function paragraph(s: string, size = 11.5, inset = 0, strong = false, after = 7) {
    const rows = wrap(s, size, inset, strong);
    const step = size * 1.48;
    if (rows.length * step < limit - 90) room(rows.length * step);
    for (const row of rows) {
      room(step);
      draw(row, start + inset, y, size, strong);
      y += step;
    }
    y += after;
  }
  function chart(table: NonNullable<ReturnType<typeof dataTable>>) {
    const width = end - start;
    const cols = table.rows[0].length;
    const first = width * 0.34;
    const other = (width - first) / (cols - 1);
    const rows = table.rows.map((row, index) => {
      const cells = row.map((value, j) =>
        wrap(value, 10.5, width - (j === 0 ? first : other) + 16, index === 0),
      );
      return { cells, h: 9 + 14 * Math.max(...cells.map((c) => c.length)) };
    });
    function renderRow(row: (typeof rows)[number], heading: boolean) {
      let x = start;
      row.cells.forEach((cell, j) => {
        const w = j === 0 ? first : other;
        page.drawRectangle({
          x,
          y: height - y - row.h,
          width: w,
          height: row.h,
          borderColor: grayscale(0.6),
          borderWidth: 0.5,
          color: grayscale(heading ? 0.93 : 1),
        });
        cell.forEach((s, k) => draw(s, x + 8, y + 15 + k * 14, 10.5, heading));
        x += w;
      });
      y += row.h;
    }
    room(Math.min(limit - 80, 30 + rows.reduce((sum, row) => sum + row.h, 0)));
    paragraph(table.title, 11.5, 0, true, 0);
    for (const [index, row] of rows.entries()) {
      if (index && y + row.h > limit) {
        addPage();
        renderRow(rows[0], true);
      }
      renderRow(row, index === 0);
    }
    y += 21;
  }
  addPage();
  if (!teacher) {
    draw('Name', start, y, 11, true);
    line(y + 2, start + 41, start + 256);
    draw('Date', end - 182, y, 11, true);
    line(y + 2, end - 148, end);
    y += 33;
  }
  let number = 0;
  for (const [i, part] of sheet.parts.entries()) {
    const lesson = lessons.find((l) => l.id === part.id)!;
    const u = part.pack.exercise
      ? { ...lesson, skill: part.pack.exercise.mode, exam: undefined, minWords: undefined }
      : lesson;
    const { source, items } = part.pack;
    const listen = u.skill === 'listening';
    const material = listen && !teacher ? 'Listen to the recording or to your teacher.' : source;
    const table = !listen && dataTable(material);
    const h = table
      ? 40 + table.rows.length * 23
      : material
        ? wrap(material, 11.5, 0, false).length * 17.1 + 8
        : 0;
    if (i > 0 && !teacher && u.minWords) addPage();
    const group = u.skill === 'reading' ? 110 + items.length * (teacher ? 95 : 78) : 140;
    room(Math.min(limit - 80, group + h));
    paragraph(
      `${i + 1}    /    ${u.level}    ${skills[u.skill]}     ${u.module} · ${u.title}`,
      12,
      0,
      true,
      0,
    );
    y += 8;
    line(y, start, end, 0.3);
    y += 19;
    if (u.exam)
      paragraph(
        `${u.exam}${u.minWords ? '    /    At least ' + u.minWords + ' words    /    ' + (u.minWords === 150 ? '20' : '40') + ' minutes' : ''}`,
        10,
        0,
        true,
      );
    paragraph(part.pack.task ?? u.task, 10.5);
    if (!part.pack.exercise && taskInstruction(u)) paragraph(taskInstruction(u), 10.5);
    if (table) chart(table);
    else if (material) paragraph(listen && teacher ? 'Transcript\n' + source : material);
    const common =
      items[0].bank &&
      items.every((q) => q.bank && q.choices?.join('\n') === items[0].choices?.join('\n'))
        ? items[0].choices
        : undefined;
    if (common && !teacher && !common.every((v, i) => v === letters[i])) {
      paragraph('Matching options', 11, 0, true);
      common.forEach((v, i) => paragraph(letters[i] + '.   ' + v, 11, 12, false, 2));
    }
    for (const q of items) {
      number++;
      const tileBank =
        q.tiles?.length && !teacher
          ? `\nChunks:   [ ${q.tiles.join(' ]   /   [ ')} ]`
          : '';
      const stem = `${number}.   ${q.kind === 'multi' ? 'Choose TWO. ' : ''}${q.prompt}${tileBank}`;
      const choices = common
        ? []
        : (q.choices?.map((v, j) => (v === letters[j] ? v : `${letters[j]}.   ${v}`)) ?? []);
      const options =
        choices.length && wrap(choices.join('          '), 11, 19, false).length === 1
          ? [choices.join('          ')]
          : choices;
      const letter = q.choices && letters[q.choices.indexOf(q.answer)];
      const answer =
        q.kind === 'multi'
          ? q.answer
              .split(', ')
              .map((key) => key + '. ' + q.choices![letters.indexOf(key)])
              .join(' / ')
          : letter && q.answer !== letter
            ? `${letter}   ${q.answer}`
            : q.answer;
      const extra = teacher ? [answer, q.why] : options;
      const needed =
        wrap(stem, 12, 0, true).length * 18 +
        extra.reduce((n, t) => n + wrap(t, 11, 19, false).length * 16.4 + 5, 0) +
        34;
      room(Math.min(needed, limit - 82));
      paragraph(stem, 12, 0, true);
      if (teacher) {
        paragraph(`${q.kind === 'open' ? 'Example / outline' : 'Answer'}     ${answer}`, 11, 19);
        paragraph(q.why, 10.5, 19);
      } else {
        for (const option of options) paragraph(option, 11, 19, false, 2);
        const lines =
          q.kind === 'open'
            ? u.minWords
              ? Math.ceil(u.minWords / 10) + 3
              : u.skill === 'speaking'
                ? 3
                : u.id === 'paragraph'
                  ? 9
                  : 6
            : 1;
        const spacing = u.minWords
          ? Math.max(18, Math.min(22, (limit - y) / lines - 0.1))
          : q.kind === 'open'
            ? 22
            : 18;
        for (let j = 0; j < lines; j++) {
          room(spacing);
          line(y + 7, start + 19, q.kind === 'choice' ? start + 122 : end);
          y += spacing;
        }
      }
      y += 10;
    }
  }
  doc.getPages().forEach((p, i, all) => {
    page = p;
    line(height - 46);
    draw('English practice     /     ' + id, start, height - 29, 9, false, 0.35);
    draw(`${i + 1}    /    ${all.length}`, end - 36, height - 29, 9, true);
  });
  return doc.save();
}

export async function downloadSheet(sheet: Sheet, teacher: boolean, signal: AbortSignal) {
  const response = await fetch(
    new URL(
      '@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2',
      import.meta.url,
    ),
    { signal },
  );
  if (!response.ok) throw new Error('Font unavailable');
  const bytes = await englishPdf(sheet, teacher, new Uint8Array(await response.arrayBuffer()));
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' }),
  );
  link.download = `English-${sheet.parts[0].id}-${sheetId(sheet)}-${teacher ? 'key' : 'student'}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
