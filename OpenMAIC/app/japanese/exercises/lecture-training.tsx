'use client';

import { AnswerPanel, type ReferenceAudio } from './answer-panel';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { classroomKey } from '@/lib/classroom-path';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import { takeDictation } from '@/lib/japanese-classroom/client';
import { checkAnswer } from '@/lib/japanese-classroom/study';
import type {
  LectureCourse,
  LectureDrill,
  LectureSlide,
} from '@/lib/japanese-classroom/lecture-course';
import {
  period,
  periods,
  question,
  secondsForAnswer,
} from '@/lib/japanese-classroom/lecture-practice';
import {
  addEnrichment,
  extraCount,
  emptyLog,
  lessonVersion,
  practiceStats,
  withRetries,
  type Attempt,
  type Mark,
  type PracticeLog,
} from '@/lib/japanese-classroom/lecture-progress';
import { LectureCoach } from './lecture-coach';
import styles from './lecture.module.css';

export function useLectureTraining(
  course: LectureCourse,
  base: LectureSlide[],
  index: number,
  move: (i: number) => void,
  active: boolean,
) {
  const version = useMemo(() => lessonVersion(course), [course]);
  const [state, save] = useState<{ version: string; log: PracticeLog }>({
    version: '',
    log: emptyLog(),
  });
  const [storageError, fail] = useState(false);
  const log = useMemo(() => (version === state.version ? state.log : emptyLog()), [state, version]);
  const slides = useMemo(
    () => addEnrichment(course, withRetries(course, base, log.answers), log.extras),
    [course, base, log.answers, log.extras],
  );
  const slide = slides[index] ?? slides[0];
  const stage = period(slide);
  const stats = useMemo(() => practiceStats(slides, log), [slides, log]);
  const storage = 'jp-lecture-work-v2:' + version;
  useEffect(() => {
    // Restore browser-only progress after hydration, before enabling navigation.
    const frame = window.requestAnimationFrame(() => {
      let next = emptyLog();
      try {
        const saved = JSON.parse(localStorage.getItem(classroomKey(storage)) ?? 'null');
        if (
          saved?.answers &&
          saved.seen &&
          Array.isArray(saved.seconds) &&
          saved.seconds.length === 7
        )
          next = saved;
      } catch {
        fail(true);
      }
      save({ version, log: next });
      const pos = addEnrichment(
        course,
        withRetries(course, base, next.answers),
        next.extras,
      ).findIndex((s) => s.id === next.position);
      move(Math.max(0, pos));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [version, storage, course, base, move]);
  useEffect(() => {
    if (state.version !== version) return;
    try {
      localStorage.setItem(classroomKey(storage), JSON.stringify(log));
    } catch {
      const notify = window.setTimeout(() => fail(true), 0);
      return () => window.clearTimeout(notify);
    }
  }, [log, state.version, version, storage]);
  const update = useCallback(
    (f: (l: PracticeLog) => PracticeLog) =>
      save((prev) => (prev.version === version ? { version, log: f(prev.log) } : prev)),
    [version],
  );
  useEffect(() => {
    if (!active || state.version !== version) return;
    // Don't count an intermediate page skipped before its first paint.
    const frame = window.requestAnimationFrame(() =>
      update((l) => ({ ...l, position: slide.id, seen: { ...l.seen, [slide.id]: true } })),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [slide.id, state.version, active, update, version]);
  const [paused, pause] = useState(false);
  const [idle, setIdle] = useState(false);
  const [style, mode] = useState<'solo' | 'group' | 'timed'>('solo');
  const presenting = style !== 'solo';
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (paused || !active || state.version !== version) return;
    let last = Date.now(),
      start = last;
    const touch = () => {
      last = Date.now();
      setIdle(false);
    };
    const tick = () => {
      const now = Date.now(),
        sec = Math.floor((now - start) / 1000);
      start += sec * 1000;
      if (document.hidden || (!playing && now - last > 180000)) {
        setIdle(true);
        return;
      }
      setIdle(false);
      if (sec <= 0 || sec > 10) return;
      update((l) => ({ ...l, seconds: l.seconds.map((v, i) => v + (i === stage ? sec : 0)) }));
    };
    const timer = window.setInterval(tick, 1000);
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    document.addEventListener('visibilitychange', touch);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      document.removeEventListener('visibilitychange', touch);
    };
  }, [stage, active, paused, state.version, version, update, playing]);
  const record = useCallback(
    (d: LectureDrill, attempt: Attempt) =>
      update((l) => {
        const prev = l.answers[d.id];
        // First personal submission is immutable. A class demonstration is never a personal pass.
        if (prev && prev.mark !== 'group' && prev.mark !== 'shown') return l;
        return {
          ...l,
          answers: { ...l.answers, [d.id]: { ...attempt, hint: attempt.hint || !!prev } },
        };
      }),
    [update],
  );
  const current = useRef({ log, style, index, slides });
  useEffect(() => {
    current.current = { log, style, index, slides };
  }, [log, style, index, slides]);
  const turn = useCallback(
    (next: number) => {
      const { log, style, index, slides } = current.current;
      if (next === index + 1) {
        const extra = extraCount(slides, index, log, style === 'timed');
        if (extra)
          update((l) => ({ ...l, extras: { ...l.extras, [period(slides[index])]: extra } }));
      }
      move(next);
    },
    [move, update],
  );
  const [resumeQuestion, redo] = useState('');
  const [confirming, confirmReset] = useState(false);
  const reset = () => {
    confirmReset(false);
    redo('');
    move(0);
    save({ version, log: { ...emptyLog(), seen: { [base[0].id]: true } } });
  };

  const answerFor = (id: string) =>
    resumeQuestion === version + ':' + id && question(slide)?.id === id
      ? undefined
      : log.answers[id];

  const retry = (id: string) => redo(version + ':' + id);
  const showHint = useCallback(
    (d: LectureDrill) => update((l) => ({ ...l, hints: { ...l.hints, [d.id]: true } })),
    [update],
  );
  const submit = (d: LectureDrill, a: Attempt) => {
    redo('');
    record(d, { ...a, hint: a.hint || !!log.hints?.[d.id] });
  };

  const jump = (id: string) => {
    const pos = slides.findIndex((s) => question(s)?.id === id);
    if (pos >= 0) move(pos);
  };
  return {
    unitId: course.unitId,
    part: course.part,
    turn,
    showHint,
    log,
    slides,
    slide,
    stage,
    stats,
    record: submit,
    answerFor,
    retry,
    paused,
    pause,
    move,
    jump,
    idle,
    storageError,
    version,
    ready: state.version === version,
    reset,
    confirming,
    confirmReset,
    presenting,
    style,
    mode,
    setPlaying,
  };
}
export type Training = ReturnType<typeof useLectureTraining>;
const time = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

export function TrainingNav({ run, stop }: { run: Training; stop: () => void }) {
  const { log, stage, stats } = run;
  const nav = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = nav.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-current=step]');
    if (tab && bar && bar.scrollWidth > bar.clientWidth)
      bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.clientWidth) / 2;
  }, [stage]);
  const elapsed = log.seconds.reduce((a, b) => a + b, 0);
  const pending = run.slides.filter(
    (s) => period(s) === stage && question(s) && !log.answers[question(s)!.id],
  ).length;
  return (
    <section className={styles.trainingNav} aria-label="本讲进度">
      <div className={styles.runControls}>
        <label>
          授课方式{' '}
          <select
            value={run.style}
            onChange={(e) => {
              stop();
              run.mode(e.target.value as Training['style']);
            }}
            aria-label="授课方式"
          >
            <option value="solo">个人作答</option>
            <option value="group">全班齐答</option>
            <option value="timed">连续带练</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            stop();
            run.pause(!run.paused);
          }}
        >
          {run.paused ? '恢复计时' : '暂停计时'} · {time(elapsed)} / 60:00
        </button>
        <label>
          跳至{' '}
          <select
            aria-label="板书目录"
            value={run.slide.id}
            onChange={(e) => {
              stop();
              run.move(run.slides.findIndex((s) => s.id === e.target.value));
            }}
          >
            {run.slides.map((s, i) => (
              <option key={s.id} value={s.id}>
                {i + 1} · {s.title}
                {log.answers[question(s)?.id ?? ''] ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </label>
        <span>
          {run.style === 'timed'
            ? '板书 ' + (run.slides.indexOf(run.slide) + 1)
            : run.presenting
              ? '齐答 ' + stats.group
              : '已答 ' + stats.answered}{' '}
          / {run.style === 'timed' ? run.slides.length : stats.count}　
          {run.idle && !run.paused ? '空闲暂停' : ''}
        </span>
        {run.confirming ? (
          <>
            <button
              type="button"
              onClick={() => {
                stop();
                run.reset();
              }}
            >
              清除本轮并重练
            </button>
            <button type="button" onClick={() => run.confirmReset(false)}>
              取消
            </button>
          </>
        ) : (
          <button type="button" onClick={() => run.confirmReset(true)}>
            重新练习
          </button>
        )}
      </div>
      <div ref={nav} className={styles.phaseTabs}>
        {periods.map(([name, min], i) => (
          <button
            type="button"
            key={name}
            aria-current={stage === i ? 'step' : undefined}
            onClick={() => {
              stop();
              run.move(
                run.slides.findIndex((s) => period(s) === i && question(s)?.round !== 'retry'),
              );
            }}
          >
            {name}
            <small>
              {time(log.seconds[i])} / {min} 分
            </small>
          </button>
        ))}
      </div>
      {question(run.slide)?.bonus && (
        <div className={styles.extraInfo}>
          本环节提前完成，试试换个场景。
          <button
            type="button"
            onClick={() => {
              stop();
              run.move(run.slides.findIndex((s) => period(s) > stage));
            }}
          >
            跳过拓展
          </button>
        </div>
      )}
      {run.storageError && <div role="alert">浏览器无法保存练习，请在本页完成。</div>}
      {log.seconds[stage] > periods[stage][1] * 60 && pending > 0 && (
        <small>本环节已超过建议用时，可先完成剩下的 {pending} 项，保留课末独立测验。</small>
      )}
    </section>
  );
}

export function TrainingQuestion({
  drill: d,
  run,
  stop,
  advance,
  course,
  audio,
  show = false,
  suspended = false,
  allowVoice = true,
  onGrade,
}: {
  drill: LectureDrill;
  run: Training;
  stop: () => void;
  advance: () => void;
  course: LectureCourse;
  audio: ReferenceAudio;
  show?: boolean;
  suspended?: boolean;
  allowVoice?: boolean;
  onGrade?: (d: LectureDrill, ok: boolean, answer: string) => void;
}) {
  const { presenting } = run;
  const submitted = run.answerFor(d.id);
  const prior = presenting && submitted?.mark !== 'group' ? undefined : submitted;
  const [value, setValue] = useState('');
  const [hint, setHint] = useState(!!run.log.hints?.[d.id]);
  const [compare, compareNow] = useState(false);
  const [recording, record] = useState(false);
  const [error, message] = useState('');
  const [elapsed, elapsedSet] = useState(0);
  const ctl = useRef<AbortController | null>(null),
    finish = useRef<(() => void) | null>(null);
  const shown = !!prior || compare || show;
  const isExit = d.round === 'exit';
  const held = run.paused || suspended || shown;
  useEffect(() => {
    if (held) return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !run.idle) elapsedSet((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [held, run.idle]);
  useEffect(() => {
    if (suspended) {
      ctl.current?.abort();
      record(false);
    }
    return () => ctl.current?.abort();
  }, [suspended]);
  async function dictate() {
    if (recording) {
      finish.current?.();
      return;
    }
    stop();
    message('');
    record(true);
    const controller = new AbortController();
    ctl.current = controller;
    try {
      const text = await takeDictation(
        controller.signal,
        (fn) => {
          finish.current = fn ?? null;
        },
        'ja',
      );
      if (!controller.signal.aborted) setValue((v) => (v + text).slice(0, 450));
    } catch {
      if (!controller.signal.aborted) message('语音转写未完成，可以直接输入。');
    } finally {
      if (!controller.signal.aborted) record(false);
    }
  }
  function commit(mark: Mark) {
    stop();
    if (mark === 'group' && submitted) {
      compareNow(true);
      return;
    }
    run.record(d, { mark, answer: value.trim(), hint: hint || show });
    if (mark === 'wrong' || mark === 'correct') onGrade?.(d, mark === 'correct', value.trim());
  }
  const choices = d.choices;
  const answer = presenting ? '' : (prior?.answer ?? value);
  const help =
    d.hintZh ??
    (d.testsReading
      ? '先数拍，注意长音和促音。'
      : d.category === 'inflection'
        ? '先判动词类别，再确定词尾变化。'
        : '先找谓语，核对动作、对象和说话人的意图。');
  return (
    <div className={styles.bigQuizBox} data-task={d.id}>
      <div className={styles.taskMeta}>
        {d.ai && <span>AI 编写</span>}
        <span>{d.open ? '独立表达 · 对照自评' : choices ? '选择题' : '填空题'}</span>
        <span>
          建议 {secondsForAnswer(d)} 秒 ·{' '}
          {elapsed >= secondsForAnswer(d) ? '可以继续思考' : time(elapsed)}
        </span>
      </div>
      {(d.audioOnly || d.listening) && !shown && (
        <small>点击上方「开始授课」或「继续授课」播放录音。播放结束后可再次点击重听。</small>
      )}
      {run.style === 'timed' && !shown && (
        <small>按建议时间留出练习，随后自动讲评。此模式不记个人成绩。</small>
      )}
      {d.partner && (
        <div className={styles.bigQuizStemJa} lang="ja">
          <JapaneseText text={d.partner.ja} />
        </div>
      )}
      {d.partner?.zh && !isExit && <div>{d.partner.zh}</div>}
      {d.prompt.ja && (
        <div className={styles.bigQuizStemJa} lang="ja">
          {d.testsReading || isExit ? d.prompt.ja : <JapaneseText text={d.prompt.ja} />}
        </div>
      )}
      <div className={styles.bigQuizPrompt}>{d.prompt.zh}</div>
      {choices ? (
        <div className={styles.bigChoicesGrid}>
          {choices.map((v, i) => (
            <button
              key={i}
              type="button"
              className={styles.bigChoiceCard}
              disabled={shown || presenting}
              data-selected={answer === v}
              data-revealed={shown && d.accept.includes(v)}
              aria-pressed={answer === v}
              onClick={() => setValue(v)}
            >
              <b>{i + 1}</b>
              <span>
                {d.japaneseChoices && !isExit && !d.testsReading ? (
                  <JapaneseText fragment text={v} />
                ) : (
                  v
                )}
              </span>
            </button>
          ))}
        </div>
      ) : !presenting && !shown ? (
        <textarea
          className={styles.taskInput}
          lang="ja"
          maxLength={450}
          rows={d.open ? 2 : 1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={d.open ? '用日语说或写，提交后对照示范自评' : '输入答案，再提交核对'}
          aria-label="我的日语答案"
        />
      ) : answer ? (
        <p>我的回答　{answer}</p>
      ) : null}
      {error && <p role="alert">{error}</p>}
      {hint && !shown && !presenting && !isExit && (
        <div className={styles.bigRevealExplain}>{help}</div>
      )}
      {shown && (
        <div className={styles.bigRevealExplain} role="status">
          <strong>
            {prior?.mark === 'correct'
              ? prior.hint
                ? '提示后答对'
                : '回答正确'
              : prior?.mark === 'wrong'
                ? '本次答错'
                : prior?.mark === 'group'
                  ? '全班已核对'
                  : prior?.mark === 'again'
                    ? '需要加练'
                    : prior?.mark === 'self'
                      ? '已自评'
                      : '对照示范'}
          </strong>
          <AnswerPanel
            key={audio.teachingMode}
            course={course}
            drill={d}
            answer={answer}
            audio={audio}
            version={run.version}
            stop={stop}
          />
          {d.open && <small>核对意思、接续和场合，等价表达也可以。自评不计作机器评分。</small>}
        </div>
      )}
      {shown && answer.trim() && !presenting && (
        <LectureCoach
          key={audio.teachingMode}
          teachingMode={audio.teachingMode}
          showTranslation={audio.showTranslation}
          drill={d}
          answer={answer}
          unitId={run.unitId}
          part={run.part}
          stop={stop}
        />
      )}
      <div className={styles.taskActions}>
        {prior && !presenting && (prior.mark === 'shown' || prior.mark === 'group') && (
          <button
            type="button"
            onClick={() => {
              stop();
              run.retry(d.id);
              setHint(true);
              compareNow(false);
              setValue('');
            }}
          >
            重新作答（已看过讲解）
          </button>
        )}
        {shown ? (
          compare && !prior && !presenting ? (
            <>
              <button type="button" onClick={() => commit('self')}>
                能独立表达
              </button>
              <button type="button" onClick={() => commit('again')}>
                还需练习
              </button>
            </>
          ) : (
            <button type="button" onClick={advance}>
              继续下一页
            </button>
          )
        ) : presenting ? (
          <button type="button" onClick={() => commit('group')}>
            全班已答，开始讲评
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={
                recording || !value.trim() || !!(d.open && !/[ぁ-んァ-ヶ一-龯]/u.test(value))
              }
              onClick={() => {
                if (d.open) {
                  stop();
                  compareNow(true);
                } else commit(checkAnswer(d, value) ? 'correct' : 'wrong');
              }}
            >
              {d.open ? '提交并对照' : '提交答案'}
            </button>
            {d.open && allowVoice && (
              <button type="button" onClick={() => void dictate()}>
                {recording ? '结束录音' : '语音作答'}
              </button>
            )}
            {d.open && !value.trim() && !recording && (
              <button
                type="button"
                onClick={() => {
                  stop();
                  compareNow(true);
                }}
              >
                已口述，对照示范
              </button>
            )}
            {!isExit && !hint && (
              <button
                type="button"
                onClick={() => {
                  run.showHint(d);
                  setHint(true);
                }}
              >
                需要提示
              </button>
            )}
            {!isExit && !recording && (
              <button type="button" onClick={() => commit('shown')}>
                只看讲解
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function TrainingResult({ run, go }: { run: Training; go: (id: string) => void }) {
  const s = run.stats;
  const outcome = Object.entries(run.log.answers).find(([id]) => id.startsWith('exit-output-'))?.[1]
    .answer;
  const opening = Object.entries(run.log.answers).find(([id]) => id.startsWith('start-'))?.[1]
    .answer;
  return (
    <div className={styles.trainingReport}>
      <strong>
        {s.mastered
          ? '客观题达标'
          : s.practiced
            ? '已练完 · 仍需巩固'
            : s.watched
              ? '已看完 · 练习未完成'
              : '学习中'}
      </strong>
      <p>
        个人作答 {s.answered}/{s.count}　无提示答对 {s.correct}/{s.scored}　课末客观题 {s.passed}/
        {s.exit}　口述与写作自评 {s.spoken} 项　全班齐答 {s.group} 项
      </p>
      {s.bonusCount > 0 && (
        <p>
          可选拓展 {s.bonusDone}/{s.bonusCount}　不影响必做任务的完成进度。
        </p>
      )}
      {s.weak.length > 0 && <p>建议再练　{s.weak.join('、')}</p>}
      {s.recovered > 0 && <p>其中 {s.recovered} 项在课末换题后通过，首次作答成绩保留。</p>}
      {!run.presenting && opening && (
        <details>
          <summary>对比开场和课末表达</summary>
          <p>开场　{opening}</p>
          {outcome && <p>课末　{outcome}</p>}
        </details>
      )}
      {s.pending && (
        <button type="button" onClick={() => go(s.pending!)}>
          回到未完成任务
        </button>
      )}
    </div>
  );
}
