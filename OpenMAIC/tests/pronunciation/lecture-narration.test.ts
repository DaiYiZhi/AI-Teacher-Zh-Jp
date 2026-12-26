import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildLectureCourse, buildLectureSlides } from '@/lib/japanese-classroom/lecture-course';
import { lecturePlayback } from '@/lib/japanese-classroom/lecture-narration';
import { speechChunks } from '@/lib/japanese-classroom/voice';

const read = (path: string) => JSON.parse(readFileSync('../curriculum/' + path, 'utf8'));
const course = buildLectureCourse(read('N4/N4-01.json'), 1, read('index.json').units);
const slides = buildLectureSlides(course);

describe('lecture narration', () => {
  it('uses the same utterance for speech and subtitles across both modes and split audio chunks', () => {
    for (const slide of slides) {
      for (const cue of slide.cues) {
        for (const japanese of [true, false]) {
          const { speech, captions } = lecturePlayback(cue, japanese);
          expect(speech.length).toBeGreaterThan(0);
          expect(captions).toHaveLength(speech.length);
          for (const chunk of speechChunks(speech, { maxChunk: 12 })) {
            const index = chunk.segmentIndex!;
            const caption = captions[index];
            if (cue.blindLabel) {
              expect(caption).toEqual({ ja: '', zh: cue.blindLabel });
              expect(chunk.voiceRole).toBe(cue.voiceRole);
            } else if (speech[index].lang === 'ja') {
              expect(caption.ja).toBe(speech[index].text);
              expect(caption.zh).toBeTruthy();
            } else {
              expect(caption).toEqual({ ja: '', zh: speech[index].text });
            }
          }
        }
      }
    }
  });

  it('shows translations instead of teaching notes, and keeps the closing example distinct from dismissal', () => {
    const opening = lecturePlayback(slides[0].cues[0], true);
    expect(opening.captions[0]).toEqual({ ja: '皆さん、こんにちは。', zh: '大家好。' });
    expect(opening.captions.at(-1)?.zh).not.toContain(course.warmup.painPointZh);
    const dialogue = slides.find((s) => s.kind === 'dialogue_study')!;
    const first = dialogue.cues.find((c) => c.focusIndex === 0)!;
    const { ja, zh } = course.dialogue.lines[0];
    expect(lecturePlayback(first, true).captions).toEqual([{ ja, zh }]);
    expect(lecturePlayback(first, false).captions[0]).toEqual({ ja, zh });
    const summary = lecturePlayback(slides.at(-1)!.cues[0], true);
    expect(summary.captions).toContainEqual(course.summary.goldenSentences[0]);
    expect(summary.captions.at(-1)?.zh).toContain('辛苦了');
  });

  it('never presents an unpaired cached AI note as a translation', () => {
    const prepared = structuredClone(course);
    prepared.grammar.points[0].aiTipJa = '気をつけてください。';
    prepared.grammar.points[0].usageNoteZh = '一段独立的中文知识点。';
    const grammar = buildLectureSlides(prepared).find((s) => s.kind === 'grammar_board')!;
    expect(lecturePlayback(grammar.cues[0], true).captions.at(-1)).toEqual({
      ja: '気をつけてください。',
      zh: '',
    });
  });
});
