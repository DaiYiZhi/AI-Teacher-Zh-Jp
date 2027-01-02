'use client';

import { useState, useRef, useEffect } from 'react';
import { Volume2, Square, Sparkles, Mic, Check } from 'lucide-react';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import {
  briefReason,
  hasJapaneseNotes,
  japaneseReason,
  validDetail,
  referenceSentence,
  answerContext,
  type AnswerGuide,
} from '@/lib/japanese-classroom/answer-guide';
import type { TeachingMode } from '@/lib/japanese-classroom/voice';
import {
  ja,
  zh,
  guideBreakdown,
  type LectureLine,
} from '@/lib/japanese-classroom/lecture-narration';
import type { LectureDrill, LectureCourse } from '@/lib/japanese-classroom/lecture-course';
import { askTeacher, assessClassroomReading } from '@/lib/japanese-classroom/client';
import { AnnotatedExplanation, ChoiceBreakdown } from './grammar-feedback';
import styles from './lecture.module.css';

export type ReferenceAudio = {
  teachingMode: TeachingMode;
  showTranslation: boolean;
  play: (id: string, lines: LectureLine[]) => void;
  active: string;
  error: string;
};

export type ReadingRecord = {
  mode: 'mic' | 'self_report';
  score?: number;
  recognizedText?: string;
  attempts: number;
};

const moreGuides = new Map<string, AnswerGuide>();

