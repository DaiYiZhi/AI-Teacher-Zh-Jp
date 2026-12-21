import { JSON_SCHEMA, load } from 'js-yaml';
import { z } from 'zod';
import { phases, plan, type Lesson, type Phase } from './lesson';

export class CurriculumGuideError extends Error {}

const header = z.object({
  lesson_id: z.string().regex(/^N[1-5]-L\d{2}$/),
  title: z.string().trim().min(1).max(180),
  lesson_count: z.number().int().min(1).max(64),
  pronunciation: z.object({ pass_threshold: z.number().int().min(50).max(100) }),
});

export function normalizeGuide(source: string) {
  return source
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

function plain(line: string) {
  return line
    .replace(/^[-\s]+/, '')
    .replace(/[*\x60]/g, '')
    .trim();
}

// Both the single-line N5 guide and the bulleted N4 guide describe P1–P7
// inside each lesson. Never count the phases or the unit heading as lessons.
export function parseCurriculumGuide(source: string) {
  const text = normalizeGuide(source);
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!front || !/^lesson_id:\s*["']?N[1-5]-L\d{2}/m.test(front[1])) return;
  let metadata;
  try {
    metadata = header.parse(load(front[1], { schema: JSON_SCHEMA }));
  } catch {
    throw new CurriculumGuideError(
      '精编教案的 YAML 头不完整，请检查课号、标题、课次数和跟读及格线。',
    );
  }
  const unitId = metadata.lesson_id.replace('-L', '-');
  const parts = [...text.matchAll(/^###\s+第\s*(\d+)\s*课\s*[·：:—-]\s*(.+)$/gm)].map(
    (match, index) => {
      const body = text.slice(match.index! + match[0].length).split(/^#{1,3}\s/m, 1)[0];
      const tasks = [
        ...body.matchAll(
          /(?:^|\s|。)(?:- *)?P([1-7])[ \t：:]+([\s\S]*?)(?=(?:\s|。)(?:- *)?P[1-7][ \t：:]|$)/g,
        ),
      ];
      if (
        Number(match[1]) !== index + 1 ||
        tasks.length !== phases.length ||
        tasks.some((m, i) => Number(m[1]) !== i + 1 || !plain(m[2]))
      ) {
        throw new CurriculumGuideError('请按课次排序，并为每课分别列出 P1 至 P7 的教学任务。');
      }
      const instructions = tasks.map((m) => plain(m[2]).replace(/。?$/, '。'));
      return {
        title: match[2].trim(),
        anchor: match[0].replace(/^###\s+/, ''),
        focus: [instructions[2], instructions[5], instructions[6]].join('').slice(0, 500),
        instructions,
      };
    },
  );
  if (parts.length !== metadata.lesson_count)
    throw new CurriculumGuideError(
      '教案声明的课次数和正文不一致，请核对「第 1 课 · 标题」等小标题。',
    );
  const boundaries = text.split(/^### 1\.2 .+$/m)[1]?.split(/^#{1,3} |^---/m)[0] ?? '';
  const rules = text.split(/^## 3\. .+$/m)[1]?.split(/^## |^---/m)[0] ?? '';
  const limits = boundaries
    .split('\n')
    .filter((l) => /^- /.test(l))
    .map(plain);
  const reading = text.split(/^### 4\.2 .+$/m)[1]?.split(/^### /m)[0] ?? '';
  const lines = reading
    .split('\n')
    .filter((l) => l.includes(' | '))
    .map((l) => {
      const [ja, kana, zh] = l.split(' | ').map((s) => s.trim());
      return { ja, kana, zh, speaker: '' };
    })
    .filter((l) => l.ja && l.kana && l.zh);
  return {
    unitId,
    parts,
    limits,
    lines,
    rules: rules
      .split('\n')
      .filter((l) => /^- /.test(l))
      .map((l) => plain(l.split('：')[0])),
    threshold: metadata.pronunciation.pass_threshold,
    plan: plan.parse({ title: metadata.title, lessons: parts }),
  };
}

export type CurriculumGuide = NonNullable<ReturnType<typeof parseCurriculumGuide>>;

export function guideOutline(guide: CurriculumGuide, part: number) {
  const selected = guide.parts[part - 1];
  if (!selected) throw new RangeError('教案里没有这个课次。');
  return [
    '# ' + guide.unitId + ' · ' + selected.anchor,
    '只执行本课的七个阶段。跟读及格线 ' + guide.threshold + ' 分。',
    ...selected.instructions.map((task, i) => 'P' + (i + 1) + ' ' + task),
    '## 本课边界',
    ...guide.limits,
    ...guide.rules,
  ].join('\n');
}

export const commonLimits = [
  '一次只教当前任务，提一个问题后等学生作答。不得提前讲后续课次或扩展成语法专题。',
  '只使用本课目标和已学基础词。生词先教读音、核心义和短搭配，辨认词不延伸造句。',
  '接受等价自然表达，每轮只纠正一至两处核心错误。支线简答一句后回到原题，不另开话题。',
];

export function applyGuide(material: Lesson, guide: CurriculumGuide, part: number): Lesson {
  const selected = guide.parts[part - 1];
  if (!selected) throw new RangeError('教案与单元的课次数不一致。');
  const title = guide.unitId + ' · ' + part + '/' + guide.parts.length + ' ' + selected.title;
  return {
    ...material,
    title: title.slice(0, 180),
    level: guide.unitId.slice(0, 2),
    part,
    partCount: guide.parts.length,
    passThreshold: guide.threshold,
    guardrails: [...commonLimits, ...guide.limits.slice(0, 3).map((s) => s.slice(0, 260))],
    goals: [selected.instructions[2].slice(0, 220), ...material.goals.slice(1)],
    sections: material.sections.map((section, i) => ({
      ...section,
      goal: selected.instructions[i].slice(0, 260),
    })),
  };
}

// Extract the actionable paragraphs from the trusted workspace document.
// Paths declared by an uploaded file are never opened on the server.
export function protocolRules(source: string, phase?: Phase) {
  const text = normalizeGuide(source);
  const rows = text.split('\n').filter((l) => /^\| P[1-7] /.test(l));
  const current = phase
    ? rows.filter((l) => l.startsWith('| P' + (phases.indexOf(phase) + 1) + ' '))
    : rows;
  const constraints = text.split(/^### 2\.1 .+$/m)[1]?.split(/^## 3\./m)[0] ?? '';
  const rules = constraints
    .split('\n')
    .filter((l) => /^\d+\. /.test(l))
    .map(plain);
  return [
    ...(rules.length ? rules : commonLimits),
    ...current.map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim())
        .join(' · '),
    ),
  ].join('\n');
}
