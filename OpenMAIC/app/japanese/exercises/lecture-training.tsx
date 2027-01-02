'use client';

import { AnswerPanel, type ReferenceAudio } from './answer-panel';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { classroomKey, isSharedClassroom } from '@/lib/classroom-path';
import { withLivePages, type Observation } from '@/lib/japanese-classroom/lecture-director';
import type { ClassroomVoicePrefs } from '@/lib/japanese-classroom/voice';
import { useLectureDirector } from './use-lecture-director';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import { isWordGap } from '@/lib/japanese-classroom/lecture-recall';
import { useLectureResponse, type ClosingBell } from './use-lecture-response';
import { checkAnswer } from '@/lib/japanese-classroom/study';
import type {
  LectureCourse,
  LectureDrill,
  LectureSlide,
} from '@/lib/japanese-classroom/lecture-course';
import {
  period,
  periodsForLevel,
  question,
  secondsForAnswer,
} from '@/lib/japanese-classroom/lecture-practice';
import {
  addEnrichment,
  checkSlideFillReadiness,
  extraCount,
  emptyLog,
  lessonVersion,
  practiceStats,
  withRetries,
  type Attempt,
  type Mark,
  type PracticeLog,
  type ReadingLogEntry,
} from '@/lib/japanese-classroom/lecture-progress';
import { LectureCoach } from './lecture-coach';
import styles from './lecture.module.css';