export function AnswerPanel({
  course,
  drill: d,
  answer,
  audio,
  version,
  stop,
  reading,
  onRecordReading,
}: {
  course: LectureCourse;
  drill: LectureDrill;
  answer: string;
  audio: ReferenceAudio;
  version: string;
  stop: () => void;
  reading?: ReadingRecord;
  onRecordReading?: (record: Omit<ReadingRecord, 'attempts'>) => void;
}) {
  const sentence = referenceSentence(d);
  const japanese = audio.teachingMode === 'ja_only';
  const showZh = !japanese || audio.showTranslation;
  const cacheKey = JSON.stringify([version, d.id, sentence, audio.teachingMode]);
  const [expanded, setExpanded] = useState(() => moreGuides.get(cacheKey));
  const guide = expanded ?? d.answerGuide;
  const [busy, loading] = useState(false);
  const [error, fail] = useState('');
  const [readingBusy, setReadingBusy] = useState(false);
  const [readingError, setReadingError] = useState('');
  const [stopReadingFn, setStopReadingFn] = useState<(() => void) | null>(null);
  const pending = useRef<AbortController | null>(null);
  const readPending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    readPending.current?.abort();
  }, []);
  const { words, point, line } = answerContext(course, d, sentence);
  const reason = guide?.pointZh || briefReason(d, sentence);
  const taskNote = japaneseReason(d, guide);
  const noteJa = taskNote || point?.aiTipJa;
  const gloss = japanese && !taskNote && point?.aiTipJa ? point.aiTipTranslationZh : reason;
  const translation = guide?.translation || d.live?.translation || line?.zh;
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
  const explain: LectureLine[] = japanese
    ? noteJa
      ? [...(hasText ? [sample] : []), ja(noteJa, gloss ?? null)]
      : []
    : [
        ...(hasText ? [sample] : []),
        ...(translation && translation !== reason ? [zh(translation)] : []),
        ...(reason ? [zh(reason)] : []),
      ];
  const detail: LectureLine[] = guide ? guideBreakdown(guide, japanese) : [];
  if (!guide) {
    for (const word of words) {
      detail.push(ja(word.word, word.meaningZh));
      if (!japanese) detail.push(zh(word.meaningZh));
    }
    if (japanese && point?.aiTipJa)
      detail.push(ja(point.aiTipJa, point.aiTipTranslationZh ?? null));
    if (!japanese && point?.usageNoteZh && point.usageNoteZh !== reason)
      detail.push(zh(point.usageNoteZh));
    if (example) {
      detail.push(ja(example.ja, example.zh));
      if (!japanese) detail.push(zh(example.zh));
    }
  }
  const variation = guide?.variation ?? (!guide ? example : undefined);
  const canExpand = !guide?.variation || (japanese && !hasJapaneseNotes(guide));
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
          teachingMode: audio.teachingMode,
          unitId: course.unitId,
          part: course.part,
          task: d.term,
          sentence,
          prompt: d.prompt.zh,
        },
        AbortSignal.any([ctl.signal, AbortSignal.timeout(90000)]),
      );
      if (ctl.signal.aborted) return;
      if (!validDetail(result, sentence, audio.teachingMode)) throw new Error('Invalid guide');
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
  async function recordReadAloud() {
    if (readingBusy && stopReadingFn) {
      stopReadingFn();
      return;
    }
    if (!sentence || !onRecordReading) return;
    stop();
    setReadingError('');
    const ctl = new AbortController();
    readPending.current = ctl;
    setReadingBusy(true);
    try {
      const result = await assessClassroomReading(
        sentence,
        ctl.signal,
        (fn) => {
          if (!ctl.signal.aborted) setStopReadingFn(() => fn);
        },
      );
      if (ctl.signal.aborted) return;
      onRecordReading({
        mode: 'mic',
        score: Math.round(result.scores.pronScore),
        recognizedText: result.recognizedText,
      });
    } catch {
      if (!ctl.signal.aborted) {
        setReadingError('未能采集到录音评测结果。无麦克风时可点击「我已完整朗读（自报）」，不产生语音分。');
      }
    } finally {
      setStopReadingFn(null);
      if (readPending.current === ctl) {
        readPending.current = null;
        setReadingBusy(false);
      }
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
      {showZh && translation && translation !== reason && (
        <p className={japanese ? styles.guideTranslation : undefined}>{translation}</p>
      )}
      {japanese && noteJa && (
        <p lang="ja">
          <JapaneseText text={noteJa} />
        </p>
      )}
      {showZh && gloss && (
        <p className={japanese ? styles.guideTranslation : undefined}>
          <AnnotatedExplanation text={gloss} />
        </p>
      )}
      <div className={styles.reviewActions}>
        {hasText && listen('sentence', '重听正确句', [sample])}
        {hasText && listen('slow', '慢速跟读', [{ ...sample, rateScale: 0.78 }])}
        {listen('why', japanese ? '听日语讲解' : '听中文讲解', explain)}
        {hasText && !d.listening && onRecordReading && (
          <>
            <button type="button" onClick={() => void recordReadAloud()}>
              {readingBusy ? <Square size={14} /> : <Mic size={15} />}
              {readingBusy ? '结束朗读' : reading?.mode === 'mic' ? '重读录音' : '录音朗读整句'}
            </button>
            <button
              type="button"
              onClick={() => onRecordReading({ mode: 'self_report' })}
            >
              <Check size={14} />
              {reading?.mode === 'self_report' ? '已自报朗读（可重读）' : '我已完整朗读（自报）'}
            </button>
          </>
        )}
      </div>
      {reading && (
        <small>
          {reading.mode === 'mic'
            ? `已采集整句朗读录音 · 匹配度 ${reading.score ?? 0}%（第 ${reading.attempts} 次）`
            : `已自报完成整句朗读（第 ${reading.attempts} 次 · 无音频不产生语音分，可稍后补读录音）`}
        </small>
      )}
      {readingError && <p role="alert">{readingError}</p>}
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
                    {japanese && chunk.noteJa && <JapaneseText text={chunk.noteJa} />}
                    {showZh && (
                      <span className={japanese ? styles.guideTranslation : undefined}>
                        <AnnotatedExplanation text={chunk.zh} />
                      </span>
                    )}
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
                      <span>{showZh ? w.meaningZh : w.reading}</span>
                      {listen('word-' + i, '听单词 ' + (i + 1), [ja(w.word, w.meaningZh)])}
                    </div>
                  ))}
                </div>
              )}
              {point && (!japanese || (point.aiTipJa && point.aiTipJa !== noteJa)) && (
                <p>
                  <b>本课关联用法 · {point.title}　</b>
                  {japanese && point.aiTipJa ? (
                    <JapaneseText text={point.aiTipJa} />
                  ) : (
                    <AnnotatedExplanation text={point.usageNoteZh} />
                  )}
                </p>
              )}
            </>
          )}
          {variation && (
            <div className={styles.variation}>
              <small>{guide ? '换个条件' : '对照课本例句'}</small>
              <p lang="ja">
                <JapaneseText text={variation.ja} />
              </p>
              {japanese && guide?.variation?.noteJa && (
                <p lang="ja">
                  <JapaneseText text={guide.variation.noteJa} />
                </p>
              )}
              {showZh && (
                <p className={japanese ? styles.guideTranslation : undefined}>{variation.zh}</p>
              )}
            </div>
          )}
          <div className={styles.reviewActions}>{listen('details', '听拆解', detail)}</div>
        </details>
      )}
      {hasText && !expanded && canExpand && (
        <div className={styles.reviewActions}>
          <button type="button" onClick={() => void expand()} disabled={busy}>
            <Sparkles size={15} />
            {busy ? '老师正在拆解…' : 'AI 深入讲解'}
          </button>
          <small>按原句补充词块、接续和变式。点击才调用模型。</small>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <ChoiceBreakdown
        item={d}
        answer={answer}
        dark
        japanese={japanese}
        showTranslation={audio.showTranslation}
      />
    </div>
  );
}
