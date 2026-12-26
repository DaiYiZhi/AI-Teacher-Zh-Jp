'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  FastForward,
  GraduationCap,
  HelpCircle,
  Languages,
  Lightbulb,
  MessageCircle,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { z } from 'zod';
import { classroomKey } from '@/lib/classroom-path';
import { useSettingsStore } from '@/lib/store/settings';
import { recordActivity } from '@/lib/teacher-activity';
import {
  dataTable,
  packSchema,
  type Lesson,
  type Track,
} from '@/lib/english-classroom/course';
import {
  check,
  diagnoseObjectiveAttempt,
  record,
  type Progress,
} from '@/lib/english-classroom/practice';
import {
  LIVE_PHASE_NAMES,
  buildLiveLessonPlan,
  buildLocalTutorReply,
  buildRemediationTasks,
  evaluateEnglishGate,
  liveGeneratedBundleSchema,
  liveTurnHistorySchema,
  liveTutorReplySchema,
  type EnglishGateDecision,
  type LiveGeneratedBundle,
  type LiveTaskNode,
  type LiveTutorReply,
  type TaskOutcome,
} from '@/lib/english-classroom/live-lesson';
import {
  createArchiveSessionId,
  getRecentArchivedTopics,
  saveArchiveRecord,
  type ArchivedEnglishRecord,
} from '@/lib/english-classroom/archive';
import { getRecording, readEnglish, stopReading } from './audio';
import {
  Clock,
  DistractorBreakdown,
  EnglishVoiceContext,
  Listen,
  Pending,
  RecordVoice,
  ResponseField,
  MatchingOptions,
  ShadowPractice,
  askLiveTutorTurn,
  authorLiveLesson,
  useOperation,
  useSaved,
} from './tools';
import { Wordbook, useWordbook } from './wordbook';
import { multipleKey } from '@/lib/english-classroom/ielts';
import { useExercisePicker } from './exercise-picker';
import styles from './room.module.css';

const DAILY_EN_STORAGE_KEY = 'english-live-daily-v1';

interface StoredEnDaily {
  lastDate: string;
  warmupDoneDate: string;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function currentTimeOfDay(): 'morning' | 'noon' | 'afternoon' | 'evening' | 'late_night' {
  const h = new Date().getHours();
  if (h >= 5 && h <= 10) return 'morning';
  if (h >= 11 && h <= 13) return 'noon';
  if (h >= 14 && h <= 17) return 'afternoon';
  if (h >= 18 && h <= 22) return 'evening';
  return 'late_night';
}

function readEnDaily(): StoredEnDaily {
  if (typeof window === 'undefined') return { lastDate: '', warmupDoneDate: '' };
  try {
    const raw = window.localStorage.getItem(classroomKey(DAILY_EN_STORAGE_KEY));
    if (!raw) return { lastDate: '', warmupDoneDate: '' };
    const parsed = JSON.parse(raw) as Partial<StoredEnDaily>;
    return {
      lastDate: typeof parsed.lastDate === 'string' ? parsed.lastDate : '',
      warmupDoneDate: typeof parsed.warmupDoneDate === 'string' ? parsed.warmupDoneDate : '',
    };
  } catch {
    return { lastDate: '', warmupDoneDate: '' };
  }
}

function writeEnDaily(next: StoredEnDaily) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(classroomKey(DAILY_EN_STORAGE_KEY), JSON.stringify(next));
  } catch {
    /* ignore storage quota */
  }
}

