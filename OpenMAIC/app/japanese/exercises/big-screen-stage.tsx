'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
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
  buildLectureSlides,
  type LectureCourse,
  type LectureSlide,
} from '@/lib/japanese-classroom/lecture-course';
import {
  speak,
  type ClassroomVoicePrefs,
  type LocalVoicesCatalog,
  type SpeechLine,
} from '@/lib/japanese-classroom/voice';
import styles from './lecture.module.css';

export type ClassroomPacePreset = 'compact' | 'standard' | 'ample';

const PACE_CONFIG: Record<
  ClassroomPacePreset,
  { label: string; repeatMs: number; thinkMs: number; slideGapMs: number }
> = {
  compact: { label: '紧凑讲授 (跟读1.5s / 齐答3s)', repeatMs: 1500, thinkMs: 3000, slideGapMs: 700 },
  standard: { label: '标准大班 (跟读3s / 齐答5s)', repeatMs: 3000, thinkMs: 5000, slideGapMs: 1000 },
  ample: { label: '充足互动 (跟读4.5s / 齐答8s)', repeatMs: 4500, thinkMs: 8000, slideGapMs: 1300 },
};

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
    onTick(Math.max(1, Math.ceil(durationMs / 1000)));
    const interval = window.setInterval(() => {
      const left = endAt - Date.now();
      if (left <= 0) {
        window.clearInterval(interval);
        signal.removeEventListener('abort', onAbort);
        onTick(0);
        resolve();
      } else {
        onTick(Math.ceil(left / 1000));
      }
    }, 200);
    function onAbort() {
      window.clearInterval(interval);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function BigScreenStage({
  course,
  voicePrefs,
  localVoices,
  projectorWide,
  prebakedCount = 0,
  prepBusy = false,
  onOpenPrepModal,
  onToggleProjectorWide,
  onLectureFinished,
  onSwitchToWorkbook,
}: {
  course: LectureCourse;
  voicePrefs: ClassroomVoicePrefs;
  localVoices: LocalVoicesCatalog | null;
  projectorWide: boolean;
  prebakedCount?: number;
  prepBusy?: boolean;
  onOpenPrepModal?: () => void;
  onToggleProjectorWide: () => void;
  onLectureFinished: () => void;
  onSwitchToWorkbook: () => void;
}) {
  const slides = useMemo(() => buildLectureSlides(course), [course]);
  const [slideIdx, setSlideIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pace, setPace] = useState<ClassroomPacePreset>('standard');
  const [focusIdx, setFocusIdx] = useState<number | undefined>(undefined);
  const [revealed, setRevealed] = useState(false);
  const [beatState, setBeatState] = useState<{ kind: 'repeat' | 'think'; sec: number } | null>(
    null,
  );
  const [subtitle, setSubtitle] = useState<{ ja: string; zh: string }>(() => ({
    ja: slides[0]?.cues[0]?.subtitleJa ?? '',
    zh: slides[0]?.cues[0]?.subtitleZh ?? '',
  }));
  const [isFullscreen, setIsFullscreen] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const runCtl = useRef<AbortController | null>(null);
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;
  const paceRef = useRef(pace);
  paceRef.current = pace;
  const localVoicesRef = useRef(localVoices);
  localVoicesRef.current = localVoices;

  const activeSlide: LectureSlide = slides[Math.min(slideIdx, slides.length - 1)] ?? slides[0];
  const isJaOnly = voicePrefs.teachingMode !== 'bilingual';

  // Reset slide position when switching unit/part
  useEffect(() => {
    runCtl.current?.abort();
    setPlaying(false);
    setSlideIdx(0);
    setFocusIdx(undefined);
    setRevealed(false);
    setBeatState(null);
    if (slides[0]?.cues[0]) {
      setSubtitle({
        ja: slides[0].cues[0].subtitleJa,
        zh: slides[0].cues[0].subtitleZh,
      });
    }
  }, [course.unitId, course.part, slides]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      runCtl.current?.abort();
    };
  }, []);

  const stopAutoPlay = useCallback(() => {
    runCtl.current?.abort();
    runCtl.current = null;
    setPlaying(false);
    setBeatState(null);
  }, []);

  const jumpToSlide = useCallback(
    (nextIdx: number, keepPlaying = false) => {
      const clamped = Math.max(0, Math.min(slides.length - 1, nextIdx));
      runCtl.current?.abort();
      runCtl.current = null;
      setBeatState(null);
      setFocusIdx(undefined);
      setRevealed(false);
      setSlideIdx(clamped);
      const firstCue = slides[clamped]?.cues[0];
      if (firstCue) {
        setSubtitle({ ja: firstCue.subtitleJa, zh: firstCue.subtitleZh });
      }
      if (!keepPlaying) {
        setPlaying(false);
      }
    },
    [slides],
  );

  // Auto-Director Loop: plays cues sequentially on activeSlide, then advances slideIdx
  useEffect(() => {
    if (!playing) return;
    const ctl = new AbortController();
    runCtl.current = ctl;

    async function runSlideSequence(startIdx: number) {
      try {
        for (let sIdx = startIdx; sIdx < slides.length; sIdx++) {
          if (ctl.signal.aborted) return;
          const slide = slides[sIdx];
          setSlideIdx(sIdx);
          setFocusIdx(undefined);
          setRevealed(false);
          setBeatState(null);

          for (let cIdx = 0; cIdx < slide.cues.length; cIdx++) {
            if (ctl.signal.aborted) return;
            const cue = slide.cues[cIdx];
            setFocusIdx(cue.focusIndex);
            if (cue.revealAnswer !== undefined) setRevealed(cue.revealAnswer);
            setSubtitle({ ja: cue.subtitleJa, zh: cue.subtitleZh });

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

            const cuePrefs =
              cue.voiceRole === 'B' ? { ...prefs, jaVoice: partnerJa } : prefs;

            const rawSpeechLines: SpeechLine[] = jaOnlyNow
              ? cue.jaOnlyLines ?? [
                  { lang: 'ja', text: cue.jaOnlyText, voiceRole: cue.voiceRole },
                ]
              : cue.bilingual;
            const speechLines: SpeechLine[] =
              cue.voiceRole === 'A' || cue.voiceRole === 'B'
                ? rawSpeechLines.map((l) =>
                    l.lang === 'ja' && !l.voiceRole ? { ...l, voiceRole: cue.voiceRole } : l,
                  )
                : rawSpeechLines;

            if (speechLines.length > 0) {
              try {
                await speak(speechLines, localOk, ctl.signal, cuePrefs);
              } catch (err) {
                if (ctl.signal.aborted) return;
                // Fallback reading time if TTS is not configured yet so big-screen auto-class still advances smoothly
                const estMs = Math.min(5500, Math.max(1800, cue.jaOnlyText.length * 110));
                await waitWithCountdown(estMs, ctl.signal, () => undefined);
                void err;
              }
            }

            if (ctl.signal.aborted) return;
            const activePace = PACE_CONFIG[paceRef.current];
            if (cue.pauseKind === 'repeat') {
              await waitWithCountdown(activePace.repeatMs, ctl.signal, (sec) =>
                setBeatState(sec > 0 ? { kind: 'repeat', sec } : null),
              );
              setBeatState(null);
            } else if (cue.pauseKind === 'think') {
              await waitWithCountdown(activePace.thinkMs, ctl.signal, (sec) =>
                setBeatState(sec > 0 ? { kind: 'think', sec } : null),
              );
              setBeatState(null);
            }
          }

          if (ctl.signal.aborted) return;
          if (sIdx < slides.length - 1) {
            await waitWithCountdown(
              PACE_CONFIG[paceRef.current].slideGapMs,
              ctl.signal,
              () => undefined,
            );
          } else {
            setPlaying(false);
            onLectureFinished();
          }
        }
      } catch {
        /* aborted cleanly on pause or manual slide navigation */
      }
    }

    void runSlideSequence(slideIdx);
    return () => {
      ctl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const toggleFullscreen = useCallback(async () => {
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
  }, [onToggleProjectorWide]);

  // Presenter clicker / classroom keyboard shortcuts (Space, Left/Right, PageUp/PageDown, Enter, F)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (playing) stopAutoPlay();
        else setPlaying(true);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        const wasPlaying = playing;
        if (wasPlaying) stopAutoPlay();
        jumpToSlide(slideIdx + 1, false);
        if (wasPlaying) setTimeout(() => setPlaying(true), 60);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        const wasPlaying = playing;
        if (wasPlaying) stopAutoPlay();
        jumpToSlide(slideIdx - 1, false);
        if (wasPlaying) setTimeout(() => setPlaying(true), 60);
      } else if (e.key === 'Enter' && (activeSlide.kind === 'quiz_board' || activeSlide.kind === 'dialogue_blind')) {
        setRevealed((v) => !v);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSlide.kind, jumpToSlide, playing, slideIdx, stopAutoPlay, toggleFullscreen]);

  const progressPct = slides.length > 1 ? Math.round(((slideIdx + 1) / slides.length) * 100) : 100;

  return (
    <div
      ref={stageRef}
      className={styles.projectorWrap}
      data-fullscreen={isFullscreen || projectorWide}
    >
      {/* Top Director Control Bar */}
      <div className={styles.directorBar}>
        <div className={styles.directorMainControls}>
          <button
            type="button"
            className={styles.directorPlayBtn}
            data-playing={playing}
            onClick={() => (playing ? stopAutoPlay() : setPlaying(true))}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
            {playing ? '暂停自动授课' : slideIdx > 0 ? '继续自动上课' : '开始自动上大课'}
          </button>

          <button
            type="button"
            disabled={slideIdx <= 0}
            onClick={() => {
              const wasPlaying = playing;
              stopAutoPlay();
              jumpToSlide(slideIdx - 1, false);
              if (wasPlaying) setTimeout(() => setPlaying(true), 50);
            }}
            title="上一页板书 (← / PageUp)"
          >
            <ChevronLeft size={17} /> 上一板书
          </button>

          <span className={styles.slideCounter}>
            {slideIdx + 1} / {slides.length} · {activeSlide.phaseLabel}
          </span>

          <button
            type="button"
            disabled={slideIdx >= slides.length - 1}
            onClick={() => {
              const wasPlaying = playing;
              stopAutoPlay();
              jumpToSlide(slideIdx + 1, false);
              if (wasPlaying) setTimeout(() => setPlaying(true), 50);
            }}
            title="下一页板书 (→ / PageDown)"
          >
            下一板书 <ChevronRight size={17} />
          </button>

          {slideIdx > 0 && !playing && (
            <button
              type="button"
              onClick={() => jumpToSlide(0, false)}
              title="回到第 1 页开堂板书"
            >
              <RotateCcw size={15} /> 重头开讲
            </button>
          )}
        </div>

        <div className={styles.directorRightControls}>
          {onOpenPrepModal && (
            <button
              type="button"
              onClick={() => {
                stopAutoPlay();
                onOpenPrepModal();
              }}
              title="课堂准备：AI 深度备课 ＋ 用高质量 TTS 预生成词汇变形与例句固定示范音"
            >
              <Sparkles size={15} />
              {prepBusy
                ? '备课生成中…'
                : prebakedCount > 0
                  ? `课堂准备 (${prebakedCount}音)`
                  : '课堂准备'}
            </button>
          )}

          <ReadingControls />

          <label className={styles.paceSelectWrap} title="调节老师领读后的全班跟读与随堂题思考留白时长">
            <Timer size={14} />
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
            onClick={() => void toggleFullscreen()}
            title="教室投影大屏全屏 (快捷键 F)"
          >
            {isFullscreen || projectorWide ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {isFullscreen ? '退出全屏' : projectorWide ? '显示目录栏' : '教室大屏全屏'}
          </button>
        </div>
      </div>

      {/* Progress Scrubber Bar */}
      <div className={styles.slideProgressTrack} role="progressbar" aria-valuenow={progressPct}>
        <div className={styles.slideProgressFill} style={{ width: `${progressPct}%` }} />
      </div>

      {/* Main Classroom Blackboard Slide Canvas */}
      <div className={styles.blackboardCanvas}>
        <div className={styles.slideTopMeta}>
          <span className={styles.slidePhasePill}>{activeSlide.phaseLabel}</span>
          <span className={styles.slideUnitMeta}>
            {course.moduleTitle} · {course.unitId} 第 {course.part} 讲
          </span>
          {course.aiEnhanced && <span className={styles.slidePrepBadge}>✨ AI 深度备课</span>}
          {prebakedCount > 0 && (
            <span className={styles.slideAudioBadge}>🎧 已预制 {prebakedCount} 段高清音</span>
          )}
          <span className={styles.slideLangTag}>
            {isJaOnly ? '🇯🇵 全日语沉浸授课中' : '🇨🇳🇯🇵 中日双语讲授中'}
          </span>
        </div>

        <h2 className={styles.slideHeadline}>{activeSlide.title}</h2>

        {/* SLIDE KIND 1: OPENING */}
        {activeSlide.kind === 'opening' && (
          <div className={styles.openingBoard}>
            <div className={styles.bigGoalCard}>
              <h3>本堂课核心攻克句型（{activeSlide.goals.length} 项）</h3>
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
              <h3>课前必备变形与接续基础</h3>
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
                      <small>（{row.reading} · {row.meaningZh}）</small>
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
            {activeSlide.cards.map((k) => (
              <div key={k.id} className={styles.bigKanjiCard}>
                <div className={styles.bigKanjiGlyph} lang="ja">
                  {k.character}
                </div>
                <div className={styles.bigKanjiInfo}>
                  {k.onyomi.length > 0 && (
                    <div>
                      <strong>音读：</strong>
                      <span lang="ja">
                        {k.onyomi.slice(0, 3).map((on, idx) => (
                          <span key={on}>
                            {idx > 0 && ' / '}
                            <JapaneseText text={on} />
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                  {k.kunyomi.length > 0 && (
                    <div>
                      <strong>训读：</strong>
                      <span lang="ja">
                        {k.kunyomi.slice(0, 3).map((kun, idx) => (
                          <span key={kun}>
                            {idx > 0 && ' / '}
                            <JapaneseText text={kun} />
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                  <div className={styles.bigKanjiWords} lang="ja">
                    {k.lessonWords.map((lw, idx) => (
                      <span key={lw}>
                        {idx > 0 && ' · '}
                        <JapaneseText text={lw} />
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* SLIDE KIND 5: GRAMMAR BLACKBOARD */}
        {activeSlide.kind === 'grammar_board' && (
          <div className={styles.bigGrammarStage}>
            <div className={styles.bigGrammarTop}>
              <div className={styles.bigFormulaPill} lang="ja">
                {activeSlide.board.structure}
              </div>
              <div className={styles.bigGrammarMeaning}>
                核心含义：{activeSlide.board.meaningZh} — {activeSlide.board.explanationZh}
              </div>
            </div>

            <div className={styles.bigConnGrid}>
              {activeSlide.board.connectionMatrix.map((c, idx) => (
                <div key={idx} className={styles.bigConnBox} data-highlight={c.highlight}>
                  <strong>{c.pos}</strong>
                  <span>{c.rule}</span>
                </div>
              ))}
            </div>

            {activeSlide.board.usageNoteZh?.trim() &&
              activeSlide.board.usageNoteZh.trim() !== activeSlide.board.explanationZh.trim() && (
                <div className={styles.bigAiTipBanner}>
                  <strong>主讲点拨：</strong>
                  {activeSlide.board.usageNoteZh}
                </div>
              )}

            {activeSlide.board.pitfallZh && (
              <div className={styles.bigPitfallBanner}>
                <strong>避坑红线：</strong>
                {activeSlide.board.pitfallZh}
              </div>
            )}

            <div className={styles.bigExampleList}>
              {activeSlide.board.examples.map((ex, idx) => (
                <div key={idx} className={styles.bigExampleCard} data-focused={focusIdx === idx}>
                  <div className={styles.bigExampleJa} lang="ja">
                    <JapaneseText text={ex.ja} kana={ex.kana} />
                  </div>
                  <div className={styles.bigExampleZh}>{ex.zh}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SLIDE KIND 6: CONTRAST BOARD */}
        {activeSlide.kind === 'contrast_board' && (
          <div className={styles.bigInflectionBoard}>
            <p className={styles.boardSubNote}>{activeSlide.focusZh}</p>
            <table className={styles.bigBoardTable}>
              <thead>
                <tr>
                  <th>句型</th>
                  <th>接续要求</th>
                  <th>语感与适用场景</th>
                  <th>代表例句</th>
                </tr>
              </thead>
              <tbody>
                {activeSlide.rows.map((r) => (
                  <tr key={r.id}>
                    <td lang="ja">
                      <strong>
                        <JapaneseText text={r.pattern} />
                      </strong>
                    </td>
                    <td>{r.structure}</td>
                    <td>
                      <strong>{r.meaning_zh}</strong>
                      <small style={{ display: 'block' }}>{r.nuance_zh}</small>
                    </td>
                    <td lang="ja">
                      <div>
                        <JapaneseText text={r.example_jp} />
                      </div>
                      <small lang="zh-CN">{r.example_zh}</small>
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
                    focusIdx !== undefined &&
                    course.dialogue.lines[focusIdx]?.role === sp.role
                  }
                >
                  <div className={styles.bigAvatarCircle}>{sp.role}</div>
                  <span>{sp.name}</span>
                  <Volume2 size={18} />
                </div>
              ))}
            </div>

            <div className={styles.bigQuizBox}>
              <div className={styles.bigQuizPrompt}>{activeSlide.check.prompt.zh}</div>
              {activeSlide.check.choices && (
                <div className={styles.bigChoicesGrid}>
                  {activeSlide.check.choices.map((ch, idx) => {
                    const isAns = activeSlide.check.accept.includes(ch);
                    return (
                      <div
                        key={ch}
                        className={styles.bigChoiceCard}
                        data-revealed={revealed && isAns}
                      >
                        <b>{idx + 1}</b>
                        <span>{ch}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              {revealed && (
                <div className={styles.bigRevealExplain}>
                  <CheckCircle2 size={20} /> {activeSlide.check.explanation}
                </div>
              )}
            </div>
          </div>
        )}

        {/* SLIDE KIND 8: DIALOGUE PASS 2/3 LINE-BY-LINE STUDY & CHORUS REPEAT */}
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

        {/* SLIDE KIND 9: CLASSROOM QUIZ / FUNDAMENTALS GAUNTLET / ★ SCRAMBLE */}
        {activeSlide.kind === 'quiz_board' && (
          <div className={styles.bigQuizBox}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={styles.bigBadge}>{activeSlide.badgeLabel}</span>
              <button
                type="button"
                className={styles.smallBtn}
                onClick={() => setRevealed((v) => !v)}
              >
                <Eye size={14} /> {revealed ? '隐藏答案' : '立即揭晓答案 (Enter)'}
              </button>
            </div>

            <div className={styles.bigQuizStemJa} lang="ja">
              {activeSlide.drill.testsReading ? (
                activeSlide.drill.prompt.ja
              ) : (
                <JapaneseText text={activeSlide.drill.prompt.ja} />
              )}
            </div>
            <div className={styles.bigQuizPrompt}>{activeSlide.drill.prompt.zh}</div>

            {activeSlide.drill.starMeta && (
              <div className={styles.bigStarBoard} lang="ja">
                {activeSlide.drill.starMeta.prefix && (
                  <span>
                    <JapaneseText text={activeSlide.drill.starMeta.prefix} />
                  </span>
                )}
                {[0, 1, 2, 3].map((slotIdx) => {
                  const isStar = slotIdx === activeSlide.drill.starMeta!.starIndex;
                  const ansChunk = activeSlide.drill.starMeta!.orderedChunks[slotIdx];
                  return (
                    <span
                      key={slotIdx}
                      className={styles.bigStarSlot}
                      data-star={isStar}
                      data-revealed={revealed}
                    >
                      {revealed ? <JapaneseText text={ansChunk} /> : isStar ? '★' : `空${slotIdx + 1}`}
                    </span>
                  );
                })}
                <span>
                  <JapaneseText text={activeSlide.drill.starMeta.suffix} />
                </span>
              </div>
            )}

            {activeSlide.drill.choices ? (
              <div className={styles.bigChoicesGrid}>
                {activeSlide.drill.choices.map((ch, idx) => {
                  const isAns = activeSlide.drill.accept.includes(ch);
                  return (
                    <div
                      key={ch}
                      className={styles.bigChoiceCard}
                      data-revealed={revealed && isAns}
                      onClick={() => setRevealed(true)}
                    >
                      <b>{idx + 1}</b>
                      <span lang={activeSlide.drill.japaneseChoices ? 'ja' : 'zh-CN'}>
                        {activeSlide.drill.japaneseChoices && !activeSlide.drill.testsReading ? (
                          <JapaneseText text={ch} />
                        ) : (
                          ch
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={styles.bigWrittenAnswerBox} data-revealed={revealed}>
                {revealed ? (
                  <strong lang="ja">
                    {activeSlide.drill.accept.map((ans, idx) => (
                      <span key={ans}>
                        {idx > 0 && '  /  '}
                        <JapaneseText text={ans} />
                      </span>
                    ))}
                  </strong>
                ) : (
                  <span>全班齐答 / 请在心中拼出答案…</span>
                )}
              </div>
            )}

            {revealed && (
              <div className={styles.bigRevealExplain}>
                <CheckCircle2 size={20} /> {activeSlide.drill.explanation}
              </div>
            )}
          </div>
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
                <Sparkles size={17} /> 进入课后自学特训与统考卷
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Classroom Beat Banner + Dual-Subtitle Teacher Podium Bar */}
      <footer className={styles.podiumFooter}>
        {beatState && (
          <div className={styles.beatBanner} data-kind={beatState.kind}>
            {beatState.kind === 'repeat' ? (
              <>
                <Mic size={18} /> 请全班大声跟读…（{beatState.sec} 秒）
              </>
            ) : (
              <>
                <Timer size={18} /> 全班思考 / 齐答时间…（{beatState.sec} 秒后自动揭晓答案）
              </>
            )}
          </div>
        )}

        <div className={styles.podiumSubtitles}>
          <div className={styles.podiumJa} lang="ja">
            <Volume2 size={18} style={{ flexShrink: 0, marginTop: 4 }} />
            <span>
              <JapaneseText text={subtitle.ja} />
            </span>
          </div>
          {voicePrefs.showLiveTranslation !== false && subtitle.zh && (
            <div className={styles.podiumZh}>{subtitle.zh}</div>
          )}
        </div>
      </footer>
    </div>
  );
}
