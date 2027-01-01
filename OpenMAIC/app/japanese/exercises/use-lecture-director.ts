'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { askTeacher } from '@/lib/japanese-classroom/client';
import type { LectureCourse, LectureSlide } from '@/lib/japanese-classroom/lecture-course';
import {
  directorContext,
  directorDecision,
  livePage,
  placement,
  shouldConsult,
  type LiveInsertion,
  type Observation,
} from '@/lib/japanese-classroom/lecture-director';
import { period, question } from '@/lib/japanese-classroom/lecture-practice';
import type { PracticeLog } from '@/lib/japanese-classroom/lecture-progress';
import { lecturePlayback } from '@/lib/japanese-classroom/lecture-narration';
import {
  prepareLocalOpening,
  type ClassroomVoicePrefs,
  type PreparedOpening,
} from '@/lib/japanese-classroom/voice';

type Ready = Omit<LiveInsertion, 'after'>;

// One in-flight decision OR one ready activity. Never wait on either while navigating.
export function useLectureDirector(
  version: string,
  enabled: boolean,
  voice: ClassroomVoicePrefs,
  local: boolean,
) {
  const teachingMode = voice.teachingMode;
  const opening = useRef<PreparedOpening | undefined>(undefined);
  const warming = useRef<AbortController | null>(null);
  const [status, setStatus] = useState('');
  const pending = useRef<AbortController | null>(null);
  const ready = useRef<Ready | null>(null);
  const cancel = useCallback(() => {
    warming.current?.abort();
    warming.current = null;
    opening.current = undefined;
    pending.current?.abort();
    pending.current = null;
    ready.current = null;
    setStatus('');
  }, []);
  useEffect(() => cancel, [version, enabled, teachingMode, cancel]);

  const observe = (
    course: LectureCourse,
    slides: LectureSlide[],
    index: number,
    log: PracticeLog,
    attempt: Observation,
  ) => {
    if (!enabled || pending.current || ready.current || !shouldConsult(slides, index, log, attempt))
      return false;
    const source = question(slides[index])!.id;
    const controller = new AbortController();
    pending.current = controller;
    setStatus('备课中');
    async function prepare() {
      try {
        const input = directorContext(course, teachingMode, slides, index, log, attempt);
        const result = await askTeacher<unknown>(
          'lecture-ask',
          { direct: true, ...input },
          AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        );
        if (controller.signal.aborted) return;
        const content = directorDecision.parse(result);
        if (content.action === 'continue') {
          setStatus('沿用教案');
          return;
        }
        ready.current = { source, content };
        setStatus(content.action === 'retest' ? '稍后复测' : '已备好');
        if (local) {
          const first = livePage(question(slides[index])!, slides[index], content).cues[0];
          if (first.voiceRole !== 'B') {
            warming.current = controller;
            const { speech } = lecturePlayback(first, teachingMode === 'ja_only');
            void prepareLocalOpening(
              speech,
              voice,
              AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
            )
              .then((audio) => {
                if (!controller.signal.aborted) opening.current = audio;
              })
              .catch(() => {}); // Playback still has the regular synthesis path.
          }
        }
      } catch {
        if (!controller.signal.aborted) setStatus('暂用原课');
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    }
    void prepare();
    return true;
  };

  const take = useCallback(
    (slides: LectureSlide[], index: number, log: PracticeLog): LiveInsertion | undefined => {
      const item = ready.current;
      const leaving = period(slides[index]) !== period(slides[index + 1]);
      if (item) {
        const action = placement(slides, index, log, item.source, item.content);
        if (action === 'insert') {
          ready.current = null;
          setStatus('');
          return { ...item, after: slides[index].id };
        }
        if (action === 'discard' || leaving) cancel();
      } else if (leaving || !pending.current) cancel();
    },
    [cancel],
  );
  return { status, cancel, observe, take, opening };
}
