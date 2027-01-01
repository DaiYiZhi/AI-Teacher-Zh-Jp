'use client';

import { useEffect, useRef, useState } from 'react';
import { askTeacher, takeDictation } from '@/lib/japanese-classroom/client';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';
import {
  judgeResponse,
  judgeTask,
  localVerdict,
  type Assessment,
  type Verdict,
} from '@/lib/japanese-classroom/lecture-judge';
import type { TeachingMode } from '@/lib/japanese-classroom/voice';

export type ClosingBell = { close: () => Promise<void> };

type Judgment = {
  result: Verdict | 'pending';
  note?: Assessment;
};

export function useLectureResponse(
  d: LectureDrill,
  teachingMode: TeachingMode,
  classroom: boolean,
  ai: boolean,
  suspended: boolean,
) {
  const [value, setValue] = useState('');
  const [judgment, setJudgment] = useState<Judgment>();
  const [recording, record] = useState(false);
  const [error, message] = useState('');
  const mic = useRef<AbortController | null>(null);
  const finish = useRef<(() => void) | null>(null);
  const starting = useRef(false);
  const transcript = useRef<Promise<string> | null>(null);
  const grading = useRef<AbortController | null>(null);

  useEffect(() => {
    if (suspended) {
      mic.current?.abort();
      mic.current = null;
      transcript.current = null;
      record(false);
    }
  }, [suspended]);
  useEffect(
    () => () => {
      mic.current?.abort();
      grading.current?.abort();
    },
    [],
  );

  async function dictate() {
    if (recording) {
      finish.current?.();
      return;
    }
    message('');
    record(true);
    const controller = new AbortController();
    mic.current = controller;
    finish.current = null;
    starting.current = true;
    const request = takeDictation(
      controller.signal,
      (fn) => {
        if (controller.signal.aborted) return;
        starting.current = false;
        finish.current = fn;
      },
      'ja',
    )
      .then((text) => {
        const combined = (value + (classroom && value ? '\n' : '') + text).slice(0, 450);
        if (!controller.signal.aborted) setValue(combined);
        return combined;
      })
      .catch(() => {
        if (!controller.signal.aborted) message('语音转写未完成，可以直接输入。');
        return value;
      });
    transcript.current = request;
    await request;
    if (mic.current === controller) {
      transcript.current = null;
      mic.current = null;
      record(false);
    }
  }

  // Seal input at the bell. The player reveals and reads the key while we finish
  // any in-flight transcription and check equivalent answers.
  async function assess(commit: (result: Verdict, text: string) => void) {
    if (grading.current) return;
    const controller = new AbortController();
    grading.current = controller;
    const deadline = AbortSignal.timeout(8000);
    const signal = AbortSignal.any([deadline, controller.signal]);
    let answer = value.trim();
    let result: Verdict = 'unclear';
    let note: Assessment | undefined;
    setJudgment({ result: 'pending' });
    const cancelMic = () => mic.current?.abort();
    signal.addEventListener('abort', cancelMic, { once: true });
    try {
      // A browser permission dialog may still be open. Never start capturing after the bell.
      if (transcript.current && starting.current) {
        mic.current?.abort();
        record(false);
      } else if (transcript.current) {
        finish.current?.();
        answer = (
          await Promise.race([
            transcript.current,
            new Promise<string>((resolve) =>
              signal.addEventListener('abort', () => resolve(answer), { once: true }),
            ),
          ])
        ).trim();
      }
      signal.throwIfAborted();
      const local = localVerdict(d, answer, classroom, ai);
      if (local === 'review') {
        const input = judgeTask(d, answer, teachingMode, classroom);
        note = judgeResponse.parse(
          await askTeacher<unknown>('lecture-ask', { judge: true, ...input }, signal),
        );
        result = note.verdict;
      } else result = local;
    } catch {
      // An unavailable assistant cannot turn a potential alternative into a mistake.
      result = 'unclear';
    } finally {
      signal.removeEventListener('abort', cancelMic);
    }
    if (controller.signal.aborted) return;
    setJudgment({ result, note });
    commit(result, answer);
  }

  function reset() {
    grading.current?.abort();
    grading.current = null;
    setJudgment(undefined);
    setValue('');
    message('');
  }
  return { value, setValue, recording, dictate, error, judgment, assess, reset };
}
