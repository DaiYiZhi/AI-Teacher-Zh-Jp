import { orderedReasons } from './grammar-review';
import fontkit from '@pdf-lib/fontkit';
import {
  grayscale,
  PageSizes,
  PDFDocument,
  type PDFFont,
  type PDFPage,
  StandardFonts,
} from 'pdf-lib';
import decompress from 'woff2-encoder/decompress';
import type { LectureCourse } from './lecture-course';
import { questionLabels, type LecturePaper, type LectureQuestion } from './lecture-exercises';

export type Edition = 'student' | 'teacher';
type Face = 'ja' | 'zh' | 'number';
const [width, height] = PageSizes.A4;
const left = 44;
const right = width - left;
const body = right - left;
const bottom = height - 57;
const instructions = {
  reading: '正しい 読み方を 一つ 選ぶか、かなで 書いてください。',
  vocabulary: 'ことばの 意味や 書き方を 考えて 答えてください。',
  verb: '動詞の 形を 変えてください。',
  grammar: '（　）に 入る ことばを 一つ 選ぶか、書いてください。',
  context: '文を 読んで、いちばん いい 答えを 一つ 選んでください。',
};

// Choose page breaks between complete questions. Prefer whole sections and
// balanced pages. Only tighten the gaps when this actually saves a sheet.
function paginate(questions: LectureQuestion[], heights: number[], tight: boolean) {
  const heading = tight ? 28 : 34;
  const gap = tight ? 7 : 0;
  const length = questions.length;
  const cost = Array<number>(length + 1).fill(Infinity);
  const next = Array<number>(length);
  cost[length] = 0;
  for (let start = length - 1; start >= 0; start--) {
    let y = start === 0 ? 150 : 67;
    for (let i = start; i < length; i++) {
      if (i === start || questions[i].kind !== questions[i - 1].kind) y += heading;
      y += heights[i] - gap;
      if (y > bottom) break;
      const split = questions[i].kind === questions[i + 1]?.kind;
      const score = 1e6 + (bottom - y) ** 2 + (split ? 50000 : 0) + cost[i + 1];
      if (score < cost[start]) {
        cost[start] = score;
        next[start] = i + 1;
      }
    }
  }
  const breaks = new Set<number>();
  if (Number.isFinite(cost[0])) {
    for (let i = 0; i < length; i = next[i]) breaks.add(i);
  }
  return { breaks, gap, heading };
}

