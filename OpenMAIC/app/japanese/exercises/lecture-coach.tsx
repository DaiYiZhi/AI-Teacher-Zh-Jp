'use client';

import { useEffect, useRef, useState } from 'react';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';
import { askTeacher } from '@/lib/japanese-classroom/client';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import styles from './lecture.module.css';

type Feedback = {
  responseZh: string;
  exampleJa: string;
  exampleZh: string;
  nextZh: string;
  nextJa: string;
};

export function LectureCoach({
  drill,
  answer,
  part,
  unitId,
  stop,
}: {
  drill: LectureDrill;
  answer: string;
  part: number;
  unitId: string;
  stop: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Feedback>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => () => request.current?.abort(), []);
  async function ask() {
    if (request.current) return;
    stop();
    const ctl = new AbortController();
    request.current = ctl;
    setError('');
    setBusy(true);
    try {
      const result = await askTeacher<Feedback>(
        'lecture-ask',
        {
          review: true,
          unitId,
          part,
          task: drill.term,
          step: drill.round,
          prompt: review ? review.nextZh : drill.prompt.zh,
          sentence: review ? review.nextJa : (drill.partner?.ja ?? drill.prompt.ja),
          reference: review ? undefined : drill.accept[0],
          answer: review ? draft.trim() : answer,
          context: review?.responseZh,
        },
        AbortSignal.any([ctl.signal, AbortSignal.timeout(60000)]),
      );
      if (ctl.signal.aborted) return;
      setReview(result);
      setDraft('');
      setRound((n) => n + 1);
    } catch {
      if (!ctl.signal.aborted) setError('本次点评未生成，原作答已保留。请检查教学模型或稍后重试。');
    } finally {
      if (request.current === ctl) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className={styles.liveCoach}>
      {review && (
        <div aria-live="polite">
          <strong>AI 讲评 · 第 {round} 次</strong>
          <p>{review.responseZh}</p>
          <p lang="ja">
            <JapaneseText text={review.exampleJa} />
          </p>
          <p>{review.exampleZh}</p>
          <p>
            <b>换个条件</b>　{review.nextZh}
          </p>
          <p lang="ja">
            <JapaneseText text={review.nextJa} />
          </p>
          <textarea
            rows={2}
            maxLength={450}
            className={styles.taskInput}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="追问作答"
            placeholder="用日语回应新的条件，继续让老师检查。"
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <button type="button" onClick={() => request.current?.abort()}>
          正在讲评 · 停止
        </button>
      ) : (
        <button type="button" disabled={!!review && !draft.trim()} onClick={() => void ask()}>
          {review ? '检查新回答并继续追问' : 'AI 点评并追问'}
        </button>
      )}
      <small>点击后将本题和回答交给已配置的教学模型，仅作练习反馈。</small>
    </div>
  );
}
