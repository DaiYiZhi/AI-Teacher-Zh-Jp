'use client';

import { useState, type FormEvent } from 'react';
import { JapaneseText } from './reading';
import type { Exercise, Section } from '@/lib/japanese-classroom/lesson';
import {
  checkAnswer,
  evaluateGrammarFillReadiness,
  exerciseKey,
  nextQuestion,
  type ChoiceEvidenceItem,
} from '@/lib/japanese-classroom/study';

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
  const backups = section.backupExercises ?? [];
  const [current, setCurrent] = useState(() => nextQuestion(section, step, answers));
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<Result | null>(null);
  const [saving, setSaving] = useState(false);
  const [showChoices, setShowChoices] = useState(false);
  const [shortened, setShortened] = useState(false);
  const [readingState, setReadingState] = useState<Record<string, 'self_report'>>({});
  const [fillHistory, setFillHistory] = useState<ChoiceEvidenceItem[]>([]);
  const [fillMisses, setFillMisses] = useState<Record<string, number>>({});
  const [backupIdx, setBackupIdx] = useState<number | null>(null);

  const isExitPhase = section.phase === 'exit';
  const allExitDone = isExitPhase && bank.every((_, i) => answers[exerciseKey(step, i)] !== undefined);
  const baseItem = bank[current];
  const item = backupIdx !== null && backups[backupIdx] ? backups[backupIdx] : baseItem;
  const testsReading = item?.testsReading ?? item?.prompt.zh.includes('用假名写出读音');
  const hideReading = testsReading && !feedback;
  const key = exerciseKey(step, current);
  const misses = errors[key] ?? 0;
  const following = nextQuestion(section, step, answers, current);

  // Per-grammar readiness check (never unlocks the whole lesson after 2 unrelated items).
  const targetReadiness = item?.itemId && item.drillStage === 'progressive_fill'
    ? evaluateGrammarFillReadiness(item.itemId, fillHistory)
    : null;
  const activePromptJa = shortened && item?.shortBlank ? item.shortBlank.promptJa : item?.prompt.ja ?? '';
  const activeCheckItem = shortened && item?.shortBlank
    ? { ...item, prompt: { ...item.prompt, ja: item.shortBlank.promptJa }, accept: item.shortBlank.accept }
    : item;

  async function submit(value: string) {
    if (busy || feedback || saving || !value.trim() || !item) return;
    const correct = checkAnswer(activeCheckItem, value);

    // Track per-grammar choice evidence
    if (item.itemId && item.choices && (item.drillStage === 'full_choice' || item.drillStage === 'mixed_choice')) {
      setFillHistory((prev) => [
        ...prev,
        {
          itemId: item.itemId!,
          firstTryCorrect: correct,
          hinted: misses > 0,
          contrastDirection: item.contrastDirection,
          readAloudCompleted: Boolean(readingState[key]),
        },
      ]);
    }

    // Step-back / short-blank scaffolding when learner stalls on progressive fill
    if (!correct && item.drillStage === 'progressive_fill' && !isExitPhase) {
      const nextMiss = (fillMisses[item.itemId ?? key] ?? 0) + 1;
      setFillMisses((prev) => ({ ...prev, [item.itemId ?? key]: nextMiss }));
      if (nextMiss === 1 && item.shortBlank && !shortened) {
        setShortened(true);
        setText('');
        return;
      }
      if (nextMiss >= 2 && backups.length) {
        const matchIdx = backups.findIndex((b) => b.itemId === item.itemId && b.fullSentenceChoice);
        if (matchIdx >= 0) {
          setBackupIdx(matchIdx);
          setShortened(false);
          setText('');
          return;
        }
      }
    }

    setSaving(true);
    try {
      await record(key, correct, item, value);
      if (isExitPhase && following >= 0 && following !== current) {
        // Defer reveal until all P7 items have been submitted independently.
        setText('');
        setShortened(false);
        setBackupIdx(null);
        setCurrent(following);
      } else {
        setFeedback({ index: current, text: value, correct });
      }
    } finally {
      setSaving(false);
    }
  }

  function advance() {
    if (busy || saving || !bank[following]) return;
    onAdvance(following, bank[following]);
    setFeedback(null);
    setShowChoices(false);
    setShortened(false);
    setBackupIdx(null);
    setText('');
    setCurrent(following);
  }

  if (!item) {
    if (isExitPhase && allExitDone) {
      const rightCount = bank.filter((_, i) => answers[exerciseKey(step, i)] === 1).length;
      return (
        <div className="jp-focus-quiz jp-drill" role="status">
          <strong>独立测验已全部提交 · {rightCount}/{bank.length} 题答对</strong>
          <ol>
            {bank.map((q, idx) => {
              const ok = answers[exerciseKey(step, idx)] === 1;
              const sentence = q.fullSentenceChoice ? q.accept[0] : q.prompt.ja.replace('（　）', q.accept[0]);
              return (
                <li key={idx}>
                  <b>{ok ? '正确' : '需巩固'}</b> · <JapaneseText text={sentence} /> — {q.explanation}
                  <button type="button" className="jp-chip-btn" onClick={() => read(sentence)}>
                    朗读正确句
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      );
    }
    return <p>本组已完成。试着口头解释刚才最容易混淆的两种说法。</p>;
  }
  const correctSentence = item.fullSentenceChoice
    ? item.accept[0]
    : item.prompt.ja.includes('（　）')
      ? item.prompt.ja.replace('（　）', item.accept[0])
      : item.accept[0];
  return (
    <div className="jp-focus-quiz jp-drill">
      <div className="jp-focus-head">
        <span className="jp-focus-badge">
          {section.title} · 第 {current + 1}/{bank.length} 题
          {backupIdx !== null ? ' · 退回整句辨析' : misses && !feedback ? ' · 错题复测' : ''}
        </span>
        {!hideReading && activePromptJa && (
          <button type="button" className="jp-chip-btn" onClick={() => read(activePromptJa)}>
            听题
          </button>
        )}
      </div>
      {activePromptJa && (
        <p lang="ja" className="jp-focus-ja">
          {hideReading ? (
            activePromptJa
          ) : (
            <JapaneseText text={activePromptJa} kana={testsReading ? item.accept[0] : undefined} />
          )}
        </p>
      )}
      <p className="jp-focus-zh">{item.prompt.zh}</p>
      {shortened && item.shortBlank?.hintZh && !feedback && (
        <p className="jp-focus-tip">缩空提示 · {item.shortBlank.hintZh}</p>
      )}
      {targetReadiness && !targetReadiness.ready && !feedback && (
        <p className="jp-focus-tip">{targetReadiness.reasonZh}</p>
      )}
      {item.choices && !showChoices ? (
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
            {feedback.correct ? '答对了' : '稍后换序重测'} · {correctSentence}
          </strong>
          <p>{item.explanation}</p>
          <div>
            <button type="button" className="jp-chip-btn" onClick={() => read(correctSentence)}>
              重听正确句
            </button>{' '}
            <button
              type="button"
              className="jp-chip-btn"
              onClick={() => {
                setReadingState((prev) => ({ ...prev, [key]: 'self_report' }));
                if (item.itemId) {
                  setFillHistory((prev) =>
                    prev.map((h) => (h.itemId === item.itemId ? { ...h, readAloudCompleted: true } : h)),
                  );
                }
              }}
            >
              {readingState[key] ? '已自报完整朗读（无语音分）' : '我已完整朗读（自报）'}
            </button>
          </div>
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
