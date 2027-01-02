'use client';

import {
  InlineAnswer,
  type AnswerVoice,
  ChoiceBreakdown,
  ContrastExamples,
} from './grammar-feedback';
import { ClassroomHeader } from '@/components/japanese-classroom/classroom-header';
import { ClassroomDialogs } from '@/components/japanese-classroom/classroom-dialogs';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger, PopoverClose } from '@/components/ui/popover';
import {
  LectureCatalog,
  type Unit,
  type LectureProgressBook,
  type LessonProgressEntry,
} from './lecture-catalog';
import { LectureExam } from './lecture-exam';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  HelpCircle,
  Layers,
  Loader2,
  MessageCircle,
  Mic,
  MonitorPlay,
  Play,
  Printer,
  RefreshCw,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  JapaneseText,
  ReadingControls,
  ReadingProvider,
} from '@/components/japanese-classroom/reading';
import { useLectureTraining, TrainingResult } from './lecture-training';
import { question, period, periodsForLevel } from '@/lib/japanese-classroom/lecture-practice';
import { BigScreenStage } from './big-screen-stage';
import { classroomKey } from '@/lib/classroom-path';
import {
  askTeacher,
  assessClassroomReading,
  syncLectureMistakesToSrs,
  takeDictation,
} from '@/lib/japanese-classroom/client';
import {
  LECTURE_STEPS,
  buildLectureSlides,
  type LectureCourse,
  type LectureDrill,
  type LectureStepId,
} from '@/lib/japanese-classroom/lecture-course';
import {
  questionLabels,
  type LectureConfig,
  type LecturePaper,
} from '@/lib/japanese-classroom/lecture-exercises';
import type { Edition } from '@/lib/japanese-classroom/lecture-pdf';
import type { SrsSignal } from '@/lib/japanese-classroom/lesson';
import { checkAnswer } from '@/lib/japanese-classroom/study';
import {
  DEFAULT_VOICE_PREFS,
  FALLBACK_LOCAL_CATALOG,
  buildInflectionSpeechLines,
  buildVocabCollocationSpeechLines,
  fetchLocalVoices,
  loadVoicePrefs,
  prebakeLectureAudio,
  resolvePrebakeVoiceSignature,
  saveVoicePrefs,
  speak,
  warmLocalVoices,
  type ClassroomVoicePrefs,
  type LocalVoicesCatalog,
  type SpeechLine,
} from '@/lib/japanese-classroom/voice';
import {
  DEFAULT_PREBAKE_PREFS,
  clearPersistedPrebakeForTasks,
  collectLecturePrebakeTasks,
  countLecturePrebakeByStage,
  hydrateCoursePrebakeCache,
  loadPrebakePrefs,
  savePrebakePrefs,
  setPrebakePlaybackEnabled,
  type ClassroomPrebakePrefs,
  type PrebakeProgressState,
  type PrebakeStage,
} from '@/lib/japanese-classroom/tts-prebake';
import type { WorkspaceModuleSummary } from '@/lib/japanese-classroom/workspace-bridge';
import type { PronunciationAssessmentResult } from '@/lib/pronunciation/types';
import { recordActivity } from '@/lib/teacher-activity';
import styles from './lecture.module.css';

type Engine = 'ai' | 'local';
type GeneratedPaper = { paper: LecturePaper; notice: string };
type GeneratedCourse = { course: LectureCourse; notice: string; aiFailed?: boolean };

interface QaTurn {
  role: 'student' | 'teacher';
  text: string;
  jaReply?: string;
  jaExample?: string;
  jaKana?: string;
  jaZh?: string;
  keyTakeaway?: string;
}

const PROGRESS_STORAGE_KEY = 'jp-lecture-progress-v1';
type LectureView = 'bigscreen' | 'exam' | 'all' | LectureStepId;

function initialView(raw?: string): LectureView {
  if (raw === 'exam' || raw === 'all') return raw;
  if (raw === 'workbook') return 'warmup';
  return LECTURE_STEPS.find((s) => s.id === raw)?.id ?? 'bigscreen';
}

function loadProgressBook(): LectureProgressBook {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(classroomKey(PROGRESS_STORAGE_KEY)) || '{}');
  } catch {
    return {};
  }
}

function saveProgressBook(book: LectureProgressBook) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(classroomKey(PROGRESS_STORAGE_KEY), JSON.stringify(book));
  } catch {
    /* session-only fallback */
  }
}

