'use client';

import { ContrastExamples } from './grammar-feedback';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { classroomKey } from '@/lib/classroom-path';
import { isWordGap } from '@/lib/japanese-classroom/lecture-recall';
import type { ClosingBell } from './use-lecture-response';
import {
  ChevronLeft,
  ChevronRight,
  Headphones,
  Maximize2,
  Mic,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  Volume2,
} from 'lucide-react';
import { JapaneseText, ReadingControls } from '@/components/japanese-classroom/reading';
import {
  conciseZh,
  formatConnectionCardForBoard,
  formatPitfallForBoard,
  toPureJaTerm,
} from '@/lib/japanese-classroom/board-script';
import { type LectureCourse, type LectureSlide } from '@/lib/japanese-classroom/lecture-course';
import {
  speak,
  type ClassroomVoicePrefs,
  type LocalVoicesCatalog,
} from '@/lib/japanese-classroom/voice';
import {
  referencePlayback,
  lecturePlayback,
  type LectureLine,
} from '@/lib/japanese-classroom/lecture-narration';
import { TrainingNav, TrainingQuestion, TrainingResult, type Training } from './lecture-training';
import {
  question,
  repeatSeconds,
  secondsForAnswer,
} from '@/lib/japanese-classroom/lecture-practice';
import type { LectureDrill } from '@/lib/japanese-classroom/lecture-course';
import styles from './lecture.module.css';

export type ClassroomPacePreset = 'compact' | 'standard' | 'ample';

const timingKey = 'jp-lecture-timing-v1';
type LectureTiming = { slideSeconds?: number; answerSeconds?: number };

function readTiming(): LectureTiming {
  try {
    const saved = JSON.parse(localStorage.getItem(classroomKey(timingKey)) ?? '{}');
    const { slideSeconds, answerSeconds } = saved;
    return {
      slideSeconds:
        Number.isFinite(slideSeconds) && slideSeconds >= 0 && slideSeconds <= 60
          ? slideSeconds
          : undefined,
      answerSeconds:
        Number.isInteger(answerSeconds) && answerSeconds >= 1 && answerSeconds <= 300
          ? answerSeconds
          : undefined,
    };
  } catch {
    return {};
  }
}

const PACE_CONFIG: Record<
  ClassroomPacePreset,
  { label: string; repeatMs: number; slideGapMs: number; boardHoldMs: number }
> = {
  compact: {
    label: '紧凑跟读',
    repeatMs: 1500,
    slideGapMs: 700,
    boardHoldMs: 1500,
  },
  standard: {
    label: '标准跟读',
    repeatMs: 3000,
    slideGapMs: 1000,
    boardHoldMs: 2300,
  },
  ample: {
    label: '从容跟读',
    repeatMs: 4500,
    slideGapMs: 1300,
    boardHoldMs: 3200,
  },
};

const HOLD_BOARD_KINDS = new Set<LectureSlide['kind']>([
  'grammar_board',
  'contrast_board',
  'kanji_board',
  'discourse_board',
  'paired_examples',
  'inflection_board',
]);

function waitWithCountdown(
  durationMs: number,
  signal: AbortSignal,
  onTick: (remainSec: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const endAt = Date.now() + durationMs;
    let timer: number;
    function tick() {
      const left = endAt - Date.now();
      if (left <= 0) {
        signal.removeEventListener('abort', onAbort);
        onTick(0);
        resolve();
      } else {
        onTick(Math.ceil(left / 1000));
        timer = window.setTimeout(tick, Math.min(200, left));
      }
    }
    function onAbort() {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    signal.addEventListener('abort', onAbort, { once: true });
    tick();
  });
}

