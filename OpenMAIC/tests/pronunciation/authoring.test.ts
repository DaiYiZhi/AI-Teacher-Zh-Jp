import { describe, expect, it } from 'vitest';
import {
  buildPronunciationContent,
  buildPronunciationScene,
  buildPronunciationStage,
  parsePronunciationTargets,
} from '@/lib/pronunciation/authoring';

describe('parsePronunciationTargets', () => {
  it('parses one target per line and skips blanks', () => {
    const targets = parsePronunciationTargets('りんご\n\n  みかん  \n');
    expect(targets).toEqual([{ text: 'りんご' }, { text: 'みかん' }]);
  });

  it('parses optional reading and translation after pipes', () => {
    const targets = parsePronunciationTargets('おはよう | おはよう | Good morning');
    expect(targets).toEqual([
      { text: 'おはよう', reading: 'おはよう', translation: 'Good morning' },
    ]);
  });

  it('drops lines with an empty text segment', () => {
    expect(parsePronunciationTargets('| reading | translation')).toEqual([]);
  });
});

describe('buildPronunciationContent', () => {
  it('assigns stable ids and carries scoring parameters', () => {
    const content = buildPronunciationContent({
      title: 'Lesson',
      language: 'ja-JP',
      passThreshold: 75,
      targets: [{ text: 'こんにちは', reading: 'こんにちは', translation: 'Hello' }],
    });
    expect(content.type).toBe('pronunciation');
    expect(content.language).toBe('ja-JP');
    expect(content.granularity).toBe('Phoneme');
    expect(content.passThreshold).toBe(75);
    expect(content.targets[0]).toEqual({
      id: 'target-1',
      text: 'こんにちは',
      reading: 'こんにちは',
      translation: 'Hello',
    });
  });
});

describe('buildPronunciationScene', () => {
  it('binds the scene type to its pronunciation content', () => {
    const scene = buildPronunciationScene('stage-1', 1, {
      title: 'Practice',
      language: 'zh-CN',
      passThreshold: 80,
      targets: [{ text: '你好' }],
    });
    expect(scene.type).toBe('pronunciation');
    expect(scene.content.type).toBe('pronunciation');
    expect(scene.stageId).toBe('stage-1');
    expect(scene.order).toBe(1);
    expect(scene.actions).toEqual([]);
  });
});

describe('buildPronunciationStage', () => {
  it('builds a minimal valid stage', () => {
    const stage = buildPronunciationStage('abc123', 'My lesson');
    expect(stage).toMatchObject({ id: 'abc123', name: 'My lesson' });
    expect(typeof stage.createdAt).toBe('number');
    expect(typeof stage.updatedAt).toBe('number');
  });
});