function LiveStudyClock({ storage, stopped }: { storage: string; stopped: boolean }) {
  const key = classroomKey('english-study-v1:seconds:' + storage);
  const [seconds, update] = useState(() => {
    try {
      return Math.max(0, Math.floor(Number(localStorage.getItem(key)) || 0));
    } catch {
      return 0;
    }
  });
  const [paused, pause] = useState(false);
  const [idle, setIdle] = useState(false);
  const elapsed = useRef(seconds);
  useEffect(() => {
    if (stopped || paused) return;
    let last = performance.now();
    let activeUntil = last + 180000;
    function persist() {
      try {
        localStorage.setItem(key, String(elapsed.current));
      } catch {
        /* ignore private browsing */
      }
    }
    function tick() {
      const now = performance.now();
      const active = !document.hidden && now < activeUntil;
      if (active) elapsed.current += Math.min(2, (now - last) / 1000);
      last = now;
      const value = Math.floor(elapsed.current);
      update(value);
      setIdle(!active);
      if (active && value % 5 === 0) persist();
    }
    function activity() {
      if (performance.now() >= activeUntil) setIdle(false);
      activeUntil = performance.now() + 180000;
    }
    function visibility() {
      last = performance.now();
      if (document.hidden) persist();
      else activity();
    }
    const timer = setInterval(tick, 1000);
    const types = ['click', 'keydown', 'wheel', 'touchstart'] as const;
    for (const type of types) document.addEventListener(type, activity, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', persist);
    return () => {
      clearInterval(timer);
      for (const type of types) document.removeEventListener(type, activity);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', persist);
      persist();
    };
  }, [key, stopped, paused]);
  return (
    <div className={styles.elapsed}>
      <Timer size={15} /> {stopped ? '本次用时' : paused || idle ? '已暂停' : '已学习'}{' '}
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      {!stopped && (
        <button
          type="button"
          title="切到后台或连续三分钟无操作会自动暂停计时"
          aria-label={paused || idle ? '继续计时' : '暂停计时'}
          onClick={() => {
            pause(!(paused || idle));
            setIdle(false);
          }}
        >
          {paused || idle ? <Play size={13} /> : <Pause size={13} />}
        </button>
      )}
    </div>
  );
}

const outcomeEnum = z.enum([
  'first_try_pass',
  'repaired_pass',
  'missed',
  'open_pass',
  'open_review',
]);

const liveSessionStateSchema = z.object({
  sessionId: z.string().max(120).optional(),
  variant: z.number().int().min(0).max(9999),
  customPack: packSchema.optional(),
  aiBundle: liveGeneratedBundleSchema.optional(),
  autoBooted: z.boolean().default(false),
  taskIndex: z.number().int().min(0).max(120),
  attemptCount: z.number().int().min(0).max(10),
  awaitingNext: z.boolean(),
  draft: z.string().max(9000),
  taskAnswers: z.record(z.string(), z.string().max(9000)).default({}),
  outcomes: z.record(z.string(), outcomeEnum),
  utterance: liveTutorReplySchema.optional(),
  roleplayLog: z
    .array(z.object({ partner: z.string().max(600), student: z.string().max(2000) }))
    .max(8)
    .default([]),
  history: z.array(liveTurnHistorySchema).max(8).default([]),
  remediationRound: z.number().int().min(0).max(2).default(0),
  remediationDimension: z.enum(['structure', 'comprehension', 'output']).optional(),
  finished: z.boolean(),
});

type LiveSessionState = z.infer<typeof liveSessionStateSchema>;

const initialLiveState: LiveSessionState = {
  variant: 0,
  autoBooted: false,
  taskIndex: 0,
  attemptCount: 0,
  awaitingNext: false,
  draft: '',
  taskAnswers: {},
  outcomes: {},
  roleplayLog: [],
  history: [],
  remediationRound: 0,
  finished: false,
};

export interface LiveTutorProps {
  unit: Lesson;
  track: Track;
  progress: Progress;
  update: Dispatch<SetStateAction<Progress>>;
  ai: boolean;
  next?: () => void;
  practice: () => void;
  openArchive?: () => void;
  replayRecord?: ArchivedEnglishRecord | null;
  onConsumeReplay?: () => void;
}

export function LiveTutor({
  unit,
  track,
  progress,
  update,
  ai,
  next,
  practice,
  openArchive,
  replayRecord,
  onConsumeReplay,
}: LiveTutorProps) {
  const scopeKey = unit.exam ? track : 'foundation';
  const [s, save, storageErr] = useSaved<LiveSessionState>(
    `live-tutor-v3:${scopeKey}:${unit.id}`,
    liveSessionStateSchema,
    initialLiveState,
  );
  const [teachingMode, setTeachingMode] = useSaved<'bilingual' | 'en_only'>(
    'teaching-mode',
    z.enum(['bilingual', 'en_only']),
    'bilingual',
  );
  const [autoSpeak, setAutoSpeak] = useSaved('auto-speak', z.boolean(), true);
  const book = useWordbook(scopeKey);
  const voice = useContext(EnglishVoiceContext);
  const op = useOperation();
  const picker = useExercisePicker('tutor');
  const skill = unit.skill === 'listening' || unit.skill === 'reading' ? unit.skill : undefined;
  const autoAuthorStarted = useRef(false);
  const greetedSession = useRef<string | null>(null);
  const speechCtrl = useRef<AbortController | null>(null);
  const deskRef = useRef<HTMLElement>(null);
  const [sideQuestion, setSideQuestion] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);

  const slow = ['Pre-A1', 'A1'].includes(unit.level);

  const basePlan = useMemo(
    () => buildLiveLessonPlan(unit, track, s.variant, s.customPack, undefined, s.aiBundle),
    [unit, track, s.variant, s.customPack, s.aiBundle],
  );

  const allTasks: LiveTaskNode[] = useMemo(() => {
    if (!s.remediationRound || !s.remediationDimension) return basePlan.tasks;
    return [
      ...basePlan.tasks,
      ...buildRemediationTasks(unit, basePlan, s.remediationDimension, s.remediationRound),
    ];
  }, [basePlan, s.remediationDimension, s.remediationRound, unit]);

  const clampedIndex = Math.min(s.taskIndex, allTasks.length - 1);
  const currentTask = allTasks[clampedIndex]!;
  const nextTask = allTasks[clampedIndex + 1];
  const card = currentTask.card;
  const item = card.item;
  const isClosedBook = currentTask.phase === 'exit' && !currentTask.remediationDimension;

  const activeUtterance: LiveTutorReply = useMemo(
    () =>
      s.utterance ?? {
        en: currentTask.teacherIntroEn,
        zh: currentTask.teacherIntroZh,
        correction: '',
        nativeUpgrade: '',
        speakOrder: teachingMode === 'en_only' ? 'en_first' : 'zh_first',
      },
    [s.utterance, currentTask, teachingMode],
  );

  const speakEnglishLine = useCallback(
    (text: string) => {
      if (!autoSpeak || !text.trim() || !/[A-Za-z]/.test(text)) return;
      speechCtrl.current?.abort();
      const ctl = new AbortController();
      speechCtrl.current = ctl;
      void readEnglish(
        text,
        slow,
        (sig) => getRecording(text, slow, sig, voice, 'conversation'),
        ctl.signal,
        voice,
      ).catch(() => undefined);
    },
    [autoSpeak, slow, voice],
  );

  useEffect(() => () => speechCtrl.current?.abort(), []);

  const persistLiveSessionToArchive = useCallback(
    (snapshot: LiveSessionState, planOverride = basePlan) => {
      if (!snapshot.aiBundle && !Object.keys(snapshot.taskAnswers).length && !snapshot.finished) {
        return;
      }
      const sid = snapshot.sessionId ?? `live-${scopeKey}-${unit.id}-v${snapshot.variant}`;
      const packsToSave: Lesson['packs'] = [];
      if (snapshot.aiBundle?.primaryPack) {
        packsToSave.push(snapshot.aiBundle.primaryPack);
      } else if (planOverride.readPack) {
        packsToSave.push(planOverride.readPack);
      } else if (planOverride.listenPack) {
        packsToSave.push(planOverride.listenPack);
      }
      if (snapshot.aiBundle?.secondaryPack) {
        packsToSave.push(snapshot.aiBundle.secondaryPack);
      }

      const coveredPrompts = new Set(
        packsToSave.flatMap((p) => p.items.map((it) => it.prompt)),
      );
      const extraItems = planOverride.tasks
        .map((t) => t.card.item)
        .filter(
          (it): it is NonNullable<typeof it> =>
            Boolean(it) && !coveredPrompts.has(it!.prompt),
        );
      if (extraItems.length) {
        packsToSave.push({
          task: '随堂词块、句法与情景输出练习',
          source: '',
          items: extraItems.slice(0, 20),
        });
      }
      if (!packsToSave.length) return;

      // Map taskAnswers (by taskId or prompt) onto pack `${pIdx}-${qIdx}` keys
      const promptAnswerMap = new Map<string, string>();
      for (const t of planOverride.tasks) {
        const ans = snapshot.taskAnswers[t.id];
        if (ans && t.card.item) {
          promptAnswerMap.set(t.card.item.prompt, ans);
        }
      }
      const mappedAnswers: Record<string, string> = {};
      packsToSave.forEach((p, pIdx) => {
        p.items.forEach((it, qIdx) => {
          const a = promptAnswerMap.get(it.prompt);
          if (a) mappedAnswers[`${pIdx}-${qIdx}`] = a;
        });
      });

      const outcomeValues = Object.values(snapshot.outcomes);
      const passedCount = outcomeValues.filter(
        (o) => o === 'first_try_pass' || o === 'repaired_pass' || o === 'open_pass',
      ).length;
      const gate = snapshot.finished
        ? evaluateEnglishGate(planOverride, snapshot.outcomes, snapshot.remediationRound)
        : undefined;

      void saveArchiveRecord({
        id: sid,
        kind: 'live_lesson',
        track,
        level: unit.level,
        skill: unit.skill,
        unitId: unit.id,
        unitTitle: `单元 ${unit.moduleNumber} · ${unit.module} · ${unit.title}`,
        topicTitle: snapshot.aiBundle?.topicTitle ?? `${unit.module} · ${unit.title}`,
        genreLabel: snapshot.aiBundle?.genreLabel ?? '本地备用课',
        aiGenerated: Boolean(snapshot.aiBundle),
        status: snapshot.finished ? 'completed' : 'in_progress',
        scoreSummary: outcomeValues.length
          ? {
              correct: passedCount,
              total: planOverride.tasks.filter((t) => Boolean(t.card.item)).length,
              gate: gate?.decision,
            }
          : undefined,
        packs: packsToSave,
        answers: mappedAnswers,
        liveBundle: snapshot.aiBundle,
        roleplayLog: snapshot.roleplayLog,
        tutorHistory: snapshot.history,
      });
    },
    [basePlan, scopeKey, track, unit],
  );

  // Load an archived record if requested from ArchiveVault
  useEffect(() => {
    if (!replayRecord || replayRecord.unitId !== unit.id) return;
    onConsumeReplay?.();
    const nextState: LiveSessionState = {
      ...initialLiveState,
      sessionId: replayRecord.id,
      variant: (s.variant + 1) % 9999,
      aiBundle: replayRecord.liveBundle,
      customPack: !replayRecord.liveBundle ? replayRecord.packs[0] : undefined,
      autoBooted: true,
    };
    save(nextState);
  }, [onConsumeReplay, replayRecord, s.variant, save, unit.id]);

  // Keep the current lesson and its answers until a replacement has passed validation.
  const runFreshAiLesson = useCallback(
    (nextVariant: number) => {
      const newSessionId = createArchiveSessionId(`live-${unit.id}`);
      setStatusNotice('');
      if (!ai) {
        save({
          ...initialLiveState,
          sessionId: newSessionId,
          variant: nextVariant,
          autoBooted: true,
        });
        return;
      }
      void op.run(
        `AI 正在为你现做全新「${unit.title}」专属课程（生成后自动存入本地记录）…`,
        async (signal) => {
          autoAuthorStarted.current = true;
          try {
            const avoidTopics = await getRecentArchivedTopics(28);
            if (signal.aborted) return;
            const weakPrompts = Object.values(progress)
              .flatMap((p) => p.missed ?? [])
              .slice(-5);
            const bundle: LiveGeneratedBundle = await authorLiveLesson(
              {
                track,
                id: unit.id,
                variant: nextVariant + 1,
                exercise: skill ? picker.next(skill) : undefined,
                avoidTopics,
                weakPrompts,
                seed: Math.max(1, nextVariant * 19 + (Date.now() % 10000)),
              },
              signal,
            );
            if (signal.aborted) return;
            const freshPlan = buildLiveLessonPlan(
              unit,
              track,
              nextVariant,
              undefined,
              undefined,
              bundle,
            );
            const freshState: LiveSessionState = {
              ...initialLiveState,
              sessionId: newSessionId,
              variant: nextVariant,
              aiBundle: bundle,
              autoBooted: true,
            };
            save(freshState);
            if (skill) picker.advance([skill]);
            persistLiveSessionToArchive(freshState, freshPlan);
          } catch (err) {
            if (!signal.aborted) {
              const detail =
                err instanceof z.ZodError
                  ? '模型返回的课程格式不完整。'
                  : err instanceof Error && err.name === 'TimeoutError'
                    ? '等待模型回复超时。'
                    : err instanceof Error
                      ? err.message
                      : '请检查模型连接。';
              setStatusNotice(
                `本次 AI 现做未能完成。${detail} 已保留当前课程和草稿，可点「AI 现做全新一课」重试。`,
              );
              save((prev) => ({
                ...prev,
                sessionId: prev.sessionId ?? newSessionId,
                autoBooted: true,
              }));
            }
          }
        },
      );
    },
    [ai, op, persistLiveSessionToArchive, progress, save, track, unit, picker, skill],
  );

  // Listening and reading wait for the learner to choose an exercise before generating.
  useEffect(() => {
    if (
      !ai ||
      skill ||
      autoAuthorStarted.current ||
      s.aiBundle ||
      s.autoBooted ||
      s.draft ||
      s.taskIndex > 0 ||
      Object.keys(s.outcomes).length > 0 ||
      op.pending
    ) {
      return;
    }
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(() => runFreshAiLesson((s.variant + 1) % 9999), 0);
    };
    const { persist } = useSettingsStore;
    const unsubscribe = persist.hasHydrated() ? undefined : persist.onFinishHydration(schedule);
    if (!unsubscribe) schedule();
    return () => {
      unsubscribe?.();
      window.clearTimeout(timer);
    };
  }, [
    ai,
    op.pending,
    runFreshAiLesson,
    skill,
    s.aiBundle,
    s.autoBooted,
    s.draft,
    s.outcomes,
    s.taskIndex,
    s.variant,
  ]);

  // Keep archive snapshot synced whenever answers, outcomes, roleplay turns, or completion change
  useEffect(() => {
    if (!s.aiBundle && !Object.keys(s.taskAnswers).length) return;
    persistLiveSessionToArchive(s);
  }, [
    persistLiveSessionToArchive,
    s,
    s.aiBundle,
    s.finished,
    s.history,
    s.outcomes,
    s.roleplayLog,
    s.taskAnswers,
  ]);

  // Auto-greet on first class of the day when AI is enabled and at task 0 untouched
  useEffect(() => {
    if (
      s.finished ||
      s.taskIndex !== 0 ||
      s.utterance ||
      s.history.length > 0 ||
      !ai ||
      !s.aiBundle ||
      currentTask.phase !== 'warmup' ||
      op.pending
    )
      return;

    const daily = readEnDaily();
    const today = localToday();
    const isFirstClassToday = daily.warmupDoneDate !== today;
    const greetingKey = `${today}:${s.sessionId ?? s.variant}`;
    if (!isFirstClassToday || greetedSession.current === greetingKey) return;

    const timer = window.setTimeout(() => {
      void op.run('外教正在连麦准备破冰…', async (signal) => {
        greetedSession.current = greetingKey;
        try {
          const reply = await askLiveTutorTurn(
            {
              track,
              id: unit.id,
              variant: (s.variant % 9999) + 1,
              phase: 'warmup',
              taskTitle: currentTask.title,
              taskGoal: currentTask.goal,
              card,
              student: '[START_LESSON]',
              attemptCount: 0,
              eventType: 'start_lesson',
              teachingMode,
              sessionContext: {
                today,
                timeOfDay: currentTimeOfDay(),
                isFirstClassToday: true,
                dailyWarmupDone: false,
              },
              history: [],
            },
            signal,
          );
          if (signal.aborted) return;
          save((prev) => ({ ...prev, utterance: reply }));
          if (reply.en) speakEnglishLine(reply.en);
        } catch {
          /* stay silently on crisp local intro if model not configured yet */
        }
      });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [
    ai,
    card,
    currentTask.goal,
    currentTask.phase,
    currentTask.title,
    op,
    s.aiBundle,
    s.sessionId,
    s.finished,
    s.history.length,
    s.taskIndex,
    s.utterance,
    s.variant,
    save,
    speakEnglishLine,
    teachingMode,
    track,
    unit.id,
  ]);

  const gateDecision: EnglishGateDecision | null = useMemo(() => {
    if (!s.finished) return null;
    return evaluateEnglishGate(basePlan, s.outcomes, s.remediationRound);
  }, [basePlan, s.finished, s.outcomes, s.remediationRound]);

  function moveToNextTask(
    updatedOutcomes = s.outcomes,
    updatedRoleplay = s.roleplayLog,
    updatedHistory = s.history,
  ) {
    stopReading();
    setShowTranscript(false);
    setStatusNotice('');
    setSideQuestion('');

    if (currentTask.phase === 'warmup') {
      const today = localToday();
      writeEnDaily({ lastDate: today, warmupDoneDate: today });
    }

    const nextIdx = clampedIndex + 1;
    if (nextIdx >= allTasks.length) {
      const gate = evaluateEnglishGate(basePlan, updatedOutcomes, s.remediationRound);
      const missedList = basePlan.tasks
        .filter((t) => updatedOutcomes[t.id] === 'missed' || updatedOutcomes[t.id] === 'open_review')
        .map((t) => t.card.item?.prompt ?? t.title)
        .slice(-5);

      if (gate.unlockExercises) {
        update((old) =>
          record(
            old,
            unit.id,
            gate.decision !== 'PASS' || missedList.length > 0,
            true,
            missedList,
          ),
        );
      }
      save((prev) => ({
        ...prev,
        outcomes: updatedOutcomes,
        roleplayLog: updatedRoleplay,
        history: updatedHistory,
        awaitingNext: false,
        draft: '',
        attemptCount: 0,
        finished: true,
      }));
      requestAnimationFrame(() => deskRef.current?.scrollIntoView({ block: 'start' }));
      return;
    }

    const target = allTasks[nextIdx]!;
    const introReply: LiveTutorReply = {
      en: target.teacherIntroEn,
      zh: target.teacherIntroZh,
      correction: '',
      nativeUpgrade: '',
      speakOrder: teachingMode === 'en_only' ? 'en_first' : 'zh_first',
    };

    save((prev) => ({
      ...prev,
      taskIndex: nextIdx,
      attemptCount: 0,
      awaitingNext: false,
      draft: '',
      outcomes: updatedOutcomes,
      roleplayLog: updatedRoleplay,
      history: updatedHistory,
      utterance: introReply,
    }));
    if (introReply.en) speakEnglishLine(introReply.en);
    requestAnimationFrame(() => deskRef.current?.scrollIntoView({ block: 'start' }));
  }

  function startTargetedRemediation() {
    if (!gateDecision || gateDecision.decision !== 'HOLD') return;
    const nextRound = s.remediationRound + 1;
    const remTasks = buildRemediationTasks(
      unit,
      basePlan,
      gateDecision.weakestDimension,
      nextRound,
    );
    const firstRem = remTasks[0]!;
    save((prev) => ({
      ...prev,
      remediationRound: nextRound,
      remediationDimension: gateDecision.weakestDimension,
      taskIndex: basePlan.tasks.length,
      attemptCount: 0,
      awaitingNext: false,
      draft: '',
      finished: false,
      utterance: {
        en: firstRem.teacherIntroEn,
        zh: firstRem.teacherIntroZh,
        correction: '',
        nativeUpgrade: '',
        speakOrder: 'zh_first',
      },
    }));
    if (firstRem.teacherIntroEn) speakEnglishLine(firstRem.teacherIntroEn);
  }

  function submitTurn(kind: 'answer' | 'hint' | 'explain' | 'ask', customText?: string) {
    if (op.pending) return;
    setStatusNotice('');

    const rawInput =
      kind === 'ask'
        ? sideQuestion.trim()
        : kind === 'hint'
          ? '[HINT_REQUEST]'
          : kind === 'explain'
            ? '[EXPLAIN_WORDS]'
            : (customText ?? s.draft).trim();

    if (!rawInput) return;

    // 1. Helper requests (hint / explain / side question)
    if (kind === 'hint' || kind === 'explain' || kind === 'ask') {
      const eventType =
        kind === 'hint'
          ? 'hint_request'
          : kind === 'explain'
            ? 'explain_unknown_words'
            : 'student_speech';
      const localFallback = () => {
        const local = buildLocalTutorReply(
          unit,
          currentTask,
          rawInput,
          s.attemptCount,
          kind === 'hint' ? 'hint_request' : 'explain_words',
        );
        save((prev) => ({ ...prev, utterance: local.reply }));
        if (kind === 'ask') setSideQuestion('');
      };
      if (!ai) {
        localFallback();
        return;
      }
      void op.run(
        kind === 'hint'
          ? '外教正在准备半句提示…'
          : kind === 'explain'
            ? '外教正在拆解词块与句法…'
            : '外教正在回答你的提问…',
        async (signal) => {
          try {
            const reply = await askLiveTutorTurn(
              {
                track,
                id: unit.id,
                variant: (s.variant % 9999) + 1,
                phase: currentTask.phase,
                taskTitle: currentTask.title,
                taskGoal: currentTask.goal,
                card,
                student:
                  kind === 'ask'
                    ? `【学生课堂提问】${rawInput}`
                    : rawInput,
                attemptCount: s.attemptCount,
                eventType,
                teachingMode,
                history: s.history.slice(-4),
              },
              signal,
            );
            if (signal.aborted) return;
            save((prev) => ({
              ...prev,
              utterance: reply,
              history: [
                ...prev.history,
                { phase: currentTask.phase, student: rawInput, teacher: reply },
              ].slice(-8),
            }));
            if (kind === 'ask') setSideQuestion('');
            if (reply.en) speakEnglishLine(reply.en);
          } catch {
            if (!signal.aborted) {
              setStatusNotice('未连接对话模型，已切换本地私教拆解。');
              localFallback();
            }
          }
        },
      );
      return;
    }

    // 2. Objective Task Submission (`choice` or `gap` / `tiles`) -> Socratic 2-Step Retry!
    if (item && item.kind !== 'open') {
      const isCorrect = check(item, rawInput) === true;

      recordActivity({
        language: 'en',
        kind: 'answer',
        title: [unit.level, unit.module, unit.title, currentTask.title].join(' · '),
        items: [
          {
            prompt: item.prompt,
            student: rawInput,
            correct: isCorrect,
            expected: item.answer,
            teacher: item.why,
          },
        ],
      });

      if (isCorrect) {
        const outcome: TaskOutcome =
          s.attemptCount === 0 ? 'first_try_pass' : 'repaired_pass';
        if (currentTask.wordLine && s.attemptCount === 0 && isClosedBook) {
          book.change(currentTask.wordLine, 'clear');
        }
        const reply: LiveTutorReply = {
          en:
            item.kind === 'gap' && item.answer.split(/\s+/).length >= 3
              ? item.answer
              : card.en ?? '',
          zh:
            s.attemptCount === 0
              ? `回答准确。${item.why}`
              : `第二次自主排雷成功！${item.why}`,
          correction: '',
          nativeUpgrade: '',
          masterySignal: 'passed',
          speakOrder: 'zh_first',
        };
        if (card.kind === 'listening' && card.questionIndex === card.questionTotal) {
          setShowTranscript(true);
        }
        save((prev) => ({
          ...prev,
          utterance: reply,
          awaitingNext: true,
          taskAnswers: { ...prev.taskAnswers, [currentTask.id]: rawInput },
          outcomes: { ...prev.outcomes, [currentTask.id]: outcome },
        }));
        return;
      }

      // Wrong objective answer!
      if (currentTask.wordLine) book.change(currentTask.wordLine, 'miss');

      // First wrong attempt (outside closed-book exit) -> Socratic hint WITHOUT spoiling the answer!
      if (s.attemptCount === 0 && !isClosedBook) {
        const diag = diagnoseObjectiveAttempt(item, rawInput);
        const applyLocalSocratic = () => {
          save((prev) => ({
            ...prev,
            attemptCount: 1,
            utterance: {
              en: '',
              zh: diag.socraticHint,
              correction: '',
              nativeUpgrade: '',
              hint: diag.socraticHint,
              masterySignal: 'not_yet',
              speakOrder: 'zh_first',
            },
          }));
        };
        if (!ai) {
          applyLocalSocratic();
          return;
        }
        void op.run('外教正在分析你的易错干扰点…', async (signal) => {
          try {
            const reply = await askLiveTutorTurn(
              {
                track,
                id: unit.id,
                variant: (s.variant % 9999) + 1,
                phase: currentTask.phase,
                taskTitle: currentTask.title,
                taskGoal: currentTask.goal,
                card,
                student: rawInput,
                attemptCount: 1,
                eventType: 'socratic_miss',
                teachingMode,
                history: s.history.slice(-3),
              },
              signal,
            );
            if (signal.aborted) return;
            // Safety check: if LLM accidentally spoiled exact answer string, use our clean Socratic diagnosis
            const lowerAns = item.answer.trim().toLowerCase();
            const spoiled =
              lowerAns.length >= 3 &&
              (reply.zh.toLowerCase().includes(lowerAns) ||
                reply.en.toLowerCase().includes(lowerAns));
            const safeReply = spoiled
              ? { ...reply, en: '', zh: diag.socraticHint }
              : reply;
            save((prev) => ({
              ...prev,
              attemptCount: 1,
              utterance: safeReply,
            }));
            if (safeReply.en) speakEnglishLine(safeReply.en);
          } catch {
            if (!signal.aborted) applyLocalSocratic();
          }
        });
        return;
      }

      // Second miss (or closed-book exit) -> Reveal & explain thoroughly, mark missed
      if (card.kind === 'listening' && card.questionIndex === card.questionTotal) {
        setShowTranscript(true);
      }
      save((prev) => ({
        ...prev,
        attemptCount: prev.attemptCount + 1,
        awaitingNext: true,
        taskAnswers: { ...prev.taskAnswers, [currentTask.id]: rawInput },
        outcomes: { ...prev.outcomes, [currentTask.id]: 'missed' },
        utterance: {
          en: item.answer,
          zh: `标准答案是「${item.answer}」。解析：${item.why}`,
          correction: `你的作答「${rawInput}」→ 正确写法「${item.answer}」`,
          nativeUpgrade: '',
          masterySignal: 'not_yet',
          speakOrder: 'zh_first',
        },
      }));
      return;
    }

    // 3. Open / Conversational Turn (Warm-up small talk, Vocab sentence, Grammar rewrite, Live Role-play, Exit Output)
    const runLocalOpen = () => {
      const local = buildLocalTutorReply(
        unit,
        currentTask,
        rawInput,
        s.attemptCount,
        'student_answer',
      );
      const nextLog =
        currentTask.phase === 'roleplay' && local.shouldAdvance
          ? [
              ...s.roleplayLog,
              { partner: card.partnerLine ?? currentTask.teacherIntroEn, student: rawInput },
            ].slice(-8)
          : s.roleplayLog;
      save((prev) => ({
        ...prev,
        attemptCount: local.shouldAdvance ? prev.attemptCount : prev.attemptCount + 1,
        awaitingNext: local.shouldAdvance,
        utterance: local.reply,
        roleplayLog: nextLog,
        taskAnswers: { ...prev.taskAnswers, [currentTask.id]: rawInput },
        outcomes: local.outcome
          ? { ...prev.outcomes, [currentTask.id]: local.outcome }
          : prev.outcomes,
      }));
      if (local.reply.en) speakEnglishLine(local.reply.en);
    };

    if (!ai) {
      runLocalOpen();
      return;
    }

    const nextPartner =
      currentTask.phase === 'roleplay' && nextTask?.phase === 'roleplay'
        ? nextTask.card.partnerLine
        : undefined;

    void op.run(
      currentTask.phase === 'roleplay'
        ? '外教搭档正在接你的话…'
        : currentTask.phase === 'warmup'
          ? '外教正在回应破冰日常…'
          : '外教正在细看并升级你的表达…',
      async (signal) => {
        try {
          const reply = await askLiveTutorTurn(
            {
              track,
              id: unit.id,
              variant: (s.variant % 9999) + 1,
              phase: currentTask.phase,
              taskTitle: currentTask.title,
              taskGoal: currentTask.goal,
              card,
              student: rawInput,
              attemptCount: s.attemptCount,
              eventType:
                currentTask.phase === 'warmup' ? 'start_lesson' : 'student_speech',
              teachingMode,
              nextPartnerLine: nextPartner,
              sessionContext: {
                today: localToday(),
                timeOfDay: currentTimeOfDay(),
                isFirstClassToday: currentTask.phase === 'warmup',
                dailyWarmupDone: currentTask.phase !== 'warmup',
              },
              history: s.history.slice(-4),
            },
            signal,
          );
          if (signal.aborted) return;

          recordActivity({
            language: 'en',
            kind: currentTask.phase === 'warmup' ? 'chat' : 'answer',
            title: [unit.level, unit.module, unit.title, currentTask.title].join(' · '),
            items: [
              {
                prompt: item?.prompt ?? card.title,
                student: rawInput,
                correct: null,
                expected: item?.answer,
                teacher: [reply.zh, reply.correction, reply.nativeUpgrade]
                  .filter(Boolean)
                  .join('\n'),
              },
            ],
          });

          const passed =
            currentTask.phase === 'warmup'
              ? Boolean(reply.warmupComplete || s.attemptCount >= 1)
              : reply.studentIntent !== 'question' &&
                (reply.masterySignal === 'passed' ||
                  (reply.masterySignal === 'progressing' && s.attemptCount >= 1) ||
                  s.attemptCount >= 1);

          const outcome: TaskOutcome | undefined = passed
            ? reply.masterySignal === 'passed'
              ? 'open_pass'
              : 'open_review'
            : undefined;

          const nextLog =
            currentTask.phase === 'roleplay' && passed
              ? [
                  ...s.roleplayLog,
                  {
                    partner: card.partnerLine ?? currentTask.teacherIntroEn,
                    student: rawInput,
                  },
                ].slice(-8)
              : s.roleplayLog;

          save((prev) => ({
            ...prev,
            attemptCount: passed ? prev.attemptCount : prev.attemptCount + 1,
            awaitingNext: passed,
            utterance: reply,
            roleplayLog: nextLog,
            taskAnswers: { ...prev.taskAnswers, [currentTask.id]: rawInput },
            history: [
              ...prev.history,
              { phase: currentTask.phase, student: rawInput, teacher: reply },
            ].slice(-8),
            outcomes: outcome
              ? { ...prev.outcomes, [currentTask.id]: outcome }
              : prev.outcomes,
          }));
          if (reply.en) speakEnglishLine(reply.en);
        } catch {
          if (!signal.aborted) {
            setStatusNotice('未连接对话模型，本轮已自动切换本地私教反馈。');
            runLocalOpen();
          }
        }
      },
    );
  }

  function jumpToPhase(phaseIdx: number) {
    if (op.pending) return;
    const firstIdx = basePlan.tasks.findIndex((t) => t.phaseIndex === phaseIdx);
    if (firstIdx < 0) return;
    stopReading();
    setShowTranscript(false);
    setStatusNotice('');
    const target = basePlan.tasks[firstIdx]!;
    save((prev) => ({
      ...prev,
      taskIndex: firstIdx,
      attemptCount: 0,
      awaitingNext: false,
      draft: '',
      finished: false,
      utterance: {
        en: target.teacherIntroEn,
        zh: target.teacherIntroZh,
        correction: '',
        nativeUpgrade: '',
        speakOrder: teachingMode === 'en_only' ? 'en_first' : 'zh_first',
      },
    }));
  }

  function regenerateWithAI() {
    if (
      !s.finished &&
      (s.taskIndex > 0 || s.draft.trim()) &&
      !window.confirm('让 AI 现做全新一节课将开启新课堂记录（当前记录已自动保存在「本地记录」中），继续吗？')
    )
      return;
    const nextVariant = (s.variant + 1) % 9999;
    runFreshAiLesson(nextVariant);
  }

  // Dynamic Skill-Specific Clickable Pacing Bar
  const pacingBar = (
    <section className={styles.session} aria-label="本课专项阶段进度">
      <div className={styles.bar}>
        <strong>
          {s.aiBundle
            ? `AI 现做专属课 · ${s.aiBundle.topicTitle}`
            : unit.skill === 'reading'
              ? '阅读理解一对一精读'
              : unit.skill === 'listening'
                ? '多体裁长听力实战'
                : unit.skill === 'speaking'
                  ? '一对一口语连麦私教'
                  : '写作专项与句法打磨'}{' '}
          <small>
            {s.aiBundle ? `${s.aiBundle.genreLabel} · 已自动存入本地记录 · ` : ''}
            已完成 {s.finished ? allTasks.length : clampedIndex} / {allTasks.length} 步
          </small>
        </strong>
        <LiveStudyClock
          storage={`live:${scopeKey}:${unit.id}:${s.variant}`}
          stopped={s.finished}
        />
      </div>
      {ai && skill && (
        <>
          {picker.controls(skill, !!op.pending)}
          <small>选好后点「AI 现做全新一课」。轮换选项显示下一课的内容。</small>
        </>
      )}
      <ol>
        {basePlan.activePhases.map((spec, idx) => {
          const phaseTasks = basePlan.tasks.filter((t) => t.phaseIndex === idx);
          const doneInPhase = s.finished
            ? phaseTasks.length
            : basePlan.tasks
                .slice(0, Math.min(clampedIndex, basePlan.tasks.length))
                .filter((t) => t.phaseIndex === idx).length;
          const isCurrent = !s.finished && currentTask.phaseIndex === idx;
          return (
            <li
              key={`${spec.key}-${idx}`}
              aria-current={isCurrent ? 'step' : undefined}
              data-complete={doneInPhase === phaseTasks.length && phaseTasks.length > 0}
              onClick={() => jumpToPhase(idx)}
              style={{ cursor: 'pointer' }}
              title={`点击直接跳转到：${spec.label}`}
            >
              <div>
                {doneInPhase === phaseTasks.length ? <Check size={14} /> : idx + 1}{' '}
                {spec.label}
              </div>
              <small>
                {spec.minutes} 分 · {doneInPhase}/{phaseTasks.length}
              </small>
              <progress
                value={doneInPhase}
                max={Math.max(1, phaseTasks.length)}
                aria-label={spec.label + '进度'}
              />
            </li>
          );
        })}
      </ol>
      <div className={styles.bar}>
        <div className={styles.inline}>
          {!isClosedBook && (
            <Wordbook
              lines={basePlan.lines}
              book={book}
              slow={slow}
              review={s.finished}
            />
          )}
          <button
            type="button"
            aria-pressed={teachingMode === 'en_only'}
            onClick={() =>
              setTeachingMode((m) => (m === 'bilingual' ? 'en_only' : 'bilingual'))
            }
            title="切换中英双语讲解与全英沉浸（配实时同步中文翻译字幕）"
          >
            <Languages size={15} />
            {teachingMode === 'en_only' ? '全英沉浸 · 双语字幕' : '中英双语带练'}
          </button>
          <button
            type="button"
            aria-pressed={autoSpeak}
            onClick={() => {
              if (autoSpeak) stopReading();
              setAutoSpeak((v) => !v);
            }}
          >
            {autoSpeak ? <Volume2 size={15} /> : <VolumeX size={15} />}
            {autoSpeak ? '外教自动发声' : '静音文字模式'}
          </button>
        </div>
        <div className={styles.inline}>
          {openArchive && (
            <button
              type="button"
              onClick={openArchive}
              title="查看所有已保存的 AI 现做课程、语篇与作答记录"
            >
              <Bookmark size={14} /> 查看本地记录
            </button>
          )}
          <button
            type="button"
            className={styles.primary}
            disabled={!!op.pending}
            onClick={regenerateWithAI}
            title="每次点击都会让 AI 当场现做一节全新题材课程，并把旧课完整保留在本地记录里"
          >
            <Sparkles size={14} />{' '}
            {ai ? 'AI 现做全新一课' : '换一套离线备用课'}
          </button>
        </div>
      </div>
    </section>
  );

  // Initial AI live-authoring loading screen: ONLY shown while `op.pending` is actively running!
  if (ai && !s.aiBundle && !s.autoBooted && s.taskIndex === 0 && op.pending) {
    return (
      <section className={styles.card}>
        <div className={styles.bar}>
          <h3>
            <Sparkles size={18} /> AI 正在为你现做本节专属课程…
          </h3>
        </div>
        <p>
          正在围绕「{unit.level} · {unit.module} · {unit.title}」实时创作不重样的语篇、题目与一对一互动脚本，生成后会自动保存到你的「本地记录」中随时回看。
        </p>
        <Pending operation={op} />
        <div className={styles.inline}>
          <button
            type="button"
            onClick={() => {
              op.cancel();
              save((prev) => ({ ...prev, autoBooted: true }));
            }}
          >
            先使用离线备用课
          </button>
        </div>
      </section>
    );
  }

  // Finished & 3-Dimension Exercise Gate View
  if (s.finished && gateDecision) {
    const badgeColor =
      gateDecision.decision === 'PASS'
        ? styles.gatePass
        : gateDecision.decision === 'CONDITIONAL_PASS'
          ? styles.gateConditional
          : styles.gateHold;

    return (
      <>
        {pacingBar}
        <section className={styles.complete} ref={deskRef}>
          <div className={styles.inline}>
            {gateDecision.decision === 'HOLD' ? (
              <ShieldAlert size={32} />
            ) : (
              <CheckCircle2 size={32} />
            )}
            <div>
              <span className={`${styles.gateBadge} ${badgeColor}`}>
                {gateDecision.decision === 'PASS'
                  ? 'PASS · 全面达标放行'
                  : gateDecision.decision === 'CONDITIONAL_PASS'
                    ? 'CONDITIONAL PASS · 带靶向提示软放行'
                    : `HOLD · 建议 2 分钟靶向微补救（第 ${s.remediationRound + 1}/2 轮）`}
              </span>
              <h2>本节一对一私教复盘与放行评定</h2>
            </div>
          </div>

          <p>{gateDecision.summaryZh}</p>

          <div className={styles.metrics}>
            <div>
              <strong>{gateDecision.dimensions.coreStructure.score}%</strong>
              <small>核心词汇与句法结构（权重 40%）</small>
            </div>
            <div>
              <strong>{gateDecision.dimensions.comprehensionEvidence.score}%</strong>
              <small>长听力与多段阅读证据（权重 30%）</small>
            </div>
            <div>
              <strong>{gateDecision.dimensions.communicativeOutput.score}%</strong>
              <small>一对一情景与独立输出（权重 30%）</small>
            </div>
          </div>

          {s.roleplayLog.length > 0 && (
            <details>
              <summary>回看本节一对一情景连麦实录（{s.roleplayLog.length} 轮）</summary>
              {s.roleplayLog.map((turn, idx) => (
                <div key={idx} className={styles.context}>
                  <small lang="en">Partner / Examiner: {turn.partner}</small>
                  <p lang="en">You: {turn.student}</p>
                </div>
              ))}
            </details>
          )}

          <div className={styles.inline}>
            {gateDecision.decision === 'HOLD' ? (
              <button type="button" className={styles.primary} onClick={startTargetedRemediation}>
                开始 2 分钟靶向微补救 <ArrowRight size={15} />
              </button>
            ) : (
              <>
                <button type="button" className={styles.primary} onClick={practice}>
                  前往全真套卷练习（含长听/长读） <ArrowRight size={15} />
                </button>
                {next && (
                  <button type="button" onClick={next}>
                    进入下一课 <ArrowRight size={15} />
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              disabled={!!op.pending}
              onClick={() => runFreshAiLesson((s.variant + 1) % 9999)}
            >
              <RefreshCw size={15} /> {ai ? '同课题再让 AI 现做一节新课' : '换一套离线情境再练'}
            </button>
            {openArchive && (
              <button type="button" onClick={openArchive}>
                <Bookmark size={15} /> 去本地记录回看本课
              </button>
            )}
          </div>
          <Pending operation={op} />
          {statusNotice && (
            <p className={styles.notice} role="status">
              {statusNotice}
            </p>
          )}
        </section>
      </>
    );
  }

  const passageTable = card.passage ? dataTable(card.passage) : undefined;
  const canUnlockTranscript =
    showTranscript ||
    (card.kind === 'listening' &&
      !card.hideTranscript &&
      s.awaitingNext);

  return (
    <>
      {pacingBar}

      {/* 1. Teacher Live Voice & Subtitle Stage */}
      <section className={styles.teacherStage} aria-label="外教实时发言">
        <div className={styles.bar}>
          <div className={styles.eyebrow}>
            <GraduationCap size={18} />
            {ai ? '一对一 AI 英语外教 · Live' : '一对一苏格拉底私教带练'}
            <small>· {currentTask.title}</small>
          </div>
          {activeUtterance.en && (
            <Listen text={activeUtterance.en} label="重听外教英文" purpose="conversation" slow={slow} />
          )}
        </div>

        {teachingMode === 'en_only' && activeUtterance.segments?.length ? (
          <div className={styles.bilingualSegments}>
            {activeUtterance.segments.map((seg, i) => (
              <div key={i} className={styles.segmentPair}>
                <p lang="en">{seg.en}</p>
                <small>{seg.zh}</small>
              </div>
            ))}
          </div>
        ) : (
          <>
            <p className={styles.teacherZh}>{activeUtterance.zh}</p>
            {activeUtterance.en && (
              <div className={styles.teacherEnBox}>
                <p lang="en">{activeUtterance.en}</p>
              </div>
            )}
          </>
        )}

        {activeUtterance.correction && (
          <div className={styles.microCorrection} role="status">
            <strong>微纠错点拨：</strong>
            <span>{activeUtterance.correction}</span>
          </div>
        )}

        {activeUtterance.nativeUpgrade && (
          <div className={styles.nativeUpgradeBox}>
            <div>
              <strong>地道升级示范（Native Upgrade）：</strong>
              <p lang="en">{activeUtterance.nativeUpgrade}</p>
            </div>
            <ShadowPractice targetText={activeUtterance.nativeUpgrade} slow={slow} />
          </div>
        )}

        {activeUtterance.wildExpression && (
          <div className={styles.wildCard}>
            <div>
              <strong>破冰生活词块：{activeUtterance.wildExpression.term}</strong> —{' '}
              {activeUtterance.wildExpression.meaning}
              <p lang="en">{activeUtterance.wildExpression.example}</p>
            </div>
            <button
              type="button"
              onClick={() =>
                book.change(
                  [
                    activeUtterance.wildExpression!.example,
                    activeUtterance.wildExpression!.term,
                    activeUtterance.wildExpression!.meaning,
                    activeUtterance.wildExpression!.meaning,
                  ],
                  'save',
                )
              }
            >
              <Bookmark size={14} /> 收入单词本
            </button>
          </div>
        )}
      </section>

      {/* 2. Single Dynamic FocusCard Blackboard */}
      <section className={styles.card} ref={deskRef} aria-label="当前聚焦黑板">
        <div className={styles.bar}>
          <h3>
            {card.title}
            {card.roleBadge && <span className={styles.rolePill}>{card.roleBadge}</span>}
          </h3>
          {s.attemptCount === 1 && !s.awaitingNext && item && item.kind !== 'open' && (
            <span className={styles.retryPill}>第 2 次自纠机会 · 结合上方外教提示再试一次</span>
          )}
        </div>

        {/* Vocab Focus Card */}
        {card.kind === 'vocab' && (
          <div className={styles.focusSpotlight}>
            <div className={styles.vocabHeader}>
              <strong lang="en">{card.word}</strong>
              <span>{card.zh}</span>
            </div>
            {card.en && (
              <>
                <p className={styles.spotlightEn} lang="en">
                  {card.en}
                </p>
                <ShadowPractice
                  targetText={card.en}
                  slow={slow}
                  onEvaluated={(rep) => {
                    save((prev) => ({
                      ...prev,
                      utterance: {
                        en: card.en ?? '',
                        zh: rep.summaryZh,
                        correction: '',
                        nativeUpgrade: '',
                        speakOrder: 'zh_first',
                      },
                    }));
                  }}
                />
              </>
            )}
          </div>
        )}

        {/* Grammar / Board Focus Card */}
        {card.kind === 'board' && (card.en || card.zh) && (
          <div className={styles.method}>
            {card.en && <p lang="en">{card.en}</p>}
            {card.zh && <p>{card.zh}</p>}
          </div>
        )}

        {/* Dedicated Non-Reused Long Listening Player */}
        {card.audioText && (
          <div className={styles.listening}>
            <div className={styles.bar}>
              <Listen
                text={card.audioText}
                purpose={card.kind === 'listening' ? 'listening' : 'example'}
                label={card.kind === 'listening' ? '播放本段长听力' : '播放示范句录音'}
                slow={slow}
              />
              {card.questionIndex && card.questionTotal && (
                <small>
                  本段长音频第 {card.questionIndex} / {card.questionTotal} 题（同段连续设问，不复用其他课音频）
                </small>
              )}
            </div>
            {card.zh && <small>{card.zh}</small>}
            {canUnlockTranscript ? (
              <details open>
                <summary>查看长听力录音原文（对照改口与定位词）</summary>
                <p lang="en">{card.audioText}</p>
              </details>
            ) : (
              <small>真考盲听保护中：完成本段全部设问后自动解锁录音原文。</small>
            )}
          </div>
        )}

        {/* Multi-Paragraph Reading Comprehension Passage */}
        {card.passage && (
          <div className={styles.passage}>
            {passageTable ? (
              <>
                <strong lang="en">{passageTable.title}</strong>
                <table lang="en">
                  <tbody>
                    {passageTable.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <div lang="en">{card.passage}</div>
            )}
          </div>
        )}

        {/* Live 1-on-1 Role-play Conversation Thread */}
        {card.kind === 'roleplay' && (
          <>
            {s.roleplayLog.length > 0 && (
              <div className={styles.dialogueThread}>
                {s.roleplayLog.map((entry, idx) => (
                  <div key={idx} className={styles.dialoguePair}>
                    <div className={styles.partnerBubble} lang="en">
                      <b>外教 / 考官：</b> {entry.partner}
                    </div>
                    <div className={styles.studentBubble} lang="en">
                      <b>你：</b> {entry.student}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {card.partnerLine && (
              <div className={styles.partnerBubbleActive}>
                <div>
                  <b>当前对手台词 / 考官追问：</b>
                  <p lang="en">{card.partnerLine}</p>
                </div>
                <Listen text={card.partnerLine} label="听对方说" purpose="conversation" slow={slow} />
              </div>
            )}
            <Clock unit={unit} />
          </>
        )}

        {card.tip && !isClosedBook && <small className={styles.boardTip}>{card.tip}</small>}

        {/* Active Interactive Task / Warm-up Input */}
        {item ? (
          <>
            <p
              className={styles.prompt}
              lang={/\p{Script=Han}/u.test(item.prompt) ? 'zh-CN' : 'en'}
            >
              {item.prompt}
            </p>
            <MatchingOptions item={item} />
            <ResponseField
              key={`${currentTask.id}-${s.attemptCount}`}
              item={item}
              unit={unit}
              value={s.draft}
              id="本题回答"
              change={(draft) => save((prev) => ({ ...prev, draft }))}
              disabled={!!op.pending || s.awaitingNext}
            />
          </>
        ) : (
          <>
            <textarea
              aria-label="破冰日常交流"
              className={styles.answer}
              rows={2}
              placeholder="用英语或中文随便和外教聊一句今天的生活、工作或想法…"
              value={s.draft}
              disabled={!!op.pending || s.awaitingNext}
              onChange={(e) => save((prev) => ({ ...prev, draft: e.target.value }))}
            />
            <RecordVoice
              label="语音随口聊"
              append={(spoken) =>
                save((prev) => ({ ...prev, draft: (prev.draft + ' ' + spoken).trim() }))
              }
            />
          </>
        )}

        {/* Primary Action & Helper Bar */}
        <div className={styles.inline}>
          {!s.awaitingNext ? (
            <>
              <button
                type="button"
                className={styles.primary}
                disabled={
                  !s.draft.trim() ||
                  (item?.kind === 'multi' && !multipleKey(s.draft)) ||
                  !!op.pending
                }
                onClick={() => submitTurn('answer')}
              >
                {currentTask.phase === 'warmup'
                  ? '发给外教'
                  : currentTask.phase === 'roleplay'
                    ? '回应外教追问'
                    : item && item.kind !== 'open'
                      ? s.attemptCount > 0
                        ? '提交第二次修正'
                        : '提交答案'
                      : '提交给外教点评'}{' '}
                <ArrowRight size={15} />
              </button>

              {currentTask.phase === 'warmup' && (
                <button
                  type="button"
                  disabled={!!op.pending}
                  onClick={() =>
                    moveToNextTask({ ...s.outcomes, [currentTask.id]: 'open_pass' })
                  }
                >
                  <FastForward size={15} /> 直接进正课
                </button>
              )}

              {!isClosedBook && currentTask.phase !== 'warmup' && (
                <>
                  <button
                    type="button"
                    disabled={!!op.pending}
                    onClick={() => submitTurn('hint')}
                  >
                    <Lightbulb size={15} /> 给半句提示
                  </button>
                  <button
                    type="button"
                    disabled={!!op.pending}
                    onClick={() => submitTurn('explain')}
                  >
                    <HelpCircle size={15} /> 拆解生词/长难句
                  </button>
                </>
              )}
            </>
          ) : (
            <button
              type="button"
              className={styles.primary}
              disabled={!!op.pending}
              onClick={() => moveToNextTask()}
            >
              {clampedIndex === allTasks.length - 1
                ? '查看三维放行评定'
                : nextTask?.phaseIndex !== currentTask.phaseIndex
                  ? `进入下一阶段：${basePlan.activePhases[nextTask!.phaseIndex]?.label ?? LIVE_PHASE_NAMES[nextTask!.phase]}`
                  : '继续下一步'}{' '}
              <Check size={15} />
            </button>
          )}
        </div>

        <Pending operation={op} />
        {s.awaitingNext && item && (
          <DistractorBreakdown item={item} selected={s.draft} />
        )}
        {statusNotice && (
          <p className={styles.notice} role="status">
            {statusNotice}
          </p>
        )}
        {storageErr && (
          <small role="alert">浏览器存储空间受限，本节进度仅在当前标签页保留。</small>
        )}

        {/* Free Side Question Input to Tutor */}
        {!isClosedBook && (
          <form
            className={styles.ask}
            onSubmit={(e) => {
              e.preventDefault();
              submitTurn('ask');
            }}
          >
            <input
              aria-label="随时向外教提问"
              placeholder="有疑问随时用中文或英文问外教（例如：为什么刚才那个干扰项不对？能再举个例子吗？）"
              maxLength={800}
              value={sideQuestion}
              disabled={!!op.pending}
              onChange={(e) => setSideQuestion(e.target.value)}
            />
            <button type="submit" disabled={!!op.pending || !sideQuestion.trim()}>
              <MessageCircle size={15} /> 问外教
            </button>
          </form>
        )}
      </section>
    </>
  );
}
