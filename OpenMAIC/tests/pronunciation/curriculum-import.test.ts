import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { curriculumImport } from '@/lib/japanese-classroom/curriculum-import';
import { parseCurriculumGuide } from '@/lib/japanese-classroom/curriculum-guide';
import { readOutlineFile } from '@/lib/japanese-classroom/outline-file';
import { loadWorkspaceUnit, teachingProtocol } from '@/lib/japanese-classroom/workspace-bridge';
import { lesson, outline, type Reply } from '@/lib/japanese-classroom/lesson';
import { partCount } from '@/lib/japanese-classroom/hour-lesson';
import { studyState } from '@/lib/japanese-classroom/study';
import {
  getShadowTarget,
  resolveTeachingTurn,
  suggestedMode,
} from '@/lib/japanese-classroom/stage-sync';

const read = (file: string) => readFileSync('../curriculum/' + file, 'utf8');
const lookup = async (id: string, part = 1) => {
  const result = await loadWorkspaceUnit(id, part, 'shared');
  if (!result) throw new Error('Unknown unit');
  return result;
};

describe('curriculum import and teaching scope', () => {
  it('can import and open every indexed lesson without AI or host progress', async () => {
    const { units } = JSON.parse(read('index.json'));
    for (const unit of units) {
      if (!unit.order) continue;
      const id = unit.unit_id;
      const file = unit.file.replace(/^curriculum\//, '');
      const raw = await readOutlineFile(new File([read(file)], file));
      const imported = await curriculumImport(file, raw, lookup);
      expect(imported.kind, id).toBe('unit');
      for (let i = 1; i <= partCount(unit.counts); i++) {
        const result = await lookup(id, i);
        expect(result.dueReviews).toEqual([]);
        expect(outline.safeParse(result.outlineText).success, id).toBe(true);
        const material = lesson.parse(result.instantLesson);
        expect(material.part).toBe(i);
        expect(material.guardrails?.length).toBeGreaterThanOrEqual(3);
      }
    }
  }, 30000);

  it.each([
    [
      'N5-01',
      'N5/lesson-01-self-introduction.md',
      '介绍与否定',
      '提问、话题与共同点',
      '五十音图',
      75,
    ],
    [
      'N4-01',
      'N4/lesson-01-explaining-and-asking-help.md',
      '解释处境与铺垫求助',
      '征求建议、请人帮忙与请求许可',
      '完整的敬语系统',
      80,
    ],
  ] as const)(
    'opens both parts of %s from a renamed guide and omits the other part',
    async (id, file, a, b, limit, threshold) => {
      const raw = read(file);
      const guide = parseCurriculumGuide(raw)!;
      expect(guide.parts.map((p) => p.title)).toEqual([a, b]);
      expect(guide.lines).toHaveLength(6);
      expect(guide.limits.join('')).toContain(limit);
      expect((await curriculumImport('教案.md', raw.replace(/\r?\n/g, '\r\n'), lookup)).kind).toBe(
        'unit',
      );
      const edited = await curriculumImport('教案.md', raw.replace(a, '改编任务'), lookup);
      expect(edited.kind).toBe('guide');
      for (const part of [1, 2]) {
        const { instantLesson, outlineText } = await lookup(id, part);
        const m = lesson.parse(instantLesson);
        expect(m.guardrails?.join('')).toContain(limit);
        expect(m.passThreshold).toBe(threshold);
        expect(m.sections.map((s) => s.goal)).toEqual(guide.parts[part - 1].instructions);
        expect(outlineText).toContain(part === 1 ? a : b);
        expect(outlineText).not.toContain(part === 1 ? b : a);
        expect(outlineText).not.toContain('放行后解锁的练习题清单');
        expect(outlineText).not.toContain('売ってしまわなきゃ');
      }
    },
  );

  it('recognizes JSON units, the index and reference, never opens a changed or unrelated file as a saved lesson', async () => {
    const name = '拷贝.JSON';
    const raw = await readOutlineFile(new File([read('N3/N3-01.json')], name));
    expect((await curriculumImport(name, raw, lookup)).kind).toBe('unit');
    expect((await curriculumImport('index.json', read('index.json'), lookup)).kind).toBe('catalog');
    const reference = await curriculumImport(name, read('N5/N5-00.json'), lookup);
    expect(reference.kind === 'reference' && reference.source).toContain('行って');
    expect(await loadWorkspaceUnit('N5-00')).toBeNull();
    await expect(curriculumImport(name, '{}', lookup)).rejects.toThrow('JLPT');
    const editedUnit = { ...JSON.parse(raw), title: '自定义标题' };
    await expect(curriculumImport(name, JSON.stringify(editedUnit), lookup)).rejects.toThrow('不同');
    for (const schema_version of [1, 2]) {
      const index = JSON.stringify({ schema_version, units: [], total_units: 0 });
      expect((await curriculumImport('index.json', index, lookup)).kind).toBe('catalog');
    }
    await expect(
      curriculumImport('protocol.md', read('shared/teaching-protocol.md'), lookup),
    ).rejects.toThrow('自动加载');
    await expect(readOutlineFile(new File(['{}'], 'item_index.json'))).rejects.toThrow('复习索引');
  });

  it('enforces the common rules in ordinary units without a guide', async () => {
    const protocol = await teachingProtocol('grammar');
    expect(protocol).toContain('P3 系统语法');
    expect(protocol).toContain('至少八次互动');
    expect(protocol).not.toContain('P6 情景表达');
    expect(protocol).toContain('禁止超纲');
    const m = await lookup('N2-01');
    expect(m.outlineText).toContain('P7');
    expect(m.instantLesson.guardrails?.join('')).toContain('当前任务');
  });
});

describe('one visible task for the teacher, board and mic', () => {
  const say = (word: string): Reply => ({
    ja: '「' + word + '」を読んでください。',
    zh: '请跟读「' + word + '」。',
    correction: '',
    focusCard: { kind: 'vocab', word: '初めて', exampleIndex: 0 },
    segments: [{ ja: '学校です。', zh: '是学校。' }],
  });
  it('keeps the spoken target even if an old card or old subtitles are returned', async () => {
    const section = (await lookup('N4-01')).instantLesson.sections[1];
    const reply = resolveTeachingTurn(say('切符'), section, 1);
    expect(getShadowTarget(reply.focusCard, section)).toBe('切符');
    expect(reply.focusCard.exampleIndex).toBe(1);
    expect(reply.segments).toBeUndefined();
    expect(suggestedMode(reply.focusCard, reply)).toBe('shadow');
    const substitution = resolveTeachingTurn(
      {
        ...say('切符'),
        ja: '「切符」で文を作ってください。',
        zh: '用「切符」造句。',
        focusCard: { kind: 'vocab', word: '切符' },
      },
      section,
      1,
    );
    expect(suggestedMode(substitution.focusCard, substitution)).toBe('chat');
  });

  it('does not let a stale turn skip a retry or duplicate a passed line', async () => {
    const m = (await lookup('N4-01')).instantLesson;
    const sec = m.sections[4];
    for (const [score, attempts, expected] of [
      [48, 1, 0],
      [48, 2, 1],
      [91, 1, 1],
    ]) {
      const state = studyState(
        m,
        {
          scores: { '4/0': { value: score, attempts, hint: '测试', completeness: 65 } },
          answers: {},
          turns: [],
        },
        4,
        {},
      );
      expect(state.item).toBe(expected);
      const r = resolveTeachingTurn(say('別の話'), sec, state.item, 'pronunciation_result');
      expect(getShadowTarget(r.focusCard, sec)).toBe(sec.examples[expected].ja);
      expect(r.ja).toContain(sec.examples[expected].ja);
      expect(r.zh).toContain(sec.examples[expected].ja);
      expect(suggestedMode(r.focusCard, r)).toBe('shadow');
    }
  });

  it('returns from a tangent without advancing, and finishes listening without cycling to item zero', async () => {
    const m = (await lookup('N4-01')).instantLesson;
    const tangent = resolveTeachingTurn(
      {
        ...say('旅行'),
        studentIntent: 'off_topic',
        masterySignal: 'passed',
        advanceStep: true,
        readyForNext: true,
        srsSignals: [{ term: '旅行', kind: 'vocab', rating: 'easy' }],
      },
      m.sections[1],
      1,
      'student_speech',
    );
    expect(tangent).toMatchObject({
      advanceStep: false,
      readyForNext: false,
      masterySignal: 'not_yet',
      srsSignals: [],
    });
    expect(tangent.ja).toContain('切符');
    const done = resolveTeachingTurn(say('最初の文'), m.sections[4], 6, 'pronunciation_result');
    expect(done.responseMode).toBe('chat');
    expect(getShadowTarget(done.focusCard, m.sections[4])).toBe('');
  });
});
