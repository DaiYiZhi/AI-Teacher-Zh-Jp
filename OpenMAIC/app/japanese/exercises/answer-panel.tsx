'use client';

import { useState, useRef, useEffect } from 'react';
import { Volume2, Square, Sparkles } from 'lucide-react';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import {
  briefReason,
  referenceSentence,
  answerContext,
  type AnswerGuide,
} from '@/lib/japanese-classroom/answer-guide';
import { ja, zh, type LectureLine } from '@/lib/japanese-classroom/lecture-narration';
import type { LectureDrill, LectureCourse } from '@/lib/japanese-classroom/lecture-course';
import { askTeacher } from '@/lib/japanese-classroom/client';
import { AnnotatedExplanation, ChoiceBreakdown } from './grammar-feedback';
import styles from './lecture.module.css';

export type ReferenceAudio = {
  play: (id: string, lines: LectureLine[]) => void;
  active: string;
  error: string;
};

const moreGuides = new Map<string, AnswerGuide>();

export function AnswerPanel({
  course,
  drill: d,
  answer,
  audio,
  version,
  stop,
}: {
  course: LectureCourse;
  drill: LectureDrill;
  answer: string;
  audio: ReferenceAudio;
  version: string;
  stop: () => void;
}) {
  const sentence = referenceSentence(d);
  const cacheKey = JSON.stringify([version, d.id, sentence]);
  const [expanded, setExpanded] = useState(() => moreGuides.get(cacheKey));
  const guide = expanded ?? d.answerGuide;
  const [busy, loading] = useState(false);
  const [error, fail] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { words, point, line } = answerContext(course, d, sentence);
  const reason = guide?.pointZh || briefReason(d, sentence);
  const translation = guide?.translation || line?.zh;
  const kana = guide?.kana || line?.kana || (sentence === d.term ? d.reading : undefined);
  const hasText = !!sentence;
  const showKey = d.accept.length > 1 || !d.accept.includes(sentence);
  const numbered = d.choices?.indexOf(d.accept[0]) ?? -1;
  const isJapanese =
    d.japaneseChoices ||
    d.testsReading ||
    d.open ||
    (!d.choices && /[ぁ-ゖァ-ヶ]/u.test(d.accept[0]));
  const example = point?.examples.find((q) => q.ja !== sentence);
  const sample = ja(sentence, translation || reason);
  const explain: LectureLine[] = [
    ...(hasText ? [sample] : []),
    ...(translation && translation !== reason ? [zh(translation)] : []),
    ...(reason ? [zh(reason)] : []),
  ];
  const detail: LectureLine[] = [];
  if (guide) {
    for (const chunk of guide.chunks) detail.push(ja(chunk.ja, chunk.zh), zh(chunk.zh));
    detail.push(zh(guide.pointZh));
    if (guide.variation)
      detail.push(ja(guide.variation.ja, guide.variation.zh), zh(guide.variation.zh));
  } else {
    for (const word of words) detail.push(ja(word.word, word.meaningZh), zh(word.meaningZh));
    if (point?.usageNoteZh && point.usageNoteZh !== reason) detail.push(zh(point.usageNoteZh));
    if (example) detail.push(ja(example.ja, example.zh), zh(example.zh));
  }
  function listen(id: string, label: string, lines: LectureLine[]) {
    if (!lines.length) return null;
    const active = audio.active === id;
    return (
      <button type="button" aria-pressed={active} onClick={() => audio.play(id, lines)}>
        {active ? <Square size={14} /> : <Volume2 size={15} />}
        {active ? '停止播放' : label}
      </button>
    );
  }
  async function expand() {
    if (pending.current || !sentence) return;
    stop();
    const ctl = new AbortController();
    pending.current = ctl;
    loading(true);
    fail('');
    try {
      const result = await askTeacher<AnswerGuide>(
        'lecture-ask',
        {
          explainReference: true,
          unitId: course.unitId,
          part: course.part,
          task: d.term,
          sentence,
          prompt: d.prompt.zh,
        },
        AbortSignal.any([ctl.signal, AbortSignal.timeout(90000)]),
      );
      if (ctl.signal.aborted) return;
      if (moreGuides.size >= 100) moreGuides.delete(moreGuides.keys().next().value!);
      moreGuides.set(cacheKey, result);
      setExpanded(result);
    } catch {
      if (!ctl.signal.aborted) fail('这次没有取得完整拆解。可以先听原句和已有讲解，或稍后重试。');
    } finally {
      if (!ctl.signal.aborted) loading(false);
      pending.current = null;
    }
  }
  return (
    <div className={styles.answerGuide}>
      <div className={styles.solutionLabel}>
        <b>{d.referenceLabel ?? (d.open ? '参考表达' : '参考答案')}</b>
        {numbered >= 0 && <span>第 {numbered + 1} 项</span>}
        {showKey && (
          <span>
            {d.accept.map((a, i) => (
              <span key={a}>
                {i > 0 ? ' / ' : ''}
                {isJapanese ? <JapaneseText fragment text={a} /> : a}
              </span>
            ))}
          </span>
        )}
      </div>
      {hasText && (
        <p className={styles.solutionJa} lang="ja">
          <JapaneseText text={sentence} kana={kana} />
        </p>
      )}
      {translation && translation !== reason && <p>{translation}</p>}
      {reason && (
        <p>
          <AnnotatedExplanation text={reason} />
        </p>
      )}
      <div className={styles.reviewActions}>
        {hasText && listen('sentence', '听示范', [sample])}
        {hasText && listen('slow', '慢速跟读', [{ ...sample, rateScale: 0.78 }])}
        {listen('why', '听中文讲解', explain)}
      </div>
      {audio.error && <p role="alert">{audio.error}</p>}
      {hasText && (guide || words.length > 0 || point) && (
        <details className={styles.detailPanel} open={!!expanded || !!(d.open && guide)}>
          <summary>句子拆解与用法</summary>
          {guide ? (
            <div className={styles.phraseList}>
              {guide.chunks.map((chunk, i) => (
                <div key={i}>
                  <b lang="ja">
                    <JapaneseText fragment text={chunk.ja} />
                  </b>
                  <span>
                    <AnnotatedExplanation text={chunk.zh} />
                  </span>
                  {listen('part-' + i, '听词块 ' + (i + 1), [ja(chunk.ja, chunk.zh)])}
                </div>
              ))}
            </div>
          ) : (
            <>
              {words.length > 0 && (
                <div className={styles.phraseList}>
                  {words.map((w, i) => (
                    <div key={w.id}>
                      <b lang="ja">
                        <JapaneseText text={w.word} kana={w.reading} />
                      </b>
                      <span>{w.meaningZh}</span>
                      {listen('word-' + i, '听单词 ' + (i + 1), [ja(w.word, w.meaningZh)])}
                    </div>
                  ))}
                </div>
              )}
              {point && (
                <p>
                  <b>本课关联用法 · {point.title}　</b>
                  <AnnotatedExplanation text={point.usageNoteZh} />
                </p>
              )}
            </>
          )}
          {(guide?.variation || (!guide && example)) && (
            <div className={styles.variation}>
              <small>{guide ? '换个条件' : '对照课本例句'}</small>
              <p lang="ja">
                <JapaneseText text={(guide?.variation ?? example)!.ja} />
              </p>
              <p>{(guide?.variation ?? example)!.zh}</p>
            </div>
          )}
          <div className={styles.reviewActions}>{listen('details', '听拆解', detail)}</div>
        </details>
      )}
      {hasText && !expanded && (!guide || !guide.variation) && (
        <div className={styles.reviewActions}>
          <button type="button" onClick={() => void expand()} disabled={busy}>
            <Sparkles size={15} />
            {busy ? '老师正在拆解…' : 'AI 深入讲解'}
          </button>
          <small>按原句补充词块、接续和变式。点击才调用模型。</small>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <ChoiceBreakdown item={d} answer={answer} dark />
    </div>
  );
}
