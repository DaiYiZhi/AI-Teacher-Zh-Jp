'use client';

import { useState, type FormEvent } from 'react';
import { JapaneseText } from './reading';
import type { Exercise, Section } from '@/lib/japanese-classroom/lesson';
import { checkAnswer, exerciseKey, nextQuestion } from '@/lib/japanese-classroom/study';

type Result = { index: number; text: string; correct: boolean };

export function DrillPanel({
  section,
  step,
  answers,
  errors,
  busy,
  record,
  read,
  onAdvance,
}: {
  section: Section;
  step: number;
  answers: Record<string, number>;
  errors: Record<string, number>;
  busy: boolean;
  record: (key: string, correct: boolean, q: Exercise, student: string) => Promise<void>;
  read: (ja: string) => void;
  onAdvance: (index: number, question: Exercise) => void;
}) {
  const bank = section.exercises!;
  const [current, setCurrent] = useState(() => nextQuestion(section, step, answers));
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<Result | null>(null);
  const [saving, setSaving] = useState(false);
  const [showChoices, setShowChoices] = useState(false);
  const item = bank[current];
  const testsReading = item?.testsReading ?? item?.prompt.zh.includes('用假名写出读音');
  const hideReading = testsReading && !feedback;
  const key = exerciseKey(step, current);
  const misses = errors[key] ?? 0;
  const following = nextQuestion(section, step, answers, current);
  // Fade options after two first-try successes. The learner can restore them at any time.
  const recall =
    section.phase === 'drill' &&
    current >= 2 &&
    !misses &&
    !showChoices &&
    item?.choices &&
    item.prompt.ja.includes('（　）') &&
    [current - 1, current - 2].every(
      (i) => answers[exerciseKey(step, i)] === 1 && !errors[exerciseKey(step, i)],
    );

  async function submit(value: string) {
    if (busy || feedback || saving || !value.trim()) return;
    const correct = checkAnswer(recall ? { ...item, choices: undefined } : item, value);
    setSaving(true);
    try {
      await record(key, correct, item, value);
      setFeedback({ index: current, text: value, correct });
    } finally {
      setSaving(false);
    }
  }

  function advance() {
    if (busy || saving || !bank[following]) return;
    onAdvance(following, bank[following]);
    setFeedback(null);
    setShowChoices(false);
    setText('');
    setCurrent(following);
  }

  if (!item) return <p>本组已完成。试着口头解释刚才最容易混淆的两种说法。</p>;
  return (
    <div className="jp-focus-quiz jp-drill">
      <div className="jp-focus-head">
        <span className="jp-focus-badge">
          {section.title} · 第 {current + 1}/{bank.length} 题
          {misses && !feedback ? ' · 错题复测' : ''}
        </span>
        {!hideReading && (
          <button type="button" className="jp-chip-btn" onClick={() => read(item.prompt.ja)}>
            听题
          </button>
        )}
      </div>
      <p lang="ja" className="jp-focus-ja">
        {hideReading ? (
          item.prompt.ja
        ) : (
          <JapaneseText text={item.prompt.ja} kana={testsReading ? item.accept[0] : undefined} />
        )}
      </p>
      <p className="jp-focus-zh">{item.prompt.zh}</p>
      {recall && !feedback && (
        <span>
          连续答对了，试试不看选项填空。{' '}
          <button type="button" className="jp-chip-btn" onClick={() => setShowChoices(true)}>
            显示选项
          </button>
        </span>
      )}
      {item.choices && !recall ? (
        <div className="jp-choices">
          {(misses ? [...item.choices].reverse() : item.choices).map((c) => (
            <button
              type="button"
              key={c}
              disabled={!!feedback || busy || saving}
              className={feedback?.text === c ? (feedback.correct ? 'is-right' : 'is-wrong') : ''}
              onClick={() => void submit(c)}
            >
              {(item.japaneseChoices ??
              (item.prompt.zh.startsWith('根据中文选词') || /[ぁ-ゖァ-ヶ]/u.test(c))) ? (
                <JapaneseText text={c} />
              ) : (
                c
              )}
            </button>
          ))}
        </div>
      ) : (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit(text);
          }}
        >
          <input
            aria-label="填空答案"
            placeholder="输入日语答案"
            value={text}
            disabled={!!feedback || saving}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={!text.trim() || !!feedback || busy || saving}
            className="jp-primary"
          >
            提交答案
          </button>
        </form>
      )}
      {!feedback && misses >= 2 && section.phase !== 'exit' && (
        <p className="jp-focus-tip">提示 · {item.explanation}</p>
      )}
      {feedback && (
        <div role="status" className="jp-drill-result">
          <strong>
            {feedback.correct ? '答对了' : '稍后换序重测'} · {item.accept[0]}
          </strong>
          <p>{item.explanation}</p>
          {following >= 0 && (
            <button className="jp-primary" type="button" disabled={busy} onClick={advance}>
              {following === current ? '重新作答' : '下一题'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
