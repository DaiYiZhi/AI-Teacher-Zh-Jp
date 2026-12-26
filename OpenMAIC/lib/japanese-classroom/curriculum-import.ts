import { z } from 'zod';
import { normalizeGuide, parseCurriculumGuide } from './curriculum-guide';

const reference = z.object({
  phonology: z.object({
    rows_hiragana: z.array(z.string()),
    special_morae: z.array(
      z.object({ name: z.string(), examples: z.array(z.string()), zh_tip: z.string() }),
    ),
    pitch_accent_note: z.string(),
  }),
  verb_group_rules: z.array(
    z.object({ group: z.string(), rule: z.string(), te_form_pattern: z.string() }),
  ),
  conjugation_examples: z.array(
    z.object({
      verbDictionaryForm: z.string(),
      reading: z.string(),
      meaning: z.string(),
      forms: z.record(z.string(), z.string()),
    }),
  ),
});

function foundationText(input: unknown) {
  const parsed = reference.safeParse(input);
  if (!parsed.success) throw new Error('N5-00 的语音或动词变形资料不完整。');
  const { phonology, verb_group_rules, conjugation_examples } = parsed.data;
  return [
    '# N5-00 · 基础查漏',
    '按需要一次只练一个发音或一种动词变形，不通讲整张表。',
    '## 五十音与特殊拍',
    ...phonology.rows_hiragana,
    ...phonology.special_morae.map((m) => [m.name, m.examples.join('、'), m.zh_tip].join(' · ')),
    phonology.pitch_accent_note,
    '## 动词分类与变形',
    ...verb_group_rules.map((g) => [g.group, g.rule, g.te_form_pattern].join(' · ')),
    ...conjugation_examples.map((v) =>
      [v.verbDictionaryForm, v.reading, v.meaning, ...Object.values(v.forms)].join(' | '),
    ),
  ].join('\n');
}

// Recognise canonical content, not filenames. A renamed bundled guide should
// resume the same unit, while an edited copy must keep the author's text.
export async function curriculumImport(
  name: string,
  source: string,
  lookup: (
    id: string,
  ) => Promise<{ unit: { unit_id: string }; partTitles?: string[]; guideDigest?: string }>,
) {
  if (/\.json$/i.test(name)) {
    let data;
    try {
      data = JSON.parse(source);
    } catch {
      throw new Error('JSON 格式不正确，请选择完整的课库单元文件。');
    }
    if (
      (data?.schema_version === 1 || data?.schema_version === 2) &&
      Array.isArray(data.units) &&
      data.total_units === data.units.length
    )
      return { kind: 'catalog' as const };
    if (data?.unit_id === 'N5-00')
      return { kind: 'reference' as const, source: foundationText(data) };
    if (
      typeof data?.unit_id !== 'string' ||
      !/^N[1-5]-\d{2}$/.test(data.unit_id) ||
      !Array.isArray(data.grammar) ||
      !Array.isArray(data.vocab)
    )
      throw new Error('这不是 JLPT 单元。请选择级别目录中的文件，例如 N4-01.json。');
    const loaded = await lookup(data.unit_id);
    if (JSON.stringify(data) !== JSON.stringify(loaded.unit))
      throw new Error('所选文件与当前课库的同名单元内容不同。请核对课库版本，避免覆盖已有进度。');
    return { kind: 'unit' as const, loaded };
  }
  if (/^protocol_id:\s*jp-zh-ai-teacher/m.test(source))
    throw new Error('这是通用授课规范，课堂会自动加载。请选择具体教案或单元文件。');
  const guide = parseCurriculumGuide(source);
  if (!guide) return { kind: 'custom' as const, source };
  const loaded = await lookup(guide.unitId).catch(() => null);
  if (loaded?.guideDigest && globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(normalizeGuide(source));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') === loaded.guideDigest)
      return { kind: 'unit' as const, loaded };
  }
  return { kind: 'guide' as const, source, plan: guide.plan };
}