export function BigScreenStage({
  course,
  voicePrefs,
  localVoices,
  projectorWide,
  suspended,
  slides,
  slideIdx,
  setSlideIdx,
  onToggleProjectorWide,
  run,
  onGrade,
  onSwitchToWorkbook,
}: {
  course: LectureCourse;
  voicePrefs: ClassroomVoicePrefs;
  localVoices: LocalVoicesCatalog | null;
  projectorWide: boolean;
  suspended: boolean;
  slides: LectureSlide[];
  slideIdx: number;
  setSlideIdx: (index: number) => void;
  onToggleProjectorWide: () => void;
  run: Training;
  onGrade: (d: LectureDrill, ok: boolean, answer: string) => void;
  onSwitchToWorkbook: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [pace, setPace] = useState<ClassroomPacePreset>('standard');
  const [timing, setTiming] = useState<LectureTiming>({});
  const [editTiming, setEditTiming] = useState(false);
  const [timingError, setTimingError] = useState(false);
  useEffect(() => setTiming(readTiming()), []);
  function applyTiming(next: LectureTiming) {
    setTiming(next);
    setEditTiming(false);
    try {
      localStorage.setItem(classroomKey(timingKey), JSON.stringify(next));
      setTimingError(false);
    } catch {
      setTimingError(true);
    }
  }
  // Read settings at the start of each wait without restarting a playing cue.
  const currentTiming = useEffectEvent(() => timing);
  const [focusIdx, setFocusIdx] = useState<number | undefined>(undefined);

  const [beatState, setBeatState] = useState<{
    kind: 'repeat' | 'think' | 'hold';
    sec: number;
    reveal?: boolean;
  } | null>(null);
  const [caption, setCaption] = useState<{
    slide: LectureSlide;
    japanese: boolean;
    text: { ja: string; zh: string };
    silent: boolean;
    feedback?: boolean;
  } | null>(null);
  const resume = useRef({ cue: 0, segment: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const subtitlesRef = useRef<HTMLDivElement>(null);
  const expanded = isFullscreen || projectorWide;
  const manual = useRef<AbortController | null>(null);
  const reviewed = useRef(false);
  const [clip, setClip] = useState('');
  const [audioError, setAudioError] = useState('');
  const runCtl = useRef<AbortController | null>(null);
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;
  const paceRef = useRef(pace);
  paceRef.current = pace;
  const localVoicesRef = useRef(localVoices);
  localVoicesRef.current = localVoices;

  const activeSlide: LectureSlide = slides[Math.min(slideIdx, slides.length - 1)] ?? slides[0];
  const drill = question(activeSlide);
  const hasAnswer = !!(
    drill &&
    run.answerFor(drill.id) &&
    (!run.presenting || run.answerFor(drill.id)?.mark === 'group')
  );
  const timed = run.style === 'timed' || isWordGap(drill);
  const rememberDisclosure = run.showHint;
  const bell = useRef<ClosingBell>(null);
  const remaining = useRef<number | null>(null);
  const [activeLimit, setActiveLimit] = useState<number>();
  const thinking = activeLimit !== undefined;
  const waitingForAnswer = useEffectEvent(() => run.style === 'timed' || !hasAnswer);
  function retryQuestion(id: string) {
    stopAutoPlay();
    resume.current = { cue: 0, segment: 0 };
    setCaption(null);
    reviewed.current = false;
    run.retry(id);
  }
  const advanceAfterSpeech = useEffectEvent(() => {
    if (slideIdx < slides.length - 1) jumpToSlide(slideIdx + 1);
    else {
      resume.current = { cue: 0, segment: 0 };
      setPlaying(false);
    }
  });
  const trackPlayback = run.setPlaying;
  const opening = run.opening;
  useEffect(() => {
    trackPlayback(playing || !!clip);
    return () => trackPlayback(false);
  }, [playing, clip, trackPlayback]);
  const isJaOnly = voicePrefs.teachingMode !== 'bilingual';
  const currentCaption =
    caption?.slide.id === activeSlide.id && caption.japanese === isJaOnly ? caption : null;
  const subtitle =
    currentCaption?.text ??
    (playing ? null : lecturePlayback(activeSlide.cues[0], isJaOnly).captions[0]);

  // Submitting an answer can rebuild the deck, including the current live slide.
  // Only a different page or language should reset its playback and captions.
  useEffect(() => {
    resume.current = { cue: 0, segment: 0 };
    manual.current?.abort();
    manual.current = null;
    setClip('');
    setAudioError('');
    reviewed.current = false;
    setCaption(null);
    remaining.current = null;
    setActiveLimit(undefined);
    boardRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    const stage = stageRef.current;
    if (stage) {
      stage.scrollTop = 0;
      if (stage.getBoundingClientRect().top < -12) stage.scrollIntoView({ block: 'start' });
    }
    setFocusIdx(undefined);

    setBeatState(null);
  }, [activeSlide.id, isJaOnly, run.style]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      manual.current?.abort();
      runCtl.current?.abort();
    };
  }, []);

  useEffect(() => {
    // A new caption starts at its first line even after reading a long translation.
    subtitlesRef.current?.scrollTo(0, 0);
  }, [currentCaption, activeSlide]);

  useEffect(() => {
    if (!playing || (focusIdx === undefined && !(expanded && currentCaption?.feedback))) return;
    const board = boardRef.current;
    const row = board?.querySelector<HTMLElement>(
      currentCaption?.feedback ? '[data-task] [role="status"]' : '[data-focused="true"]',
    );
    if (!board || !row) return;
    const area = row.getBoundingClientRect();
    if (expanded) {
      const bounds = board.getBoundingClientRect();
      if (area.top < bounds.top || area.bottom > bounds.bottom) {
        const offset = Math.max(0, (bounds.height - area.height) / 2);
        board.scrollBy({ top: area.top - bounds.top - offset, behavior: 'smooth' });
      }
    } else if (area.bottom > window.innerHeight * 0.83 || area.top < 0) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [focusIdx, playing, activeSlide, expanded, currentCaption?.feedback]);
  const stopAutoPlay = useCallback(() => {
    manual.current?.abort();
    manual.current = null;
    setClip('');
    runCtl.current?.abort();
    runCtl.current = null;
    setPlaying(false);
    setBeatState(null);
  }, []);

  const jumpToSlide = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
      if (clamped === slideIdx) return;
      runCtl.current?.abort();
      setSlideIdx(clamped);
    },
    [slides, slideIdx, setSlideIdx],
  );

  useEffect(() => {
    if (suspended || run.paused) stopAutoPlay();
  }, [suspended, run.paused, stopAutoPlay]);

  // Each slide owns one cancellable sequence. Manual turns and auto-advance share the same path.
  useEffect(() => {
    if (!playing || suspended || run.paused) return;
    manual.current?.abort();
    manual.current = null;
    setClip('');
    const ctl = new AbortController();
    runCtl.current = ctl;

    async function runSlide() {
      try {
        const slide = activeSlide;
        let checking: Promise<void> | undefined;
        for (let cIdx = resume.current.cue; cIdx < slide.cues.length; cIdx++) {
          if (ctl.signal.aborted) return;
          const cue = slide.cues[cIdx];
          const prefs = voicePrefsRef.current;
          const catalog = localVoicesRef.current;
          const localOk = Boolean(catalog?.backendStatus === 'ok');
          const jaOnlyNow = prefs.teachingMode !== 'bilingual';

          // Partner voice for dialogue speaker B
          const partnerJa =
            prefs.engine === 'local' && catalog?.kokoroReady
              ? prefs.jaVoice.includes('_m') || prefs.jaVoice === 'jm_kumo'
                ? 'jf_alpha'
                : 'jm_kumo'
              : prefs.jaVoice;

          const cuePrefs = cue.voiceRole === 'B' ? { ...prefs, jaVoice: partnerJa } : prefs;

          const { speech, captions } = lecturePlayback(cue, jaOnlyNow);
          const first = resume.current.cue === cIdx ? resume.current.segment : 0;
          let displayed = -1;
          // A single phrase may be split into multiple audio buffers. Its original
          // segmentIndex survives chunking, mixed-language routing and cached WAVs.
          function showSegment(index: number, silent = false) {
            if (ctl.signal.aborted || index <= displayed || !captions[index]) return;
            displayed = index;
            resume.current = { cue: cIdx, segment: index };
            setFocusIdx(cue.focusIndex);

            setCaption({
              slide,
              japanese: jaOnlyNow,
              text: captions[index],
              silent,
              feedback: cue.revealAnswer,
            });
          }

          try {
            if (remaining.current === null)
              await speak(speech.slice(first), localOk, ctl.signal, cuePrefs, {
                opening: drill?.live && cIdx === 0 ? opening.current : undefined,
                onChunkStart: (_, chunk) => {
                  if (chunk.segmentIndex !== undefined) showSegment(chunk.segmentIndex);
                },
              });
          } catch {
            if (ctl.signal.aborted) return;
            // Keep all remaining lines readable if the speech engine is unavailable.
            for (let i = Math.max(first, displayed + 1); i < speech.length; i++) {
              showSegment(i, true);
              await waitWithCountdown(
                Math.min(5500, Math.max(1600, speech[i].text.length * 110)),
                ctl.signal,
                () => undefined,
              );
            }
          }

          if (ctl.signal.aborted) return;
          const activePace = PACE_CONFIG[paceRef.current];
          if (cue.pauseKind === 'repeat') {
            const jp =
              cue.repeatTargetJa ||
              speech
                .filter((l) => l.lang === 'ja')
                .map((l) => l.text)
                .join('');
            const minimum = repeatSeconds(jp, prefs.jaSpeed);
            const delay = Math.max(
              activePace.repeatMs,
              minimum * 1000 + activePace.repeatMs - 3000,
            );
            await waitWithCountdown(delay, ctl.signal, (sec) =>
              setBeatState(
                sec > 0
                  ? { kind: 'repeat', sec, reveal: Boolean(cue.revealAnswer) }
                  : null,
              ),
            );
            setBeatState(null);
          } else if (cue.pauseKind === 'think' && waitingForAnswer()) {
            if (!timed || !drill) {
              resume.current = { cue: 0, segment: 0 };
              setPlaying(false);
              return;
            }
            const limit = currentTiming().answerSeconds ?? secondsForAnswer(drill);
            const delay = remaining.current ?? limit * 1000;
            const endAt = Date.now() + delay;
            if (remaining.current === null) setActiveLimit(limit);
            resume.current = { cue: cIdx, segment: 0 };
            const freeze = () => {
              remaining.current = Math.max(1, endAt - Date.now());
            };
            ctl.signal.addEventListener('abort', freeze, { once: true });
            await waitWithCountdown(delay, ctl.signal, (sec) =>
              setBeatState(sec > 0 ? { kind: 'think', sec } : null),
            );
            ctl.signal.removeEventListener('abort', freeze);
            if (ctl.signal.aborted) return;
            remaining.current = null;
            setActiveLimit(undefined);
            resume.current = { cue: cIdx + 1, segment: 0 };
            if (run.presenting) rememberDisclosure(drill);
            checking = bell.current?.close();
          }
        }

        if (ctl.signal.aborted) return;
        // Play the answer immediately. Only the transition to the next page waits
        // for outstanding speech recognition / review, both with a bounded deadline.
        if (checking) await checking;
        if (ctl.signal.aborted) return;
        const gap = currentTiming().slideSeconds;
        const activePace = PACE_CONFIG[paceRef.current];
        if (gap === undefined && HOLD_BOARD_KINDS.has(slide.kind)) {
          const holdMs = Math.max(checking ? 1600 : 0, activePace.boardHoldMs);
          await waitWithCountdown(holdMs, ctl.signal, (sec) =>
            setBeatState(sec > 0 ? { kind: 'hold', sec } : null),
          );
          setBeatState(null);
        } else {
          const gapMs =
            gap === undefined ? Math.max(checking ? 1600 : 0, activePace.slideGapMs) : gap * 1000;
          await waitWithCountdown(gapMs, ctl.signal, () => undefined);
        }
        if (!ctl.signal.aborted) advanceAfterSpeech();
      } catch {
        if (!ctl.signal.aborted) stopAutoPlay();
      }
    }

    void runSlide();
    return () => {
      ctl.abort();
    };
  }, [
    playing,
    suspended,
    run.paused,
    slideIdx,
    activeSlide,
    run.presenting,
    rememberDisclosure,
    opening,
    timed,
    drill,
    stopAutoPlay,
  ]);

  const toggleFullscreen = useCallback(async () => {
    if (projectorWide) {
      onToggleProjectorWide();
      return;
    }
    try {
      if (!document.fullscreenElement && stageRef.current) {
        await stageRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        onToggleProjectorWide();
      }
    } catch {
      onToggleProjectorWide();
    }
  }, [onToggleProjectorWide, projectorWide]);

  useEffect(() => {
    function hide() {
      if (document.hidden) stopAutoPlay();
    }
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [stopAutoPlay]);

  // Presenter clicker / classroom keyboard shortcuts (Space, Left/Right, PageUp/PageDown, Enter, F)
  useEffect(() => {
    if (suspended) return;
    function onKey(e: KeyboardEvent) {
      if (projectorWide && e.key === 'Escape') {
        onToggleProjectorWide();
        return;
      }
      if (run.paused) return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest('input, textarea, select, [role="dialog"], summary'))
      )
        return;
      if (
        [' ', 'Enter'].includes(e.key) &&
        e.target instanceof HTMLElement &&
        e.target.closest('a, button')
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (playing) stopAutoPlay();
        else setPlaying(true);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        jumpToSlide(slideIdx + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToSlide(slideIdx - 1);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    activeSlide.kind,
    jumpToSlide,
    playing,
    slideIdx,
    stopAutoPlay,
    toggleFullscreen,
    projectorWide,
    onToggleProjectorWide,
    suspended,
    run.paused,
  ]);

  async function playClip(id: string, lines: LectureLine[]) {
    stopAutoPlay();
    if (id === clip || suspended) return;
    const ctl = new AbortController();
    manual.current = ctl;
    const { speech, captions } = referencePlayback(lines, isJaOnly);
    setClip(id);
    setAudioError('');
    try {
      await speak(speech, localVoices?.backendStatus === 'ok', ctl.signal, voicePrefs, {
        skipPrebake: id === 'slow',
        onChunkStart: (_, chunk) => {
          const text = captions[chunk.segmentIndex ?? 0];
          if (!text || ctl.signal.aborted) return;
          setCaption({ slide: activeSlide, japanese: isJaOnly, text, silent: false });
        },
      });
      if (!ctl.signal.aborted && (id === 'why' || id === 'details')) reviewed.current = true;
    } catch {
      if (!ctl.signal.aborted) setAudioError('播放未完成，请检查课堂语音设置后重试。');
    } finally {
      if (manual.current === ctl) {
        manual.current = null;
        setClip('');
      }
    }
  }

  function lectureFeedback() {
    manual.current?.abort();
    if (
      reviewed.current ||
      run.paused ||
      !hasAnswer ||
      (!currentCaption && !drill?.choiceNotes?.length)
    ) {
      jumpToSlide(slideIdx + 1);
      return;
    }
    const idx = activeSlide.cues.findIndex((c) => c.revealAnswer);
    if (idx === -1) {
      jumpToSlide(slideIdx + 1);
      return;
    }
    resume.current = { cue: idx, segment: 0 };
    setPlaying(true);
  }
  const progressPct = slides.length > 1 ? Math.round(((slideIdx + 1) / slides.length) * 100) : 100;

  return (
    <div ref={stageRef} className={styles.projectorWrap} data-fullscreen={expanded}>
      <div className={styles.projectorControls}>
        <div className={styles.directorBar}>
          <div className={styles.directorMainControls}>
            <button
              type="button"
              className={styles.directorPlayBtn}
              data-playing={playing}
              disabled={suspended || !run.ready || run.paused}
              onClick={() => (playing ? stopAutoPlay() : setPlaying(true))}
            >
              {playing ? <Pause size={18} /> : <Play size={18} />}
              {playing ? '暂停授课' : slideIdx > 0 || currentCaption ? '继续授课' : '开始授课'}
            </button>

            <button
              type="button"
              disabled={!run.ready || slideIdx <= 0}
              onClick={() => jumpToSlide(slideIdx - 1)}
              title="上一页板书 (← / PageUp)"
            >
              <ChevronLeft size={17} /> 上一页
            </button>

            <span className={styles.slideCounter}>
              {slideIdx + 1} / {slides.length}
            </span>

            <button
              type="button"
              disabled={!run.ready || slideIdx >= slides.length - 1}
              onClick={() => jumpToSlide(slideIdx + 1)}
              title="下一页板书 (→ / PageDown)"
            >
              下一页 <ChevronRight size={17} />
            </button>

            {slideIdx > 0 && !playing && (
              <button type="button" onClick={() => jumpToSlide(0)} title="回到第 1 页开堂板书">
                <RotateCcw size={15} /> 回到首页
              </button>
            )}
          </div>

          <div className={styles.directorRightControls}>
            {expanded && <ReadingControls />}

            <label className={styles.paceSelectWrap} title="按句长和语速调整跟读时间">
              <select
                value={pace}
                onChange={(e) => setPace(e.target.value as ClassroomPacePreset)}
                aria-label="课堂跟读与思考留白节奏"
              >
                {Object.entries(PACE_CONFIG).map(([k, cfg]) => (
                  <option key={k} value={k}>
                    {cfg.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              aria-expanded={editTiming}
              onClick={() => setEditTiming(!editTiming)}
              title="设置板书切换延迟和答题倒计时"
            >
              <Timer size={15} /> 时长设置
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="教室投影大屏全屏 (快捷键 F)"
            >
              {isFullscreen || projectorWide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {isFullscreen ? '退出全屏' : projectorWide ? '退出宽屏' : '全屏'}
            </button>
          </div>
        </div>

        {editTiming && (
          <form
            className={styles.timingForm}
            aria-label="课堂时长设置"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const seconds = (name: string) =>
                data.get(name) ? Number(data.get(name)) : undefined;
              applyTiming({ slideSeconds: seconds('slide'), answerSeconds: seconds('answer') });
            }}
          >
            <label>
              板书切换延迟
              <input
                aria-label="板书切换延迟"
                name="slide"
                type="number"
                min={0}
                max={60}
                step={0.1}
                placeholder="自动"
                defaultValue={timing.slideSeconds}
              />{' '}
              秒
            </label>
            <label>
              答题倒计时
              <input
                aria-label="答题倒计时"
                name="answer"
                type="number"
                min={1}
                max={300}
                placeholder="按题型"
                defaultValue={timing.answerSeconds}
              />{' '}
              秒
            </label>
            <button type="submit">保存</button>
            <button type="button" onClick={() => applyTiming({})}>
              恢复默认
            </button>
            <small>留空沿用默认时长。保存后从下一次计时生效。</small>
          </form>
        )}
        {timingError && <div role="alert">浏览器无法保存时长设置，本次授课仍可使用。</div>}
        <TrainingNav run={run} stop={stopAutoPlay} />
      </div>
      {/* Progress Scrubber Bar */}
      <div className={styles.slideProgressTrack} role="progressbar" aria-valuenow={progressPct}>
        <div className={styles.slideProgressFill} style={{ width: `${progressPct}%` }} />
      </div>

      {/* Main Classroom Blackboard Slide Canvas */}
      <div
        ref={boardRef}
        className={styles.blackboardCanvas}
        role="region"
        aria-label="课堂板书"
        tabIndex={expanded ? 0 : undefined}
      >
        <div className={styles.slideTopMeta}>
          <span className={styles.slidePhasePill}>{activeSlide.phaseLabel}</span>
          <span className={styles.slideUnitMeta}>
            {course.moduleTitle} · {course.unitId} 第 {course.part} 讲
          </span>
          {course.aiEnhanced && <span className={styles.slidePrepBadge}>AI 讲义</span>}
          <span className={styles.slideLangTag}>{isJaOnly ? '全日语授课' : '中日双语'}</span>
        </div>

        <h2 className={styles.slideHeadline}>{activeSlide.title}</h2>

        {/* SLIDE KIND 1: OPENING */}
        {activeSlide.kind === 'opening' && (
          <div className={styles.openingBoard}>
            <div className={styles.bigGoalCard}>
              <h3>本讲句型</h3>
              <ul>
                {activeSlide.goals.map((g, i) => {
                  const parenIdx = g.indexOf('（');
                  const patJa = parenIdx > 0 ? g.slice(0, parenIdx) : g;
                  const glossZh = parenIdx > 0 ? g.slice(parenIdx) : '';
                  return (
                    <li key={i}>
                      <span className={styles.goalNum}>{i + 1}</span>
                      <span>
                        <span lang="ja">
                          <JapaneseText text={patJa} />
                        </span>
                        {glossZh && <span lang="zh-CN">{glossZh}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className={styles.bigPrereqCard}>
              <h3>{course.program?.design ? '本课目标' : '课前复习'}</h3>
              <p>{activeSlide.prerequisitesZh}</p>
              <div className={styles.shortcutHint}>
                讲台快捷键：<strong>空格</strong> 播放/暂停 · <strong>← / →</strong> 翻页板书 ·{' '}
                <strong>F</strong> 投影全屏
              </div>
            </div>
          </div>
        )}

        {/* SLIDE KIND 2: INFLECTION WARMUP BOARD */}
        {activeSlide.kind === 'inflection_board' && (
          <div className={styles.bigInflectionBoard}>
            <p className={styles.boardSubNote}>{activeSlide.focusTipZh}</p>
            <table className={styles.bigBoardTable}>
              <thead>
                <tr>
                  <th>辞书形（原形）</th>
                  <th>词类身份</th>
                  <th>ます形</th>
                  <th>て形</th>
                  <th>た形</th>
                  <th>ない形</th>
                </tr>
              </thead>
              <tbody>
                {activeSlide.rows.map((row, idx) => (
                  <tr key={row.id} data-focused={focusIdx === idx}>
                    <td lang="ja">
                      <strong>
                        <JapaneseText text={row.word} kana={row.reading} />
                      </strong>
                      <small>
                        （{row.reading} · {row.meaningZh}）
                      </small>
                    </td>
                    <td>
                      <span className={styles.bigBadge}>{row.badgeZh}</span>
                    </td>
                    <td lang="ja">
                      <JapaneseText text={row.forms.polite} kana={row.kanaForms.polite} />
                    </td>
                    <td lang="ja" className={styles.bigHighlightCol}>
                      <JapaneseText text={row.forms.te} kana={row.kanaForms.te} />
                    </td>
                    <td lang="ja">
                      <JapaneseText text={row.forms.ta} kana={row.kanaForms.ta} />
                    </td>
                    <td lang="ja" className={styles.bigHighlightCol}>
                      <JapaneseText text={row.forms.nai} kana={row.kanaForms.nai} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* SLIDE KIND 3: VOCAB CHUNK (4 BIG CARDS PER SLIDE) */}
        {activeSlide.kind === 'vocab_chunk' && (
          <div className={styles.bigVocabGrid}>
            {activeSlide.cards.map((v, idx) => (
              <div key={v.id} className={styles.bigVocabCard} data-focused={focusIdx === idx}>
                <div className={styles.bigVocabHeader}>
                  <span className={styles.bigWordJa} lang="ja">
                    <JapaneseText text={v.word} kana={v.reading} />
                  </span>
                  {v.reading !== v.word && (
                    <span className={styles.bigReadingJa} lang="ja">
                      {v.reading} {v.pitch}
                    </span>
                  )}
                </div>
                <div className={styles.badgeRow}>
                  <span className={styles.bigBadge}>{v.posBadgeZh}</span>
                  {v.phoneticNotes.map((n) => (
                    <span key={n} className={styles.bigTrapBadge}>
                      {n}
                    </span>
                  ))}
                </div>
                <div className={styles.bigMeaningZh}>{v.meaningZh}</div>
                <div className={styles.bigCollocation}>
                  <span lang="ja">
                    <JapaneseText text={v.collocation.ja} kana={v.collocation.kana} />
                  </span>
                  <small>{v.collocation.zh}</small>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* SLIDE KIND 4: KANJI BOARD */}
        {activeSlide.kind === 'kanji_board' && (
          <div className={styles.bigKanjiGrid}>
            {activeSlide.cards.map((k, idx) => (
              <div key={k.id} className={styles.bigKanjiCard} data-focused={focusIdx === idx}>
                <div className={styles.bigKanjiGlyph} lang="ja">
                  {k.character}
                </div>
                <div className={styles.bigKanjiInfo}>
                  {k.onyomi.length > 0 && (
                    <div>
                      <strong>{isJaOnly ? '音読み：' : '音读：'}</strong>
                      <span lang="ja">
                        {k.onyomi.slice(0, 3).map((on, i) => (
                          <span key={on}>
                            {i > 0 && ' / '}
                            <JapaneseText text={on} />
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                  {k.kunyomi.length > 0 && (
                    <div>
                      <strong>{isJaOnly ? '訓読み：' : '训读：'}</strong>
                      <span lang="ja">
                        {k.kunyomi.slice(0, 3).map((kun, i) => (
                          <span key={kun}>
                            {i > 0 && ' / '}
                            <JapaneseText text={kun} />
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                  <div className={styles.bigKanjiWords} lang="ja">
                    {k.lessonWords.map((lw, i) => (
                      <span key={lw}>
                        {i > 0 && ' · '}
                        <JapaneseText text={lw} />
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* SLIDE KIND 5: DISCOURSE / GRAMMAR BLACKBOARD */}
        {activeSlide.kind === 'discourse_board' && (
          <div className={styles.bigGrammarStage}>
            <div className={styles.bigGrammarTop}>
              <div className={styles.bigFormulaPill}>{activeSlide.badgeZh}</div>
              <div className={styles.bigGrammarMeaning}>
                {isJaOnly ? (
                  <>
                    <span lang="ja">
                      {activeSlide.registerTipJa || '今日のポイントを確認しましょう。'}
                    </span>
                    {voicePrefs.showLiveTranslation !== false && activeSlide.registerTipZh && (
                      <div className={styles.bigSubZh} lang="zh-CN">
                        {activeSlide.registerTipZh}
                      </div>
                    )}
                  </>
                ) : (
                  activeSlide.registerTipZh
                )}
              </div>
            </div>
            <div className={styles.bigExampleList}>
              {activeSlide.paragraphs.map((p, idx) => (
                <div key={idx} className={styles.bigExampleCard} data-focused={focusIdx === idx}>
                  <div className={styles.bigExampleJa} lang="ja">
                    <JapaneseText text={p.ja} />
                  </div>
                  {(voicePrefs.showLiveTranslation !== false || !isJaOnly) && (
                    <div className={styles.bigExampleZh}>{p.zh}</div>
                  )}
                  {isJaOnly
                    ? p.focusNoteJa && (
                        <div className={styles.bigAiTipBanner}>
                          <strong lang="ja">ポイント：</strong>
                          <span lang="ja">{p.focusNoteJa}</span>
                          {voicePrefs.showLiveTranslation !== false && p.focusNoteZh && (
                            <div className={styles.bigSubZh} lang="zh-CN">
                              {p.focusNoteZh}
                            </div>
                          )}
                        </div>
                      )
                    : p.focusNoteZh && (
                        <div className={styles.bigAiTipBanner}>
                          <strong>观察重点：</strong>
                          {p.focusNoteZh}
                        </div>
                      )}
                </div>
              ))}
            </div>
          </div>
        )}
        {activeSlide.kind === 'paired_examples' && (
          <ContrastExamples pair={activeSlide.pair} active={focusIdx} dark />
        )}
        {activeSlide.kind === 'grammar_board' &&
          (() => {
            const act = activeSlide.act ?? 'rules';
            const board = activeSlide.board;
            const formulaText = isJaOnly
              ? board.structureJa || toPureJaTerm(board.structure)
              : board.structure;
            const showZh = voicePrefs.showLiveTranslation !== false;
            const connSource = board.connectionCards?.length
              ? board.connectionCards.map((c) => ({
                  pos: c.posZh,
                  rule: c.ruleZh,
                  posJa: c.posJa,
                  ruleJa: c.ruleJa,
                  highlight: c.highlight,
                }))
              : board.connectionMatrix;
            const connCards = connSource.slice(0, 3).map((c) => formatConnectionCardForBoard(c));
            const examplesToShow = activeSlide.exampleSlice ?? board.examples;
            const pitfall = board.pitfallZh?.trim() ? formatPitfallForBoard(board) : null;

            return (
              <div className={styles.bigGrammarStage}>
                <div className={styles.bigGrammarTop}>
                  <div className={styles.bigFormulaPill} lang={isJaOnly ? 'ja' : undefined}>
                    {formulaText}
                  </div>
                  <div className={styles.bigGrammarMeaning}>
                    {isJaOnly ? (
                      <>
                        {board.meaningJa ? (
                          <span lang="ja">{board.meaningJa}</span>
                        ) : (
                          showZh && (
                            <span lang="zh-CN">{conciseZh(board.meaningZh, 46)}</span>
                          )
                        )}
                        {board.meaningJa && showZh && board.meaningZh && (
                          <div className={styles.bigSubZh} lang="zh-CN">
                            {conciseZh(board.meaningZh, 46)}
                          </div>
                        )}
                      </>
                    ) : (
                      <>核心含义：{conciseZh(board.meaningZh, 46)}</>
                    )}
                  </div>
                </div>

                {act === 'rules' ? (
                  <div className={styles.bigConnGrid}>
                    {connCards.map((c, idx) => (
                      <div
                        key={idx}
                        className={styles.bigConnBox}
                        data-highlight={c.highlight}
                        data-focused={focusIdx === idx}
                      >
                        {isJaOnly ? (
                          <>
                            <strong lang="ja">{c.posJa}</strong>
                            <span lang="ja">{c.ruleJa}</span>
                            {showZh && (c.posZh !== c.posJa || c.ruleZh !== c.ruleJa) && (
                              <small lang="zh-CN">
                                {c.posZh}：{c.ruleZh}
                              </small>
                            )}
                          </>
                        ) : (
                          <>
                            <strong>{c.posZh}</strong>
                            <span>{c.ruleZh}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {pitfall && (
                      <div
                        className={styles.bigPitfallBanner}
                        data-focused={focusIdx === 99}
                      >
                        {isJaOnly ? (
                          <>
                            <strong lang="ja">注意点：</strong>
                            <span lang="ja">{pitfall.pitfallJa}</span>
                            {showZh && pitfall.pitfallZh && (
                              <div className={styles.bigSubZh} lang="zh-CN">
                                {pitfall.pitfallZh}
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <strong>避坑红线：</strong>
                            {pitfall.pitfallZh}
                          </>
                        )}
                      </div>
                    )}

                    <div className={styles.bigExampleList}>
                      {examplesToShow.map((ex, idx) => (
                        <div
                          key={idx}
                          className={styles.bigExampleCard}
                          data-focused={focusIdx === idx}
                        >
                          <div className={styles.bigExampleJa} lang="ja">
                            <JapaneseText text={ex.ja} kana={ex.kana} />
                          </div>
                          {(!isJaOnly || showZh) && (
                            <div className={styles.bigExampleZh}>{ex.zh}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

        {/* SLIDE KIND 6: CONTRAST BOARD */}
        {activeSlide.kind === 'contrast_board' && (
          <div className={styles.bigInflectionBoard}>
            <p className={styles.boardSubNote}>
              {isJaOnly && voicePrefs.showLiveTranslation === false
                ? '接続の形と例文を比べてみましょう。'
                : activeSlide.focusZh}
            </p>
            <table className={styles.bigBoardTable}>
              <thead>
                {isJaOnly ? (
                  <tr>
                    <th>文型</th>
                    <th>接続の形</th>
                    <th>意味・ポイント</th>
                    <th>例文</th>
                  </tr>
                ) : (
                  <tr>
                    <th>句型</th>
                    <th>接续要求</th>
                    <th>语感与适用场景</th>
                    <th>代表例句</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {activeSlide.rows.map((r, idx) => (
                  <tr key={r.id} data-focused={focusIdx === idx}>
                    <td lang="ja">
                      <strong>
                        <JapaneseText text={r.pattern} />
                      </strong>
                    </td>
                    <td lang={isJaOnly ? 'ja' : undefined}>
                      {isJaOnly ? toPureJaTerm(r.structure) : r.structure}
                    </td>
                    <td>
                      {!isJaOnly || voicePrefs.showLiveTranslation !== false ? (
                        <>
                          <strong>{r.meaning_zh}</strong>
                          {r.nuance_zh && (
                            <small style={{ display: 'block' }}>
                              {conciseZh(r.nuance_zh, 46)}
                            </small>
                          )}
                        </>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                    <td lang="ja">
                      <div>
                        <JapaneseText text={r.example_jp} />
                      </div>
                      {(!isJaOnly || voicePrefs.showLiveTranslation !== false) && (
                        <small lang="zh-CN">{r.example_zh}</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* SLIDE KIND 7: DIALOGUE PASS 1 BLIND LISTENING */}
        {activeSlide.kind === 'dialogue_blind' && (
          <div className={styles.bigBlindStage}>
            <div className={styles.blindListeningBanner}>
              <Headphones size={28} />
              <div>
                <strong>第一遍盲听训练（台词已隐藏，请全班用耳朵捕捉关键信息）</strong>
                <p>{activeSlide.sceneZh}</p>
              </div>
            </div>

            <div className={styles.blindSpeakersRow}>
              {activeSlide.speakers.map((sp) => (
                <div
                  key={sp.role}
                  className={styles.blindSpeakerPod}
                  data-role={sp.role}
                  data-speaking={
                    focusIdx !== undefined && course.dialogue.lines[focusIdx]?.role === sp.role
                  }
                >
                  <div className={styles.bigAvatarCircle}>{sp.role}</div>
                  <span>{sp.name}</span>
                  <Volume2 size={18} />
                </div>
              ))}
            </div>
          </div>
        )}

        {activeSlide.kind === 'dialogue_study' && (
          <div className={styles.bigDialogueStage}>
            {activeSlide.lines.map((line, idx) => (
              <div
                key={idx}
                className={styles.bigDialogueRow}
                data-role={line.role}
                data-focused={focusIdx === idx}
              >
                <div className={styles.bigSpeakerTag}>
                  <span className={styles.bigAvatarCircle}>{line.role}</span>
                  <strong>{line.speaker}</strong>
                </div>
                <div className={styles.bigDialogueText}>
                  <div className={styles.bigLineJa} lang="ja">
                    <JapaneseText text={line.ja} kana={line.kana} />
                  </div>
                  {voicePrefs.showLiveTranslation !== false && (
                    <div className={styles.bigLineZh}>{line.zh}</div>
                  )}
                  <div className={styles.bigLineGrammar}>
                    {line.patternBadge && <b>[{line.patternBadge}] </b>}
                    {line.grammarNote}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {drill && (
          <TrainingQuestion
            key={drill.id + run.style}
            drill={drill}
            focusIndex={focusIdx}
            course={course}
            audio={{
              play: playClip,
              active: clip,
              error: audioError,
              teachingMode: voicePrefs.teachingMode,
              showTranslation: voicePrefs.showLiveTranslation !== false,
            }}
            bell={bell}
            answerSeconds={activeLimit ?? (timed ? timing.answerSeconds : undefined)}
            clocked={timed && (playing || thinking) && (run.style === 'timed' || !hasAnswer)}
            answering={playing && beatState?.kind === 'think'}
            run={run}
            stop={stopAutoPlay}
            advance={lectureFeedback}
            retry={retryQuestion}
            suspended={suspended || (thinking && !playing)}
            onGrade={onGrade}
          />
        )}
        {activeSlide.kind === 'summary_board' && (
          <TrainingResult
            run={run}
            go={(id) => {
              stopAutoPlay();
              run.jump(id);
            }}
          />
        )}

        {/* SLIDE KIND 10: SUMMARY BLACKBOARD */}
        {activeSlide.kind === 'summary_board' && (
          <div className={styles.openingBoard}>
            <div className={styles.bigGoalCard}>
              <h3>本讲核心助词积木与接续红线</h3>
              <ul style={{ fontSize: 'clamp(15px, 1.35vw, 19px)' }}>
                {activeSlide.coreBlocks.slice(0, 4).map((b, i) => (
                  <li key={i}>
                    <span className={styles.goalNum}>{i + 1}</span>
                    <span lang="ja">
                      <JapaneseText text={b.ja} />
                    </span>
                  </li>
                ))}
              </ul>
              <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
                {activeSlide.redLines.slice(0, 3).map((r, idx) => (
                  <div key={idx} className={styles.bigPitfallBanner}>
                    {r}
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.bigPrereqCard}>
              <h3>本堂课必背金句</h3>
              <div style={{ display: 'grid', gap: 10 }}>
                {activeSlide.goldenSentences.map((s, idx) => (
                  <div key={idx} className={styles.bigExampleCard}>
                    <div className={styles.bigExampleJa} lang="ja">
                      <JapaneseText text={s.ja} />
                    </div>
                    <div className={styles.bigExampleZh}>{s.zh}</div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className={styles.directorPlayBtn}
                style={{ marginTop: 14, width: '100%' }}
                onClick={onSwitchToWorkbook}
              >
                <Sparkles size={17} /> 进入基本功练习
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Classroom Beat Banner + Dual-Subtitle Teacher Podium Bar */}
      <footer className={styles.podiumFooter} data-playing={playing || !!clip}>
        {beatState && (
          <div className={styles.beatBanner} data-kind={beatState.kind}>
            {beatState.kind === 'repeat' ? (
              <>
                <Mic size={18} />{' '}
                {beatState.reveal
                  ? `请完整朗读正确句…（${beatState.sec} 秒）`
                  : `请全班大声跟读…（${beatState.sec} 秒）`}
              </>
            ) : beatState.kind === 'hold' ? (
              <>
                <Pause size={16} /> 板书停留 · {beatState.sec} 秒（按空格暂停细看）
              </>
            ) : (
              <>
                <Timer size={18} /> {run.presenting ? '全班练习' : '限时回答'} · 剩余{' '}
                {beatState.sec} 秒
              </>
            )}
          </div>
        )}

        <div
          ref={subtitlesRef}
          className={styles.podiumSubtitles}
          role="status"
          aria-label="课堂字幕"
          aria-atomic="true"
        >
          {currentCaption?.silent && <small>语音暂不可用，已切换为文字。</small>}
          {!subtitle ? (
            <span>正在准备语音…</span>
          ) : subtitle.ja ? (
            <>
              <div className={styles.podiumJa} lang="ja">
                <Volume2 size={18} style={{ flexShrink: 0, marginTop: 4 }} />
                <span>
                  <JapaneseText text={subtitle.ja} />
                </span>
              </div>
              {voicePrefs.showLiveTranslation !== false && subtitle.zh && (
                <div className={styles.podiumZh} lang="zh-CN">
                  {subtitle.zh}
                </div>
              )}
            </>
          ) : (
            <div className={styles.podiumJa} lang="zh-CN">
              {subtitle.zh}
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