export function useLectureTraining(
  course: LectureCourse,
  base: LectureSlide[],
  index: number,
  navigate: (i: number) => void,
  active: boolean,
  voice: ClassroomVoicePrefs,
  local: boolean,
) {
  const version = useMemo(() => lessonVersion(course), [course]);
  const [state, save] = useState<{ version: string; log: PracticeLog }>({
    version: '',
    log: emptyLog(),
  });
  const [storageError, fail] = useState(false);
  const log = useMemo(() => (version === state.version ? state.log : emptyLog()), [state, version]);
  const [style, setStyle] = useState<'solo' | 'group' | 'timed'>('solo');
  const presenting = style !== 'solo';
  const aiEnabled =
    state.version === version &&
    (log.directorEnabled ?? (!!course.aiEnhanced && !isSharedClassroom()));
  const enabled = aiEnabled && !presenting;
  const director = useLectureDirector(version, enabled && active, voice, local);
  const { cancel, take } = director;
  const move = useCallback(
    (i: number) => {
      cancel();
      navigate(i);
    },
    [navigate, cancel],
  );
  const prepared = useMemo(
    () => addEnrichment(course, withRetries(course, base, log.answers), log.extras),
    [course, base, log.answers, log.extras],
  );
  const slides = useMemo(
    () => (presenting ? prepared : withLivePages(prepared, log.live)),
    [prepared, presenting, log.live],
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
      const restored = addEnrichment(course, withRetries(course, base, next.answers), next.extras);
      const pos = withLivePages(restored, next.live).findIndex((s) => s.id === next.position);
      setStyle('solo');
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
  function mode(next: typeof style) {
    const target = next === 'solo' ? withLivePages(prepared, log.live) : prepared;
    const id = question(slide)?.live ? slides[index + 1]?.id : slide.id;
    move(
      Math.max(
        0,
        target.findIndex((s) => s.id === id),
      ),
    );
    setStyle(next);
  }
  function toggleDirector() {
    cancel();
    update((l) => ({ ...l, directorEnabled: !aiEnabled, recent: [] }));
  }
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
          recent:
            enabled && stage < 6 && attempt.mark !== 'shown' && attempt.mark !== 'group'
              ? [...(l.recent ?? []), d.id].slice(-5)
              : l.recent,
          answers: { ...l.answers, [d.id]: { ...attempt, hint: attempt.hint || !!prev } },
        };
      }),
    [update, enabled, stage],
  );
  const current = useRef({ log, style, index, slides });
  useEffect(() => {
    current.current = { log, style, index, slides };
  }, [log, style, index, slides]);
  const activePeriods = periodsForLevel(course.level);
  const totalLessonMinutes = activePeriods.reduce((n, [, m]) => n + m, 0);
  const recordReading = useCallback(
    (drillId: string, entry: Omit<ReadingLogEntry, 'attempts'>) =>
      update((l) => {
        const prev = l.readings?.[drillId];
        return {
          ...l,
          readings: {
            ...(l.readings ?? {}),
            [drillId]: {
              ...entry,
              attempts: (prev?.attempts ?? 0) + 1,
            },
          },
        };
      }),
    [update],
  );
  const allExitSubmitted = useMemo(() => {
    const exitDrills = slides.map(question).filter((q): q is LectureDrill => Boolean(q && q.round === 'exit' && !q.bonus));
    if (!exitDrills.length) return true;
    return exitDrills.every((q) => {
      const a = log.answers[q.id];
      return Boolean(a && a.mark !== 'group' && a.mark !== 'shown');
    });
  }, [slides, log.answers]);
  const turn = useCallback(
    (next: number) => {
      const { log, style, index, slides } = current.current;
      if (next === index + 1 && slides[next]) {
        const insertion = take(slides, index, log);
        if (insertion) {
          update((l) => ({ ...l, live: [...(l.live ?? []), insertion] }));
          navigate(next);
          return;
        }
        const extra = extraCount(slides, index, log, style === 'timed', course.level);
        if (extra)
          update((l) => ({ ...l, extras: { ...l.extras, [period(slides[index])]: extra } }));
      } else cancel();
      navigate(next);
    },
    [navigate, update, take, cancel, course.level],
  );
  const [resumeQuestion, redo] = useState('');
  const [confirming, confirmReset] = useState(false);
  const reset = () => {
    confirmReset(false);
    redo('');
    move(0);
    save({
      version,
      log: { ...emptyLog(), directorEnabled: log.directorEnabled, seen: { [base[0].id]: true } },
    });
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
  const submit = (d: LectureDrill, a: Observation) => {
    const attempt = { ...a, hint: a.hint || !!log.hints?.[d.id] || !!log.answers[d.id] };
    if (director.observe(course, slides, index, log, attempt)) {
      update((l) => ({
        ...l,
        decisions: { ...l.decisions, [stage]: [...(l.decisions?.[stage] ?? []), d.id] },
      }));
    }
    // Start the follow-up while the learner compares their answer. Only self-assessment
    // commits the first personal attempt or schedules the regular retry.
    if (attempt.mark === 'submitted') return;
    redo('');
    record(d, attempt);
  };

  const jump = (id: string) => {
    const pos = slides.findIndex((s) => question(s)?.id === id);
    if (pos >= 0) move(pos);
  };
  return {
    unitId: course.unitId,
    level: course.level,
    periods: activePeriods,
    totalLessonMinutes,
    part: course.part,
    turn,
    showHint,
    log,
    slides,
    slide,
    stage,
    stats,
    record: submit,
    recordReading,
    allExitSubmitted,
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
    directorEnabled: enabled,
    aiEnabled,
    directorStatus: director.status,
    opening: director.opening,
    toggleDirector,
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
    (s) =>
      period(s) === stage && question(s) && !question(s)?.bonus && !log.answers[question(s)!.id],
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
          {run.paused ? '恢复计时' : '暂停计时'} · {time(elapsed)} / {run.totalLessonMinutes}:00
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
          <button
            type="button"
            aria-label={run.presenting ? 'AI 助教' : '实时教学'}
            disabled={!run.ready}
            aria-pressed={run.aiEnabled}
            title={
              run.presenting
                ? '自动核对答案，开启 AI 后会把需要复核的填词和自由回答交给模型。'
                : '开启后会自动将本题与本讲最近五次个人作答交给教学模型，复核不同填法，可能产生调用费用。关闭后保留已讲内容。'
            }
            onClick={run.toggleDirector}
          >
            {run.presenting ? 'AI 助教' : '实时教学'} ·{' '}
            {run.aiEnabled ? run.directorStatus || '开' : '关'}
          </button>{' '}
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
        {run.periods.map(([name, min], i) => (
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
      {question(run.slide)?.live ? (
        <div className={styles.extraInfo}>
          根据本讲作答生成 · 不计成绩
          <button
            type="button"
            onClick={() => {
              stop();
              run.move(run.slides.indexOf(run.slide) + 1);
            }}
          >
            返回原教案
          </button>
        </div>
      ) : (
        question(run.slide)?.bonus && (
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
        )
      )}
      {run.storageError && <div role="alert">浏览器无法保存练习，请在本页完成。</div>}
      {log.seconds[stage] > run.periods[stage][1] * 60 && pending > 0 && (
        <small>本环节已超过建议用时，可先完成剩下的 {pending} 项，继续辨析并保留课末独立测验。</small>
      )}
    </section>
  );
}

export function TrainingQuestion({
  drill: d,
  run,
  stop,
  advance,
  retry,
  course,
  audio,
  bell,
  answerSeconds = secondsForAnswer(d),
  clocked = false,
  answering = false,
  suspended = false,
  allowVoice = true,
  focusIndex,
  onGrade,
}: {
  drill: LectureDrill;
  run: Training;
  stop: () => void;
  advance: () => void;
  retry: (id: string) => void;
  course: LectureCourse;
  audio: ReferenceAudio;
  bell?: Ref<ClosingBell>;
  answerSeconds?: number;
  clocked?: boolean;
  answering?: boolean;
  suspended?: boolean;
  allowVoice?: boolean;
  focusIndex?: number;
  onGrade?: (d: LectureDrill, ok: boolean, answer: string) => void;
}) {
  const { presenting } = run;
  const submitted = run.answerFor(d.id);
  const prior =
    run.style === 'timed' || (presenting && submitted?.mark !== 'group') ? undefined : submitted;
  const gap = isWordGap(d);
  const { value, setValue, recording, dictate, error, judgment, assess, reset } =
    useLectureResponse(d, audio.teachingMode, presenting, run.aiEnabled, suspended || run.paused);
  const [hint, setHint] = useState(!!run.log.hints?.[d.id]);
  const [compare, compareNow] = useState(false);
  const [elapsed, elapsedSet] = useState(0);
  // Model review can finish after the learner has turned live teaching off.
  const recordAttempt = useRef(run.record);
  useEffect(() => {
    recordAttempt.current = run.record;
  }, [run.record]);
  const isExit = d.round === 'exit';
  const deferExitReveal = isExit && !presenting && !run.allExitSubmitted && Boolean(prior);
  const shown = !deferExitReveal && (!!prior || compare || !!judgment);
  const [fillShortened, setFillShortened] = useState(false);
  const fillReadiness = useMemo(
    () => checkSlideFillReadiness(run.slides, run.log, d),
    [run.slides, run.log, d],
  );
  const activePromptJa =
    fillShortened && d.shortBlank ? d.shortBlank.promptJa : d.prompt.ja;
  const activeCheckTarget: LectureDrill =
    fillShortened && d.shortBlank
      ? { ...d, prompt: { ...d.prompt, ja: d.shortBlank.promptJa }, accept: d.shortBlank.accept }
      : d;
  const held = run.paused || suspended || shown;
  useEffect(() => {
    if (held) return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !run.idle) elapsedSet((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [held, run.idle]);
  function closeAnswer() {
    return assess((result, answer) => {
      if (presenting) {
        if (run.style === 'group' && answer && !submitted)
          recordAttempt.current(d, { mark: 'group', answer: '' });
        return;
      }
      const mark =
        result === 'empty' || result === 'unclear'
          ? 'shown'
          : result === 'correct'
            ? 'correct'
            : 'wrong';
      recordAttempt.current(d, { mark, answer, hint });
      if (mark !== 'shown') onGrade?.(d, mark === 'correct', answer);
    });
  }
  useImperativeHandle(bell, () => ({ close: closeAnswer }));
  function commit(mark: Mark) {
    stop();
    if (mark === 'group' && submitted) {
      compareNow(true);
      return;
    }
    run.record(d, { mark, answer: presenting ? '' : value.trim(), hint });
    if (mark === 'wrong' || mark === 'correct') onGrade?.(d, mark === 'correct', value.trim());
  }
  const choices = d.choices;
  const answer = presenting ? value : (prior?.answer ?? value);
  const canRespond = !presenting || clocked || run.style === 'timed';
  const status =
    judgment &&
    {
      pending: '助教正在核对回答…',
      empty: '助教 · 未收到回答',
      correct: presenting ? '助教 · 有正确回答' : hint ? '助教 · 提示后答对' : '助教 · 回答正确',
      different: '助教 · 与目标词不同',
      wrong: presenting ? '助教 · 没有正确回答' : '助教 · 还需练习',
      unclear: '助教 · 待核对，不计错',
    }[judgment.result];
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
        {d.ai && <span>{d.live ? '实时生成' : 'AI 编写'}</span>}
        <span>
          {d.open
            ? presenting
              ? '自由回答'
              : '独立表达 · 对照自评'
            : choices
              ? '选择题'
              : '填空题'}
        </span>
        {clocked || judgment ? (
          <span>{shown ? '已公布答案' : `限时回答 · ${answerSeconds} 秒`}</span>
        ) : (
          <span>
            建议 {answerSeconds} 秒 · {elapsed >= answerSeconds ? '可以继续思考' : time(elapsed)}
          </span>
        )}
      </div>
      {(d.audioOnly || d.listening) && !shown && (
        <small>点击上方「开始授课」或「继续授课」播放录音。播放结束后可再次点击重听。</small>
      )}
      {(clocked || run.style === 'timed') && !shown && (
        <small>
          时间到自动公布答案。
          {presenting
            ? choices
              ? '不记个人成绩。'
              : '可分行记录多人回答，不记个人成绩。'
            : '可在倒计时结束前修改。'}
        </small>
      )}
      {gap && d.wordClue && (
        <div className={styles.liveLine}>
          <div lang="ja">
            <JapaneseText text={d.wordClue.ja} />
          </div>
          {(audio.teachingMode === 'bilingual' || audio.showTranslation) && (
            <small>{d.wordClue.zh}</small>
          )}
        </div>
      )}
      {d.live?.board.map((line, i) => (
        <div key={i} className={styles.liveLine} data-focused={focusIndex === i}>
          <div lang="ja">
            <JapaneseText text={line.ja} />
          </div>
          {(audio.teachingMode === 'bilingual' || audio.showTranslation) && (
            <small>{line.zh}</small>
          )}
        </div>
      ))}
      {d.partner && (
        <div className={styles.bigQuizStemJa} lang="ja">
          <JapaneseText text={d.partner.ja} />
        </div>
      )}
      {d.partner?.zh && !isExit && <div>{d.partner.zh}</div>}
      {activePromptJa && (
        <div className={styles.bigQuizStemJa} lang="ja">
          {d.testsReading || isExit ? activePromptJa : <JapaneseText text={activePromptJa} />}
        </div>
      )}
      {fillReadiness && !fillReadiness.ready && !shown && !presenting && (
        <div className={styles.bigRevealExplain}>
          <small>提示：{fillReadiness.reasonZh}</small>
        </div>
      )}
      {fillShortened && d.shortBlank?.hintZh && !shown && (
        <div className={styles.bigRevealExplain}>
          <small>缩空脚手架：{d.shortBlank.hintZh}</small>
        </div>
      )}
      {deferExitReveal && (
        <div className={styles.bigRevealExplain} role="status">
          <strong>已记录本题首次作答</strong>
          <p>请先独立提交本讲剩余的课末测验题，全部提交后统一展开答案与讲评。</p>
        </div>
      )}
      {((!d.live && !gap) || audio.teachingMode === 'bilingual' || audio.showTranslation) && (
        <div className={styles.bigQuizPrompt}>{d.prompt.zh}</div>
      )}
      {choices ? (
        <div className={styles.bigChoicesGrid}>
          {choices.map((v, i) => (
            <button
              key={i}
              type="button"
              className={styles.bigChoiceCard}
              disabled={shown || !canRespond || run.paused || suspended}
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
      ) : canRespond && !shown ? (
        <textarea
          className={styles.taskInput}
          lang="ja"
          maxLength={450}
          rows={d.open ? 2 : 1}
          disabled={recording || run.paused || suspended}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={
            clocked || run.style === 'timed'
              ? '输入回答，到时自动核对'
              : d.open
                ? '用日语说或写，提交后对照示范自评'
                : '输入答案，再提交核对'
          }
          aria-label="我的日语答案"
        />
      ) : answer ? (
        <p>
          {presenting ? '收到的回答' : '我的回答'}　{answer}
        </p>
      ) : null}
      {error && <p role="alert">{error}</p>}
      {hint && !shown && !presenting && !isExit && (
        <div className={styles.bigRevealExplain}>{help}</div>
      )}
      {shown && (
        <div className={styles.bigRevealExplain} role="status">
          <strong>
            {status ??
              (prior?.mark === 'correct'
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
                        : '对照示范')}
          </strong>
          {judgment?.note && (
            <>
              {audio.teachingMode === 'ja_only' && (
                <div lang="ja">
                  <JapaneseText text={judgment.note.noteJa} />
                </div>
              )}
              {(audio.teachingMode === 'bilingual' || audio.showTranslation) && (
                <div>{judgment.note.noteZh}</div>
              )}
            </>
          )}
          <AnswerPanel
            key={audio.teachingMode}
            course={course}
            drill={d}
            answer={answer}
            audio={audio}
            version={run.version}
            stop={stop}
            reading={run.log.readings?.[d.id]}
            onRecordReading={(entry) => run.recordReading(d.id, entry)}
          />
          {d.open && !judgment && (
            <small>核对意思、接续和场合，等价表达也可以。自评不计作机器评分。</small>
          )}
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
              retry(d.id);
              setHint(true);
              compareNow(false);
              reset();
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
        ) : deferExitReveal ? (
          <button type="button" onClick={advance}>
            前往下一道测验题
          </button>
        ) : clocked ? (
          !choices &&
          allowVoice && (
            <button type="button" disabled={!answering} onClick={() => void dictate()}>
              {recording ? '结束录音' : '语音回答'}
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
                  run.record(d, { mark: 'submitted', answer: value.trim(), hint });
                  compareNow(true);
                } else if (gap) {
                  stop();
                  void closeAnswer();
                } else {
                  const ok = checkAnswer(activeCheckTarget, value);
                  if (!ok && d.drillStage === 'progressive_fill' && d.shortBlank && !fillShortened) {
                    setFillShortened(true);
                    return;
                  }
                  const confusedWith =
                    !ok && d.choices ? value.trim().slice(0, 120) : undefined;
                  stop();
                  run.record(d, {
                    mark: ok ? 'correct' : 'wrong',
                    answer: value.trim(),
                    hint: hint || fillShortened,
                    elapsedSeconds: elapsed,
                    confusedWith,
                    errorCategory:
                      !ok && d.fullSentenceChoice
                        ? 'direction_reversal'
                        : !ok && d.drillStage === 'progressive_fill'
                          ? 'connection_inflection'
                          : !ok
                            ? 'other'
                            : undefined,
                    skillDimension: d.skillDimension,
                    retestType: d.crossLessonRetest
                      ? 'cross_lesson_retest'
                      : d.round === 'retry'
                        ? 'in_class_retest'
                        : undefined,
                  });
                  onGrade?.(d, ok, value.trim());
                  if (isExit && !presenting) advance();
                }
              }}
            >
              {d.open ? '提交并对照' : '提交答案'}
            </button>
            {(d.open || gap) && allowVoice && (
              <button
                type="button"
                onClick={() => {
                  stop();
                  void dictate();
                }}
              >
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
      {s.evidenceSummary && (
        <details>
          <summary>六维证据与朗读/复测明细</summary>
          <p>
            整句朗读：录音评测 {s.evidenceSummary.micReadings} 次 · 自报朗读（无语音分）{' '}
            {s.evidenceSummary.selfReportReadings} 次 · 只看讲解 {s.evidenceSummary.shownCount} 项
          </p>
          <p>
            混合辨析首次 {s.evidenceSummary.mixedChoiceCorrect}/{s.evidenceSummary.mixedChoiceTotal} ·
            首次无选项填空 {s.evidenceSummary.firstFillCorrect}/{s.evidenceSummary.firstFillTotal}
          </p>
          <p>
            当堂换题复测 {s.evidenceSummary.inClassRetestPassed}/
            {s.evidenceSummary.inClassRetestTotal} · 跨课无提示复测{' '}
            {s.evidenceSummary.crossLessonRetestPassed}/{s.evidenceSummary.crossLessonRetestTotal} ·
            未复测 {s.evidenceSummary.untestedCrossLessonCount} 项（单列，不算成功）
          </p>
          {s.evidenceSummary.frequentConfusions.length > 0 && (
            <p>
              高频误选：
              {s.evidenceSummary.frequentConfusions
                .map((c) => `${c.pair}（${c.count}次）`)
                .join('、')}
            </p>
          )}
        </details>
      )}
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
