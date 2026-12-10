import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  WidthType,
} from 'docx';

const source = new URL('../public/course-outlines/campus.md', import.meta.url);
const children = [];
let rows = [];
function finishTable() {
  if (!rows.length) return;
  children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
  rows = [];
}
for (const raw of (await readFile(source, 'utf8')).split(/\r?\n/)) {
  const line = raw.trim();
  if (line.startsWith('|')) {
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((s) => s.trim());
    if (cells.every((s) => /^:?-+:?$/.test(s))) continue;
    rows.push(
      new TableRow({
        tableHeader: !rows.length,
        children: cells.map((text) => new TableCell({ children: [new Paragraph(text)] })),
      }),
    );
    continue;
  }
  finishTable();
  if (!line) continue;
  if (line.startsWith('## '))
    children.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
  else if (line.startsWith('# '))
    children.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 }));
  else children.push(new Paragraph(line));
}
finishTable();
await writeFile(
  fileURLToPath(new URL('campus.docx', source)),
  await Packer.toBuffer(
    new Document({
      title: '校园里的日语',
      creator: 'OpenMAIC',
      sections: [{ children }],
    }),
  ),
);