function InlineDrillCard({
  voice,
  drill,
  answer,
  checked,
  onAnswerChange,
  onCheck,
  onSpeakJa,
}: {
  drill: LectureDrill;
  answer: string;
  checked: boolean;
  onAnswerChange: (val: string) => void;
  onCheck: (isCorrect: boolean) => void;
  voice: AnswerVoice;
  onSpeakJa?: (ja: string) => void;
}) {
  const [pickedOrder, setPickedOrder] = useState<string[]>([]);
  const isCorrect = checked && checkAnswer(drill, answer);

  function toggleStarChunk(chunk: string) {
    if (checked || !drill.starMeta) return;
    const exists = pickedOrder.includes(chunk);
    const next = exists
      ? pickedOrder.filter((c) => c !== chunk)
      : [...pickedOrder, chunk].slice(0, 4);
    setPickedOrder(next);
    const starVal = next[drill.starMeta.starIndex] ?? '';
    if (starVal) onAnswerChange(starVal);
  }

  return (
    <div className={styles.drillCard}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          alignItems: 'flex-start',
        }}
      >
        <div className={styles.drillStemJa} lang="ja">
          {drill.testsReading ? drill.prompt.ja : <JapaneseText text={drill.prompt.ja} />}
        </div>
        {onSpeakJa &&
          !drill.testsReading &&
          !drill.prompt.ja.includes('＿＿＿') &&
          !drill.prompt.ja.includes('（　）') && (
            <button
              type="button"
              className={styles.smallBtn}
              onClick={() => onSpeakJa(drill.prompt.ja.replace(/（[^）]*）/gu, ''))}
              title="朗读题干日语"
            >
              <Volume2 size={13} />
            </button>
          )}
      </div>
      <p style={{ color: 'var(--muted)', fontSize: 13 }}>{drill.prompt.zh}</p>

      {drill.starMeta && (
        <div className={styles.starBuilder}>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            点击下方词块可模拟拼句顺序（自动将排在 ★ 位置的词块填入答案）：
          </div>
          <div className={styles.starSlots} lang="ja">
            {drill.starMeta.prefix && (
              <span>
                <JapaneseText text={drill.starMeta.prefix} />
              </span>
            )}
            {[0, 1, 2, 3].map((slotIdx) => {
              const isStar = slotIdx === drill.starMeta!.starIndex;
              const chunk = pickedOrder[slotIdx];
              return (
                <span key={slotIdx} className={styles.starSlotChip} data-star={isStar}>
                  {chunk ? <JapaneseText text={chunk} /> : isStar ? '★' : `空${slotIdx + 1}`}
                </span>
              );
            })}
            <span>
              <JapaneseText text={drill.starMeta.suffix} />
            </span>
            {pickedOrder.length > 0 && !checked && (
              <button
                type="button"
                className={styles.smallBtn}
                onClick={() => {
                  setPickedOrder([]);
                  onAnswerChange('');
                }}
              >
                清空重排
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {drill.starMeta.shuffledChunks.map((chunk) => {
              const orderIdx = pickedOrder.indexOf(chunk);
              return (
                <button
                  key={chunk}
                  type="button"
                  className={styles.smallBtn}
                  disabled={checked}
                  onClick={() => toggleStarChunk(chunk)}
                  style={
                    orderIdx >= 0
                      ? { background: 'var(--mint)', borderColor: 'var(--pine)', fontWeight: 700 }
                      : undefined
                  }
                >
                  {orderIdx >= 0 ? `${orderIdx + 1}. ` : ''}
                  <JapaneseText text={chunk} />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {drill.choices ? (
        <div className={styles.choices} role="radiogroup" aria-label={drill.prompt.zh}>
          {drill.choices.map((choice, idx) => (
            <label
              key={choice}
              data-checked={answer === choice}
              data-solution={checked && drill.accept.includes(choice)}
            >
              <input
                type="radio"
                name={`drill-${drill.id}`}
                value={choice}
                checked={answer === choice}
                disabled={checked}
                onChange={() => onAnswerChange(choice)}
              />
              <b>{idx + 1}</b>
              <span lang={drill.japaneseChoices ? 'ja' : 'zh'}>
                {drill.japaneseChoices && !drill.testsReading ? (
                  <JapaneseText text={choice} />
                ) : (
                  choice
                )}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <div className={styles.drillInputRow}>
          <input
            className={styles.fill}
            lang="ja"
            maxLength={80}
            placeholder={drill.testsReading ? '输入平假名读音…' : '输入变形后日语或假名…'}
            value={answer}
            disabled={checked}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onAnswerChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && answer.trim()) {
                e.preventDefault();
                onCheck(checkAnswer(drill, answer));
              }
            }}
          />
        </div>
      )}

      {!checked ? (
        <div style={{ display: 'flex', justifyContent: 'flex-start', marginTop: 4 }}>
          <button
            type="button"
            className={styles.primary}
            disabled={!answer.trim()}
            onClick={() => onCheck(checkAnswer(drill, answer))}
          >
            核对答案
          </button>
        </div>
      ) : (
        <div className={styles.feedback} data-error={!isCorrect}>
          <strong>
            {isCorrect ? <Check size={16} /> : <X size={16} />}
            {isCorrect ? '基本功过关 · ' : '需留意 · 标准答案：'}
          </strong>
          <InlineAnswer item={drill} tag={'solution-' + drill.id} voice={voice} />
          <ChoiceBreakdown
            item={drill}
            answer={answer}
            japanese={voice.teachingMode === 'ja_only'}
            showTranslation={voice.showTranslation}
          />
        </div>
      )}
    </div>
  );
}

export function LectureDesk({
  shared = false,
  initial,
  initialCourse,
  modules = {},
  units,
  initialStep,
  initialNotice,
}: {
  initial: LecturePaper;
  initialCourse: LectureCourse;
  modules?: Record<string, WorkspaceModuleSummary[]>;
  shared?: boolean;
  units: Unit[];
  initialStep?: string;
  initialNotice: string;
}) {
  const [course, setCourse] = useState<LectureCourse>(initialCourse);
  const [paper, setPaper] = useState<LecturePaper>(initial);
  const [draft, setDraft] = useState<LectureConfig>(initial.config);
  const [view, setView] = useState<LectureView>(() => initialView(initialStep));
  const bigscreen = view === 'bigscreen';
  const fullView = view === 'all';
  const workbook = !bigscreen && view !== 'exam';
  const [projectorWide, setProjectorWide] = useState(false);
  const [panel, setPanel] = useState<'settings' | 'catalog' | 'exports' | 'prep' | 'qa' | null>(
    null,
  );
  const baseSlides = useMemo(() => buildLectureSlides(course), [course]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [fundCategory, setFundCategory] = useState<
    'kana' | 'inflection' | 'connection' | 'scramble'
  >('kana');

  // Voice Preferences, TTS VoiceMatcher & Model/TTS Settings Modal states
  const [voicePrefs, setVoicePrefs] = useState<ClassroomVoicePrefs>(DEFAULT_VOICE_PREFS);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'providers' | 'tts' | null>(null);
  const isJaOnlyMode = voicePrefs.teachingMode !== 'bilingual';

  // Audio, Blind Listening & Pronunciation Shadowing states
  const [localVoices, setLocalVoices] = useState<LocalVoicesCatalog | null>(null);
  const [speakingTag, setSpeakingTag] = useState<string | null>(null);
  const speechCtl = useRef<AbortController | null>(null);
  const [blindMode, setBlindMode] = useState(true);
  const [showDialogueNotes, setShowDialogueNotes] = useState(true);
  const [expandedForms, setExpandedForms] = useState<Record<string, boolean>>({});
  const [recordingIdx, setRecordingIdx] = useState<number | null>(null);
  const [stopRecFn, setStopRecFn] = useState<(() => void) | null>(null);
  const recCtl = useRef<AbortController | null>(null);
  const [pronResults, setPronResults] = useState<Record<number, PronunciationAssessmentResult>>({});
  const [pronError, setPronError] = useState('');

  // Drill & Exam states
  const [drillAnswers, setDrillAnswers] = useState<Record<string, string>>({});
  const [drillChecked, setDrillChecked] = useState<Record<string, boolean>>({});
  const [missedMap, setMissedMap] = useState<Record<string, SrsSignal>>({});
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);

  // Loading, Export, SRS Sync & Raise Hand Q&A states
  const [busy, setBusy] = useState<'paper-ai' | 'paper-local' | 'course-ai' | 'switch'>();
  const [exporting, setExporting] = useState<Edition | 'handout'>();
  const [pdfError, setPdfError] = useState('');
  const [notice, setNotice] = useState(initialNotice);
  const [noticeIsError, setNoticeIsError] = useState(false);
  const [prebakePrefs, setPrebakePrefs] = useState<ClassroomPrebakePrefs>(DEFAULT_PREBAKE_PREFS);
  const [prebakedReadyCount, setPrebakedReadyCount] = useState(0);
  const [prebakeBusy, setPrebakeBusy] = useState(false);
  const [prebakeProgress, setPrebakeProgress] = useState<PrebakeProgressState | null>(null);
  const prebakeCtl = useRef<AbortController | null>(null);
  const [srsStatus, setSrsStatus] = useState<string>('');
  const [srsBusy, setSrsBusy] = useState(false);
  const [prepFocus, setPrepFocus] = useState('');
  const [writing, setWriting] = useState('');
  const [prepSeconds, setPrepSeconds] = useState(0);
  const preparing = Boolean(writing);
  useEffect(() => {
    if (!preparing) return;
    const start = Date.now();
    const timer = window.setInterval(
      () => setPrepSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [preparing]);
  const writingStatus =
    writing +
    ' · 已用 ' +
    Math.floor(prepSeconds / 60) +
    '分' +
    String(prepSeconds % 60).padStart(2, '0') +
    '秒';
  const [autoPrep, setAutoPrep] = useState(false);
  const aiCountInClass = useMemo(
    () => baseSlides.filter((s) => question(s)?.ai).length,
    [baseSlides],
  );
  const [progressBook, setProgressBook] = useState<LectureProgressBook>({});

  const qaRequest = useRef<AbortController | null>(null);
  const [qaFocus, setQaFocus] = useState('');
  const [qaInput, setQaInput] = useState('');
  const [qaBusy, setQaBusy] = useState(false);
  const [qaTurns, setQaTurns] = useState<QaTurn[]>([]);
  const [qaDictateLang, setQaDictateLang] = useState<'zh' | 'ja' | 'zhja' | null>(null);
  const [qaTranscribing, setQaTranscribing] = useState(false);
  const [qaStopRecFn, setQaStopRecFn] = useState<(() => void) | null>(null);
  const [qaRecError, setQaRecError] = useState('');
  const qaRecCtl = useRef<AbortController | null>(null);
  const qaInputRef = useRef<HTMLInputElement | null>(null);

  const pending = useRef<AbortController | null>(null);

  const lessonKey = `${course.unitId}:${course.part}`;
  const training = useLectureTraining(
    course,
    baseSlides,
    slideIndex,
    setSlideIndex,
    bigscreen && !panel && !voiceModalOpen && !settingsSection && !busy,
    voicePrefs,
    localVoices?.backendStatus === 'ok',
  );
  const slides = training.slides;
  const activeStep =
    view === 'bigscreen'
      ? (slides[slideIndex]?.step ?? 'warmup')
      : view === 'exam'
        ? 'drills'
        : view === 'all'
          ? 'warmup'
          : view;
  const lastWorkbookStep = useRef<LectureStepId>(workbook ? activeStep : 'warmup');

  const { config, questions, aiCount } = paper;
  const total = questions.length;
  const completed = Object.values(answers).filter((s) => s.trim()).length;
  const correct = questions.map((q, i) => checkAnswer(q, answers[i] ?? ''));
  const score = correct.filter(Boolean).length;
  useEffect(() => {
    setProgressBook(loadProgressBook());
    const loadedPrefs = loadVoicePrefs();
    setVoicePrefs(loadedPrefs);
    const loadedPrebake = loadPrebakePrefs();
    setPrebakePrefs(loadedPrebake);
    setPrebakePlaybackEnabled(loadedPrebake.enabled);
    const ctl = new AbortController();
    void fetchLocalVoices(ctl.signal)
      .then((cat) => {
        setLocalVoices(cat);
        if (cat.jaVoices.length > 0 && !cat.jaVoices.some((v) => v.id === loadedPrebake.jaVoice)) {
          const fallbackHq =
            cat.jaVoices.find((v) => v.id.startsWith('s2pro:q5_k_m:'))?.id ||
            cat.jaVoices.find((v) => v.id.startsWith('s2pro:'))?.id ||
            cat.jaVoices.find((v) => v.id.startsWith('sbv2:'))?.id ||
            cat.jaVoices[0].id;
          const patched = { ...loadedPrebake, jaVoice: fallbackHq };
          setPrebakePrefs(patched);
          savePrebakePrefs(patched);
        }
        if (cat.backendStatus === 'ok' && loadedPrefs.engine === 'local') {
          void warmLocalVoices(
            {
              engine: loadedPrefs.engine,
              teachingMode: loadedPrefs.teachingMode,
              jaVoice: loadedPrefs.jaVoice,
              zhVoice: loadedPrefs.zhVoice,
            },
            ctl.signal,
          ).catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => {
      ctl.abort();
      pending.current?.abort();
      prebakeCtl.current?.abort();
      speechCtl.current?.abort();
      recCtl.current?.abort();
      qaRecCtl.current?.abort();
      qaRequest.current?.abort();
    };
  }, []);

  const stageCounts = useMemo(() => countLecturePrebakeByStage(course), [course]);
  const selectedPrebakeTasks = useMemo(
    () => collectLecturePrebakeTasks(course, prebakePrefs.stages),
    [course, prebakePrefs.stages],
  );
  const prebakeSignature = useMemo(
    () => resolvePrebakeVoiceSignature(prebakePrefs, voicePrefs),
    [prebakePrefs, voicePrefs],
  );

  // Hydrate persisted pre-baked WAV clips from Browser Cache Storage into 0ms RAM lookup
  useEffect(() => {
    setPrebakePlaybackEnabled(prebakePrefs.enabled);
    if (prebakeBusy) return;
    let alive = true;
    void hydrateCoursePrebakeCache(course, prebakePrefs.stages, prebakeSignature).then(
      ({ hydrated }) => {
        if (alive) {
          setPrebakedReadyCount(prebakePrefs.enabled ? hydrated : 0);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [course, prebakePrefs.enabled, prebakePrefs.stages, prebakeSignature, prebakeBusy]);

  const updatePrebakePrefs = useCallback((patch: Partial<ClassroomPrebakePrefs>) => {
    setPrebakePrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrebakePrefs(next);
      setPrebakePlaybackEnabled(next.enabled);
      return next;
    });
  }, []);

  const updateVoicePrefs = useCallback(
    (next: ClassroomVoicePrefs) => {
      setVoicePrefs(next);
      saveVoicePrefs(next);
      if (localVoices?.backendStatus === 'ok' && next.engine === 'local') {
        void warmLocalVoices({
          engine: next.engine,
          teachingMode: next.teachingMode,
          jaVoice: next.jaVoice,
          zhVoice: next.zhVoice,
        }).catch(() => undefined);
      }
    },
    [localVoices?.backendStatus],
  );

  const updateLessonProgress = useCallback(
    (key: string, patch: (prev: LessonProgressEntry) => LessonProgressEntry) => {
      setProgressBook((prevBook) => {
        const base: LessonProgressEntry = prevBook[key] ?? {
          visitedSteps: [],
          drillsCorrect: 0,
          drillsChecked: 0,
          updatedAt: new Date().toISOString(),
        };
        const updated = { ...patch(base), updatedAt: new Date().toISOString() };
        const nextBook = { ...prevBook, [key]: updated };
        saveProgressBook(nextBook);
        return nextBook;
      });
    },
    [],
  );

  const { watched, practiced, mastered, answered } = training.stats;
  useEffect(() => {
    if (!training.ready || !bigscreen) return;
    updateLessonProgress(lessonKey, (prev) => ({
      ...prev,
      watched,
      practiced,
      mastered,
      answered,
      completed: mastered,
    }));
  }, [
    lessonKey,
    watched,
    practiced,
    mastered,
    answered,
    training.ready,
    bigscreen,
    updateLessonProgress,
  ]);

  // The URL always identifies the paper and the view that are actually on screen.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(config)) params.set(key, String(value));
    params.set('step', view);
    params.set('engine', aiCount ? 'ai' : 'local');
    if (params.toString() !== window.location.search.slice(1)) {
      window.history.replaceState(null, '', '?' + params);
    }
  }, [view, config, aiCount]);

  // Track visited steps in independent lecture progress book
  useEffect(() => {
    if (workbook && !fullView) lastWorkbookStep.current = activeStep;
    if (!workbook || fullView) return;
    updateLessonProgress(lessonKey, (prev) => ({
      ...prev,
      visitedSteps: prev.visitedSteps.includes(activeStep)
        ? prev.visitedSteps
        : [...prev.visitedSteps, activeStep],
    }));
  }, [activeStep, lessonKey, updateLessonProgress, workbook, fullView]);

  function stopSpeech() {
    speechCtl.current?.abort();
    speechCtl.current = null;
    setSpeakingTag(null);
  }

  useEffect(() => {
    if (panel !== 'qa') qaRecCtl.current?.abort();
    if (panel || voiceModalOpen || settingsSection) {
      stopSpeech();
      recCtl.current?.abort();
    }
  }, [panel, voiceModalOpen, settingsSection]);

  function navigate(next: LectureView) {
    qaRecCtl.current?.abort();
    stopSpeech();
    recCtl.current?.abort();
    setProjectorWide(false);
    setPanel(null);
    setView(next);
    window.scrollTo({ top: 0 });
  }

  async function playLines(tag: string, lines: SpeechLine[], voiceOverrideJa?: string) {
    if (speakingTag === tag) {
      stopSpeech();
      return;
    }
    stopSpeech();
    const ctl = new AbortController();
    speechCtl.current = ctl;
    setSpeakingTag(tag);
    try {
      const effectivePrefs = voiceOverrideJa
        ? { ...voicePrefs, jaVoice: voiceOverrideJa }
        : voicePrefs;
      const localOk = localVoices?.backendStatus === 'ok';
      await speak(lines, Boolean(localOk), ctl.signal, effectivePrefs);
    } catch {
      /* aborted or TTS offline */
    } finally {
      if (speechCtl.current === ctl) {
        speechCtl.current = null;
        setSpeakingTag(null);
      }
    }
  }

  async function playGrammarMasterclass() {
    if (speakingTag?.startsWith('grammar-')) {
      stopSpeech();
      return;
    }
    stopSpeech();
    const ctl = new AbortController();
    speechCtl.current = ctl;
    const localOk = Boolean(localVoices?.backendStatus === 'ok');
    try {
      for (const pt of course.grammar.points) {
        if (ctl.signal.aborted) break;
        setSpeakingTag(`grammar-${pt.id}`);
        const lines: SpeechLine[] = isJaOnlyMode
          ? pt.jaOnlyNarration.map((n) => ({ lang: 'ja' as const, text: n.ja }))
          : pt.teacherNarration;
        await speak(
          [
            ...lines,
            ...pt.examples
              .slice(1)
              .flatMap((m) => [
                { lang: 'ja' as const, text: m.ja },
                ...(isJaOnlyMode ? [] : [{ lang: 'zh' as const, text: m.zh }]),
              ]),
            ...(pt.comparisons ?? []).flatMap((pair) => [
              { lang: 'ja' as const, text: pair.left.ja },
              { lang: 'ja' as const, text: pair.right.ja },
              isJaOnlyMode
                ? { lang: 'ja' as const, text: pair.differenceJa }
                : { lang: 'zh' as const, text: pair.differenceZh },
            ]),
          ],
          localOk,
          ctl.signal,
          voicePrefs,
        );
      }
    } catch {
      /* aborted */
    } finally {
      if (speechCtl.current === ctl) {
        speechCtl.current = null;
        setSpeakingTag(null);
      }
    }
  }

  async function playDualVoiceDialogue() {
    if (speakingTag?.startsWith('dlg-all-')) {
      stopSpeech();
      return;
    }
    stopSpeech();
    const ctl = new AbortController();
    speechCtl.current = ctl;
    const prefs = voicePrefs;
    const localOk = Boolean(localVoices?.backendStatus === 'ok');
    // Pick a zero-overhead lightweight Kokoro contrast voice for Speaker B when on local TTS
    const primaryJa = prefs.jaVoice;
    const partnerJa =
      prefs.engine === 'local' && localVoices?.kokoroReady
        ? primaryJa.includes('_m') || primaryJa === 'jm_kumo'
          ? 'jf_alpha'
          : 'jm_kumo'
        : primaryJa;

    try {
      for (let i = 0; i < course.dialogue.lines.length; i++) {
        if (ctl.signal.aborted) break;
        const turn = course.dialogue.lines[i];
        setSpeakingTag(`dlg-all-${i}`);
        const turnPrefs = turn.role === 'B' ? { ...prefs, jaVoice: partnerJa } : prefs;
        await speak(
          [{ lang: 'ja', text: turn.ja, voiceRole: turn.role }],
          localOk,
          ctl.signal,
          turnPrefs,
        );
      }
    } catch {
      /* aborted */
    } finally {
      if (speechCtl.current === ctl) {
        speechCtl.current = null;
        setSpeakingTag(null);
      }
    }
  }

  async function handleShadowLine(lineIdx: number, textJa: string) {
    if (recordingIdx === lineIdx && stopRecFn) {
      stopRecFn();
      return;
    }
    stopSpeech();
    recCtl.current?.abort();
    const ctl = new AbortController();
    recCtl.current = ctl;
    setPronError('');
    setRecordingIdx(lineIdx);
    try {
      const res = await assessClassroomReading(textJa, ctl.signal, (stop) =>
        setStopRecFn(() => stop),
      );
      if (ctl.signal.aborted) return;
      setPronResults((prev) => ({ ...prev, [lineIdx]: res }));
    } catch (err) {
      if (!ctl.signal.aborted) {
        setPronError(
          err instanceof Error ? err.message : '跟读评测未完成，请确认麦克风与本地语音服务已开启。',
        );
      }
    } finally {
      if (recCtl.current === ctl) {
        setRecordingIdx(null);
        setStopRecFn(null);
      }
    }
  }

  function recordDrillCheck(drill: LectureDrill, ok: boolean, written?: string) {
    if (written !== undefined) setDrillAnswers((prev) => ({ ...prev, [drill.id]: written }));
    setDrillChecked((prev) => ({ ...prev, [drill.id]: true }));
    updateLessonProgress(lessonKey, (prev) => ({
      ...prev,
      drillsChecked: prev.drillsChecked + 1,
      drillsCorrect: prev.drillsCorrect + (ok ? 1 : 0),
    }));
    if (!ok && drill.itemId) {
      setMissedMap((prev) => ({
        ...prev,
        [drill.itemId]: {
          id: drill.itemId,
          term: drill.term,
          reading: drill.reading,
          meaningZh: drill.meaningZh,
          kind: drill.itemKind,
          rating: 'again',
          note: `大课基本功薄弱（${drill.category}）`,
          lastMistake: `${drill.prompt.ja} → 误答：${written || drillAnswers[drill.id] || '未填'}`,
        },
      }));
    }
  }

  function resetExam() {
    setAnswers({});
    setSubmitted(false);
    setKeyVisible(false);
  }

  async function switchLesson(targetUnitId: string, targetPart: number) {
    if (pending.current) return;
    if (targetUnitId === course.unitId && targetPart === course.part) {
      setPanel(null);
      return;
    }
    if (completed && !submitted && !window.confirm('切换讲次会清空本卷作答，继续吗？')) return;
    setPanel(null);
    prebakeCtl.current?.abort();
    setPrebakeBusy(false);
    setPrebakeProgress(null);
    stopSpeech();
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy('switch');
    setNotice('');
    setNoticeIsError(false);
    setSrsStatus('');
    setPdfError('');
    try {
      const nextConfig: LectureConfig = {
        ...config,
        unitId: targetUnitId,
        part: targetPart,
        variant: 1,
      };
      const prepareOnSwitch = autoPrep && view !== 'exam';
      if (prepareOnSwitch) setWriting('正在检查新讲次的 AI 课程…');
      const [courseRes, paperRes] = await Promise.all([
        askTeacher<GeneratedCourse>(
          'lecture-script',
          prepareOnSwitch
            ? {
                unitId: targetUnitId,
                part: targetPart,
                engine: 'ai',
                fullPrep: true,
                harness: true,
                stream: true,
              }
            : { unitId: targetUnitId, part: targetPart, engine: 'local', preferCachedAi: true },
          ctl.signal,
          { onProgress: setWriting },
        ),
        askTeacher<GeneratedPaper>('lecture', { ...nextConfig, engine: 'local' }, ctl.signal),
      ]);
      if (ctl.signal.aborted) return;
      setPrepFocus('');
      if (courseRes.notice) setNotice(courseRes.notice);
      setNoticeIsError(!!courseRes.aiFailed);
      setCourse(courseRes.course);
      setPaper(paperRes.paper);
      setDraft(nextConfig);
      qaRequest.current?.abort();
      qaRecCtl.current?.abort();
      setQaTurns([]);
      setQaInput('');
      setQaFocus('');
      setQaRecError('');
      setPronError('');
      setExpandedForms({});
      setFundCategory('kana');
      setBlindMode(true);
      setShowDialogueNotes(true);
      setSlideIndex(0);
      lastWorkbookStep.current = 'warmup';
      navigate(workbook ? 'warmup' : view);
      setDrillAnswers({});
      setDrillChecked({});
      setMissedMap({});
      setPronResults({});
      resetExam();
    } catch (err) {
      if (!ctl.signal.aborted) {
        setNoticeIsError(true);
        setNotice(err instanceof Error ? err.message : '切换大课讲次失败，请重试。');
      }
    } finally {
      setWriting('');
      setPrepSeconds(0);
      pending.current = null;
      setBusy(undefined);
    }
  }

  async function runAiDeepPrep(opts?: {
    force?: boolean;
    keepNoticeQuietOnSuccess?: boolean;
  }): Promise<LectureCourse | null> {
    if (pending.current) return null;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy('course-ai');
    setWriting('正在读取本讲教案…');
    setNotice('');
    setNoticeIsError(false);
    try {
      const res = await askTeacher<GeneratedCourse>(
        'lecture-script',
        {
          unitId: course.unitId,
          part: course.part,
          engine: 'ai',
          fullPrep: true,
          harness: true,
          stream: true,
          focus: prepFocus.trim() || undefined,
          ...(opts?.force ? { force: true } : {}),
        },
        ctl.signal,
        { onProgress: setWriting },
      );
      if (ctl.signal.aborted) return null;
      if (!res.aiFailed) {
        setSlideIndex(0);
        setCourse(res.course);
        setDrillAnswers({});
        setDrillChecked({});
        setPronResults({});
        setMissedMap({});
        setQaTurns([]);
        setQaFocus('');
        setPrepFocus('');
      }
      setNoticeIsError(Boolean(res.aiFailed));
      if (!opts?.keepNoticeQuietOnSuccess || res.aiFailed) {
        setNotice(res.notice || '已完成 AI 深度备课。');
      }
      return res.aiFailed ? null : res.course;
    } catch (err) {
      if (!ctl.signal.aborted) {
        setNoticeIsError(true);
        setNotice(
          err instanceof Error
            ? err.message
            : 'AI 备课失败，请在「课堂设置 → 模型设置」检查模型设置。',
        );
      }
      return null;
    } finally {
      setWriting('');
      setPrepSeconds(0);
      pending.current = null;
      setBusy(undefined);
    }
  }

  async function restoreStandardCourse() {
    if (pending.current) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy('switch');
    setNotice('');
    setNoticeIsError(false);
    try {
      const res = await askTeacher<GeneratedCourse>(
        'lecture-script',
        { unitId: course.unitId, part: course.part, engine: 'local', force: true },
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      setSlideIndex(0);
      setCourse(res.course);
      setNotice(res.notice || '已恢复本讲本地标准讲义。');
    } catch (err) {
      if (!ctl.signal.aborted) {
        setNoticeIsError(true);
        setNotice(err instanceof Error ? err.message : '恢复标准讲义失败。');
      }
    } finally {
      pending.current = null;
      setBusy(undefined);
    }
  }

  function stopAudioPrebake() {
    prebakeCtl.current?.abort();
    prebakeCtl.current = null;
    setPrebakeBusy(false);
    setPrebakeProgress(null);
  }

  async function runAudioPrebake(targetCourse = course, forceRegenerate = false) {
    if (prebakeBusy) {
      stopAudioPrebake();
      return;
    }
    stopSpeech();
    const ctl = new AbortController();
    prebakeCtl.current = ctl;
    setPrebakeBusy(true);
    setNoticeIsError(false);
    if (!prebakePrefs.enabled) {
      updatePrebakePrefs({ enabled: true });
    }
    try {
      const done = await prebakeLectureAudio({
        course: targetCourse,
        prebakePrefs: { ...prebakePrefs, enabled: true },
        liveVoicePrefs: voicePrefs,
        localAvailable: Boolean(localVoices?.backendStatus === 'ok'),
        signal: ctl.signal,
        forceRegenerate,
        onProgress: (st) => setPrebakeProgress(st),
      });
      if (ctl.signal.aborted) return;
      setPrebakedReadyCount(done.completed);
      setNoticeIsError(false);
      setNotice(
        `课堂语音预制完成：${done.currentLabel}。固定环节将零延迟播放高清音频，其余讲解由平时快速 TTS 实时合成。`,
      );
    } catch (err) {
      if (!ctl.signal.aborted) {
        const msg = err instanceof Error ? err.message : '预生成示范语音失败，请检查语音服务连接。';
        setPrebakeProgress((prev) =>
          prev
            ? { ...prev, phase: 'error', error: msg, currentLabel: msg }
            : {
                completed: 0,
                total: 0,
                cachedHits: 0,
                synthesizedCount: 0,
                currentLabel: msg,
                phase: 'error',
                error: msg,
              },
        );
        setNoticeIsError(true);
        setNotice(msg);
      }
    } finally {
      if (prebakeCtl.current === ctl) {
        prebakeCtl.current = null;
        setPrebakeBusy(false);
      }
    }
  }

  async function runOneClickClassroomPrep() {
    if (busy || prebakeBusy) return;
    const aiCourse = await runAiDeepPrep({
      force: false,
      keepNoticeQuietOnSuccess: true,
    });
    if (!aiCourse) return;
    await runAudioPrebake(aiCourse, false);
  }

  async function handleClearPrebakeCache() {
    stopAudioPrebake();
    await clearPersistedPrebakeForTasks(selectedPrebakeTasks, prebakeSignature);
    setPrebakedReadyCount(0);
    setPrebakeProgress(null);
    setNoticeIsError(false);
    setNotice('已清空本讲预制示范语音缓存。');
  }

  async function generatePaper(engine: Engine, settings: LectureConfig) {
    if (pending.current) return;
    if (completed && !submitted && !window.confirm('重新出卷会清空本卷作答，继续吗？')) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy(engine === 'ai' ? 'paper-ai' : 'paper-local');
    setNotice('');
    setNoticeIsError(false);
    setPdfError('');
    try {
      const res = await askTeacher<GeneratedPaper>('lecture', { ...settings, engine }, ctl.signal);
      if (ctl.signal.aborted) return;
      setPaper(res.paper);
      setDraft(res.paper.config);
      setNotice(res.notice);
      resetExam();
      navigate('exam');
    } catch (err) {
      if (!ctl.signal.aborted) {
        setNoticeIsError(true);
        setNotice(err instanceof Error ? err.message : '组卷失败，请重试。');
      }
    } finally {
      pending.current = null;
      setBusy(undefined);
    }
  }

  async function syncMistakesNow(signalsToSync: SrsSignal[]) {
    if (shared || !signalsToSync.length || srsBusy) return;
    setSrsBusy(true);
    try {
      const res = await syncLectureMistakesToSrs({
        unitId: course.unitId,
        part: course.part,
        lessonTitle: course.unitTitle,
        signals: signalsToSync,
      });
      setSrsStatus(`已将 ${res.recorded} 项本讲薄弱词/语法同步至 SRS 复习池（未改动一对一进度）。`);
    } catch (err) {
      setSrsStatus(err instanceof Error ? err.message : '同步错题至 SRS 账本失败。');
    } finally {
      setSrsBusy(false);
    }
  }

  function submitExam() {
    if (!submitted) {
      recordActivity({
        language: 'ja',
        kind: 'paper',
        title: `${config.unitId} · 第 ${config.part} 讲 · 大课统考`,
        items: questions.map((q, i) => ({
          prompt: [q.prompt.ja, q.prompt.zh].join(' '),
          student: answers[i] ?? '',
          expected: q.accept.join(' / '),
          correct: correct[i],
          teacher: q.explanation,
        })),
      });
    }
    setSubmitted(true);
    const pct = total > 0 ? Math.round((100 * score) / total) : 100;
    updateLessonProgress(lessonKey, (prev) => ({
      ...prev,
      bestExamScore: Math.max(prev.bestExamScore ?? 0, pct),
    }));

    // Collect exam mistakes and automatically sync to SRS weak pool in local owner mode
    const newMistakes: Record<string, SrsSignal> = { ...missedMap };
    questions.forEach((q, idx) => {
      if (!correct[idx] && q.itemId) {
        const isGr = q.itemId.startsWith('gr-');
        newMistakes[q.itemId] = {
          id: q.itemId,
          term: q.prompt.ja.slice(0, 40),
          kind: isGr ? 'grammar' : 'vocab',
          rating: 'again',
          note: `大课统考错题（${questionLabels[q.kind]}）`,
          lastMistake: `正解：${q.accept[0]} ｜ 误答：${answers[idx] || '未答'}`,
        };
      }
    });
    setMissedMap(newMistakes);
    const list = Object.values(newMistakes);
    if (!shared && list.length > 0) {
      void syncMistakesNow(list);
    }
  }

  async function handleDownload(edition: Edition | 'handout') {
    setExporting(edition);
    setPdfError('');
    try {
      const mod = await import('./lecture-download');
      if (edition === 'handout') {
        await mod.downloadLectureHandout(course);
      } else {
        await mod.downloadLecture(paper, edition);
      }
    } catch (error) {
      setPdfError(
        error instanceof Error && /[\u4e00-\u9fff]/u.test(error.message)
          ? error.message
          : 'PDF 导出失败，请重试或使用浏览器打印。',
      );
    } finally {
      setExporting(undefined);
    }
  }

  function closeQuestion() {
    qaRecCtl.current?.abort();
    stopSpeech();
    setPanel(null);
  }

  function openRaiseHand(contextText: string) {
    setQaFocus(contextText);
    stopSpeech();
    setPanel('qa');
  }

  async function toggleQaDictation(lang: 'zh' | 'ja' | 'zhja') {
    if (qaDictateLang && !qaTranscribing && qaStopRecFn) {
      qaStopRecFn();
      return;
    }
    if (qaBusy || qaDictateLang) return;
    stopSpeech();
    qaRecCtl.current?.abort();
    const ctl = new AbortController();
    qaRecCtl.current = ctl;
    setQaRecError('');
    setQaDictateLang(lang);
    setQaTranscribing(false);
    try {
      const seg = await takeDictation(
        ctl.signal,
        (stop) => {
          setQaStopRecFn(() => stop);
          if (!stop && !ctl.signal.aborted) {
            setQaTranscribing(true);
          }
        },
        lang,
      );
      if (ctl.signal.aborted) return;
      const clean = seg.trim();
      if (clean) {
        setQaInput((prev) => {
          if (!prev) return clean.slice(0, 400);
          const sep = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(clean) ? ' ' : '';
          return `${prev}${sep}${clean}`.slice(0, 400);
        });
        window.setTimeout(() => qaInputRef.current?.focus(), 20);
      }
    } catch (err) {
      if (!ctl.signal.aborted) {
        setQaRecError(err instanceof Error ? err.message : '没有听清，请重说本段或直接输入。');
      }
    } finally {
      if (qaRecCtl.current === ctl) {
        qaRecCtl.current = null;
        setQaDictateLang(null);
        setQaTranscribing(false);
        setQaStopRecFn(null);
      }
    }
  }

  async function submitQuestion(e: FormEvent) {
    e.preventDefault();
    const q = qaInput.trim();
    if (!q || qaBusy) return;
    setQaInput('');
    const nextHistory: QaTurn[] = [...qaTurns, { role: 'student', text: q }];
    setQaTurns(nextHistory);
    const ctl = new AbortController();
    qaRequest.current = ctl;
    setQaBusy(true);
    try {
      const res = await askTeacher<{
        jaReply?: string;
        zh: string;
        jaExample?: string;
        jaKana?: string;
        jaZh?: string;
        keyTakeaway?: string;
      }>(
        'lecture-ask',
        {
          unitId: course.unitId,
          part: course.part,
          step: activeStep,
          teachingMode: voicePrefs.teachingMode,
          focusContext: qaFocus || `${course.unitTitle}（${activeStep}）`,
          question: q,
          history: nextHistory.slice(-6).map((t) => ({ role: t.role, text: t.text })),
        },
        AbortSignal.any([ctl.signal, AbortSignal.timeout(90000)]),
      );
      if (ctl.signal.aborted) return;
      setQaTurns((prev) => [
        ...prev,
        {
          role: 'teacher',
          text: res.zh,
          jaReply: res.jaReply,
          jaExample: res.jaExample,
          jaKana: res.jaKana,
          jaZh: res.jaZh,
          keyTakeaway: res.keyTakeaway,
        },
      ]);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setQaTurns((prev) => [
        ...prev,
        {
          role: 'teacher',
          text:
            err instanceof Error
              ? err.message
              : '主讲模型暂时无法连接，请在课堂右上角检查 API 模型配置。',
        },
      ]);
    } finally {
      if (qaRequest.current === ctl) {
        setQaBusy(false);
        qaRequest.current = null;
      }
    }
  }

  const answerVoice: AnswerVoice = {
    active: speakingTag,
    play: playLines,
    teachingMode: voicePrefs.teachingMode,
    showTranslation: voicePrefs.showLiveTranslation !== false,
  };
  const practiceBank = useMemo(() => {
    if (!course.aiEnhanced) return course.fundamentals;
    const reviewed = Object.values(course.program?.tasks ?? {}).filter(
      (d) => d.round === 'mixed' && d.choiceNotes?.length,
    );
    return {
      ...course.fundamentals,
      connection: [
        ...reviewed,
        ...course.fundamentals.connection.filter((q) => q.itemKind !== 'grammar'),
      ],
    };
  }, [course]);
  const allFundamentalDrills = useMemo(
    () => [
      ...practiceBank.kana,
      ...practiceBank.inflection,
      ...practiceBank.connection,
      ...practiceBank.scramble,
    ],
    [practiceBank],
  );
  const fundCheckedCount = allFundamentalDrills.filter((d) => drillChecked[d.id]).length;
  const fundCorrectCount = allFundamentalDrills.filter(
    (d) => drillChecked[d.id] && checkAnswer(d, drillAnswers[d.id] ?? ''),
  ).length;
  const missedList = Object.values(missedMap);
  const stepIndex = LECTURE_STEPS.findIndex((s) => s.id === activeStep);
  function startTraining(id: string) {
    training.jump(id);
    navigate('bigscreen');
  }
  const showStep = (id: LectureStepId) => fullView || activeStep === id;

  return (
    <ReadingProvider level={course.level}>
      <div className={styles.room} lang="zh-CN" data-key={keyVisible}>
        <ClassroomHeader
          page="lecture"
          shared={shared}
          prefs={voicePrefs}
          change={updateVoicePrefs}
          settingsOpen={panel === 'settings'}
          onSettingsOpen={(open) => setPanel(open ? 'settings' : null)}
          openVoices={() => setVoiceModalOpen(true)}
          openModel={() => setSettingsSection('providers')}
        >
          <button
            type="button"
            onClick={() => setPanel('catalog')}
            disabled={!!busy || !training.ready}
          >
            <Layers size={15} />
            课程目录
          </button>
          <button type="button" onClick={() => setPanel('prep')}>
            {busy === 'course-ai' || prebakeBusy ? (
              <Loader2 className="animate-spin" size={15} />
            ) : (
              <Sparkles size={15} />
            )}
            课堂准备
          </button>
          <button
            type="button"
            aria-expanded={panel === 'qa'}
            onClick={() => (panel === 'qa' ? closeQuestion() : openRaiseHand(''))}
          >
            <MessageCircle size={15} />
            举手提问
          </button>
          <Popover
            open={panel === 'exports'}
            onOpenChange={(open) => setPanel(open ? 'exports' : null)}
          >
            <PopoverTrigger asChild>
              <button type="button" disabled={!!busy || !!exporting}>
                {exporting ? (
                  <Loader2 className="animate-spin" size={15} />
                ) : (
                  <Download size={15} />
                )}
                导出
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" aria-label="导出" className={styles.exports}>
              {(['handout', 'student', 'teacher'] as const).map((edition) => (
                <PopoverClose asChild key={edition}>
                  <button type="button" onClick={() => void handleDownload(edition)}>
                    <FileText size={15} />
                    {{ handout: '讲义', student: '学生卷', teacher: '解析' }[edition]} PDF
                  </button>
                </PopoverClose>
              ))}
              {!bigscreen && (
                <PopoverClose asChild>
                  <button type="button" onClick={() => window.print()}>
                    <Printer size={15} />
                    打印当前视图
                  </button>
                </PopoverClose>
              )}
            </PopoverContent>
          </Popover>
        </ClassroomHeader>

        {panel === 'catalog' && (
          <LectureCatalog
            course={course}
            units={units}
            modules={modules}
            progressBook={progressBook}
            busy={!!busy}
            choose={(unit, part) => void switchLesson(unit, part)}
            close={() => setPanel(null)}
          />
        )}

        <main className={bigscreen && projectorWide ? styles.layoutWide : styles.layout}>
          <div className={styles.viewBar}>
            <h1 className="sr-only">日语大课讲堂</h1>
            <div role="group" className={styles.modeSwitchGroup} aria-label="大课模式切换">
              <button type="button" aria-pressed={bigscreen} onClick={() => navigate('bigscreen')}>
                <MonitorPlay size={15} />
                大屏授课
              </button>
              <button
                type="button"
                aria-pressed={workbook}
                onClick={() => navigate(lastWorkbookStep.current)}
              >
                <BookOpen size={15} />
                自学讲义
              </button>
              <button type="button" aria-pressed={view === 'exam'} onClick={() => navigate('exam')}>
                <ClipboardList size={15} />
                统考
              </button>
            </div>
            {view !== 'exam' && (
              <button
                type="button"
                className={styles.aiPlanButton}
                onClick={() => setPanel('prep')}
                disabled={!training.ready || Boolean(busy && busy !== 'course-ai')}
              >
                <Sparkles size={15} />
                {busy === 'course-ai'
                  ? '正在备课…'
                  : course.program
                    ? 'AI 课程 · ' + aiCountInClass + ' 项课堂任务'
                    : 'AI 整课备课'}
              </button>
            )}
            {busy === 'switch' ? <span role="status">正在切换讲次…</span> : <ReadingControls />}
          </div>
          {pdfError && (
            <p className={styles.note} role="alert">
              {pdfError}
            </p>
          )}
          {writing && panel !== 'prep' && (
            <div className={styles.writing} role="status">
              {writingStatus}
              <button
                type="button"
                onClick={() => {
                  pending.current?.abort();
                  setNotice('已停止备课，保留当前讲义。');
                }}
              >
                停止备课
              </button>
            </div>
          )}
          {notice && panel !== 'prep' && (
            <div
              className={styles.globalNoticeBar}
              data-error={noticeIsError}
              role={noticeIsError ? 'alert' : 'status'}
            >
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice('')} aria-label="关闭提示">
                <X size={13} />
              </button>
            </div>
          )}
          {srsStatus && (
            <p className={styles.result} role="status">
              <CheckCircle2 size={16} /> {srsStatus}
            </p>
          )}
          {bigscreen ? (
            <BigScreenStage
              course={course}
              voicePrefs={voicePrefs}
              localVoices={localVoices}
              projectorWide={projectorWide}
              suspended={panel !== null || voiceModalOpen || settingsSection !== null || !!busy}
              onToggleProjectorWide={() => setProjectorWide((v) => !v)}
              key={training.version}
              slides={slides}
              slideIdx={slideIndex}
              setSlideIdx={training.turn}
              run={training}
              onGrade={recordDrillCheck}
              onSwitchToWorkbook={() => navigate('drills')}
            />
          ) : (
            <article className={styles.sheet} aria-busy={!!busy}>
              <header className={styles.cover}>
                <div className={styles.meta}>
                  <span className={styles.chapterChip}>{course.moduleTitle}</span>
                  <span>
                    {course.unitId} · 第 {course.part} / {course.partCount} 讲
                  </span>

                  {course.aiEnhanced && <span className={styles.aiChip}>AI 深度备课版</span>}
                </div>

                <div className={styles.coverTopRow}>
                  <div>
                    <h2>{course.unitTitle}</h2>
                    {workbook && (
                      <p style={{ marginTop: 4, fontSize: 13.5 }}>{course.warmup.overviewZh}</p>
                    )}
                  </div>
                  {(workbook || speakingTag) && (
                    <div className={styles.coverActions}>
                      {speakingTag && (
                        <button type="button" className={styles.accentBtn} onClick={stopSpeech}>
                          <Square size={13} /> 停止语音
                        </button>
                      )}
                      {workbook && (
                        <button
                          type="button"
                          aria-pressed={fullView}
                          onClick={() => navigate(fullView ? lastWorkbookStep.current : 'all')}
                        >
                          {fullView ? '分步学习' : '通读讲义'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </header>

              {view === 'exam' ? (
                <LectureExam
                  voice={answerVoice}
                  paper={paper}
                  draft={draft}
                  setDraft={setDraft}
                  busy={busy}
                  exporting={!!exporting}
                  generatePaper={generatePaper}
                  answers={answers}
                  setAnswers={setAnswers}
                  submitted={submitted}
                  keyVisible={keyVisible}
                  setKeyVisible={setKeyVisible}
                  correct={correct}
                  resetExam={resetExam}
                  submitExam={submitExam}
                  shared={shared}
                />
              ) : (
                <>
                  {!fullView && (
                    <nav className={styles.stepRail} aria-label="大课六步教学流程">
                      {LECTURE_STEPS.map((st) => {
                        const visited = progressBook[lessonKey]?.visitedSteps.includes(st.id);
                        const isAct = activeStep === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            className={styles.stepBtn}
                            title={st.sub}
                            aria-current={isAct ? 'step' : undefined}
                            data-active={isAct}
                            data-visited={visited}
                            onClick={() => navigate(st.id)}
                          >
                            <strong>
                              {visited && !isAct && <Check size={12} />}
                              {st.label}
                            </strong>
                          </button>
                        );
                      })}
                    </nav>
                  )}

                  <details className={styles.trainingIndex}>
                    <summary>
                      课堂练习 · 个人已答 {answered} / {training.stats.count}　查看分组与错题
                    </summary>
                    <TrainingResult run={training} go={startTraining} />
                    {periodsForLevel(course.level).map(([name], i) => (
                      <div key={name}>
                        <strong>{name}</strong>
                        {slides.map((s, j) => {
                          const d = question(s);
                          if (!d || period(s) !== i) return null;
                          const mark = training.log.answers[d.id]?.mark;
                          return (
                            <button type="button" key={s.id} onClick={() => startTraining(d.id)}>
                              {j + 1} · {s.title}{' '}
                              {mark
                                ? {
                                    correct: '已答对',
                                    wrong: '需巩固',
                                    self: '已自评',
                                    again: '需加练',
                                    shown: '已看',
                                    group: '齐答',
                                  }[mark]
                                : ''}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </details>
                  {/* STEP 0: 旧知衔接与前置变形唤醒 */}
                  {showStep('warmup') && (
                    <section className={styles.stageSection} aria-label="第0步 导学与前置变形唤醒">
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>0 · 复习与变形热身</h3>
                          <button
                            type="button"
                            className={styles.smallBtn}
                            onClick={() =>
                              playLines(
                                'warmup-intro',
                                isJaOnlyMode
                                  ? [
                                      {
                                        lang: 'ja',
                                        text: `皆さん、こんにちは。これから${course.level}の授業を始めます。まず、動詞と形容詞の形を確認しましょう。`,
                                      },
                                    ]
                                  : [
                                      {
                                        lang: 'zh',
                                        text: `${course.warmup.prevLinkZh}${course.warmup.painPointZh}开讲前，请先看下方活用表，把本讲依赖的前置变形练热手。`,
                                      },
                                    ],
                              )
                            }
                          >
                            <Volume2 size={14} />{' '}
                            {speakingTag === 'warmup-intro' ? '停止导学' : '听老师导学'}
                          </button>
                        </div>
                        <div className={styles.infoGrid}>
                          <div className={styles.infoCard}>
                            <strong>旧知衔接与本讲痛点</strong>
                            <p>{course.warmup.prevLinkZh}</p>
                            <p style={{ marginTop: 4, color: 'var(--muted)' }}>
                              {course.warmup.painPointZh}
                            </p>
                          </div>
                          <div className={styles.infoCard}>
                            <strong>前置变形与接续基本功要求</strong>
                            <p>{course.warmup.prerequisitesZh}</p>
                            <p style={{ marginTop: 4, color: 'var(--accent)' }}>
                              {course.warmup.warmupFocusZh}
                            </p>
                          </div>
                        </div>
                      </div>

                      {(() => {
                        const activeWarmupBoard =
                          course.program?.topology?.replaceInflectionWarmupWithDiscourse &&
                          course.program.topology.warmupDiscourseBoard
                            ? course.program.topology.warmupDiscourseBoard
                            : course.warmup.inflectionTable.length === 0
                              ? course.warmup.onboardingBoard
                              : undefined;
                        if (activeWarmupBoard) {
                          return (
                        <div className={styles.clusterBlock}>
                          <div className={styles.sectionBannerHead}>
                            <h3 className={styles.clusterTitle}>
                              {activeWarmupBoard.title}
                            </h3>
                            <button
                              type="button"
                              className={styles.smallBtn}
                              onClick={() =>
                                playLines(
                                  'warmup-discourse',
                                  activeWarmupBoard.paragraphs.flatMap(
                                    (p) =>
                                      isJaOnlyMode
                                        ? [{ lang: 'ja' as const, text: p.ja, pauseAfterMs: 420 }]
                                        : [
                                            { lang: 'ja' as const, text: p.ja, pauseAfterMs: 280 },
                                            { lang: 'zh' as const, text: p.zh, pauseAfterMs: 360 },
                                          ],
                                  ),
                                )
                              }
                            >
                              {speakingTag === 'warmup-discourse' ? (
                                <Square size={12} />
                              ) : (
                                <Volume2 size={13} />
                              )}
                              {speakingTag === 'warmup-discourse' ? '停止' : '朗读导入对照'}
                            </button>
                          </div>
                          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
                            {activeWarmupBoard.registerTipZh}
                          </p>
                          <div style={{ display: 'grid', gap: 10 }}>
                            {activeWarmupBoard.paragraphs.map(
                              (p, idx) => (
                                <div key={idx} className={styles.infoCard}>
                                  <div lang="ja" style={{ fontSize: 16, fontWeight: 600 }}>
                                    <JapaneseText text={p.ja} />
                                  </div>
                                  <p style={{ marginTop: 4 }}>{p.zh}</p>
                                  {p.focusNoteZh && (
                                    <p style={{ marginTop: 4, color: 'var(--accent)', fontSize: 12.5 }}>
                                      {p.focusNoteZh}
                                    </p>
                                  )}
                                </div>
                              ),
                            )}
                          </div>
                        </div>
                          );
                        }
                        return (
                        <div>
                          <h3 className={styles.clusterTitle}>本讲核心动词 / 形容词活用速查盘</h3>
                          <div className={styles.tableWrap} style={{ marginTop: 10 }}>
                            <table className={styles.dataTable}>
                              <thead>
                                <tr>
                                  <th>原形（辞书形）</th>
                                  <th>词类身份</th>
                                  <th>ます形（礼貌）</th>
                                  <th>て形（连接/请求）</th>
                                  <th>た形（过去/たら）</th>
                                  <th>ない形（否定）</th>
                                  <th>朗读</th>
                                </tr>
                              </thead>
                              <tbody>
                                {course.warmup.inflectionTable.map((row) => (
                                  <tr key={row.id}>
                                    <td lang="ja">
                                      <strong>
                                        <JapaneseText text={row.word} kana={row.reading} />
                                      </strong>
                                      <span
                                        style={{ color: 'var(--muted)', fontSize: 12, marginLeft: 5 }}
                                      >
                                        （{row.reading} · {row.meaningZh}）
                                      </span>
                                    </td>
                                    <td>
                                      <span className={styles.posBadge}>{row.badgeZh}</span>
                                    </td>
                                    <td lang="ja">
                                      <JapaneseText
                                        text={row.forms.polite}
                                        kana={row.kanaForms.polite}
                                      />
                                    </td>
                                    <td lang="ja">
                                      <strong>
                                        <JapaneseText text={row.forms.te} kana={row.kanaForms.te} />
                                      </strong>
                                    </td>
                                    <td lang="ja">
                                      <JapaneseText text={row.forms.ta} kana={row.kanaForms.ta} />
                                    </td>
                                    <td lang="ja">
                                      <JapaneseText text={row.forms.nai} kana={row.kanaForms.nai} />
                                    </td>
                                    <td>
                                      <button
                                        type="button"
                                        className={styles.smallBtn}
                                        title="逐项慢速清晰朗读五种活用变形（含自然停顿）"
                                        onClick={() =>
                                          playLines(
                                            `inf-${row.id}`,
                                            buildInflectionSpeechLines({
                                              word: row.word,
                                              polite: row.forms.polite,
                                              te: row.forms.te,
                                              ta: row.forms.ta,
                                              nai: row.forms.nai,
                                            }),
                                          )
                                        }
                                      >
                                        {speakingTag === `inf-${row.id}` ? (
                                          <Square size={12} />
                                        ) : (
                                          <Volume2 size={13} />
                                        )}
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                        );
                      })()}

                      <div>
                        <h3 className={styles.clusterTitle}>
                          动手唤醒：前置变形基本功快练（{course.warmup.drills.length} 题）
                        </h3>
                        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                          {course.warmup.drills.map((d) => (
                            <InlineDrillCard
                              voice={answerVoice}
                              key={d.id}
                              drill={d}
                              answer={drillAnswers[d.id] ?? ''}
                              checked={Boolean(drillChecked[d.id])}
                              onAnswerChange={(v) => setDrillAnswers((p) => ({ ...p, [d.id]: v }))}
                              onCheck={(ok) => recordDrillCheck(d, ok)}
                            />
                          ))}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* STEP 1: 生词词块与汉字基本功 */}
                  {showStep('vocab') && (
                    <section className={styles.stageSection} aria-label="第1步 生词与汉字基本功">
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>1 · 生词与汉字</h3>
                          <button
                            type="button"
                            className={styles.primary}
                            onClick={() => {
                              const allCards = course.vocab.clusters.flatMap((c) => c.items);
                              const lines: SpeechLine[] = allCards.flatMap((v) => {
                                const paced = buildVocabCollocationSpeechLines(
                                  v.word,
                                  v.collocation.ja,
                                  560,
                                );
                                return isJaOnlyMode
                                  ? paced
                                  : [
                                      ...buildVocabCollocationSpeechLines(
                                        v.word,
                                        v.collocation.ja,
                                        320,
                                      ),
                                      {
                                        lang: 'zh' as const,
                                        text: `${v.posBadgeZh}，${v.meaningZh}。`,
                                        pauseAfterMs: 420,
                                      },
                                    ];
                              });
                              void playLines('vocab-all', lines);
                            }}
                          >
                            {speakingTag === 'vocab-all' ? (
                              <Square size={14} />
                            ) : (
                              <Play size={14} />
                            )}
                            {speakingTag === 'vocab-all'
                              ? '停止领读'
                              : isJaOnlyMode
                                ? '全日语连播本讲生词与词块'
                                : '双语连播本讲生词与词块'}
                          </button>
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                          中文母语者认汉字快，但必须盯紧两件事：①
                          读音里的促音（っ）、拨音（ん）和长音别凭中文语感吞拍；②
                          动词当场看清几类与自他性，连着助词（が / を / に）整块记忆。
                        </p>
                      </div>

                      {course.vocab.clusters.map((cluster) => (
                        <div key={cluster.name} className={styles.clusterBlock}>
                          <h4 className={styles.clusterTitle}>
                            {cluster.name}
                            <span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 500 }}>
                              {cluster.items.length} 词
                            </span>
                          </h4>
                          <div className={styles.vocabGrid}>
                            {cluster.items.map((v) => (
                              <div key={v.id} className={styles.vocabCard}>
                                <div className={styles.vocabCardTop}>
                                  <div>
                                    <span className={styles.vocabWord} lang="ja">
                                      <JapaneseText text={v.word} kana={v.reading} />
                                    </span>
                                    {v.reading !== v.word && (
                                      <span className={styles.vocabKana} lang="ja">
                                        {v.reading} {v.pitch}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() =>
                                      playLines(
                                        `voc-${v.id}`,
                                        buildVocabCollocationSpeechLines(
                                          v.word,
                                          v.collocation.ja,
                                          320,
                                        ),
                                      )
                                    }
                                    title="分段朗读单词与助词短块"
                                  >
                                    {speakingTag === `voc-${v.id}` ? (
                                      <Square size={12} />
                                    ) : (
                                      <Volume2 size={13} />
                                    )}
                                  </button>
                                </div>

                                <div className={styles.badgeRow}>
                                  <span className={styles.posBadge}>{v.posBadgeZh}</span>
                                  {v.phoneticNotes.map((note) => (
                                    <span key={note} className={styles.trapBadge}>
                                      {note}
                                    </span>
                                  ))}
                                </div>

                                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{v.meaningZh}</div>

                                <div className={styles.collocationBox}>
                                  <div>
                                    <div className={styles.collocationJa} lang="ja">
                                      <JapaneseText
                                        text={v.collocation.ja}
                                        kana={v.collocation.kana}
                                      />
                                    </div>
                                    <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                                      {v.collocation.zh}
                                    </div>
                                  </div>
                                  {v.forms && (
                                    <button
                                      type="button"
                                      className={styles.smallBtn}
                                      onClick={() =>
                                        setExpandedForms((p) => ({ ...p, [v.id]: !p[v.id] }))
                                      }
                                    >
                                      {expandedForms[v.id] ? '收起活用' : '四变形'}
                                    </button>
                                  )}
                                </div>

                                {v.forms && expandedForms[v.id] && (
                                  <div className={styles.miniForms} lang="ja">
                                    <span>
                                      ます:{' '}
                                      <JapaneseText
                                        text={v.forms.polite}
                                        kana={v.kanaForms?.polite}
                                      />
                                    </span>
                                    <span>
                                      て: <JapaneseText text={v.forms.te} kana={v.kanaForms?.te} />
                                    </span>
                                    <span>
                                      た: <JapaneseText text={v.forms.ta} kana={v.kanaForms?.ta} />
                                    </span>
                                    <span>
                                      ない:{' '}
                                      <JapaneseText text={v.forms.nai} kana={v.kanaForms?.nai} />
                                    </span>
                                    <button
                                      type="button"
                                      className={styles.smallBtn}
                                      title="逐项慢速清晰朗读四项变形（带停顿）"
                                      onClick={() =>
                                        playLines(
                                          `vform-${v.id}`,
                                          buildInflectionSpeechLines({
                                            word: v.word,
                                            polite: v.forms!.polite,
                                            te: v.forms!.te,
                                            ta: v.forms!.ta,
                                            nai: v.forms!.nai,
                                          }),
                                        )
                                      }
                                    >
                                      {speakingTag === `vform-${v.id}` ? (
                                        <>
                                          <Square size={11} /> 停止
                                        </>
                                      ) : (
                                        <>
                                          <Volume2 size={12} /> 慢读活用
                                        </>
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}

                      {course.vocab.kanjiCards.length > 0 && (
                        <div className={styles.clusterBlock}>
                          <h4 className={styles.clusterTitle}>本讲核心汉字音读・训读规律卡</h4>
                          <div className={styles.kanjiGrid}>
                            {course.vocab.kanjiCards.map((k) => (
                              <div key={k.id} className={styles.kanjiCard}>
                                <div className={styles.kanjiChar} lang="ja">
                                  {k.character}
                                </div>
                                <div className={styles.kanjiMeta}>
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
                                  <div style={{ color: 'var(--muted)' }}>
                                    例词：
                                    <span lang="ja">
                                      {k.lessonWords.map((lw, idx) => (
                                        <span key={lw}>
                                          {idx > 0 && '、'}
                                          <JapaneseText text={lw} />
                                        </span>
                                      ))}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {course.vocab.checkpoints.length > 0 && (
                        <div className={styles.clusterBlock}>
                          <h4 className={styles.clusterTitle}>
                            随堂过关：生词读音排雷与词类助词快测
                          </h4>
                          <div style={{ display: 'grid', gap: 10 }}>
                            {course.vocab.checkpoints.map((d) => (
                              <InlineDrillCard
                                voice={answerVoice}
                                key={d.id}
                                drill={d}
                                answer={drillAnswers[d.id] ?? ''}
                                checked={Boolean(drillChecked[d.id])}
                                onAnswerChange={(v) =>
                                  setDrillAnswers((p) => ({ ...p, [d.id]: v }))
                                }
                                onCheck={(ok) => recordDrillCheck(d, ok)}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  )}

                  {/* STEP 2: 核心句型四词类接续黑板 + 讲一练一 + 横向对比 */}
                  {showStep('grammar') && (
                    <section
                      className={styles.stageSection}
                      aria-label="第2步 语法接续黑板与讲一练一"
                    >
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>2 · 句型与接续</h3>
                          <button
                            type="button"
                            className={styles.primary}
                            onClick={() => void playGrammarMasterclass()}
                          >
                            {speakingTag?.startsWith('grammar-') ? (
                              <Square size={14} />
                            ) : (
                              <Play size={14} />
                            )}
                            {speakingTag?.startsWith('grammar-')
                              ? '停止主讲'
                              : '主讲老师连播本幕全部语法'}
                          </button>
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                          每学一条句型，先盯住【四词类接续格】里的彩色警示项，听完例句立刻完成黑板下方的【即学即练】组装题，确认接续无误再看下一条。
                        </p>
                      </div>

                      {course.grammar.points.map((pt) => {
                        const microDrill =
                          Object.values(course.program?.tasks ?? {}).find(
                            (d) =>
                              d.itemId === pt.id &&
                              d.round === 'guided' &&
                              !d.open &&
                              !!d.choiceNotes?.length,
                          ) ?? pt.microDrill;
                        const isBoardSpeaking = speakingTag === `grammar-${pt.id}`;
                        return (
                          <div
                            key={pt.id}
                            className={styles.grammarBoard}
                            data-speaking={isBoardSpeaking}
                          >
                            <div className={styles.grammarHead}>
                              <div className={styles.grammarTitleGroup}>
                                <span className={styles.grammarOrder}>句型 {pt.order}</span>
                                <span className={styles.grammarPattern} lang="ja">
                                  <JapaneseText text={pt.title} />
                                </span>
                                <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
                                  {pt.meaningZh}
                                </span>
                              </div>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className={styles.smallBtn}
                                  onClick={() =>
                                    playLines(
                                      `grammar-${pt.id}`,
                                      isJaOnlyMode
                                        ? pt.jaOnlyNarration.map((n) => ({
                                            lang: 'ja' as const,
                                            text: n.ja,
                                          }))
                                        : pt.teacherNarration,
                                    )
                                  }
                                >
                                  <Volume2 size={13} /> {isBoardSpeaking ? '停止' : '听老师讲本条'}
                                </button>
                                <button
                                  type="button"
                                  className={styles.smallBtn}
                                  onClick={() =>
                                    openRaiseHand(
                                      `句型「${pt.title}」（接续：${pt.structure} · ${pt.meaningZh}）`,
                                    )
                                  }
                                >
                                  <HelpCircle size={13} /> 追问这条
                                </button>
                              </div>
                            </div>

                            <div className={styles.grammarBody}>
                              <div>
                                <div style={{ fontSize: 13.5 }}>{pt.explanationZh}</div>
                                {pt.usageNoteZh && pt.usageNoteZh !== pt.explanationZh && (
                                  <div
                                    style={{ fontSize: 13, color: 'var(--muted)', marginTop: 3 }}
                                  >
                                    语境补充：{pt.usageNoteZh}
                                  </div>
                                )}
                              </div>

                              <div>
                                <div
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 700,
                                    color: 'var(--pine)',
                                    marginBottom: 6,
                                  }}
                                >
                                  接续规则拆解（重点留意高亮红线格）：
                                </div>
                                <div className={styles.connGrid}>
                                  {pt.connectionMatrix.map((cell, cIdx) => (
                                    <div
                                      key={cIdx}
                                      className={styles.connCell}
                                      data-highlight={cell.highlight}
                                    >
                                      <strong>{cell.pos}</strong>
                                      <span>{cell.rule}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              {(pt.pitfallZh || pt.memoryTipZh) && (
                                <div className={styles.pitfallBar}>
                                  {pt.pitfallZh && (
                                    <div>
                                      <strong>母语避坑红线：</strong>
                                      {pt.pitfallZh}
                                    </div>
                                  )}
                                  {pt.memoryTipZh && (
                                    <div
                                      style={{
                                        marginTop: pt.pitfallZh ? 4 : 0,
                                        color: 'var(--muted)',
                                      }}
                                    >
                                      <strong>记忆窍门：</strong>
                                      {pt.memoryTipZh}
                                    </div>
                                  )}
                                </div>
                              )}

                              <div style={{ display: 'grid', gap: 8 }}>
                                {pt.comparisons?.map((pair, i) => (
                                  <ContrastExamples pair={pair} key={i} />
                                ))}
                                {pt.examples.map((ex, eIdx) => (
                                  <div key={eIdx} className={styles.exampleBox}>
                                    <div>
                                      <div className={styles.exampleJa} lang="ja">
                                        <JapaneseText text={ex.ja} kana={ex.kana} />
                                      </div>
                                      <div
                                        style={{
                                          fontSize: 13,
                                          color: 'var(--muted)',
                                          marginTop: 3,
                                        }}
                                      >
                                        {ex.zh}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      className={styles.smallBtn}
                                      onClick={() =>
                                        playLines(`gex-${pt.id}-${eIdx}`, [
                                          { lang: 'ja', text: ex.ja },
                                        ])
                                      }
                                    >
                                      <Volume2 size={13} /> 示范
                                    </button>
                                  </div>
                                ))}
                              </div>

                              {!course.aiEnhanced || microDrill.choiceNotes?.length ? (
                                <div className={styles.microDrillWrap}>
                                  <InlineDrillCard
                                    voice={answerVoice}
                                    drill={microDrill}
                                    answer={drillAnswers[microDrill.id] ?? ''}
                                    checked={Boolean(drillChecked[microDrill.id])}
                                    onAnswerChange={(v) =>
                                      setDrillAnswers((p) => ({ ...p, [microDrill.id]: v }))
                                    }
                                    onCheck={(ok) => recordDrillCheck(microDrill, ok)}
                                  />
                                </div>
                              ) : (
                                <p className={styles.note}>
                                  请先用自己的话说明两种用法的区别，再从课堂练习进入本节随堂题。
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {course.grammar.contrasts.length > 1 && (
                        <div className={styles.clusterBlock}>
                          <h4 className={styles.clusterTitle}>同章句型横向辨析黑板</h4>
                          <p style={{ fontSize: 13, color: 'var(--accent)' }}>
                            {course.grammar.contrastFocusZh}
                          </p>
                          <div className={styles.tableWrap}>
                            <table className={styles.dataTable}>
                              <thead>
                                <tr>
                                  <th>句型</th>
                                  <th>接续</th>
                                  <th>核心语感与分工</th>
                                  <th>易错限制</th>
                                  <th>对比代表句</th>
                                </tr>
                              </thead>
                              <tbody>
                                {course.grammar.contrasts.map((row) => (
                                  <tr key={row.id}>
                                    <td lang="ja">
                                      <strong>
                                        <JapaneseText text={row.pattern} />
                                      </strong>
                                    </td>
                                    <td>{row.structure}</td>
                                    <td>
                                      <div>
                                        <strong>{row.meaning_zh}</strong>
                                      </div>
                                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                                        {row.nuance_zh}
                                      </div>
                                    </td>
                                    <td style={{ fontSize: 12.5, color: 'var(--warn-ink)' }}>
                                      {row.caution_zh || '注意前后项主语呼应'}
                                    </td>
                                    <td lang="ja" style={{ fontSize: 13 }}>
                                      <div>
                                        <JapaneseText text={row.example_jp} />
                                      </div>
                                      <div
                                        style={{ fontSize: 11.5, color: 'var(--muted)' }}
                                        lang="zh-CN"
                                      >
                                        {row.example_zh}
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </section>
                  )}

                  {/* STEP 3: 双声道情景主课文（盲听 · 逐句拆解 · HuBERT 音素跟读） */}
                  {showStep('dialogue') && (
                    <section className={styles.stageSection} aria-label="第3步 双声道情景主课文">
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>
                            <Headphones size={18} /> 3 · 应用主课文：{course.dialogue.title}
                          </h3>
                          <div className={styles.dialogueControls}>
                            <button
                              type="button"
                              className={styles.primary}
                              onClick={() => void playDualVoiceDialogue()}
                            >
                              {speakingTag?.startsWith('dlg-all-') ? (
                                <Square size={14} />
                              ) : (
                                <Play size={14} />
                              )}
                              {speakingTag?.startsWith('dlg-all-') ? '停止播放' : '双声道连播全文'}
                            </button>
                            <button
                              type="button"
                              aria-pressed={blindMode}
                              onClick={() => setBlindMode((v) => !v)}
                            >
                              {blindMode ? <Eye size={14} /> : <EyeOff size={14} />}
                              {blindMode ? '显示课文字幕' : '开启盲听遮罩'}
                            </button>
                            <button
                              type="button"
                              aria-pressed={showDialogueNotes}
                              onClick={() => setShowDialogueNotes((v) => !v)}
                            >
                              <BookOpen size={14} />
                              {showDialogueNotes ? '隐藏逐句语法拆解' : '显示逐句语法拆解'}
                            </button>
                          </div>
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                          {blindMode ? '先看问题，听两位说话人的原话。' : course.dialogue.sceneZh}
                          （建议第 1 遍开启「盲听遮罩」听录音答下方主旨题，第 2 遍看逐句拆解，第 3
                          遍点单句「跟读评测」校准促音与拨音。）
                        </p>
                      </div>

                      {course.program?.topology?.writtenBoard && (
                        <div className={styles.clusterBlock}>
                          <div className={styles.sectionBannerHead}>
                            <h4 className={styles.clusterTitle}>
                              {course.program.topology.writtenBoard.title}
                            </h4>
                            <button
                              type="button"
                              className={styles.smallBtn}
                              onClick={() =>
                                playLines(
                                  'written-board',
                                  course.program!.topology!.writtenBoard!.paragraphs.flatMap((p) =>
                                    isJaOnlyMode
                                      ? [{ lang: 'ja' as const, text: p.ja, pauseAfterMs: 420 }]
                                      : [
                                          { lang: 'ja' as const, text: p.ja, pauseAfterMs: 280 },
                                          { lang: 'zh' as const, text: p.zh, pauseAfterMs: 360 },
                                        ],
                                  ),
                                )
                              }
                            >
                              {speakingTag === 'written-board' ? (
                                <Square size={12} />
                              ) : (
                                <Volume2 size={13} />
                              )}
                              {speakingTag === 'written-board' ? '停止' : '朗读书面材料'}
                            </button>
                          </div>
                          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
                            {course.program.topology.writtenBoard.registerTipZh}
                          </p>
                          <div style={{ display: 'grid', gap: 10 }}>
                            {course.program.topology.writtenBoard.paragraphs.map((p, idx) => (
                              <div key={idx} className={styles.infoCard}>
                                <div lang="ja" style={{ fontSize: 15.5, fontWeight: 600 }}>
                                  <JapaneseText text={p.ja} />
                                </div>
                                <p style={{ marginTop: 4 }}>{p.zh}</p>
                                {p.focusNoteZh && (
                                  <p style={{ marginTop: 4, color: 'var(--accent)', fontSize: 12.5 }}>
                                    {p.focusNoteZh}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {course.dialogue.listeningChecks.map((chk) => (
                        <InlineDrillCard
                          voice={answerVoice}
                          key={chk.id}
                          drill={chk}
                          answer={drillAnswers[chk.id] ?? ''}
                          checked={Boolean(drillChecked[chk.id])}
                          onAnswerChange={(v) => setDrillAnswers((p) => ({ ...p, [chk.id]: v }))}
                          onCheck={(ok) => recordDrillCheck(chk, ok)}
                        />
                      ))}

                      {pronError && (
                        <p className={styles.note} role="alert">
                          {pronError}
                        </p>
                      )}

                      <div className={styles.dialogueList}>
                        {course.dialogue.lines.map((line, idx) => {
                          const isSpeaking =
                            speakingTag === `dlg-all-${idx}` || speakingTag === `dlg-line-${idx}`;
                          const isRec = recordingIdx === idx;
                          const pron = pronResults[idx];
                          return (
                            <div
                              key={idx}
                              className={styles.dialogueTurn}
                              data-role={line.role}
                              data-speaking={isSpeaking}
                            >
                              <div className={styles.speakerAvatar}>
                                <div className={styles.speakerCircle}>{line.role}</div>
                                <span className={styles.speakerName}>{line.speaker}</span>
                              </div>

                              <div className={styles.dialogueContent}>
                                {blindMode ? (
                                  <div className={styles.blindMask}>
                                    盲听模式已遮盖文字 · 点击下方「听本句」用耳朵辨音
                                  </div>
                                ) : (
                                  <>
                                    <div className={styles.dialogueJa} lang="ja">
                                      <JapaneseText text={line.ja} kana={line.kana} />
                                    </div>
                                    <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>
                                      {line.zh}
                                    </div>
                                  </>
                                )}

                                {!blindMode && showDialogueNotes && (
                                  <div className={styles.dialogueNote}>
                                    {line.patternBadge && (
                                      <strong style={{ marginRight: 6 }}>
                                        [{line.patternBadge}]
                                      </strong>
                                    )}
                                    {line.grammarNote}
                                  </div>
                                )}

                                <div className={styles.dialogueActions}>
                                  <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() =>
                                      playLines(`dlg-line-${idx}`, [
                                        { lang: 'ja', text: line.ja, voiceRole: line.role },
                                      ])
                                    }
                                  >
                                    <Volume2 size={13} /> {isSpeaking ? '停止' : '听本句'}
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() => void handleShadowLine(idx, line.ja)}
                                  >
                                    {isRec ? (
                                      <>
                                        <Square size={12} /> 结束录音并打分
                                      </>
                                    ) : (
                                      <>
                                        <Mic size={13} /> 跟读评测
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() =>
                                      openRaiseHand(`课文台词「${line.ja}」（${line.zh}）`)
                                    }
                                  >
                                    <HelpCircle size={13} /> 追问这句
                                  </button>

                                  {pron && (
                                    <span className={styles.pronBadge}>
                                      音素准确度 {Math.round(pron.scores.pronScore)} 分
                                      {pron.scores.completenessScore !== undefined &&
                                        ` · 完整度 ${Math.round(pron.scores.completenessScore)}%`}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {showStep('drills') && (
                    <section className={styles.stageSection} aria-label="第4步 基本功练习">
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>
                            4 · 基本功练习（已通过 {fundCorrectCount}/{allFundamentalDrills.length}
                            ）
                          </h3>
                          <button type="button" onClick={() => navigate('exam')}>
                            进入统考
                          </button>
                        </div>
                      </div>
                      <div className={styles.clusterBlock}>
                        <div className={styles.subTabs} role="tablist" aria-label="基本功四项分类">
                          <button
                            type="button"
                            aria-pressed={fundCategory === 'kana'}
                            onClick={() => setFundCategory('kana')}
                          >
                            ① 汉字读音与特殊拍（{practiceBank.kana.length}）
                          </button>
                          <button
                            type="button"
                            aria-pressed={fundCategory === 'inflection'}
                            onClick={() => setFundCategory('inflection')}
                          >
                            ② 动词/形容词变形打靶（{practiceBank.inflection.length}）
                          </button>
                          <button
                            type="button"
                            aria-pressed={fundCategory === 'connection'}
                            onClick={() => setFundCategory('connection')}
                          >
                            ③ 助词与四词类接续（{practiceBank.connection.length}）
                          </button>
                          <button
                            type="button"
                            aria-pressed={fundCategory === 'scramble'}
                            onClick={() => setFundCategory('scramble')}
                          >
                            ④ ★ 连词成句排序（{practiceBank.scramble.length}）
                          </button>
                        </div>

                        <div style={{ display: 'grid', gap: 11, marginTop: 6 }}>
                          {practiceBank[fundCategory].length === 0 ? (
                            <p className={styles.note}>本讲该分项已合并至综合题中练习。</p>
                          ) : (
                            practiceBank[fundCategory].map((d) => (
                              <InlineDrillCard
                                voice={answerVoice}
                                key={d.id}
                                drill={d}
                                answer={drillAnswers[d.id] ?? ''}
                                checked={Boolean(drillChecked[d.id])}
                                onAnswerChange={(v) =>
                                  setDrillAnswers((p) => ({ ...p, [d.id]: v }))
                                }
                                onCheck={(ok) => recordDrillCheck(d, ok)}
                                onSpeakJa={(ja) =>
                                  playLines(`fd-spk-${d.id}`, [{ lang: 'ja', text: ja }])
                                }
                              />
                            ))
                          )}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* STEP 5: 一页纸板书讲义 · PDF导出 · 错题回流 SRS */}
                  {showStep('summary') && (
                    <section
                      className={styles.stageSection}
                      aria-label="第5步 一页纸板书总结与错题归集"
                    >
                      <div className={styles.sectionBanner}>
                        <div className={styles.sectionBannerHead}>
                          <h3>5 · 本讲小结与错题复习</h3>
                        </div>
                        <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                          大课进度保存在当前浏览器，与私教进度分开记录。
                          {!shared && '可将本讲错题同步到 SRS。'}
                        </p>
                      </div>

                      <div className={styles.infoGrid}>
                        <div className={styles.infoCard}>
                          <strong>核心助词绑定词块（背整块，不背孤词）</strong>
                          <ul style={{ marginTop: 6, display: 'grid', gap: 5, fontSize: 13 }}>
                            {course.summary.coreBlocks.map((b, idx) => (
                              <li key={idx}>
                                <span lang="ja" style={{ fontWeight: 650 }}>
                                  <JapaneseText text={b.ja} />
                                </span>{' '}
                                <span style={{ color: 'var(--muted)' }}>
                                  （{b.badge} · {b.zh}）
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className={styles.infoCard}>
                          <strong>四词类接续与避坑红线</strong>
                          <ul style={{ marginTop: 6, display: 'grid', gap: 6, fontSize: 13 }}>
                            {course.summary.redLines.map((lineStr, idx) => (
                              <li key={idx}>{lineStr}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      <div className={styles.infoCard}>
                        <strong>本讲必背代表金句</strong>
                        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                          {course.summary.goldenSentences.map((s, idx) => (
                            <div key={idx} className={styles.exampleBox}>
                              <div>
                                <div className={styles.exampleJa} lang="ja">
                                  <JapaneseText text={s.ja} />
                                </div>
                                <div style={{ fontSize: 13, color: 'var(--muted)' }}>{s.zh}</div>
                              </div>
                              <button
                                type="button"
                                className={styles.smallBtn}
                                onClick={() =>
                                  playLines(`gold-${idx}`, [{ lang: 'ja', text: s.ja }])
                                }
                              >
                                <Volume2 size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>

                      {!shared && (
                        <div className={styles.infoCard}>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 10,
                            }}
                          >
                            <div>
                              <strong>本讲待强化薄弱点（共捕获 {missedList.length} 项）</strong>
                              <p style={{ color: 'var(--muted)', fontSize: 12.5 }}>
                                包含本讲前置变形、随堂微练、基本功四大专项与统考卷中的错题。
                              </p>
                            </div>
                            <button
                              type="button"
                              className={styles.primary}
                              disabled={!missedList.length || srsBusy}
                              onClick={() => void syncMistakesNow(missedList)}
                            >
                              {srsBusy ? (
                                <Loader2 className="animate-spin" size={14} />
                              ) : (
                                <Check size={14} />
                              )}
                              同步错题至 SRS 薄弱点池
                            </button>
                          </div>
                          {missedList.length > 0 && (
                            <div className={styles.badgeRow} style={{ marginTop: 10 }}>
                              {missedList.map((m) => (
                                <span key={m.id || m.term} className={styles.trapBadge}>
                                  {m.term} · {m.note}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Step-by-Step Navigation Footer */}
                  {!fullView && (
                    <div className={styles.stepNavFooter}>
                      <button
                        type="button"
                        disabled={stepIndex <= 0}
                        onClick={() => {
                          if (stepIndex > 0) {
                            navigate(LECTURE_STEPS[stepIndex - 1].id);
                          }
                        }}
                      >
                        <ArrowLeft size={14} /> 上一教学环节
                      </button>
                      <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                        {LECTURE_STEPS[stepIndex]?.label} · 已练 {fundCheckedCount}/
                        {allFundamentalDrills.length} 题
                      </span>
                      {stepIndex < LECTURE_STEPS.length - 1 ? (
                        <button
                          type="button"
                          className={styles.primary}
                          onClick={() => {
                            navigate(LECTURE_STEPS[stepIndex + 1].id);
                          }}
                        >
                          下一步 · {LECTURE_STEPS[stepIndex + 1].label} <ArrowRight size={14} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={styles.primary}
                          onClick={() => {
                            const nextPart = course.part < course.partCount ? course.part + 1 : 1;
                            const currIdx = units.findIndex((u) => u.id === course.unitId);
                            const nextUnit =
                              course.part < course.partCount
                                ? course.unitId
                                : (units[currIdx + 1]?.id ?? course.unitId);
                            void switchLesson(nextUnit, nextPart);
                          }}
                        >
                          进入下一讲 <ArrowRight size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </article>
          )}
        </main>

        <Dialog
          open={panel === 'prep'}
          onOpenChange={(open) => {
            if (!open) setPanel(null);
          }}
        >
          <DialogContent
            className={styles.room + ' ' + styles.prepModalCard}
            showCloseButton={false}
            aria-describedby={undefined}
          >
            <div className={styles.prepModalHead}>
              <div>
                <DialogTitle asChild>
                  <h3>
                    <Sparkles size={18} /> 课堂准备 · {course.unitId} 第 {course.part} 讲
                  </h3>
                </DialogTitle>
                <p>生成本讲的讲义和示范音频。课堂串讲与答疑仍使用实时语音。</p>
              </div>
              <button type="button" onClick={() => setPanel(null)} aria-label="关闭课堂准备窗口">
                <X size={16} />
              </button>
            </div>

            <div className={styles.prepModalBody}>
              {notice && (
                <p className={styles.note} role={noticeIsError ? 'alert' : 'status'}>
                  {notice}
                </p>
              )}
              {/* Block 1: AI Course Script Prep */}
              <div className={styles.prepSection}>
                <div className={styles.prepSectionTitle}>
                  <strong>① AI 整课备课</strong>
                  <span className={styles.prepChip} data-active={Boolean(course.aiEnhanced)}>
                    {course.program
                      ? 'AI 课程 · ' + aiCountInClass + ' 项上屏'
                      : course.aiEnhanced
                        ? '旧版 AI 讲义'
                        : '本地标准课'}
                  </span>
                </div>
                <p className={styles.prepHint}>
                  按 {course.level}{' '}
                  目标生成课堂主线、语法例句、变式练习、听辨、六轮对话和测验。整课会分批调用已配置的教学模型，按项校验，语法选择题独立审题，课堂集中讲解判断依据，各选项差异可展开查看。
                </p>
                <label className={styles.prepCheckInline}>
                  <input
                    type="checkbox"
                    checked={autoPrep}
                    onChange={(e) => setAutoPrep(e.target.checked)}
                  />
                  本次打开期间，换讲时自动备课（优先读缓存，缺少整课时会调用模型）
                </label>
                <label className={styles.prepFocus}>
                  本讲侧重点（可选）
                  <textarea
                    rows={2}
                    maxLength={240}
                    value={prepFocus}
                    disabled={!!busy}
                    placeholder="例如，改成机场问路，反复辨析名词接续和动词否定，追问时换乘客身份。"
                    onChange={(e) => setPrepFocus(e.target.value)}
                  />
                  <small>备课内容按讲次在本机服务器复用。请只写教学要求，不要填写个人信息。</small>
                </label>
                {writing && (
                  <div role="status" className={styles.writing}>
                    <Loader2 size={14} className="animate-spin" />
                    {writingStatus}
                    <button
                      type="button"
                      onClick={() => {
                        pending.current?.abort();
                        setNotice('已停止备课，保留当前讲义。');
                      }}
                    >
                      停止备课
                    </button>
                  </div>
                )}
                {course.program && (
                  <div className={styles.aiOverview}>
                    {course.program.design && <p>{course.program.design.goalZh}</p>}
                    {course.program.harness && (
                      <p>
                        课型：{course.program.harness.archetypeLabelZh} · 综合评分{' '}
                        {course.program.harness.overallScore}/100 · 概念螺旋覆盖{' '}
                        {Math.round(course.program.harness.encounterChainCoverage * 100)}% · 跨阶段词块复现{' '}
                        {Math.round((course.program.harness.crossPhaseBindingRate ?? 0) * 100)}% · i+1
                        词表合规{' '}
                        {Math.round(course.program.harness.i1LexicalComplianceRate * 100)}% ·
                        预计学时 {course.program.harness.estimatedMinutes} 分钟
                        {(course.program.harness.extensionBufferMinutes ?? 0) > 0
                          ? `（弹性拓展池 +${course.program.harness.extensionBufferMinutes} 分钟）`
                          : ''}
                        （主动交互 {Math.round(course.program.harness.activeStudentRatio * 100)}%）
                      </p>
                    )}
                    {course.program.review ? (
                      <p>
                        易混对比 {course.program.review.pairs} 组 · 语法选择题通过独立审题{' '}
                        {course.program.review.approved} 道（含备用题）。
                        {course.program.review.rewritten > 0
                          ? '其中 ' + course.program.review.rewritten + ' 项经改写后采用。'
                          : ''}
                        {course.program.review.omitted > 0
                          ? '未采用 ' + course.program.review.omitted + ' 项。'
                          : ''}
                      </p>
                    ) : (
                      <p>当前讲义来自旧版备课。重新生成整课即可使用易混例句和逐项讲评。</p>
                    )}
                    <strong>分组采纳情况 · 含备用回练题</strong>
                    {course.program.groups.map((g) => (
                      <div key={g.label}>
                        <span>{g.label}</span>
                        <progress value={g.accepted} max={g.planned} />
                        <small>
                          {g.accepted} / {g.planned}
                        </small>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setPanel(null);
                        navigate('bigscreen');
                      }}
                    >
                      进入本讲
                    </button>
                  </div>
                )}
                <div className={styles.prepBtnRow}>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={!!busy || prebakeBusy}
                    onClick={() => void runAiDeepPrep({ force: Boolean(course.aiEnhanced) })}
                  >
                    {busy === 'course-ai' ? (
                      <Loader2 className="animate-spin" size={14} />
                    ) : (
                      <Sparkles size={14} />
                    )}
                    {course.program ? '重新生成整课' : '生成 AI 课程'}
                  </button>
                  {course.aiEnhanced && (
                    <button
                      type="button"
                      disabled={!!busy || prebakeBusy}
                      onClick={() => void restoreStandardCourse()}
                    >
                      恢复本地标准讲义
                    </button>
                  )}
                  <button type="button" onClick={() => setSettingsSection('providers')}>
                    <Settings size={14} /> 配置教学大模型
                  </button>
                </div>
              </div>

              {/* Block 2: High-Quality Pre-Bake TTS for Fixed Segments */}
              <div className={styles.prepSection}>
                <div className={styles.prepSectionTitle}>
                  <strong>② 预生成示范音频</strong>
                  <span className={styles.prepChip} data-active={prebakedReadyCount > 0}>
                    已缓存 {prebakedReadyCount} / {selectedPrebakeTasks.length} 段
                  </span>
                </div>

                <label className={styles.prepCheckInline}>
                  <input
                    type="checkbox"
                    checked={prebakePrefs.enabled}
                    onChange={(e) => updatePrebakePrefs({ enabled: e.target.checked })}
                  />
                  <span>朗读时优先使用已生成的音频</span>
                </label>

                <div className={styles.prepGrid2}>
                  <label className={styles.prepField}>
                    <span>精制引擎来源</span>
                    <select
                      value={prebakePrefs.engine}
                      disabled={prebakeBusy}
                      onChange={(e) =>
                        updatePrebakePrefs({
                          engine: e.target.value === 'openmaic-tts' ? 'openmaic-tts' : 'local',
                        })
                      }
                    >
                      <option value="local">
                        本机 GPU 高清神经网络音色（S2-Pro / Fish / SBV2）
                      </option>
                      <option value="openmaic-tts">外部云端 / 克隆 TTS（跟随课堂设置）</option>
                    </select>
                  </label>

                  {prebakePrefs.engine === 'local' ? (
                    <label className={styles.prepField}>
                      <span>选择课前精制日语示范音色</span>
                      <select
                        value={prebakePrefs.jaVoice}
                        disabled={prebakeBusy}
                        onChange={(e) => updatePrebakePrefs({ jaVoice: e.target.value })}
                      >
                        {(localVoices?.jaVoices?.length
                          ? localVoices.jaVoices
                          : FALLBACK_LOCAL_CATALOG.jaVoices
                        ).map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <div className={styles.prepField}>
                      <span>外部 TTS 配置</span>
                      <button type="button" onClick={() => setSettingsSection('tts')}>
                        <Settings size={14} /> 打开外部 TTS 服务设置
                      </button>
                    </div>
                  )}
                </div>

                <div className={styles.prepStageGrid}>
                  {(
                    [
                      ['inflections', '词汇变形慢读（热身盘＋生词五形）', stageCounts.inflections],
                      ['vocab', '核心生词与助词短块搭配', stageCounts.vocab],
                      ['grammar', '语法代表例句与板书金句', stageCounts.grammar],
                      ['dialogue', '情景课文双人台词（自动男女分角）', stageCounts.dialogue],
                    ] as [PrebakeStage, string, number][]
                  ).map(([stageKey, label, count]) => (
                    <label key={stageKey} className={styles.prepStageOption}>
                      <input
                        type="checkbox"
                        disabled={prebakeBusy}
                        checked={prebakePrefs.stages[stageKey]}
                        onChange={(e) =>
                          updatePrebakePrefs({
                            stages: {
                              ...prebakePrefs.stages,
                              [stageKey]: e.target.checked,
                            },
                          })
                        }
                      />
                      <span>{label}</span>
                      <small>{count} 段</small>
                    </label>
                  ))}
                </div>
              </div>

              {/* Block 3: Live Fast Lecture TTS Selection & Auto VRAM Handoff */}
              <div className={styles.prepSection}>
                <div className={styles.prepSectionTitle}>
                  <strong>③ 实时讲解与答疑</strong>
                  <span className={styles.prepSubBadge}>
                    当前：
                    {voicePrefs.engine === 'openmaic-tts'
                      ? '外部 TTS'
                      : `${voicePrefs.jaVoice}${isJaOnlyMode ? '' : ` + ${voicePrefs.zhVoice}`}`}
                  </span>
                </div>
                <button type="button" onClick={() => setVoiceModalOpen(true)}>
                  <Sliders size={13} /> 音色语速
                </button>
                <label className={styles.prepCheckInline} style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={prebakePrefs.autoHandoffToFastLive}
                    onChange={(e) =>
                      updatePrebakePrefs({ autoHandoffToFastLive: e.target.checked })
                    }
                  />
                  <span>生成完成后释放显存，预热实时授课音色</span>
                </label>
              </div>

              {/* Live Progress & Main Action Footer */}
              {(prebakeBusy || (prebakeProgress && prebakeProgress.phase !== 'idle')) && (
                <div className={styles.prepProgressBox} data-phase={prebakeProgress?.phase}>
                  <div className={styles.prepProgressHead}>
                    <span>
                      {prebakeProgress?.phase === 'handoff'
                        ? '显存切换预热中…'
                        : prebakeBusy
                          ? '正在用精制音色预生成固定音频…'
                          : '语音预制结果'}
                    </span>
                    <strong>
                      {prebakeProgress?.completed ?? 0} /{' '}
                      {prebakeProgress?.total ?? selectedPrebakeTasks.length}
                    </strong>
                  </div>
                  <div className={styles.prepProgressTrack}>
                    <div
                      className={styles.prepProgressFill}
                      style={{
                        width: `${
                          prebakeProgress?.total
                            ? Math.round((prebakeProgress.completed / prebakeProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <small>{prebakeProgress?.currentLabel}</small>
                </div>
              )}

              <div className={styles.prepFooterActions}>
                <button
                  type="button"
                  className={styles.accentBtn}
                  disabled={!!busy || prebakeBusy || selectedPrebakeTasks.length === 0}
                  onClick={() => void runOneClickClassroomPrep()}
                >
                  {busy === 'course-ai' || prebakeBusy ? (
                    <Loader2 className="animate-spin" size={15} />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  生成课程和音频
                </button>

                {prebakeBusy ? (
                  <button type="button" className={styles.primary} onClick={stopAudioPrebake}>
                    <Square size={14} /> 停止语音预生成
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={!!busy || selectedPrebakeTasks.length === 0}
                    onClick={() => void runAudioPrebake(course, false)}
                  >
                    <Headphones size={14} /> 仅生成音频（{selectedPrebakeTasks.length} 段）
                  </button>
                )}

                {!prebakeBusy && prebakedReadyCount > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void runAudioPrebake(course, true)}
                      title="忽略本地已缓存音频，使用当前精制音色重新合成全部勾选环节"
                    >
                      <RefreshCw size={13} /> 强制重制语音
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void handleClearPrebakeCache()}
                    >
                      清空本讲语音缓存
                    </button>
                  </>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <ClassroomDialogs
          voicesOpen={voiceModalOpen}
          closeVoices={() => setVoiceModalOpen(false)}
          local={localVoices?.backendStatus === 'ok'}
          prefs={voicePrefs}
          change={updateVoicePrefs}
          section={settingsSection}
          setSection={setSettingsSection}
        />

        {panel === 'qa' && (
          <aside className={styles.qaDrawer} aria-label="举手问主讲老师">
            <div className={styles.qaHeader}>
              <strong>
                <MessageCircle size={16} /> 举手问主讲老师（
                {isJaOnlyMode ? '全日语答疑' : '中日双语'}）
              </strong>
              <button type="button" onClick={closeQuestion} aria-label="关闭答疑窗">
                <X size={15} />
              </button>
            </div>
            {qaFocus && (
              <div className={styles.qaContextChip}>
                <span
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  聚焦：{qaFocus}
                </span>
                <button type="button" className={styles.smallBtn} onClick={() => setQaFocus('')}>
                  清除
                </button>
              </div>
            )}
            <div className={styles.qaBody}>
              {qaTurns.length === 0 && (
                <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  对四词类接续（为什么加「な」或「の」）、五段/一段变形、助词搭配或课文某句有疑问？直接提问，主讲老师会结合本讲板书
                  {isJaOnlyMode ? '用纯正日语（附中文对照）' : '用中文'}解答。
                </p>
              )}
              {qaTurns.map((t, idx) => (
                <div key={idx} className={styles.qaMsg} data-role={t.role}>
                  {t.jaReply && (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 6,
                      }}
                    >
                      <div lang="ja" style={{ fontWeight: 650 }}>
                        <JapaneseText text={t.jaReply} />
                      </div>
                      <button
                        type="button"
                        className={styles.smallBtn}
                        onClick={() =>
                          playLines(`qa-ja-${idx}`, [{ lang: 'ja', text: t.jaReply! }])
                        }
                        title="朗读老师日语解答"
                      >
                        <Volume2 size={12} />
                      </button>
                    </div>
                  )}
                  {(voicePrefs.showLiveTranslation !== false || !t.jaReply) && (
                    <div style={t.jaReply ? { color: 'var(--muted)', fontSize: 12.5 } : undefined}>
                      {t.text}
                    </div>
                  )}
                  {t.jaExample && (
                    <div
                      style={{
                        background: '#f2f7f3',
                        padding: '6px 9px',
                        borderRadius: 6,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <div>
                        <div lang="ja" style={{ fontWeight: 650 }}>
                          <JapaneseText text={t.jaExample} kana={t.jaKana} />
                        </div>
                        {t.jaZh && (
                          <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t.jaZh}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={styles.smallBtn}
                        onClick={() =>
                          playLines(`qa-ex-${idx}`, [{ lang: 'ja', text: t.jaExample! }])
                        }
                      >
                        <Volume2 size={12} />
                      </button>
                    </div>
                  )}
                  {t.keyTakeaway && (
                    <div style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>
                      要点：{t.keyTakeaway}
                    </div>
                  )}
                </div>
              ))}
              {qaBusy && (
                <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  <Loader2 className="animate-spin" size={13} style={{ display: 'inline' }} />{' '}
                  主讲老师正在整理板书解答…
                </div>
              )}
            </div>
            {localVoices?.backendStatus === 'ok' && (
              <div className={styles.qaDictateBar}>
                <span>语音追加：</span>
                <button
                  type="button"
                  className={styles.qaDictateBtn}
                  data-recording={qaDictateLang === 'zhja' && !qaTranscribing}
                  disabled={
                    qaBusy ||
                    (Boolean(qaDictateLang) && qaDictateLang !== 'zhja') ||
                    (qaDictateLang === 'zhja' && qaTranscribing)
                  }
                  onClick={() => void toggleQaDictation('zhja')}
                  title="一口气中日混说（Fun-ASR-Nano CPU 引擎）追加到提问框（再点结束录音）"
                >
                  {qaDictateLang === 'zhja' && !qaTranscribing ? (
                    <>
                      <Square size={11} /> 停·混说
                    </>
                  ) : qaDictateLang === 'zhja' && qaTranscribing ? (
                    <>
                      <Loader2 size={11} className="animate-spin" /> 识别中…
                    </>
                  ) : (
                    <>
                      <Mic size={12} /> +中日混说
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className={styles.qaDictateBtn}
                  data-recording={qaDictateLang === 'zh' && !qaTranscribing}
                  disabled={
                    qaBusy ||
                    (Boolean(qaDictateLang) && qaDictateLang !== 'zh') ||
                    (qaDictateLang === 'zh' && qaTranscribing)
                  }
                  onClick={() => void toggleQaDictation('zh')}
                  title="说一段中文追加到提问框（再点结束录音）"
                >
                  {qaDictateLang === 'zh' && !qaTranscribing ? (
                    <>
                      <Square size={11} /> 停·中文
                    </>
                  ) : qaDictateLang === 'zh' && qaTranscribing ? (
                    <>
                      <Loader2 size={11} className="animate-spin" /> 识别中…
                    </>
                  ) : (
                    <>
                      <Mic size={12} /> +中文
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className={styles.qaDictateBtn}
                  data-recording={qaDictateLang === 'ja' && !qaTranscribing}
                  disabled={
                    qaBusy ||
                    (Boolean(qaDictateLang) && qaDictateLang !== 'ja') ||
                    (qaDictateLang === 'ja' && qaTranscribing)
                  }
                  onClick={() => void toggleQaDictation('ja')}
                  title="说一段日语（Parakeet-JA 引擎）追加到提问框（再点结束录音）"
                >
                  {qaDictateLang === 'ja' && !qaTranscribing ? (
                    <>
                      <Square size={11} /> 停·日语
                    </>
                  ) : qaDictateLang === 'ja' && qaTranscribing ? (
                    <>
                      <Loader2 size={11} className="animate-spin" /> 识别中…
                    </>
                  ) : (
                    <>
                      <Mic size={12} /> +日语
                    </>
                  )}
                </button>
              </div>
            )}
            {qaRecError && (
              <div
                style={{
                  padding: '4px 12px',
                  fontSize: 12,
                  color: '#983e1c',
                  background: '#fff4ec',
                }}
              >
                {qaRecError}
              </div>
            )}
            <form className={styles.qaForm} onSubmit={(e) => void submitQuestion(e)}>
              <input
                ref={qaInputRef}
                value={qaInput}
                onChange={(e) => setQaInput(e.target.value)}
                placeholder={
                  localVoices?.backendStatus === 'ok'
                    ? '点上方「+中文 / +日语」分段口述混说，或直接输入…'
                    : '输入你的接续或语法疑问…'
                }
                maxLength={400}
                disabled={qaBusy}
              />
              <button
                type="submit"
                aria-label="发送问题"
                className={styles.primary}
                disabled={!qaInput.trim() || qaBusy || Boolean(qaDictateLang)}
              >
                <Send size={14} />
              </button>
            </form>
          </aside>
        )}
      </div>
    </ReadingProvider>
  );
}