// Both editions use the same identifying code, even for an uncached AI paper.
export function paperCode(paper: LecturePaper) {
  let hash = 2166136261;
  for (const c of JSON.stringify(
    paper.questions.map((q) => [q.prompt.ja, q.prompt.zh, q.choices]),
  )) {
    hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function printable(s: string) {
  return s
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/⋯/gu, '…')
    .replace(/[⓪①②③④⑤⑥⑦⑧⑨]/gu, (c) => '(' + '⓪①②③④⑤⑥⑦⑧⑨'.indexOf(c) + ')')
    .replace(/→/gu, ' > ');
}

// Decode WOFF2 before subsetting. Passing compressed glyph tables straight to
// pdf-lib can leave valid Unicode text with invisible outlines when printed.
export async function renderLecturePdf(paper: LecturePaper, edition: Edition, woff2: Uint8Array[]) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts: PDFFont[] = [];
  for (const bytes of woff2)
    fonts.push(await pdf.embedFont(await decompress(bytes), { subset: true }));
  const sets = fonts.map((f) => new Set(f.getCharacterSet()));
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const teacher = edition === 'teacher';
  const { questions, theme, config, reviewCount } = paper;
  const code = paperCode(paper);
  const ref = `${config.unitId}    /    第 ${config.part} 课    /    第 ${config.variant} 卷`;
  const version = teacher ? '答案与解析' : '学生卷';
  pdf.setTitle(`${ref}   ${theme}   ${version}   ${code}`);
  pdf.setCreator('日语课堂');
  let page: PDFPage;
  function fontFor(char: string, face: Face) {
    if (face === 'number') return bold;
    const cp = char.codePointAt(0)!;
    const first = face === 'ja' ? 0 : 1;
    const i = sets[first].has(cp) ? first : sets.findIndex((set) => set.has(cp));
    if (i < 0) throw new Error(`印刷字体缺少「${char}」，请用浏览器打印。`);
    return fonts[i];
  }
  const widths = new Map<PDFFont, Map<string, number>>();
  function advance(c: string, face: Face, size: number) {
    const f = fontFor(c, face);
    if (!widths.has(f)) widths.set(f, new Map());
    const cache = widths.get(f)!;
    if (!cache.has(c)) cache.set(c, f.widthOfTextAtSize(c, 1));
    return cache.get(c)! * size;
  }
  function measure(s: string, size: number, face: Face) {
    return Array.from(printable(s)).reduce((v, c) => v + advance(c, face, size), 0);
  }
  // All layout coordinates are in points, measured downwards from the top edge.
  function text(s: string, x: number, y: number, size: number, face: Face = 'zh', tone = 0.09) {
    let run = '';
    let font: PDFFont | undefined;
    function flush() {
      if (!run || !font) return;
      page.drawText(run, { x, y: height - y, font, size, color: grayscale(tone) });
      x += font.widthOfTextAtSize(run, size);
      run = '';
    }
    for (const c of printable(s)) {
      const f = fontFor(c, face);
      if (f !== font) flush();
      font = f;
      run += c;
    }
    flush();
  }
  function end(s: string, x: number, y: number, size = 9, face: Face = 'zh', tone = 0.26) {
    text(s, x - measure(s, size, face), y, size, face, tone);
  }
  function line(x: number, y: number, x2: number, tone = 0.65, thickness = 0.55) {
    page.drawLine({
      start: { x, y: height - y },
      end: { x: x2, y: height - y },
      color: grayscale(tone),
      thickness,
    });
  }
  function wrap(s: string, limit: number, size: number, face: Face) {
    const lines: string[] = [];
    let row = '',
      w = 0;
    for (const c of printable(s)) {
      const a = advance(c, face, size);
      if (row && w + a > limit) {
        let carry = '';
        if (/[、。，！？；：）」』】ぁぃぅぇぉゃゅょっー]/u.test(c) || /[（「『【]$/u.test(row)) {
          carry = row.slice(-1);
          row = row.slice(0, -1);
        }
        lines.push(row.trimEnd());
        row = carry;
        w = measure(carry, size, face);
      }
      if (c === ' ' && !row) continue;
      row += c;
      w += a;
    }
    if (row) lines.push(row);
    return lines;
  }
  function number(n: number, x: number, y: number) {
    page.drawRectangle({
      x,
      y: height - y - 16,
      width: 22,
      height: 16,
      borderColor: grayscale(0.25),
      borderWidth: 0.75,
    });
    text(String(n), x + 11 - measure(String(n), 10, 'number') / 2, y + 11.6, 10, 'number');
  }
  function identification() {
    text('姓名', right - 184, 83, 10);
    line(right - 155, 85, right, 0.4);
    text('日期', right - 184, 108, 10);
    line(right - 155, 110, right, 0.4);
  }
  function startPage(card = false) {
    page = pdf.addPage(PageSizes.A4);
    text('日本語', left, 42, 11, 'ja');
    text('大课练习', left + 45, 42, 10);
    end(`${ref}      ${card ? '答题卡' : version}`, right, 42, 9.5);
    line(left, 51, right, 0.13, 1.15);
    if (!card && pdf.getPageCount() > 1) return 67;
    text(
      card ? '解答用紙' : teacher ? '答案与解析' : '日本語 練習問題',
      left,
      86,
      22,
      teacher ? 'zh' : 'ja',
    );
    text(`${theme}　/　共 ${questions.length} 题`, left, 109, 11);
    if (card || !teacher) identification();
    else
      end(
        `本课 ${questions.length - reviewCount} 题　　前课复习 ${reviewCount} 题`,
        right,
        109,
        10,
      );
    const hint = card
      ? '选择题请涂满一个圆圈。填空题请在横线上工整书写。'
      : teacher
        ? '数字对应学生卷的选项序号。填空如列出多种写法，任选一种即可。'
        : '选择题每题只选一项。没有选项的题请用日语填写。请将答案写到末页答题卡上。';
    text(hint, left, 132, 10, 'zh', 0.25);
    return 150;
  }

  function heading(kind: LectureQuestion['kind'], n: number, y: number, continued: boolean) {
    page.drawRectangle({
      x: left,
      y: height - y - 21,
      width: 55,
      height: 21,
      color: grayscale(0.15),
    });
    text(`問題 ${n}`, left + 10, y + 14.5, 11, 'ja', 1);
    text(questionLabels[kind] + (continued ? '（续）' : ''), left + 65, y + 14.5, 11);
    if (!teacher) text(instructions[kind], left + 155, y + 14.5, 10.5, 'ja');
    line(left, y + 21, right, 0.25, 0.8);
  }

  // Measure the stem, instruction, and every row of choices as one block.
  // The student branch never draws solutions, explanations or live form state.
  function block(q: LectureQuestion, i: number) {
    const start = left + 33;
    const room = right - start;
    const draw: Array<(y: number) => void> = [(y) => number(i + 1, left, y)];
    let cursor = 0;
    function paragraph(s: string, size: number, face: Face, tone = 0.1, x = start, limit = room) {
      for (const row of wrap(s, limit, size, face)) {
        const dy = cursor + size;
        draw.push((y) => text(row, x, y + dy, size, face, tone));
        cursor += size * 1.48;
      }
    }
    if (teacher) {
      const answer = q.accept.join(' / ');
      const option = q.choices ? `${q.choices.indexOf(q.accept[0]) + 1}   ` : '';
      const lang = !q.choices || q.japaneseChoices || q.kind === 'grammar' ? 'ja' : 'zh';
      paragraph(option + answer, 12, lang, 0.04, start, room - 122);
      draw.push((y) =>
        end(`${q.unitId}   第 ${q.part} 课${q.ai ? '   AI' : ''}`, right, y + 11, 8.5),
      );
      cursor += 2;
      paragraph(q.explanation, 10, 'zh', 0.23);
      for (const r of orderedReasons(q))
        paragraph(
          r.index + '　' + r.choice + (r.correct ? '（符合）' : '（不适用）') + '　' + r.zh,
          9.5,
          'zh',
          0.18,
        );
    } else {
      const { ja, zh } = q.prompt;
      const reverse = zh.startsWith('根据中文选词。');
      const word = reverse ? zh.slice('根据中文选词。'.length) : ja;
      const simple = q.kind === 'reading' || reverse || zh === '选出本课词义。';
      const face = reverse ? 'zh' : 'ja';
      const short = measure(word, 13.5, face) < room - 185;
      paragraph(word, 13.5, face);
      if (
        ((q.kind === 'verb' && !q.ai) || zh === '选择对应的日语写法。') &&
        measure(word, 13.5, face) < 110
      ) {
        draw.push((y) => text(zh, start + 125, y + 12, 10, 'zh', 0.27));
      } else if (!simple) paragraph(zh, 10, 'zh', 0.27);
      if (!q.choices) {
        if (!short) cursor += 17;
        const baseline = short ? 15 : cursor - 4;
        draw.push((y) => line(right - 162, y + baseline, right, 0.45));
      } else {
        const lang = q.japaneseChoices || q.kind === 'grammar' ? 'ja' : 'zh';
        const size = lang === 'ja' ? 12 : 11;
        const widest = Math.max(...q.choices.map((s) => measure(s, size, lang))) + 28;
        const columns =
          widest <= room / q.choices.length ? q.choices.length : widest <= room / 2 ? 2 : 1;
        const step = room / columns;
        cursor += 3;
        for (let j = 0; j < q.choices.length; j += columns) {
          const top = cursor;
          let max = top;
          q.choices.slice(j, j + columns).forEach((choice, k) => {
            const x = start + step * k;
            draw.push((y) => text(String(j + k + 1), x, y + top + size, 10, 'number'));
            cursor = top;
            paragraph(choice, size, lang, 0.12, x + 16, step - 21);
            max = Math.max(max, cursor);
          });
          cursor = max;
        }
      }
    }
    return {
      height: cursor + (teacher ? 10 : 14),
      paint: (y: number) => draw.forEach((fn) => fn(y)),
    };
  }

  const blocks = questions.map(block);
  const heights = blocks.map((b) => b.height);
  const normal = paginate(questions, heights, false);
  const tight = paginate(questions, heights, true);
  if (!tight.breaks.size) throw new Error('题目过长，请使用浏览器打印。');
  const layout = !normal.breaks.size || tight.breaks.size < normal.breaks.size ? tight : normal;
  let y = 0;
  let group = 0;
  for (const [i, q] of questions.entries()) {
    const first = q.kind !== questions[i - 1]?.kind;
    if (first) group++;
    const b = blocks[i];
    const newPage = layout.breaks.has(i);
    if (newPage) y = startPage();
    if (first || newPage) {
      heading(q.kind, group, y, !first);
      y += layout.heading;
    }
    b.paint(y);
    y += b.height - layout.gap;
  }
  if (!teacher) {
    startPage(true);
    const rows = questions.length <= 12 ? questions.length : Math.ceil(questions.length / 2);
    const colWidth = rows === questions.length ? body : (body - 25) / 2;
    const step = Math.min(47, Math.floor((bottom - 195) / rows));
    for (const [i, q] of questions.entries()) {
      const row = i % rows;
      const x = left + Math.floor(i / rows) * (colWidth + 25);
      const base = 161 + row * step;
      if (!row) line(x, base, x + colWidth, 0.18, 1);
      number(i + 1, x + 4, base + step / 2 - 8);
      if (q.choices) {
        const gap = Math.min(56, (colWidth - 40) / 4);
        q.choices.forEach((_, j) => {
          const cx = x + 40 + gap * (j + 0.5);
          const cy = base + step / 2;
          page.drawCircle({
            x: cx,
            y: height - cy,
            size: 8.4,
            borderWidth: 0.75,
            borderColor: grayscale(0.3),
          });
          text(String(j + 1), cx - 2.8, cy + 3.5, 10, 'number', 0.32);
        });
      } else line(x + 42, base + step - 8, x + colWidth - 8, 0.43, 0.65);
      line(x, base + step, x + colWidth, 0.76);
    }
    const scoreY = 161 + rows * step + 32;
    text('答对', left, scoreY, 11);
    line(left + 30, scoreY + 1, left + 80, 0.33);
    text(`/  ${questions.length}  题`, left + 86, scoreY, 11);
    text('得分', right - 121, scoreY, 11);
    end('/  100', right, scoreY, 11);
    line(right - 91, scoreY + 1, right - 34, 0.33);
  }
  pdf.getPages().forEach((p, i, all) => {
    page = p;
    line(left, height - 46, right, 0.5);
    text(`${config.unitId}     /     ${code}`, left, height - 30, 9, 'number', 0.32);
    end(`${i + 1}   /   ${all.length}`, right, height - 30, 9, 'number');
  });
  return pdf.save();
}

/**
 * Render an A4 searchable Masterclass Board Handout PDF (一页/两页大课板书讲义):
 * covers Chapter Map, Inflection Warmup Matrix, Core Particle-Bound Vocab Blocks,
 * 4-POS Grammar Connection Blackboards, and the Full Situational Dialogue.
 */
export async function renderLectureHandoutPdf(course: LectureCourse, woff2: Uint8Array[]) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts: PDFFont[] = [];
  for (const bytes of woff2)
    fonts.push(await pdf.embedFont(await decompress(bytes), { subset: true }));
  const sets = fonts.map((f) => new Set(f.getCharacterSet()));
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const safeText = (s: string) =>
    printable(s)
      .replace(/[⚠️⭕❌★]/gu, '')
      .replace(/[・]/gu, ' / ');

  function fontFor(char: string, face: Face) {
    if (face === 'number') return bold;
    const cp = char.codePointAt(0)!;
    const first = face === 'ja' ? 0 : 1;
    const i = sets[first].has(cp) ? first : sets.findIndex((set) => set.has(cp));
    return i >= 0 ? fonts[i] : fonts[0];
  }

  let page: PDFPage = pdf.addPage(PageSizes.A4);
  const measure = (s: string, size: number, face: Face) =>
    Array.from(safeText(s)).reduce(
      (acc, c) => acc + fontFor(c, face).widthOfTextAtSize(c, size),
      0,
    );

  function text(s: string, x: number, y: number, size: number, face: Face = 'zh', tone = 0.1) {
    let run = '';
    let font: PDFFont | undefined;
    const flush = () => {
      if (!run || !font) return;
      page.drawText(run, { x, y: height - y, font, size, color: grayscale(tone) });
      x += font.widthOfTextAtSize(run, size);
      run = '';
    };
    for (const c of safeText(s)) {
      const f = fontFor(c, face);
      if (f !== font) flush();
      font = f;
      run += c;
    }
    flush();
  }

  function end(s: string, x: number, y: number, size = 9, face: Face = 'zh', tone = 0.28) {
    text(s, x - measure(s, size, face), y, size, face, tone);
  }

  function hline(x: number, y: number, x2: number, tone = 0.65, thickness = 0.6) {
    page.drawLine({
      start: { x, y: height - y },
      end: { x: x2, y: height - y },
      color: grayscale(tone),
      thickness,
    });
  }

  function wrapLines(s: string, limit: number, size: number, face: Face) {
    const out: string[] = [];
    let row = '';
    let w = 0;
    for (const c of safeText(s)) {
      const a = fontFor(c, face).widthOfTextAtSize(c, size);
      if (row && w + a > limit) {
        out.push(row.trimEnd());
        row = '';
        w = 0;
      }
      if (c === ' ' && !row) continue;
      row += c;
      w += a;
    }
    if (row) out.push(row);
    return out;
  }

  const ref = `${course.unitId}   /   第 ${course.part} 讲（共 ${course.partCount} 讲）`;
  pdf.setTitle(`${course.unitId} 第${course.part}讲 大课板书讲义 ${course.unitTitle}`);
  pdf.setCreator('日语大课讲堂');

  function paintHeader(firstPage: boolean) {
    text('日本語', left, 42, 11, 'ja');
    text('大课板书讲义', left + 45, 42, 10);
    end(ref, right, 42, 9.5);
    hline(left, 51, right, 0.14, 1.15);
    if (!firstPage) return 70;
    text(course.moduleTitle, left, 76, 10.5, 'zh', 0.3);
    text(course.unitTitle, left, 100, 17, 'zh', 0.06);
    let y = 120;
    for (const lineStr of wrapLines(
      course.program?.design
        ? '本课目标　' + course.program.design.goalZh
        : `前置基本功：${course.warmup.prerequisitesZh}`,
      body,
      9.5,
      'zh',
    )) {
      text(lineStr, left, y, 9.5, 'zh', 0.25);
      y += 14;
    }
    hline(left, y + 2, right, 0.75, 0.5);
    return y + 18;
  }

  let y = paintHeader(true);
  function ensureRoom(needed: number) {
    if (y + needed > bottom) {
      page = pdf.addPage(PageSizes.A4);
      y = paintHeader(false);
    }
  }

  function sectionTitle(tag: string, title: string) {
    ensureRoom(38);
    page.drawRectangle({
      x: left,
      y: height - y - 18,
      width: 58,
      height: 18,
      color: grayscale(0.16),
    });
    text(tag, left + 8, y + 13, 9.5, 'zh', 1);
    text(title, left + 66, y + 13, 11, 'zh', 0.08);
    hline(left, y + 20, right, 0.3, 0.75);
    y += 32;
  }

  // 1. Inflection Warmup Matrix (or Beginner Onboarding Guide for N0-01..N0-09)
  const warmupBoard =
    course.warmup.inflectionTable.length === 0
      ? course.program?.topology?.warmupDiscourseBoard || course.warmup.onboardingBoard
      : undefined;
  if (warmupBoard) {
    sectionTitle('STEP 0', '零基础导入导学（本讲干嘛用 & 核心积木）');
    for (const tipLine of wrapLines(warmupBoard.registerTipZh, body - 6, 9.5, 'zh')) {
      ensureRoom(15);
      text(tipLine, left, y, 9.5, 'zh', 0.25);
      y += 14;
    }
    y += 4;
    for (const p of warmupBoard.paragraphs) {
      ensureRoom(32);
      text(p.ja, left + 6, y, 10.5, 'ja', 0.06);
      y += 14.5;
      const note = p.focusNoteZh ? `${p.zh}（${p.focusNoteZh}）` : p.zh;
      for (const nLine of wrapLines(note, body - 12, 9.2, 'zh')) {
        ensureRoom(14);
        text(nLine, left + 6, y, 9.2, 'zh', 0.28);
        y += 13.5;
      }
      y += 3;
    }
  } else {
    sectionTitle('STEP 0', '前置变形唤醒表（ます形 / て形 / た形 / ない形）');
    for (const row of course.warmup.inflectionTable.slice(0, 5)) {
      ensureRoom(22);
      text(`${row.word}（${row.reading}）`, left, y, 10.5, 'ja', 0.06);
      text(row.badgeZh, left + 128, y, 9, 'zh', 0.32);
      text(
        `${row.forms.polite}  /  ${row.forms.te}  /  ${row.forms.ta}  /  ${row.forms.nai}`,
        left + 252,
        y,
        10,
        'ja',
        0.12,
      );
      y += 17;
    }
  }
  y += 6;

  // 2. Core Vocab Blocks
  sectionTitle('STEP 1', '核心生词与助词绑定积木');
  const allVocab = course.vocab.clusters.flatMap((c) => c.items).slice(0, 14);
  for (const v of allVocab) {
    ensureRoom(20);
    text(`${v.word}（${v.reading}）`, left, y, 10.5, 'ja', 0.06);
    text(`${v.posBadgeZh} · ${v.meaningZh}`, left + 138, y, 9.5, 'zh', 0.22);
    end(v.collocation.ja, right, y, 10, 'ja', 0.12);
    y += 16.5;
  }
  y += 8;

  // 3. Grammar Blackboards
  sectionTitle('STEP 2', '核心句型与四词类接续红线');
  for (const g of course.grammar.points) {
    ensureRoom(68);
    text(`${g.order}. ${g.title}   [${g.structure}]`, left, y, 11, 'ja', 0.05);
    end(g.meaningZh, right, y, 9.5, 'zh', 0.22);
    y += 15;
    const connText = g.connectionMatrix.map((m) => `${m.pos}：${m.rule}`).join('  ｜  ');
    for (const rLine of wrapLines(connText, body - 10, 9.2, 'zh')) {
      ensureRoom(15);
      text(rLine, left + 8, y, 9.2, 'zh', 0.2);
      y += 13.5;
    }
    if (g.pitfallZh) {
      for (const pLine of wrapLines(`避坑：${g.pitfallZh}`, body - 10, 9.2, 'zh')) {
        ensureRoom(15);
        text(pLine, left + 8, y, 9.2, 'zh', 0.28);
        y += 13.5;
      }
    }
    for (const pair of g.comparisons ?? []) {
      const rows = [
        ...wrapLines('A　' + pair.left.ja + '　' + pair.left.zh, body - 18, 10, 'ja'),
        ...wrapLines('B　' + pair.right.ja + '　' + pair.right.zh, body - 18, 10, 'ja'),
        ...wrapLines('辨析　' + pair.differenceZh, body - 18, 10, 'zh'),
      ];
      ensureRoom(rows.length * 15 + 10);
      for (const line of rows) {
        text(line, left + 8, y, 9.7, 'zh', 0.16);
        y += 15;
      }
      y += 7;
    }
    for (const [i, ex] of g.examples.entries()) {
      const jp = wrapLines('例 ' + (i + 1) + '　' + ex.ja, body - 12, 10, 'ja');
      const cn = wrapLines('译　' + ex.zh, body - 12, 9.2, 'zh');
      ensureRoom((jp.length + cn.length) * 14 + 4);
      for (const line of jp) {
        text(line, left + 8, y, 10, 'ja', 0.08);
        y += 14;
      }
      for (const line of cn) {
        text(line, left + 8, y, 9.2, 'zh', 0.3);
        y += 14;
      }
      y += 4;
    }
  }

  // 4. Situational Dialogue
  sectionTitle('STEP 3', `应用课文：${course.dialogue.title}`);
  for (const turn of course.dialogue.lines) {
    ensureRoom(42);
    for (const jLine of wrapLines(`${turn.speaker}：${turn.ja}`, body, 10.5, 'ja')) {
      text(jLine, left, y, 10.5, 'ja', 0.06);
      y += 15;
    }
    for (const zLine of wrapLines(`译：${turn.zh}（${turn.grammarNote}）`, body - 12, 9, 'zh')) {
      text(zLine, left + 12, y, 9, 'zh', 0.28);
      y += 13.5;
    }
    y += 4;
  }

  if (course.program) {
    const tasks = Object.values(course.program.tasks).filter(
      (t) => t.round === 'guided' || t.round === 'mixed' || t.round === 'speaking',
    );
    if (tasks.length) {
      sectionTitle('STEP 4', '课堂练习与情境回应');
      for (const [i, d] of tasks.entries()) {
        const jp = [d.partner?.ja, d.prompt.ja].filter(Boolean).join(' ');
        const rows = [
          ...wrapLines(String(i + 1) + '. ' + d.prompt.zh, body - 10, 9.5, 'zh'),
          ...wrapLines(jp, body - 10, 10, 'ja'),
          ...wrapLines(
            d.choices?.map((a, j) => j + 1 + '. ' + a).join('　') ||
              '_________________________________________',
            body - 10,
            10,
            'ja',
          ),
        ];
        ensureRoom(15 * rows.length + 10);
        for (const line of rows) {
          text(line, left + 5, y, 9.5, 'zh', 0.1);
          y += 15;
        }
        y += 8;
      }
    }
  }

  pdf.getPages().forEach((p, i, all) => {
    page = p;
    hline(left, height - 46, right, 0.5);
    text(`${course.unitId}   /   大课板书讲义`, left, height - 30, 9, 'zh', 0.32);
    end(`${i + 1}   /   ${all.length}`, right, height - 30, 9, 'number');
  });
  return pdf.save();
}
