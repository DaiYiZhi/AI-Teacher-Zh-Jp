'use client';

import { ClassroomHeader } from './classroom-header';
import { ClassroomDialogs } from './classroom-dialogs';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Keyboard,
  Lightbulb,
  Loader2,
  Mic,
  NotebookText,
  PhoneCall,
  PhoneOff,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { classroomPath, classroomKey, isSharedClassroom } from '@/lib/classroom-path';
import { recordActivity } from '@/lib/teacher-activity';
import {
  archiveLessonToSrs,
  assessClassroomReading,
  askTeacher,
  fetchWorkspaceCatalog,
  fetchWorkspaceUnit,
  takeDictation,
  type ClassroomAsrLanguage,
  type TeacherTimingMeta,
  type WorkspaceCatalog,
} from '@/lib/japanese-classroom/client';
import {
  CLASSROOM_THINKING_OPTIONS,
  DEFAULT_CLASSROOM_THINKING,
  getActiveClassroomThinkingConfig,
  loadClassroomThinkingPreset,
  resolveThinkingConfigForPreset,
  saveClassroomThinkingPreset,
  type ClassroomThinkingPreset,
} from '@/lib/japanese-classroom/thinking';
import {
  evaluateLessonGate,
  kinds,
  type FocusCard,
  type Reply,
  type Section,
  type SessionContext,
  type SrsSignal,
} from '@/lib/japanese-classroom/lesson';
import {
  defaultFocusCardForSection,
  findMatchingExampleIndex,
  getShadowTarget,
  reconcileFocusCard,
  canShadow,
  resolveTeachingTurn,
  suggestedMode,
} from '@/lib/japanese-classroom/stage-sync';
import {
  observeClassroom,
  openWorkspaceUnitLesson,
  seedClassroom,
  updateLesson,
  type Classroom,
  type ClassRecord,
} from '@/lib/japanese-classroom/notebook';
import {
  DEFAULT_VOICE_PREFS,
  alignBilingualSegments,
  aloud,
  describeLocalHeavySlot,
  fetchLocalVoices,
  getLocalHeavyConflict,
  getLocalHeavySlot,
  isLocalVoiceWarmed,
  loadVoicePrefs,
  saveVoicePrefs,
  speak,
  warmLocalVoices,
  type ClassroomVoicePrefs,
  type SpeechLine,
  type SubtitleSegment,
} from '@/lib/japanese-classroom/voice';
import { useSettingsStore } from '@/lib/store/settings';
import {useTeacherService} from '@/lib/teacher-defaults';
import type { ProviderId } from '@/lib/ai/providers';
import { PHASE_NAMES } from '@/lib/japanese-classroom/hour-lesson';
import { earnsTask, studyState, totalSeconds, required, taskCount } from '@/lib/japanese-classroom/study';
import { JapaneseText, ReadingControls, ReadingProvider } from './reading';
import { DrillPanel } from './drill-panel';
import { useStudyClock } from './use-study-clock';
import { OutlineDesk } from './outline-desk';
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function formatPhoneSymbol(sym: string): string {
  if (!sym) return '∅(漏音)';
  if (sym === 'cl') return 'っ(促音)';
  if (sym === 'N') return 'ん(拨音)';
  return sym;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function mergeDictatedDraft(prev: string, segment: string, maxLen = 1000): string {
  const clean = segment.trim();
  if (!clean) return prev;
  if (!prev) return clean.slice(0, maxLen);
  const needsSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(clean);
  return `${prev}${needsSpace ? ' ' : ''}${clean}`.slice(0, maxLen);
}

const DAILY_CONTEXT_STORAGE_KEY = 'jp-classroom-daily-context-v1';

interface StoredDailyState {
  lastDate: string;
  warmupDoneDate: string;
  classesTodayCount: number;
  lastClassNote: string;
}

function getLocalTodayString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTimeOfDay(): NonNullable<SessionContext['timeOfDay']> {
  const h = new Date().getHours();
  if (h >= 5 && h <= 10) return 'morning';
  if (h >= 11 && h <= 13) return 'noon';
  if (h >= 14 && h <= 17) return 'afternoon';
  if (h >= 18 && h <= 22) return 'evening';
  return 'late_night';
}

function timeOfDayGreeting(tod: NonNullable<SessionContext['timeOfDay']>): string {
  switch (tod) {
    case 'morning':
      return '早上好';
    case 'noon':
      return '中午好';
    case 'afternoon':
      return '下午好';
    case 'evening':
      return '晚上好';
    case 'late_night':
      return '这么晚还在学，辛苦了';
  }
}

function loadDailyState(): StoredDailyState {
  if (typeof window === 'undefined') {
    return { lastDate: '', warmupDoneDate: '', classesTodayCount: 0, lastClassNote: '' };
  }
  try {
    const raw = window.localStorage.getItem(classroomKey(DAILY_CONTEXT_STORAGE_KEY));
    if (!raw) return { lastDate: '', warmupDoneDate: '', classesTodayCount: 0, lastClassNote: '' };
    const parsed = JSON.parse(raw) as Partial<StoredDailyState>;
    return {
      lastDate: typeof parsed.lastDate === 'string' ? parsed.lastDate : '',
      warmupDoneDate: typeof parsed.warmupDoneDate === 'string' ? parsed.warmupDoneDate : '',
      classesTodayCount: typeof parsed.classesTodayCount === 'number' ? parsed.classesTodayCount : 0,
      lastClassNote: typeof parsed.lastClassNote === 'string' ? parsed.lastClassNote : '',
    };
  } catch {
    return { lastDate: '', warmupDoneDate: '', classesTodayCount: 0, lastClassNote: '' };
  }
}

function saveDailyState(next: StoredDailyState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(classroomKey(DAILY_CONTEXT_STORAGE_KEY), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function buildSessionContext(stored: StoredDailyState, skipWarmup = false): SessionContext {
  const today = getLocalTodayString();
  const timeOfDay = getTimeOfDay();
  const dailyWarmupDone = skipWarmup || stored.warmupDoneDate === today;
  let daysSinceLastClass: number | null = null;
  if (stored.lastDate) {
    const prev = Date.parse(`${stored.lastDate}T00:00:00`);
    const cur = Date.parse(`${today}T00:00:00`);
    if (Number.isFinite(prev) && Number.isFinite(cur)) {
      daysSinceLastClass = Math.max(0, Math.round((cur - prev) / 86_400_000));
    }
  }
  return {
    today,
    timeOfDay,
    isFirstClassToday: stored.lastDate !== today || !dailyWarmupDone,
    dailyWarmupDone,
    classesTodayCount: stored.lastDate === today ? stored.classesTodayCount : 0,
    daysSinceLastClass,
    lastClassNote: stored.lastClassNote || undefined,
  };
}

interface LiveUtterance {
  responseMode?: Reply['responseMode'];
  ja: string;
  zh: string;
  segments?: SubtitleSegment[];
  correction?: string;
  hint?: string;
  readyForNext?: boolean;
  readyReason?: string;
  speakOrder?: 'zh_first' | 'ja_first';
  studentEcho?: string;
}

export function JapaneseClassroom({ sample, shared = false }: { sample: string; shared?: boolean }) {
  const [current, setCurrent] = useState<Classroom | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceCatalog | null>(null);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'outline' | 'voices' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'providers' | 'tts' | null>(null);
  const [local, setLocal] = useState(false);
  const [voicePrefs, setVoicePrefs] = useState<ClassroomVoicePrefs>(DEFAULT_VOICE_PREFS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [gpuWarmState, setGpuWarmState] = useState<{
    status: 'idle' | 'warming' | 'ready';
    label: string;
  }>({ status: 'idle', label: '' });
  const [thinkingPreset, setThinkingPreset] = useState<ClassroomThinkingPreset>(
    DEFAULT_CLASSROOM_THINKING,
  );

  const activeProviderId = useSettingsStore((s) => s.providerId);
  const teacherChat = useTeacherService('chat');
  const teacherVoice = useTeacherService('tts');
  const activeModelId = useSettingsStore((s) => s.modelId);
  const providersConfig = useSettingsStore((s) => s.providersConfig);
  const setActiveModel = useSettingsStore((s) => s.setModel);
  const setThinkingConfig = useSettingsStore((s) => s.setThinkingConfig);

  const readyLlmGroups = useMemo(() => {
    const groups: {
      providerId: ProviderId;
      providerName: string;
      models: { id: string; name: string }[];
    }[] = [];
    for (const [pid, cfg] of Object.entries(providersConfig)) {
      if (!cfg || !Array.isArray(cfg.models) || cfg.models.length === 0) continue;
      const usable =
        Boolean(cfg.isServerConfigured) ||
        cfg.requiresApiKey === false ||
        Boolean(cfg.apiKey?.trim());
      if (!usable) continue;
      groups.push({
        providerId: pid as ProviderId,
        providerName: cfg.name || pid,
        models: cfg.models.map((m) => ({ id: m.id, name: m.name || m.id })),
      });
    }
    return groups;
  }, [providersConfig]);

  const activeLlmValue =
    activeProviderId && activeModelId ? `${activeProviderId}::${activeModelId}` : '';
  const hasActiveInReady = useMemo(
    () =>
      Boolean(activeLlmValue) &&
      readyLlmGroups.some((g) =>
        g.models.some((m) => `${g.providerId}::${m.id}` === activeLlmValue),
      ),
    [activeLlmValue, readyLlmGroups],
  );

  const isJaOnlyMode = voicePrefs.teachingMode !== 'bilingual';

  const localHeavyConflict = useMemo(
    () =>
      prefsLoaded && local && voicePrefs.engine === 'local' && !isJaOnlyMode
        ? getLocalHeavyConflict(voicePrefs.zhVoice, voicePrefs.jaVoice)
        : null,
    [prefsLoaded, local, voicePrefs.engine, isJaOnlyMode, voicePrefs.zhVoice, voicePrefs.jaVoice],
  );

  // Proactively warm the selected local GPU TTS engine on Lobby load or voice switch so the first
  // teacher utterance starts immediately without cold-start waiting.
  useEffect(() => {
    if (
      teacherVoice ||
      !prefsLoaded ||
      !local ||
      voicePrefs.engine !== 'local' ||
      localHeavyConflict
    ) {
      return;
    }
    const ctl = new AbortController();
    let pollId: ReturnType<typeof setInterval> | null = null;
    let pollCount = 0;
    const primarySlot = isJaOnlyMode
      ? getLocalHeavySlot(voicePrefs.jaVoice) || ''
      : getLocalHeavySlot(voicePrefs.zhVoice) ||
        getLocalHeavySlot(voicePrefs.jaVoice) ||
        (voicePrefs.zhVoice.toLowerCase().startsWith('f5:') ? 'f5' : '');

    void warmLocalVoices(
      {
        engine: voicePrefs.engine,
        teachingMode: voicePrefs.teachingMode,
        jaVoice: voicePrefs.jaVoice,
        zhVoice: voicePrefs.zhVoice,
      },
      ctl.signal,
    ).then((res) => {
      if (ctl.signal.aborted || !res || !res.ok) return;
      const target = res.warmingEngine || res.targets?.[0] || res.activeHeavyEngine || primarySlot;
      const label = target ? describeLocalHeavySlot(target) : 'Kokoro FP16';
      if (res.status === 'already_warm') {
        setGpuWarmState({ status: 'ready', label });
        return;
      }
      if (res.status === 'warming') {
        setGpuWarmState({ status: 'warming', label });
        pollId = setInterval(() => {
          pollCount += 1;
          if (pollCount > 30) {
            if (pollId) clearInterval(pollId);
            setGpuWarmState({ status: 'idle', label: '' });
            return;
          }
          void fetchLocalVoices(ctl.signal).then((cat) => {
            if (ctl.signal.aborted) return;
            const warmed =
              !cat.warmingEngine &&
              (isJaOnlyMode
                ? isLocalVoiceWarmed(voicePrefs.jaVoice, cat)
                : isLocalVoiceWarmed(voicePrefs.zhVoice, cat) &&
                  isLocalVoiceWarmed(voicePrefs.jaVoice, cat));
            if (warmed) {
              setGpuWarmState({
                status: 'ready',
                label: cat.activeHeavyEngine
                  ? describeLocalHeavySlot(cat.activeHeavyEngine)
                  : label,
              });
              if (pollId) clearInterval(pollId);
            }
          });
        }, 2000);
      }
    });

    return () => {
      ctl.abort();
      if (pollId) clearInterval(pollId);
    };
  }, [
    prefsLoaded,
    local,
    voicePrefs.engine,
    teacherVoice,
    voicePrefs.teachingMode,
    voicePrefs.zhVoice,
    voicePrefs.jaVoice,
    localHeavyConflict,
    isJaOnlyMode,
  ]);

  const updateThinkingPreset = useCallback(
    (next: ClassroomThinkingPreset) => {
      setThinkingPreset(next);
      saveClassroomThinkingPreset(next);
      if (activeProviderId && activeModelId) {
        const cfg = resolveThinkingConfigForPreset(next, activeProviderId, activeModelId);
        setThinkingConfig(activeProviderId, activeModelId, cfg);
      }
    },
    [activeModelId, activeProviderId, setThinkingConfig],
  );

  const updateVoicePrefs = useCallback((next: ClassroomVoicePrefs) => {
    setVoicePrefs(next);
    saveVoicePrefs(next);
  }, []);

  useEffect(() => {
    let live = true;
    let sub: { unsubscribe: () => void } | undefined;
    const fail = (e: unknown) => {
      if (live) setError(message(e));
    };
    const ctl = new AbortController();

    void seedClassroom(sample)
      .then(() => {
        if (!live) return;
        setVoicePrefs(loadVoicePrefs());
        setPrefsLoaded(true);
        setThinkingPreset(loadClassroomThinkingPreset());
        sub = observeClassroom(setCurrent, fail);
      })
      .catch(fail);

    void fetchWorkspaceCatalog(ctl.signal)
      .then((cat) => {
        if (live) setWorkspace(cat);
      })
      .catch(() => { if (live) setWorkspace({ available: false }); });

    void fetch(classroomPath('/api/server-providers'), { signal: ctl.signal })
      .then((r) => r.json())
      .then((v) => {
        if (live) {
          setLocal(
            Boolean(
              v.pronunciation?.['japanese-local'] && !v.pronunciation['japanese-local'].disabled,
            ),
          );
        }
      })
      .catch(() => {});

    return () => {
      live = false;
      sub?.unsubscribe();
      ctl.abort();
    };
  }, [sample]);

  const material = current?.record.material;
  const unitId = material?.unitId && material.part ? material.unitId : workspace?.currentUnit;
  const part = material?.unitId && material.part ? material.part : workspace?.currentPart;
  const lectureHref = workspace?.available
    ? '/japanese/lecture' +
      (unitId ? '?' + new URLSearchParams({ unitId, part: String(part ?? 1) }) : '')
    : undefined;

  return (
    <div className="jp-room jp-call-room">
      <ClassroomHeader
        shared={shared}
        page="tutor"
        lectureHref={lectureHref}
        prefs={voicePrefs}
        change={updateVoicePrefs}
        settingsOpen={settingsOpen}
        onSettingsOpen={setSettingsOpen}
        openVoices={() => setPanel('voices')}
        openModel={() => setSettingsSection('providers')}
        modelControls={
          !teacherChat &&
          readyLlmGroups.length > 0 && (
            <>
              <select
                aria-label="切换当前对话大模型"
                title="快速切换已配好 Key 的对话大模型"
                value={hasActiveInReady ? activeLlmValue : ''}
                onChange={(e) => {
                  const [pid, ...rest] = e.target.value.split('::');
                  const mid = rest.join('::');
                  if (pid && mid) setActiveModel(pid as ProviderId, mid);
                }}
              >
                {!hasActiveInReady && (
                  <option value="" disabled>
                    选择对话模型…
                  </option>
                )}
                {readyLlmGroups.map((grp) => (
                  <optgroup key={grp.providerId} label={grp.providerName}>
                    {grp.models.map((m) => (
                      <option
                        key={`${grp.providerId}::${m.id}`}
                        value={`${grp.providerId}::${m.id}`}
                      >
                        {grp.providerName} · {m.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <select
                aria-label="调节模型思考深度"
                title="调节推理模型的思考深度：实时语音对话建议关闭或选低以获得极速响应"
                value={thinkingPreset}
                onChange={(e) => updateThinkingPreset(e.target.value as ClassroomThinkingPreset)}
              >
                {CLASSROOM_THINKING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} title={opt.description}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </>
          )
        }
      >
        <button type="button" onClick={() => setPanel('outline')} disabled={!current || !workspace}>
          <FileText size={15} />
          {shared ? '选课' : '选课 / SRS'}
        </button>
      </ClassroomHeader>
      {error && (
        <p role="alert" className="jp-error jp-top-alert">
          课堂提示：{error}
        </p>
      )}
      {localHeavyConflict && !teacherVoice && (
        <div role="alert" className="jp-voice-conflict-alert jp-top-alert">
          <AlertTriangle size={16} />
          中文和日语使用不同的本机模型，切换时可能需要重新加载。
          <button type="button" className="jp-plain" onClick={() => setPanel('voices')}>
            调整音色
          </button>
        </div>
      )}
      {current ? (
        <LiveCallRoom
          key={`${current.record.id}:${current.record.materialRev ?? 0}`}
          current={current}
          workspace={workspace}
          local={local}
          voicePrefs={voicePrefs}
          onUpdateVoicePrefs={updateVoicePrefs}
          gpuWarmState={localHeavyConflict ? { status: 'idle', label: '' } : gpuWarmState}
          thinkingPreset={thinkingPreset}
          suspended={panel !== null || settingsSection !== null}
          settings={() => setSettingsSection('providers')}
          refreshWorkspace={() => {
            void fetchWorkspaceCatalog()
              .then(setWorkspace)
              .catch(() => {});
          }}
        />
      ) : (
        !error && (
          <p role="status" className="jp-loading">
            正在准备私教教室…
          </p>
        )
      )}
      {current && workspace && panel === 'outline' && (
        <OutlineDesk
          catalog={workspace}
          current={current}
          close={() => setPanel(null)}
          settings={() => setSettingsSection('providers')}
        />
      )}
      <ClassroomDialogs
        voicesOpen={panel === 'voices'}
        closeVoices={() => setPanel(null)}
        local={local}
        prefs={voicePrefs}
        change={updateVoicePrefs}
        section={settingsSection}
        setSection={setSettingsSection}
      />
    </div>
  );
}

function LiveCallRoom({
  current: { course, record },
  workspace,
  local,
  voicePrefs,
  onUpdateVoicePrefs,
  gpuWarmState,
  thinkingPreset,
  suspended,
  settings,
  refreshWorkspace,
}: {
  current: Classroom;
  workspace: WorkspaceCatalog | null;
  local: boolean;
  voicePrefs: ClassroomVoicePrefs;
  onUpdateVoicePrefs: (next: ClassroomVoicePrefs) => void;
  gpuWarmState: { status: 'idle' | 'warming' | 'ready'; label: string };
  thinkingPreset: ClassroomThinkingPreset;
  suspended: boolean;
  settings: () => void;
  refreshWorkspace: () => void;
}) {
  const { material } = record;
  const readingLevel =
    (material.level || material.unitId || '').toUpperCase().match(/N[1-5]/)?.[0] ??
    (course.id.startsWith('campus-ja-zh-') ? 'N5' : 'other');
  const inlineReadings = readingLevel === 'N5' || readingLevel === 'N4';
  const step = Math.min(Math.max(0, record.step), Math.max(0, material.sections.length - 1));
  const block = material.sections[step];
  const passThreshold = material.passThreshold ?? (material.level === 'N5' ? 75 : 80);

  const [inCall, setInCall] = useState(false);
  const [voice, setVoice] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<
    '' | 'listening' | 'transcribing' | 'thinking' | 'scoring' | 'archiving'
  >('');
  const [canStop, setCanStop] = useState(false);
  const [manualMode, setManualMode] = useState<Reply['responseMode']>();
  const [asrLang, setAsrLang] = useState<ClassroomAsrLanguage>('zhja');
  const [showTextInput, setShowTextInput] = useState(false);
  const [appendDictateLang, setAppendDictateLang] = useState<'zh' | 'ja' | 'zhja' | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [draft, setDraft] = useState('');
  const [liveUtterance, setLiveUtterance] = useState<LiveUtterance | null>(null);
  const [activeSegIdx, setActiveSegIdx] = useState(-1);
  const [liveCard, setLiveCard] = useState<FocusCard>(() => defaultFocusCardForSection(block));
  const canShadowCard = canShadow(liveCard) && !block.exercises;
  const micMode =
    local && canShadowCard ? (manualMode ?? suggestedMode(liveCard, liveUtterance)) : 'chat';
  const [adHocScore, setAdHocScore] = useState<{ ja: string; value: number; hint: string } | null>(
    null,
  );
  const [dailyState, setDailyState] = useState<StoredDailyState>(() => loadDailyState());
  const [error, setError] = useState('');
  const [softNotice, setSoftNotice] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [archiveNotice, setArchiveNotice] = useState('');
  const [lastTiming, setLastTiming] = useState<TeacherTimingMeta | null>(null);
  const guided = Boolean(block.phase);
  const clock = useStudyClock(record, step, inCall && !record.finished && !suspended);
  const elapsedSec = totalSeconds(clock);
  const study = studyState(material, record, step, clock);
  const phaseDone = (s: Section, i: number) =>
    s.phase
      ? taskCount(s, i, record, passThreshold) >= required(s)
      : Boolean(record.unlockedSteps?.[String(i)]);
  const [localPractice, setLocalPractice] = useState(false);

  const audioRef = useRef<AbortController | null>(null);
  const taskRef = useRef<AbortController | null>(null);
  const turnSeqRef = useRef(0);
  const drillItem = useRef<number | undefined>(undefined);
  const finishRef = useRef<(() => void) | null>(null);
  const spaceActiveRef = useRef(false);
  const spaceDownAtRef = useRef(0);
  const pendingSpaceStopRef = useRef(false);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const stateRef = useRef({
    inCall,
    voice,
    busy,
    canStop,
    micMode,
    asrLang,
    step,
    block,
    liveCard,
    record,
    suspended,
    showDrawer,
    clock,
    local,
  });
  stateRef.current = {
    inCall,
    voice,
    busy,
    canStop,
    micMode,
    asrLang,
    step,
    block,
    liveCard,
    record,
    suspended,
    showDrawer,
    clock,
    local,
  };

  const isJaOnly = voicePrefs.teachingMode !== 'bilingual';

  const stopVoice = useCallback(() => {
    audioRef.current?.abort();
    audioRef.current = null;
    setPlaying(false);
    setActiveSegIdx(-1);
  }, []);

  const cancelTask = useCallback(() => {
    turnSeqRef.current += 1;
    taskRef.current?.abort();
    taskRef.current = null;
    finishRef.current = null;
    pendingSpaceStopRef.current = false;
    spaceActiveRef.current = false;
    setAppendDictateLang(null);
    setCanStop(false);
    setBusy('');
  }, []);

  const play = useCallback(
    (lines: SpeechLine[], onChunkStart?: (chunkIndex: number, chunk: SpeechLine) => void) => {
      stopVoice();
      if (!lines.length) return;
      const ctl = new AbortController();
      audioRef.current = ctl;
      setPlaying(true);
      setVoiceError('');
      void speak(
        lines,
        local,
        ctl.signal,
        voicePrefs,
        onChunkStart
          ? {
              onChunkStart: (index, chunk) => {
                if (audioRef.current === ctl && !ctl.signal.aborted) onChunkStart(index, chunk);
              },
            }
          : undefined,
      )
        .catch((e) => {
          if (!ctl.signal.aborted) setVoiceError(message(e));
        })
        .finally(() => {
          if (audioRef.current === ctl) {
            audioRef.current = null;
            setPlaying(false);
            setActiveSegIdx(-1);
          }
        });
    },
    [local, stopVoice, voicePrefs],
  );

  useEffect(
    () => () => {
      turnSeqRef.current += 1;
      audioRef.current?.abort();
      taskRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (suspended) {
      cancelTask();
      stopVoice();
    }
  }, [suspended, cancelTask, stopVoice]);

  const activeDueReviews = useMemo(
    () => (material.dueReviews?.length ? material.dueReviews : (workspace?.due ?? [])),
    [material.dueReviews, workspace?.due],
  );

  const stepScoresSummary = useMemo(() => {
    const items: string[] = [];
    block.examples.forEach((ex, idx) => {
      const sc = record.scores[`${step}/${idx}`];
      if (sc) items.push(`「${ex.ja}」:${sc.value}%`);
    });
    return items.join('；');
  }, [block.examples, record.scores, step]);

  const saveRecord = useCallback(
    async (fn: (v: ClassRecord) => void) => {
      try {
        await updateLesson(record.id, fn);
      } catch (e) {
        setError(message(e));
      }
    },
    [record.id],
  );

  const speakUtterance = useCallback(
    (u: LiveUtterance) => {
      if (!stateRef.current.voice) return;
      if (isJaOnly) {
        const segs = alignBilingualSegments(u.ja, u.zh, u.segments);
        const jaLines: SpeechLine[] = segs
          .map((seg, idx) => ({ lang: 'ja' as const, text: seg.ja.trim(), segmentIndex: idx }))
          .filter((item) => Boolean(item.text));
        if (jaLines.length > 0) {
          play(jaLines, (_chunkIdx, chunk) => {
            setActiveSegIdx(typeof chunk.segmentIndex === 'number' ? chunk.segmentIndex : 0);
          });
        }
        // A missing Japanese line is not permission to narrate its Chinese
        // translation or correction in immersion mode.
        return;
      }
      const lines: SpeechLine[] = [
        ...aloud({ ja: u.ja, zh: u.zh }, u.speakOrder || 'zh_first'),
        ...(u.correction ? [{ lang: 'zh' as const, text: u.correction }] : []),
      ];
      play(lines);
    },
    [isJaOnly, play],
  );

  const applyTeacherReply = useCallback(
    async (
      rawReply: Reply,
      targetStep: number,
      studentTextForHistory: string | null,
      current: ReturnType<typeof studyState>,
      sequence: number,
      studentEcho?: string,
      eventType?: string,
      selfStudy = false,
    ) => {
      const sec = material.sections[targetStep];
      const snapshot = stateRef.current;
      const credit =
        sec.phase &&
        studentTextForHistory &&
        earnsTask(
          sec,
          eventType || '',
          studentTextForHistory,
          rawReply,
          snapshot.record.turns,
          targetStep,
        );
      const advanced = Boolean(
        !sec.phase && rawReply.advanceStep && targetStep + 1 < material.sections.length,
      );
      const nextStep = advanced ? targetStep + 1 : targetStep;
      const targetSec = material.sections[nextStep];
      const nextItem = credit ? current.nextItem : current.item;
      const response = resolveTeachingTurn(rawReply, targetSec, nextItem, eventType, advanced);
      const nextCard = response.focusCard;

      if (studentTextForHistory && eventType !== 'quiz_answer') {
        recordActivity({
          language: 'ja',
          kind: 'chat',
          title: material.title + ' · ' + sec.title,
          items: [
            {
              prompt: [sec.question.ja, sec.question.zh].join(' '),
              student: studentTextForHistory,
              teacher: [response.ja, response.zh, response.correction].filter(Boolean).join('\n'),
              correct: null,
            },
          ],
        });
      }
      await updateLesson(record.id, (v) => {
        if (turnSeqRef.current !== sequence) return;
        if (studentTextForHistory) {
          v.turns.push({
            step: targetStep,
            sectionTitle: material.sections[targetStep].title,
            student: studentTextForHistory,
            teacher: response,
            event: eventType,
            task: credit ? current.item : undefined,
            selfStudy,
          });
        }
        const turnsOnStep = v.turns.filter((t) => t.step === targetStep).length;
        if (
          !sec.phase &&
          (response.readyForNext ||
            response.advanceStep ||
            response.masterySignal === 'passed' ||
            turnsOnStep >= 2)
        ) {
          v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(targetStep)]: true };
        }
        if (nextStep !== v.step) {
          v.step = nextStep;
        }
      });

      if (turnSeqRef.current !== sequence) return;
      if (response.warmupComplete) {
        const today = getLocalTodayString();
        setDailyState((prev) => {
          const updated: StoredDailyState = {
            ...prev,
            lastDate: today,
            warmupDoneDate: today,
            lastClassNote: `${material.unitId || material.title}`,
          };
          saveDailyState(updated);
          return updated;
        });
      }

      if (advanced) {
        setAdHocScore(null);
        setManualMode(undefined);
      }

      const utterance: LiveUtterance = {
        responseMode: response.responseMode,
        ja: response.ja,
        zh: response.zh,
        segments: response.segments,
        correction: response.correction,
        hint: response.hint,
        readyForNext: !sec.phase && response.readyForNext,
        readyReason: response.readyReason,
        speakOrder: isJaOnly ? 'ja_first' : response.speakOrder || 'zh_first',
        studentEcho,
      };
      setLiveUtterance(utterance);
      setLiveCard(nextCard);
      speakUtterance(utterance);
    },
    [isJaOnly, material, record.id, speakUtterance],
  );

  const callTeacherEvent = useCallback(
    async (params: {
      eventType:
        | 'start_lesson'
        | 'student_speech'
        | 'pronunciation_result'
        | 'quiz_answer'
        | 'next_step'
        | 'hint_request'
        | 'explain_unknown_words';
      studentPrompt: string;
      historyStudentLabel: string | null;
      studentEcho?: string;
      targetStep?: number;
      choiceText?: string;
      sessionContextOverride?: SessionContext;
      scoredRecord?: ClassRecord;
      retryIndex?: number;
      fallback?: () => { utterance: LiveUtterance; card: FocusCard };
    }) => {
      const targetStep = params.targetStep ?? stateRef.current.step;
      const sec = material.sections[targetStep];
      if (taskRef.current) return;
      stopVoice();
      setError('');
      setSoftNotice('');
      const ctl = new AbortController();
      const mySeq = ++turnSeqRef.current;
      taskRef.current = ctl;
      setBusy('thinking');
      const session = params.sessionContextOverride ?? buildSessionContext(loadDailyState());
      const snapshot = stateRef.current;
      const progress = params.scoredRecord ?? snapshot.record;
      const focused =
        (params.eventType === 'student_speech' || params.eventType === 'hint_request') &&
        (sec.phase === 'vocab' || sec.phase === 'listen')
          ? findMatchingExampleIndex(snapshot.liveCard, sec)
          : undefined;
      const pace = studyState(
        material,
        progress,
        targetStep,
        snapshot.clock,
        sec.exercises ? drillItem.current : (params.retryIndex ?? focused),
      );
      const liveSessionCtx = sec.phase ? { ...session, pacing: pace.pacing } : session;
      if (sec.exercises && !params.historyStudentLabel) {
        const utterance = { ...sec.teacher };
        setBusy('');
        taskRef.current = null;
        setLiveCard(defaultFocusCardForSection(sec));
        setLiveUtterance(utterance);
        speakUtterance(utterance);
        return;
      }
      try {
        const response = await askTeacher<Reply>(
          'turn',
          {
            outline: course.source,
            lesson: material,
            step: targetStep,
            eventType: params.eventType,
            sessionContext: liveSessionCtx,
            teachingMode: voicePrefs.teachingMode,
            history: progress.turns
              .filter((turn) => !sec.phase || turn.step === targetStep)
              .slice(-6)
              .map(({ sectionTitle, student: st, teacher }) => ({
                sectionTitle,
                student: st,
                teacher: {
                  ja: teacher.ja,
                  zh: teacher.zh,
                  correction: teacher.correction ?? '',
                  masterySignal: teacher.masterySignal,
                  readyForNext: teacher.readyForNext,
                },
              })),
            student: params.studentPrompt,
            choice:
              params.choiceText ??
              sec.check?.choices[stateRef.current.record.answers[String(targetStep)]],
            pronunciationSummary:
              targetStep === snapshot.record.step && !params.scoredRecord
                ? stepScoresSummary.slice(0, 500) || undefined
                : undefined,
            dueReviews: activeDueReviews.slice(0, 8),
          },
          ctl.signal,
          {
            thinkingConfig: getActiveClassroomThinkingConfig(thinkingPreset),
            onTiming: (meta) => {
              if (turnSeqRef.current === mySeq) setLastTiming(meta);
            },
          },
        );
        ctl.signal.throwIfAborted();
        if (turnSeqRef.current !== mySeq) return;
        await applyTeacherReply(
          response,
          targetStep,
          params.historyStudentLabel,
          pace,
          mySeq,
          params.studentEcho,
          params.eventType,
        );
        setLocalPractice(false);
      } catch (e) {
        if (ctl.signal.aborted || turnSeqRef.current !== mySeq) return;
        if (sec.phase) setLocalPractice(true);
        if (sec.phase && params.eventType === 'student_speech') {
          const accepted = earnsTask(
            sec,
            params.eventType,
            params.studentPrompt,
            { ja: '', zh: '自练', correction: '' },
            snapshot.record.turns,
            targetStep,
          );
          const idx = accepted ? pace.nextItem : pace.item;
          const card = defaultFocusCardForSection(sec, idx % Math.max(1, sec.examples.length));
          const tip = !accepted
            ? '请尝试新的日语表达。'
            : idx >= pace.minimum
              ? pace.pacing.next
              : card.tip || sec.goal;
          await applyTeacherReply(
            {
              ja: card.ja || '',
              zh: ('本地自练，未判定对错。' + (tip || '')).slice(0, 580),
              focusCard: card,
              correction: '',
              studentIntent: 'answer',
            },
            targetStep,
            params.historyStudentLabel,
            pace,
            mySeq,
            params.studentEcho,
            params.eventType,
            true,
          );
        } else if (params.fallback) {
          const fb = params.fallback();
          setLiveUtterance(fb.utterance);
          setLiveCard(fb.card);
          setSoftNotice('暂时无法连接模型，已切到本地陪练。可在「课堂设置 → 模型设置」检查连接。');
          speakUtterance(fb.utterance);
        } else {
          setError(message(e));
        }
      } finally {
        if (taskRef.current === ctl) {
          taskRef.current = null;
          setBusy('');
        }
      }
    },
    [
      activeDueReviews,
      applyTeacherReply,
      course.source,
      material,
      speakUtterance,
      stepScoresSummary,
      stopVoice,
      thinkingPreset,
      voicePrefs.teachingMode,
    ],
  );

  // Start / resume the 1-on-1 live class call
  const startLiveClass = useCallback(
    (skipWarmup = false) => {
      setInCall(true);
      const sec = material.sections[step];
      const stored = loadDailyState();
      const sessionCtx = buildSessionContext(stored, skipWarmup);
      const today = getLocalTodayString();
      const updatedDaily: StoredDailyState = {
        lastDate: today,
        warmupDoneDate: skipWarmup ? today : stored.warmupDoneDate,
        classesTodayCount: stored.lastDate === today ? stored.classesTodayCount + 1 : 1,
        lastClassNote: stored.lastClassNote || material.unitId || material.title,
      };
      saveDailyState(updatedDaily);
      setDailyState(updatedDaily);

      const hasHistory = record.turns.length > 0;
      const lastTurn = record.turns[record.turns.length - 1];
      if (!sec.phase && hasHistory && lastTurn && !sessionCtx.isFirstClassToday) {
        const resumedCard = reconcileFocusCard({
          card: lastTurn.teacher.focusCard,
          section: sec,
          replyJa: lastTurn.teacher.ja,
          replyZh: lastTurn.teacher.zh,
        });
        const resumedUtterance: LiveUtterance = {
          ja: lastTurn.teacher.ja,
          zh: lastTurn.teacher.zh,
          segments: lastTurn.teacher.segments,
          correction: lastTurn.teacher.correction,
          hint: lastTurn.teacher.hint,
          readyForNext: lastTurn.teacher.readyForNext,
          readyReason: lastTurn.teacher.readyReason,
          speakOrder: isJaOnly ? 'ja_first' : lastTurn.teacher.speakOrder || 'zh_first',
        };
        setLiveCard(resumedCard);
        setLiveUtterance(resumedUtterance);
        setManualMode(undefined);
        if (voice) {
          if (isJaOnly) {
            const segs = alignBilingualSegments(
              resumedUtterance.ja,
              resumedUtterance.zh,
              resumedUtterance.segments,
            );
            const resumedJa = segs
              .map((s, idx) => ({ lang: 'ja' as const, text: s.ja.trim(), segmentIndex: idx }))
              .filter((s) => Boolean(s.text));
            play(
              [
                { lang: 'ja', text: 'おかえりなさい。続きから練習しましょう。', segmentIndex: -1 },
                ...resumedJa,
              ],
              (_i, chunk) => {
                if (typeof chunk.segmentIndex === 'number' && chunk.segmentIndex >= 0) {
                  setActiveSegIdx(chunk.segmentIndex);
                }
              },
            );
          } else {
            play([
              { lang: 'zh', text: `欢迎回来，我们接着刚才的「${sec.title}」继续练。` },
              ...aloud(resumedUtterance, resumedUtterance.speakOrder || 'zh_first'),
            ]);
          }
        }
        return;
      }

      const wantDailyWarmup = Boolean(
        (!sec.phase || sec.phase === 'warmup') &&
        sessionCtx.isFirstClassToday &&
        !sessionCtx.dailyWarmupDone,
      );
      const greet = timeOfDayGreeting(sessionCtx.timeOfDay || 'afternoon');
      const initialCard: FocusCard = wantDailyWarmup
        ? {
            kind: 'warmup',
            title: '今日开场 · 轻松聊一句日常',
            zh: '今天过得怎么样？有没有什么有意思的小事，或者一会儿打算做什么？',
            tip: '用中文随便说一句就行，老师会顺手教你 1–2 个贴合你级别的日常日语表达。',
          }
        : defaultFocusCardForSection(sec, study.item % Math.max(1, sec.examples.length));
      setLiveCard(initialCard);
      setManualMode(undefined);
      setLiveUtterance({
        ja: wantDailyWarmup
          ? 'こんにちは。今日も来てくれてありがとうございます。今日はどうですか。'
          : sec.teacher.ja,
        zh: wantDailyWarmup
          ? `${greet}。感谢你今天也来上课。今天过得怎么样？`
          : '老师正在连线开场，马上开始本课词汇热身。',
        segments: wantDailyWarmup
          ? [
              {
                ja: 'こんにちは。今日も来てくれてありがとうございます。',
                zh: `${greet}，感谢你今天也来上课。`,
              },
              { ja: '今日はどうですか。', zh: '今天过得怎么样？' },
            ]
          : undefined,
        speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
      });

      void callTeacherEvent({
        eventType: 'start_lesson',
        targetStep: step,
        sessionContextOverride: sessionCtx,
        studentPrompt:
          sec.phase && !wantDailyWarmup
            ? '请按 pacing.instruction 恢复本节当前任务，先讲解，再提一个问题。'
            : wantDailyWarmup
              ? isJaOnly
                ? `这是学生今天（${sessionCtx.today}，时段 ${sessionCtx.timeOfDay}）的第一节课，当前为全日语沉浸授课模式。请用 2–3 句温和简单的日语问候寒暄，问问学生今天有没有有趣的事或一会儿打算做什么，并告诉他“用中文回答也没关系”，同时在 segments 中给出逐句自然中文对照翻译。返回 focusCard.kind="warmup"。`
                : `这是学生今天（${sessionCtx.today}，时段 ${sessionCtx.timeOfDay}）的第一节课。请先不要讲课本，用平淡自然的口语跟学生寒暄，问问他今天有没有遇到什么有意思的事、吃了什么或者打算做什么，说明可以用中文聊，你顺手教他用符合 ${material.level || 'N4'} 级别的日常日语怎么说。返回 focusCard.kind="warmup"。`
              : isJaOnly
                ? `学生开始今天的第 ${(sessionCtx.classesTodayCount || 0) + 1} 节课，进入第 ${step + 1} 阶段「${sec.title}」，当前为全日语沉浸授课模式。请用 2–3 句简单平实的日语自然开场，贴出 vocab 聚焦卡带学本课第一个核心词（严格遵守 ${material.level || 'N4'} 词汇范围），并在 segments 中给出逐句准确中文对照翻译。`
                : `学生开始今天的第 ${(sessionCtx.classesTodayCount || 0) + 1} 节课，进入第 ${step + 1} 阶段「${sec.title}」。不用重复日常破冰，直接用简短平实的口语打个招呼，先用 vocab 聚焦卡逐个带学本课第一个核心词（严格遵守 ${material.level || 'N4'} 词汇范围，配一个 2–3 词极简搭配），然后把话头交给学生。`,
        historyStudentLabel: null,
        fallback: () =>
          wantDailyWarmup
            ? {
                utterance: {
                  ja: 'こんにちは。今日は何か面白いことがありましたか。中国語で話しても大丈夫ですよ。',
                  zh: `${greet}。今天有没有遇到什么有意思的事？用中文说也没关系，我顺手教你日语怎么说。`,
                  segments: [
                    { ja: 'こんにちは。', zh: `${greet}。` },
                    {
                      ja: '今日は何か面白いことがありましたか。',
                      zh: '今天有没有遇到什么有意思的事？',
                    },
                    {
                      ja: '中国語で話しても大丈夫ですよ。',
                      zh: '用中文说也没关系，我顺手教你日语怎么说。',
                    },
                  ],
                  speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
                },
                card: initialCard,
              }
            : {
                utterance: {
                  ja: sec.question.ja,
                  zh: `${sec.teacher.zh} ${sec.question.zh}`.slice(0, 320),
                  speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
                },
                card: initialCard,
              },
      });
    },
    [
      callTeacherEvent,
      isJaOnly,
      material.level,
      material.sections,
      material.title,
      material.unitId,
      play,
      record.turns,
      step,
      study.item,
      voice,
    ],
  );

  // Move to another lesson phase (and let the teacher immediately lead it!)
  const goToStep = useCallback(
    (nextStep: number, opts?: { forceEnterCall?: boolean; forceReload?: boolean }) => {
      if (nextStep < 0 || nextStep >= material.sections.length) return;
      const shouldEnterCall = Boolean(opts?.forceEnterCall || stateRef.current.inCall);
      if (
        !opts?.forceReload &&
        !opts?.forceEnterCall &&
        !stateRef.current.record.finished &&
        stateRef.current.inCall &&
        nextStep === stateRef.current.step
      ) {
        return;
      }

      stopVoice();
      cancelTask();
      drillItem.current = undefined;
      setShowDrawer(false);
      setError('');
      setSoftNotice('');
      setVoiceError('');
      setAdHocScore(null);
      setActiveSegIdx(-1);

      const nextSec = material.sections[nextStep];
      const practiced = studyState(
        material,
        stateRef.current.record,
        nextStep,
        stateRef.current.clock,
      ).item;
      const nextCard = defaultFocusCardForSection(
        nextSec,
        practiced % Math.max(1, nextSec.examples.length),
      );
      // Sync stateRef immediately so calls triggered right after setInCall(true) never see stale values
      stateRef.current.step = nextStep;
      stateRef.current.block = nextSec;
      stateRef.current.liveCard = nextCard;
      if (opts?.forceEnterCall) {
        stateRef.current.inCall = true;
        setInCall(true);
      }

      void saveRecord((v) => {
        v.step = nextStep;
        v.finished = false;
      });
      setLiveCard(nextCard);
      setManualMode(undefined);

      if (!shouldEnterCall) return;

      // Clear stale utterance/readyForNext immediately while the teacher prepares the new module
      setLiveUtterance({
        ja: nextSec.teacher.ja,
        zh: `正在切入第 ${nextStep + 1} 环节「${nextSec.title}」…`,
        segments: [
          {
            ja: nextSec.teacher.ja,
            zh: `正在切入第 ${nextStep + 1} 环节「${nextSec.title}」…`,
          },
        ],
        speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
      });

      const firstItemHint = nextSec.phase
        ? '按 pacing.instruction 教当前任务，不可代答。'
        : nextCard.ja || nextCard.word
          ? `本环节首张聚焦卡建议先聚焦「${nextCard.word || nextCard.ja}」，请务必在 ja 中念出完全一致的目标并同步填写 focusCard。`
          : '';
      void callTeacherEvent({
        eventType: 'next_step',
        targetStep: nextStep,
        studentPrompt: `我们现在进入本课第 ${nextStep + 1} 阶段「${nextSec.title}」（目标：${nextSec.goal || nextSec.title}）。${firstItemHint}请用简短平实的口语自然引入这一步，贴出 1 张与你口头提问逐字一致的 focusCard 并提出第 1 个小互动。`,
        historyStudentLabel: null,
        fallback: () => ({
          utterance: {
            ja: nextSec.question.ja,
            zh: `${nextSec.teacher.zh} ${nextSec.question.zh}`.slice(0, 320),
            segments: [
              { ja: nextSec.teacher.ja, zh: nextSec.teacher.zh },
              { ja: nextSec.question.ja, zh: nextSec.question.zh },
            ],
            speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
          },
          card: nextCard,
        }),
      });
    },
    [callTeacherEvent, cancelTask, isJaOnly, material, saveRecord, stopVoice],
  );

  // Send spoken or typed student text straight to teacher
  const submitStudentText = useCallback(
    (
      rawText: string,
      eventType: 'student_speech' | 'hint_request' | 'explain_unknown_words' = 'student_speech',
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed || stateRef.current.busy) return;
      setDraft('');
      void callTeacherEvent({
        eventType,
        studentPrompt: trimmed,
        historyStudentLabel: eventType === 'explain_unknown_words' ? '请求拆解本句生词' : trimmed,
        studentEcho: eventType === 'explain_unknown_words' ? '有生词，请老师拆解一下' : trimmed,
      });
    },
    [callTeacherEvent],
  );

  const registerStop = useCallback(
    (signal: AbortSignal, stop: (() => void) | null) => {
      if (taskRef.current?.signal === signal && !signal.aborted) {
        finishRef.current = stop;
        setCanStop(Boolean(stop));
        if (stop && pendingSpaceStopRef.current) {
          pendingSpaceStopRef.current = false;
          const heldMs = performance.now() - spaceDownAtRef.current;
          if (heldMs < 240) {
            cancelTask();
          } else {
            stop();
          }
        }
      }
    },
    [cancelTask],
  );

  // Segmented voice-append into text draft (speak mixed ZH-JA or single-language clauses without typing)
  const toggleAppendDictation = useCallback(
    (lang: 'zh' | 'ja' | 'zhja') => {
      if (busy === 'listening' && appendDictateLang && canStop) {
        finishRef.current?.();
        return;
      }
      if (taskRef.current || busy) return;
      setShowTextInput(true);
      stopVoice();
      setError('');
      const ctl = new AbortController();
      taskRef.current = ctl;
      setAppendDictateLang(lang);
      setBusy('listening');

      void (async () => {
        try {
          const segment = await takeDictation(
            ctl.signal,
            (stop) => {
              registerStop(ctl.signal, stop);
              if (!stop && taskRef.current === ctl && !ctl.signal.aborted) {
                setBusy('transcribing');
              }
            },
            lang,
          );
          ctl.signal.throwIfAborted();
          setDraft((prev) => mergeDictatedDraft(prev, segment, 1000));
          window.setTimeout(() => textInputRef.current?.focus(), 20);
        } catch (e) {
          if (!ctl.signal.aborted) setError(message(e));
        } finally {
          if (taskRef.current === ctl) {
            taskRef.current = null;
            finishRef.current = null;
            setAppendDictateLang(null);
            setCanStop(false);
            setBusy('');
          }
        }
      })();
    },
    [appendDictateLang, busy, canStop, registerStop, stopVoice],
  );

  // One-tap speak & auto-send (Voice Chat mode)
  const startVoiceChatTurn = useCallback(() => {
    if (taskRef.current) return;
    stopVoice();
    setError('');
    const ctl = new AbortController();
    taskRef.current = ctl;
    setBusy('listening');

    void (async () => {
      try {
        const text = await takeDictation(
          ctl.signal,
          (stop) => {
            registerStop(ctl.signal, stop);
            if (!stop && taskRef.current === ctl && !ctl.signal.aborted) {
              setBusy('transcribing');
            }
          },
          stateRef.current.asrLang,
        );
        ctl.signal.throwIfAborted();
        // Release recording lock and hand straight to teacher
        if (taskRef.current === ctl) {
          taskRef.current = null;
          finishRef.current = null;
          setCanStop(false);
          setBusy('');
        }
        await callTeacherEvent({
          eventType: 'student_speech',
          studentPrompt: text,
          historyStudentLabel: text,
          studentEcho: text,
        });
      } catch (e) {
        if (!ctl.signal.aborted) setError(message(e));
        if (taskRef.current === ctl) {
          taskRef.current = null;
          finishRef.current = null;
          setCanStop(false);
          setBusy('');
        }
      }
    })();
  }, [callTeacherEvent, registerStop, stopVoice]);

  // Shadowing mode: record -> local HuBERT+SenseVoice score -> teacher reacts aloud immediately!
  const startShadowTurn = useCallback(() => {
    if (taskRef.current) return;
    const card = stateRef.current.liveCard;
    const curStep = stateRef.current.step;
    const sec = material.sections[curStep];
    const exIdx = findMatchingExampleIndex(card, sec);
    const targetJa = getShadowTarget(card, sec);
    if (!targetJa) {
      startVoiceChatTurn();
      return;
    }

    stopVoice();
    setError('');
    const ctl = new AbortController();
    taskRef.current = ctl;
    setBusy('listening');

    void (async () => {
      try {
        const result = await assessClassroomReading(targetJa, ctl.signal, (stop) => {
          registerStop(ctl.signal, stop);
          if (!stop && taskRef.current === ctl && !ctl.signal.aborted) {
            setBusy('scoring');
          }
        });
        ctl.signal.throwIfAborted();

        const edits = result.phoneComparison?.edits ?? [];
        const firstEdit = edits[0];
        let localHint = firstEdit
          ? `第 ${firstEdit.at + 1} 个音素（目标 ${formatPhoneSymbol(firstEdit.expected)}，实际听到 ${formatPhoneSymbol(firstEdit.heard)}）`
          : '音素整体清晰准确';
        if (firstEdit?.expected === 'cl') {
          localHint = '促音「っ」停顿稍微短了一点，在下一个辅音前留足一拍停顿';
        }
        if (firstEdit?.expected === 'N') {
          localHint = '拨音「ん」的鼻音再留稳一拍';
        }

        const passed = result.scores.pronScore >= passThreshold;
        let attemptNumber = 1;
        let scoredRecord = stateRef.current.record;
        setAdHocScore({ ja: targetJa, value: result.scores.pronScore, hint: localHint });
        if (exIdx >= 0) {
          const key = `${curStep}/${exIdx}`;
          await updateLesson(record.id, (v) => {
            if (ctl.signal.aborted) return;
            const prevAttempts = v.scores[key]?.attempts ?? 0;
            attemptNumber = prevAttempts + 1;
            v.scores[key] = {
              value: result.scores.pronScore,
              completeness: result.scores.completenessScore,
              recognizedText: result.recognizedText,
              hint: localHint,
              edits: edits.slice(0, 6),
              attempts: attemptNumber,
            };
            scoredRecord = { ...v, scores: { ...v.scores } };
            if (passed) {
              v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(curStep)]: true };
            }
          });
        } else if (passed && !sec.phase) {
          await updateLesson(record.id, (v) => {
            v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(curStep)]: true };
          });
        }

        ctl.signal.throwIfAborted();
        if (taskRef.current !== ctl || stateRef.current.step !== curStep) return;
        taskRef.current = null;
        finishRef.current = null;
        setCanStop(false);
        const editSummary = edits.length
          ? edits
              .slice(0, 3)
              .map(
                (ed) =>
                  `#${ed.at + 1} ${formatPhoneSymbol(ed.expected)}→${formatPhoneSymbol(ed.heard)}`,
              )
              .join('，')
          : '无明显音素偏差';
        const retryIndex = !passed && attemptNumber < 2 && exIdx >= 0 ? exIdx : undefined;
        const after = studyState(
          material,
          scoredRecord,
          curStep,
          stateRef.current.clock,
          retryIndex,
        );
        const nextExampleIdx = sec.phase
          ? after.ready
            ? -1
            : after.item
          : exIdx + 1 < sec.examples.length
            ? exIdx + 1
            : -1;

        await callTeacherEvent({
          eventType: 'pronunciation_result',
          targetStep: curStep,
          scoredRecord,
          retryIndex,
          studentPrompt:
            `第 ${attemptNumber} 次跟读「${targetJa}」，本机音素匹配度 ${result.scores.pronScore}%（过关线 ${passThreshold}%，${passed ? '已达标' : '未达标'}）。音素差异：${editSummary}。只点评一处。${sec.phase ? '分数已入账，接下来严格执行 pacing.instruction。' : '再练或继续下一句。'}`.slice(
              0,
              1000,
            ),
          historyStudentLabel: `跟读「${targetJa}」（音素匹配 ${result.scores.pronScore}%）`,
          studentEcho: `跟读「${result.recognizedText || targetJa}」 · ${result.scores.pronScore}%`,
          fallback: () => {
            const shouldMoveNext = passed || attemptNumber >= 2;
            const nextCard =
              shouldMoveNext && nextExampleIdx >= 0
                ? defaultFocusCardForSection(sec, nextExampleIdx)
                : shouldMoveNext && sec.check
                  ? {
                      kind: 'quiz' as const,
                      title: '随堂小测',
                      ja: sec.question.ja,
                      zh: sec.question.zh,
                    }
                  : card;
            return {
              utterance: {
                ja: shouldMoveNext && nextCard.ja ? nextCard.ja : targetJa,
                responseMode:
                  nextCard.kind === 'shadow' || nextCard.kind === 'vocab' ? 'shadow' : 'chat',
                zh: passed
                  ? `这句音素匹配 ${result.scores.pronScore}%，读得很稳。${nextExampleIdx >= 0 ? '我们接着练下一句。' : '这部分跟读过关了。'}`
                  : `这次匹配 ${result.scores.pronScore}%，主要注意${localHint}。${attemptNumber >= 2 ? '先记下来，我们继续下一句。' : '听我示范一遍，再试一次。'}`,
                speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
                studentEcho: `跟读「${result.recognizedText || targetJa}」 · ${result.scores.pronScore}%`,
              },
              card: nextCard,
            };
          },
        });
      } catch (e) {
        if (!ctl.signal.aborted) setError(message(e));
        if (taskRef.current === ctl) {
          taskRef.current = null;
          finishRef.current = null;
          setCanStop(false);
          setBusy('');
        }
      }
    })();
  }, [
    callTeacherEvent,
    isJaOnly,
    material,
    passThreshold,
    record.id,
    registerStop,
    startVoiceChatTurn,
    stopVoice,
  ]);

  const handlePrimaryMicClick = useCallback(() => {
    if (busy === 'listening' && canStop) {
      finishRef.current?.();
      return;
    }
    if (busy) return;
    if (micMode === 'shadow' && canShadowCard && local) {
      startShadowTurn();
    } else {
      startVoiceChatTurn();
    }
  }, [busy, canShadowCard, canStop, local, micMode, startShadowTurn, startVoiceChatTurn]);

  // Hold Spacebar anywhere outside text inputs for instant Push-to-Talk (with Barge-in!)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = stateRef.current;
      if (!st.inCall || st.record.finished || st.suspended || st.showDrawer || !st.local) return;
      if (
        e.defaultPrevented ||
        isTypingTarget(e.target) ||
        (e.target instanceof HTMLElement && e.target.closest('button, a, [role="dialog"]'))
      )
        return;
      e.preventDefault();
      if (st.busy || taskRef.current || spaceActiveRef.current) return;
      spaceActiveRef.current = true;
      pendingSpaceStopRef.current = false;
      spaceDownAtRef.current = performance.now();
      if (st.micMode === 'shadow') {
        startShadowTurn();
      } else {
        startVoiceChatTurn();
      }
    };

    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.code !== 'Space' || !spaceActiveRef.current) return;
      e.preventDefault();
      spaceActiveRef.current = false;
      const heldMs = performance.now() - spaceDownAtRef.current;
      if (finishRef.current) {
        if (heldMs < 240) {
          cancelTask();
        } else {
          finishRef.current();
        }
      } else {
        pendingSpaceStopRef.current = true;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [cancelTask, startShadowTurn, startVoiceChatTurn]);

  const chooseQuizOption = useCallback(
    (index: number) => {
      if (!block.check || busy) return;
      const choiceText = block.check.choices[index];
      const isRight = index === block.check.correct;
      recordActivity({
        language: 'ja',
        kind: 'answer',
        title: block.title,
        items: [
          {
            prompt: [block.question.ja, block.question.zh].join(' '),
            student: choiceText,
            teacher: [block.check.feedback.ja, block.check.feedback.zh].join('\n'),
            correct: isRight,
            expected: block.check.choices[block.check.correct],
          },
        ],
      });
      void saveRecord((v) => {
        v.answers[String(step)] = index;
        v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(step)]: true };
      });
      void callTeacherEvent({
        eventType: 'quiz_answer',
        targetStep: step,
        choiceText,
        studentPrompt: `【随堂题作答】学生选择了「${choiceText}」（${isRight ? '回答正确' : `回答有误，正确答案是「${block.check.choices[block.check.correct]}」`}）。请用 2 句平淡自然的口语讲清原因，${isRight ? '并顺势推进到下一个环节（advanceStep=true）' : '帮助学生理清区别后再确认一次'}。`,
        historyStudentLabel: `随堂选择题：${choiceText}（${isRight ? '正确' : '错误'}）`,
        studentEcho: `选择了：${choiceText}`,
        fallback: () => ({
          utterance: {
            ja: block.check!.feedback.ja,
            zh: `${isRight ? '答对了。' : '这题选偏了一点。'}${block.check!.feedback.zh}`,
            readyForNext: isRight,
            speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
            studentEcho: `选择了：${choiceText}`,
          },
          card: liveCard,
        }),
      });
    },
    [
      block.check,
      block.question,
      block.title,
      busy,
      callTeacherEvent,
      isJaOnly,
      liveCard,
      saveRecord,
      step,
    ],
  );

  const handleTextSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || busy) return;
    submitStudentText(draft, 'student_speech');
  };

  const handleTextKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setShowTextInput(false);
    }
  };

  const gateEval = useMemo(
    () =>
      evaluateLessonGate({
        material,
        answers: record.answers,
        scores: record.scores,
        turns: record.turns,
        remediationRounds: record.remediationRounds ?? 0,
      }),
    [material, record.answers, record.scores, record.turns, record.remediationRounds],
  );

  const collectArchiveSignals = useCallback((): SrsSignal[] => {
    const map = new Map<string, SrsSignal>();
    for (const turn of record.turns) {
      for (const sig of turn.teacher.srsSignals ?? []) {
        map.set(sig.id || sig.term, sig);
      }
    }
    material.sections.forEach((sec, sIdx) => {
      sec.examples.forEach((ex, eIdx) => {
        const sc = record.scores[`${sIdx}/${eIdx}`];
        if (!sc || (sec.phase && sec.phase !== 'vocab')) return;
        const rating: SrsSignal['rating'] =
          sc.value >= Math.min(95, passThreshold + 12)
            ? 'easy'
            : sc.value >= passThreshold
              ? 'good'
              : (sc.attempts ?? 1) >= 2
                ? 'again'
                : 'hard';
        const key = ex.itemId || ex.ja;
        if (!map.has(key)) {
          map.set(key, {
            ...(ex.itemId ? { id: ex.itemId } : {}),
            term: ex.ja.slice(0, 80),
            reading: ex.kana.slice(0, 120),
            meaningZh: ex.zh.slice(0, 120),
            kind: 'vocab',
            rating,
            note: `跟读 ${sc.value}% · ${sc.hint}`.slice(0, 220),
          });
        }
      });
    });
    material.sections.forEach((s, si) =>
      s.exercises?.forEach((q, qi) => {
        const key = si + '/' + qi;
        if (!q.itemId || record.answers[key] === undefined) return;
        const wrong = record.answers[key] !== 1;
        const corrected = Boolean(record.errors?.[key]);
        if (!wrong && !corrected && map.has(q.itemId)) return;
        map.set(q.itemId, {
          id: q.itemId,
          kind: q.itemId.startsWith('gr-') ? 'grammar' : 'vocab',
          term: q.accept[0].slice(0, 100),
          rating: wrong ? 'again' : corrected ? 'hard' : 'good',
          note: (q.prompt.ja + ' · ' + q.prompt.zh).slice(0, 220),
        });
      }),
    );
    if (!guided && map.size === 0 && material.unitId) {
      map.set(material.title, {
        term: material.title.slice(0, 80),
        kind: 'grammar',
        rating: gateEval.decision === 'PASS' ? 'good' : 'hard',
        note: gateEval.summary.slice(0, 200),
      });
    }
    return Array.from(map.values()).slice(0, 30);
  }, [
    record.turns,
    record.scores,
    record.errors,
    record.answers,
    guided,
    material,
    passThreshold,
    gateEval,
  ]);

  const nextLesson =
    material.unitId && (material.part ?? 1) < (material.partCount ?? 1)
      ? { unitId: material.unitId, part: (material.part ?? 1) + 1 }
      : workspace?.units
          ?.filter((u) => u.order > 0)
          .find((u, i, units) => i > 0 && units[i - 1].unit_id === material.unitId);
  const nextUnit =
    nextLesson && ('unitId' in nextLesson ? nextLesson : { unitId: nextLesson.unit_id, part: 1 });
  const openNext = async () => {
    if (!nextUnit) return;
    try {
      const next = await fetchWorkspaceUnit(nextUnit.unitId, undefined, nextUnit.part);
      await openWorkspaceUnitLesson({
        unitId: next.unit.unit_id,
        title: next.unit.title,
        outlineText: next.outlineText,
        material: next.instantLesson,
      });
    } catch (e) {
      setError(message(e));
    }
  };

  const archiveToSrs = (advanceNextUnit: boolean) => {
    if (taskRef.current) return;
    stopVoice();
    setError('');
    const ctl = new AbortController();
    taskRef.current = ctl;
    setBusy('archiving');
    void (async () => {
      try {
        const advanceUnit = advanceNextUnit ? nextUnit?.unitId : undefined;
        const res = await archiveLessonToSrs(
          {
            unitId: material.unitId,
            lessonTitle: material.title,
            decision: gateEval.decision,
            weakPoints: gateEval.weakPoints,
            signals: collectArchiveSignals(),
            advanceUnit,
            advancePart: advanceUnit ? nextUnit?.part : undefined,
            summaryLine: `学习 ${formatTimer(elapsedSec)} · 随堂题 ${gateEval.metrics.quizRight}/${gateEval.metrics.quizTotal} · 跟读达标 ${gateEval.metrics.pronPassed}/${gateEval.metrics.pronAttempted} · 师生互动 ${gateEval.metrics.turnsCount} 轮`,
          },
          ctl.signal,
        );
        ctl.signal.throwIfAborted();
        await updateLesson(record.id, (v) => {
          v.archivedAt = res.today;
        });
        setArchiveNotice(
          `已同步艾宾浩斯账本（入账 ${res.recorded} 项），并写入课后复盘 ${res.logPath}。`,
        );
        refreshWorkspace();
      } catch (e) {
        if (!ctl.signal.aborted) setError(message(e));
      } finally {
        if (taskRef.current === ctl) {
          taskRef.current = null;
          setBusy('');
        }
      }
    })();
  };

  const endClassForReport = () => {
    stopVoice();
    cancelTask();
    void saveRecord((v) => {
      v.finished = true;
    });
  };

  const startRemediation = () => {
    const practiceIdx = guided
      ? material.sections.findIndex((s, i) => s.phase !== 'warmup' && !phaseDone(s, i))
      : material.sections.findIndex((s) => s.kind === 'practice');
    const targetStep =
      practiceIdx >= 0 ? practiceIdx : Math.max(0, material.sections.length - (guided ? 2 : 1));
    void saveRecord((v) => {
      v.remediationRounds = (v.remediationRounds ?? 0) + 1;
      v.finished = false;
      v.step = targetStep;
    });
    goToStep(targetStep, { forceEnterCall: true, forceReload: true });
  };

  const focusExampleOnStage = useCallback(
    (idx: number) => {
      if (!block.examples.length) return;
      cancelTask();
      stopVoice();
      const safeIdx =
        ((idx % block.examples.length) + block.examples.length) % block.examples.length;
      const nextCard = defaultFocusCardForSection(block, safeIdx);
      if (nextCard.kind === 'board' && nextCard.ja) nextCard.kind = 'shadow';
      const nextTarget = getShadowTarget(nextCard, block);
      setAdHocScore(null);
      setLiveCard(nextCard);
      setManualMode(undefined);
      if (nextTarget) {
        const nextZh = nextCard.zh || block.examples[safeIdx]?.zh || '';
        const promptJa =
          nextCard.kind === 'vocab'
            ? `次は「${nextTarget}」です。声に出して読んでみましょう。`
            : `次は「${nextTarget}」を読んでみましょう。`;
        const promptZh =
          nextCard.kind === 'vocab'
            ? `下一个词是「${nextTarget}」${nextZh ? `（${nextZh}）` : ''}，请读一遍。`
            : `下一句是「${nextTarget}」${nextZh ? `（${nextZh}）` : ''}，请跟读一遍。`;
        setLiveUtterance({
          ja: promptJa,
          zh: promptZh,
          segments: [{ ja: promptJa, zh: promptZh }],
          speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
        });
        if (voice) {
          play([{ lang: 'ja', text: nextTarget }]);
        }
      }
    },
    [block, cancelTask, isJaOnly, play, stopVoice, voice],
  );

  const shadowTarget = getShadowTarget(liveCard, block);
  const matchedCardIdx = findMatchingExampleIndex(liveCard, block);
  const currentExampleIdx = matchedCardIdx >= 0 ? matchedCardIdx : 0;
  const currentCardScore =
    matchedCardIdx >= 0
      ? record.scores[`${step}/${matchedCardIdx}`]
      : adHocScore && adHocScore.ja === shadowTarget
        ? adHocScore
        : undefined;
  const pickedQuiz = record.answers[String(step)];

  const orbState =
    busy === 'listening'
      ? 'listening'
      : busy === 'transcribing' || busy === 'thinking' || busy === 'scoring'
        ? 'thinking'
        : playing
          ? 'speaking'
          : 'idle';

  const orbStatusText =
    busy === 'listening'
      ? micMode === 'shadow'
        ? `正在听你跟读「${shadowTarget}」… 松开空格或再点结束`
        : '正在听你说… 松开空格或再点发送'
      : busy === 'transcribing'
        ? '正在转写你的语音…'
        : busy === 'scoring'
          ? '正在比对日语音素…'
          : busy === 'thinking'
            ? '老师正在组织回应…'
            : playing
              ? '老师正在讲课 · 按空格或点麦克风可随时插话'
              : micMode === 'shadow' && canShadowCard
                ? `轮到你跟读「${shadowTarget}」· 按住空格或点下方麦克风`
                : '轮到你开口 · 按住空格或点麦克风直接说';

  const phases = (
    <div className="jp-phase-dots" role="navigation" aria-label="本课进度">
      {material.sections.map((s, i) => {
        const active = i === step && !record.finished;
        const done = phaseDone(s, i);
        return (
          <button
            key={i}
            type="button"
            className={`jp-phase-dot ${active ? 'is-active' : ''} ${done ? 'is-done' : ''}`}
            title={`${i + 1}. ${kinds[s.kind]} · ${s.title}`}
            aria-current={active ? 'step' : undefined}
            onClick={() => goToStep(i)}
          >
            {s.phase ? PHASE_NAMES[i] : kinds[s.kind]}
            {!inCall && s.durationMinutes && <small>{s.durationMinutes}′</small>}
          </button>
        );
      })}
    </div>
  );
  const notes = (
    <button type="button" className="jp-plain" onClick={() => setShowDrawer(true)}>
      <NotebookText size={14} />
      课堂笔记 ({record.turns.length})
    </button>
  );
  function skipWarmup() {
    if (!guided && !inCall) return startLiveClass(true);
    const today = getLocalTodayString();
    const stored = loadDailyState();
    const updated = {
      ...stored,
      lastDate: today,
      warmupDoneDate: today,
      classesTodayCount: inCall
        ? stored.classesTodayCount
        : stored.lastDate === today
          ? stored.classesTodayCount + 1
          : 1,
    };
    saveDailyState(updated);
    setDailyState(updated);
    if (guided) goToStep(1, { forceEnterCall: !inCall });
    else submitStudentText('今天没什么特别的事，我们直接进入本课的核心词汇学习吧。');
  }
  const canSkipWarmup =
    dailyState.warmupDoneDate !== getLocalTodayString() && step === 0 && !record.turns.length;

  return (
    <ReadingProvider key={readingLevel} level={readingLevel}>
      <div className="jp-call-shell">
        {inCall && !record.finished && (
          <div className="jp-call-bar">
            <div className="jp-call-bar-left">
              <div className="jp-unit-pill">
                <span>{material.unitId || '第 ' + (record.index + 1) + ' 课'}</span>
                <strong>{material.title}</strong>
              </div>
              {phases}
            </div>
            <div className="jp-call-bar-right">
              {lastTiming?.llmMs !== undefined && (
                <span
                  className="jp-latency-pill"
                  title={`上轮大模型总耗时 ${lastTiming.llmMs}ms（共 ${lastTiming.attempts ?? 1} 次请求 · 思考模式：${lastTiming.thinkingMode ?? 'default'}）`}
                >
                  {(lastTiming.llmMs / 1000).toFixed(1)}s
                </span>
              )}
              <ReadingControls />
              <span className="jp-call-timer">
                <Clock size={13} />
                {formatTimer(elapsedSec)} / {material.durationMinutes ?? 60} 分
              </span>
              {notes}
              <button type="button" className="jp-plain jp-end-btn" onClick={endClassForReport}>
                <PhoneOff size={14} />
                下课复盘
              </button>
            </div>
          </div>
        )}

        {/* Main Centered Stage */}
        <main className="jp-call-main">
          {record.finished ? (
            <section className="jp-summary jp-call-summary">
              <div className="jp-gate-header">
                <span className={`jp-summary-check is-${gateEval.decision.toLowerCase()}`}>
                  {gateEval.decision === 'HOLD' ? <AlertTriangle size={20} /> : <Check size={20} />}
                </span>
                <div>
                  <p className="jp-kicker">课末及格判断与放行决策</p>
                  <h2>
                    {gateEval.decision === 'PASS'
                      ? 'PASS · 本课已通过'
                      : gateEval.decision === 'CONDITIONAL_PASS'
                        ? 'CONDITIONAL_PASS · 基础巩固'
                        : 'HOLD · 本课尚未完成'}
                  </h2>
                </div>
              </div>

              <p className="jp-gate-summary">{gateEval.summary}</p>
              {guided && (
                <p>
                  本次累计 {formatTimer(elapsedSec)} · 完成 {gateEval.metrics.teacherPassedSteps} /
                  7 个阶段 · 纠错 {Object.keys(record.errors ?? {}).length} 题
                </p>
              )}

              <div className="jp-dim-grid">
                <div className={`jp-dim-card is-${gateEval.dimensions.comprehension}`}>
                  <small>核心理解与随堂测（40%）</small>
                  <strong>
                    {gateEval.metrics.quizRight} / {gateEval.metrics.quizTotal} 题答对
                  </strong>
                  <span>状态：{gateEval.dimensions.comprehension}</span>
                </div>
                <div className={`jp-dim-card is-${gateEval.dimensions.pronunciation}`}>
                  <small>语音跟读准备度（30%）</small>
                  <strong>
                    {gateEval.metrics.pronAttempted
                      ? gateEval.metrics.pronPassed +
                        ' / ' +
                        gateEval.metrics.pronAttempted +
                        ' 句达标'
                      : '未采集录音'}
                  </strong>
                  <span>
                    过关线 {gateEval.passThreshold}% · {gateEval.dimensions.pronunciation}
                  </span>
                </div>
                <div className={`jp-dim-card is-${gateEval.dimensions.communication}`}>
                  <small>情景交际输出（30%）</small>
                  <strong>
                    {gateEval.metrics.turnsCount} 轮{guided ? '独立表达' : '语音互动'}
                  </strong>
                  <span>完成 {gateEval.metrics.teacherPassedSteps} 个环节</span>
                </div>
              </div>

              {gateEval.weakPoints.length > 0 && (
                <div className="jp-weak-summary">
                  <h3>本次标出的薄弱与注意点</h3>
                  <ul>
                    {gateEval.weakPoints.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {archiveNotice && (
                <p className="jp-archive-ok" role="status">
                  <CheckCircle2 size={15} /> {archiveNotice}
                </p>
              )}

              <div className="jp-actions">
                {gateEval.decision === 'HOLD' && (record.remediationRounds ?? 0) < 2 && (
                  <button type="button" className="jp-primary" onClick={startRemediation}>
                    <RefreshCw size={15} />
                    进入 2 分钟微补救（第 {(record.remediationRounds ?? 0) + 1}/2 轮）
                  </button>
                )}
                {!isSharedClassroom() &&
                  workspace?.available &&
                  (!guided || (gateEval.decision !== 'HOLD' && !record.archivedAt)) && (
                    <button
                      type="button"
                      className={gateEval.decision === 'HOLD' ? '' : 'jp-primary'}
                      disabled={!!busy}
                      onClick={() => archiveToSrs(gateEval.decision === 'PASS')}
                    >
                      {busy === 'archiving' ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <Save size={15} />
                      )}
                      {record.archivedAt
                        ? '再次同步艾宾浩斯账本'
                        : '归档到艾宾浩斯账本（同步 SRS & 薄弱点）'}
                    </button>
                  )}
                {notes}
                <button
                  type="button"
                  onClick={() =>
                    goToStep(guided ? step : 0, { forceEnterCall: true, forceReload: true })
                  }
                >
                  回到课堂继续练
                </button>
                {nextUnit && gateEval.decision === 'PASS' && (
                  <button
                    type="button"
                    className="jp-primary"
                    disabled={!!busy}
                    onClick={() => void openNext()}
                  >
                    继续 {nextUnit.unitId} 第 {nextUnit.part} 课
                  </button>
                )}
              </div>
            </section>
          ) : !inCall ? (
            /* Pre-call serene lobby */
            <section className="jp-call-lobby">
              <div className="jp-orb is-idle" aria-hidden="true">
                <div className="jp-orb-ring" />
                <div className="jp-orb-core">
                  <Headphones size={34} />
                </div>
              </div>
              <p className="jp-kicker">
                {material.unitId ? 'JLPT ' + material.unitId : course.plan.title} ·{' '}
                {material.durationMinutes || 60} 分钟
                {' · '}
                {isJaOnly ? '全日语授课' : '中日双语'}
              </p>
              <h1>{material.title}</h1>
              <p className="jp-lobby-sub">
                {material.goals[0]}
                {activeDueReviews.length > 0 && ' · 到期复习 ' + activeDueReviews.length + ' 项'}
              </p>
              {phases}
              {guided && (
                <p className="jp-lobby-sub">
                  {material.goals[1] && material.goals[1] + ' · '}
                  {material.sections.reduce((n, s) => n + (s.exercises?.length || 0), 0)}{' '}
                  道练习和测验
                </p>
              )}
              {local && voicePrefs.engine === 'local' && gpuWarmState.status !== 'idle' && (
                <p
                  className={`jp-lobby-gpu-badge ${gpuWarmState.status === 'warming' ? 'is-warming' : 'is-ready'}`}
                  role="status"
                >
                  {gpuWarmState.status === 'warming' ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      正在准备 {gpuWarmState.label} 语音，可先上课
                    </>
                  ) : (
                    <>
                      <Check size={13} />
                      {gpuWarmState.label} 语音已就绪
                    </>
                  )}
                </p>
              )}
              <div className="jp-lobby-cta-row">
                <button
                  type="button"
                  className="jp-call-start-btn"
                  onClick={() => startLiveClass(false)}
                >
                  <PhoneCall size={18} />
                  {record.turns.length > 0 ? '继续一对一上课' : '开始一对一上课'}
                </button>
                {canSkipWarmup && (
                  <button type="button" className="jp-plain" onClick={skipWarmup}>
                    跳过破冰，直接学词
                  </button>
                )}
              </div>
              <p className="jp-lobby-tip">
                {canSkipWarmup && '今天先聊两句日常。'}
                {local ? (
                  <>
                    点麦克风说话，或按住 <kbd>Space</kbd>，松开发送。
                  </>
                ) : (
                  '开课后可打字回答。'
                )}
              </p>
              <div className="jp-lobby-tools">
                <ReadingControls />
                {notes}
              </div>
            </section>
          ) : (
            /* Active 1-on-1 Live Voice Call Stage */
            <section className="jp-call-stage">
              {/* Teacher Presence Orb */}
              <div className="jp-orb-wrap">
                <button
                  type="button"
                  className={`jp-orb is-${orbState}`}
                  aria-label={playing ? '停止老师说话' : '重听老师这一句'}
                  onClick={() => {
                    if (playing) stopVoice();
                    else if (liveUtterance) speakUtterance(liveUtterance);
                  }}
                >
                  <span className="jp-orb-ring" />
                  <span className="jp-orb-ring is-outer" />
                  <span className="jp-orb-core">
                    {busy === 'listening' ? (
                      <Mic size={30} />
                    ) : busy === 'thinking' || busy === 'transcribing' || busy === 'scoring' ? (
                      <Loader2 size={28} className="animate-spin" />
                    ) : playing ? (
                      <Volume2 size={30} />
                    ) : (
                      <Headphones size={28} />
                    )}
                  </span>
                </button>
                <span className="jp-orb-status">{orbStatusText}</span>
              </div>

              {/* Live Synchronized Bilingual Subtitle Stage */}
              {isJaOnly ? (
                <div className="jp-subtitle-box is-immersion" aria-live="polite">
                  <div className="jp-sub-toolbar">
                    <span className={`jp-live-pill ${playing ? 'is-speaking' : ''}`}>
                      <span className="jp-live-dot" />
                      {playing ? '实时朗读 · 逐句对照翻译' : '全日语授课 · 实时中文对照'}
                    </span>
                    <div className="jp-sub-toolbar-actions">
                      <button
                        type="button"
                        className="jp-chip-btn"
                        onClick={() =>
                          onUpdateVoicePrefs({
                            ...voicePrefs,
                            showLiveTranslation: voicePrefs.showLiveTranslation === false,
                          })
                        }
                      >
                        {voicePrefs.showLiveTranslation === false ? (
                          <>
                            <Eye size={12} /> 显示中文对照
                          </>
                        ) : (
                          <>
                            <EyeOff size={12} /> 隐藏译文练听力
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                  {liveUtterance?.studentEcho && (
                    <p className="jp-student-echo">你刚才说：{liveUtterance.studentEcho}</p>
                  )}
                  {liveUtterance ? (
                    <>
                      <div className="jp-sub-segments">
                        {alignBilingualSegments(
                          liveUtterance.ja,
                          liveUtterance.zh,
                          liveUtterance.segments,
                        ).map((seg, idx) => {
                          const isActive = playing && activeSegIdx === idx;
                          const isSpoken = playing && activeSegIdx > idx;
                          const isUpcoming = playing && activeSegIdx >= 0 && activeSegIdx < idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              className={`jp-sub-row ${isActive ? 'is-active' : ''} ${
                                isSpoken ? 'is-spoken' : ''
                              } ${isUpcoming ? 'is-upcoming' : ''}`}
                              title="点击单独重听这一句日语"
                              onClick={() => {
                                if (!seg.ja.trim()) return;
                                play([{ lang: 'ja', text: seg.ja, segmentIndex: idx }], () =>
                                  setActiveSegIdx(idx),
                                );
                              }}
                            >
                              {seg.ja && (
                                <span className="jp-sub-row-ja" lang="ja">
                                  {isActive && <Volume2 size={14} className="jp-sub-row-wave" />}
                                  <JapaneseText text={seg.ja} />
                                </span>
                              )}
                              {voicePrefs.showLiveTranslation !== false && seg.zh && (
                                <span className="jp-sub-row-zh">{seg.zh}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {liveUtterance.correction && (
                        <p className="jp-sub-correction">
                          <b>小纠偏</b> · {liveUtterance.correction}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="jp-sub-zh">老师已就位，正在准备全日语开场…</p>
                  )}
                </div>
              ) : (
                <div className="jp-subtitle-box" aria-live="polite">
                  {liveUtterance?.studentEcho && (
                    <p className="jp-student-echo">你刚才说：{liveUtterance.studentEcho}</p>
                  )}
                  {liveUtterance ? (
                    <>
                      {liveUtterance.ja && (
                        <p className="jp-sub-ja" lang="ja">
                          <JapaneseText text={liveUtterance.ja} />
                        </p>
                      )}
                      <p className="jp-sub-zh">{liveUtterance.zh}</p>
                      {liveUtterance.correction && (
                        <p className="jp-sub-correction">
                          <b>小纠偏</b> · {liveUtterance.correction}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="jp-sub-zh">老师已就位，正在准备这一步的讲解…</p>
                  )}
                </div>
              )}

              {guided && (
                <div className="jp-study-status">
                  <div>
                    <strong>
                      {step + 1} · {block.title}
                    </strong>
                    <span>
                      {formatTimer(clock[step] ?? 0)} / {block.durationMinutes} 分
                    </span>
                    <span>
                      {Math.min(study.completed, study.minimum)} / {study.minimum} 项
                    </span>
                    <b>
                      {
                        {
                          support: '分步提示',
                          transfer: '迁移加练',
                          compact: '聚焦重点',
                          normal: '常规练习',
                        }[study.mode]
                      }
                    </b>
                  </div>
                  <progress max={study.minimum} value={study.completed} aria-label="本阶段进度" />
                  {block.phase === 'roleplay' && !study.ready && (
                    <p>当前任务 · {block.examples[study.completed]?.zh}</p>
                  )}
                  {study.extension && (
                    <p>进度较快，继续练习 · {study.pacing.instruction.split('加练 ').pop()}</p>
                  )}
                  {localPractice && (
                    <p>本地自练 · 客观题可自动判分，自由表达保留作答，待老师确认。</p>
                  )}
                </div>
              )}
              {block.exercises ? (
                <div className="jp-focus-card is-quiz">
                  <DrillPanel
                    key={step}
                    section={block}
                    step={step}
                    answers={record.answers}
                    errors={record.errors || {}}
                    busy={!!busy}
                    read={(ja) => play([{ lang: 'ja', text: ja }])}
                    onAdvance={(index, question) => {
                      stopVoice();
                      drillItem.current = index;
                      setLiveUtterance(
                        question.testsReading
                          ? { ja: '読み方を書いてください。', zh: question.prompt.zh }
                          : question.prompt,
                      );
                    }}
                    record={async (key, correct, q, student) => {
                      const sequence = turnSeqRef.current;
                      drillItem.current = Number(key.split('/')[1]);
                      stopVoice();
                      recordActivity({
                        language: 'ja',
                        kind: 'answer',
                        title: material.title + ' · ' + block.title,
                        items: [
                          {
                            prompt: [q.prompt.ja, q.prompt.zh].join(' '),
                            student,
                            expected: q.accept.join(' / '),
                            correct,
                            teacher: q.explanation,
                          },
                        ],
                      });
                      await saveRecord((v) => {
                        v.answers[key] = correct ? 1 : 0;
                        if (!correct) {
                          v.errors ??= {};
                          v.errors[key] = (v.errors[key] ?? 0) + 1;
                        }
                      });
                      if (turnSeqRef.current !== sequence || stateRef.current.step !== step) return;
                      const feedback = {
                        ja: correct ? '正解です。' : 'もう一度考えてみましょう。',
                        zh: q.explanation,
                      };
                      setLiveUtterance(feedback);
                      speakUtterance(feedback);
                    }}
                  />
                </div>
              ) : (
                /* Single Focused Dynamic Card */
                <div className={`jp-focus-card is-${liveCard.kind}`}>
                  <div className="jp-focus-head">
                    <span className="jp-focus-badge">
                      {liveCard.kind === 'warmup'
                        ? '今日破冰 · 日常闲聊学日语'
                        : liveCard.kind === 'vocab'
                          ? '核心词汇精讲'
                          : liveCard.kind === 'shadow'
                            ? `点名跟读 · 达标线 ${passThreshold}%`
                            : liveCard.kind === 'quiz'
                              ? '随堂小测'
                              : liveCard.kind === 'roleplay'
                                ? '情景对练'
                                : '当前板书'}
                    </span>
                    <div className="jp-focus-head-actions">
                      {shadowTarget && liveCard.kind !== 'warmup' && liveCard.kind !== 'quiz' && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => play([{ lang: 'ja', text: shadowTarget }])}
                        >
                          <Play size={12} /> {liveCard.kind === 'vocab' ? '听单词' : '听示范'}
                        </button>
                      )}
                      {liveCard.kind === 'vocab' && liveCard.collocationJa && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => play([{ lang: 'ja', text: liveCard.collocationJa! }])}
                        >
                          <Play size={12} /> 听搭配
                        </button>
                      )}
                      {liveCard.kind === 'vocab' && liveCard.collocationJa && local && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => {
                            const targetJa = liveCard.collocationJa!;
                            setAdHocScore(null);
                            setLiveCard({
                              kind: 'shadow',
                              title: '搭配跟读',
                              ja: targetJa,
                              kana: liveCard.collocationKana,
                              zh: liveCard.collocationZh || liveCard.zh,
                              tip: '先听示范，再按住空格或点麦克风跟读这句搭配。',
                            });
                            setLiveUtterance({
                              ja: `「${targetJa}」と言ってみましょう。`,
                              zh: `试着跟读这句搭配：「${targetJa}」${liveCard.collocationZh ? `（${liveCard.collocationZh}）` : ''}。`,
                              segments: [
                                {
                                  ja: `「${targetJa}」と言ってみましょう。`,
                                  zh: `试着跟读这句搭配：「${targetJa}」${liveCard.collocationZh ? `（${liveCard.collocationZh}）` : ''}。`,
                                },
                              ],
                              speakOrder: isJaOnly ? 'ja_first' : 'zh_first',
                            });
                            setManualMode(undefined);
                            if (voice) play([{ lang: 'ja', text: targetJa }]);
                          }}
                        >
                          <Mic size={12} /> 跟读搭配
                        </button>
                      )}
                      {liveCard.kind === 'board' && shadowTarget && local && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => {
                            stopVoice();
                            setAdHocScore(null);
                            setLiveCard({
                              ...liveCard,
                              kind: 'shadow',
                              ja: shadowTarget,
                            });
                            setLiveUtterance({
                              ja: '「' + shadowTarget + '」を読んでください。',
                              zh: '请跟读「' + shadowTarget + '」。',
                              responseMode: 'shadow',
                            });
                            setManualMode(undefined);
                            if (voice) play([{ lang: 'ja', text: shadowTarget }]);
                          }}
                        >
                          <Mic size={12} /> 跟读这句
                        </button>
                      )}
                      {block.check && liveCard.kind !== 'quiz' && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => {
                            stopVoice();
                            setAdHocScore(null);
                            setLiveCard({
                              kind: 'quiz',
                              title: '随堂小测',
                              ja: block.question.ja,
                              zh: block.question.zh,
                            });
                            setLiveUtterance({ ...block.question, responseMode: 'chat' });
                            setManualMode(undefined);
                          }}
                        >
                          去做随堂小测
                        </button>
                      )}
                      {liveCard.kind === 'quiz' && block.examples.length > 0 && (
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() => {
                            stopVoice();
                            setAdHocScore(null);
                            focusExampleOnStage(0);
                          }}
                        >
                          切回例句跟读
                        </button>
                      )}
                      {liveCard.kind !== 'warmup' &&
                        liveCard.kind !== 'vocab' &&
                        (liveCard.ja || liveUtterance?.ja) && (
                          <button
                            type="button"
                            className="jp-chip-btn"
                            disabled={!!busy}
                            onClick={() =>
                              submitStudentText(
                                `刚才这句「${liveCard.ja || liveUtterance?.ja}」里有我没学过的生词，请帮我挑出超出当前级别或不常见的 1–2 个词，用简单中文单独教读音和意思，并贴出 vocab 词汇卡带我先读顺。`,
                                'explain_unknown_words',
                              )
                            }
                          >
                            有生词？
                          </button>
                        )}
                      {(liveCard.kind === 'shadow' || liveCard.kind === 'vocab') &&
                        block.examples.length > 1 && (
                          <button
                            type="button"
                            className="jp-chip-btn"
                            disabled={!!busy}
                            onClick={() => focusExampleOnStage(currentExampleIdx + 1)}
                          >
                            {liveCard.kind === 'vocab' ? '下一个词' : '换下一句'}
                          </button>
                        )}
                    </div>
                  </div>

                  {liveCard.kind !== 'warmup' && liveCard.title && (
                    <h3 className="jp-focus-title">{liveCard.title}</h3>
                  )}

                  {liveCard.kind === 'warmup' ? (
                    <div className="jp-focus-warmup">
                      {liveCard.zh && <p className="jp-focus-zh">{liveCard.zh}</p>}
                      {liveCard.tip && <p className="jp-focus-tip">{liveCard.tip}</p>}
                      <div className="jp-warmup-starters">
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() =>
                            submitStudentText('今天吃了一顿挺好吃的饭，想学怎么用日语聊吃饭。')
                          }
                        >
                          聊聊今天吃了啥
                        </button>
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={() =>
                            submitStudentText(
                              '今天有点忙有点累，想学两句平时吐槽或放松的日常日语。',
                            )
                          }
                        >
                          聊聊今天心情/日常
                        </button>
                        <button
                          type="button"
                          className="jp-chip-btn"
                          disabled={!!busy}
                          onClick={skipWarmup}
                        >
                          直接开始学词 →
                        </button>
                      </div>
                    </div>
                  ) : liveCard.kind === 'vocab' ? (
                    <div className="jp-focus-vocab">
                      <div className="jp-vocab-headword">
                        <strong lang="ja">
                          <JapaneseText
                            text={liveCard.word || liveCard.ja || ''}
                            kana={liveCard.kana}
                          />
                        </strong>
                        {!inlineReadings &&
                          liveCard.kana &&
                          liveCard.kana !== (liveCard.word || liveCard.ja) && (
                            <span lang="ja">{liveCard.kana}</span>
                          )}
                      </div>
                      {liveCard.zh && <p className="jp-focus-zh">{liveCard.zh}</p>}
                      {liveCard.collocationJa && (
                        <div className="jp-vocab-collocation">
                          <small>极简搭配</small>
                          <p lang="ja">
                            <JapaneseText
                              text={liveCard.collocationJa}
                              kana={liveCard.collocationKana}
                            />
                          </p>
                          {!inlineReadings && liveCard.collocationKana && (
                            <span lang="ja">{liveCard.collocationKana}</span>
                          )}
                          {liveCard.collocationZh && <em>{liveCard.collocationZh}</em>}
                        </div>
                      )}
                      {liveCard.tip && <p className="jp-focus-tip">{liveCard.tip}</p>}
                    </div>
                  ) : liveCard.kind === 'quiz' && block.check ? (
                    <div className="jp-focus-quiz">
                      <p className="jp-focus-ja" lang="ja">
                        <JapaneseText text={block.question.ja} />
                      </p>
                      <p className="jp-focus-zh">{block.question.zh}</p>
                      <div className="jp-choices">
                        {block.check.choices.map((c, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={!!busy}
                            aria-pressed={pickedQuiz === idx}
                            className={
                              pickedQuiz === idx
                                ? idx === block.check!.correct
                                  ? 'is-right'
                                  : 'is-wrong'
                                : ''
                            }
                            onClick={() => chooseQuizOption(idx)}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {liveCard.ja && (
                        <p className="jp-focus-ja" lang="ja">
                          <JapaneseText text={liveCard.ja} kana={liveCard.kana} />
                        </p>
                      )}
                      {!inlineReadings && liveCard.kana && (
                        <p className="jp-focus-kana" lang="ja">
                          {liveCard.kana}
                        </p>
                      )}
                      {liveCard.zh && <p className="jp-focus-zh">{liveCard.zh}</p>}
                      {liveCard.tip && <p className="jp-focus-tip">{liveCard.tip}</p>}
                    </>
                  )}

                  {(liveCard.kind === 'shadow' || liveCard.kind === 'vocab') &&
                    currentCardScore && (
                      <div
                        className={`jp-focus-score ${
                          currentCardScore.value >= passThreshold ? 'is-pass' : 'is-retry'
                        }`}
                      >
                        <strong>
                          音素匹配 {currentCardScore.value}%（
                          {currentCardScore.value >= passThreshold
                            ? '已达标'
                            : `目标 ${passThreshold}%`}
                          ）
                        </strong>
                        <span>{currentCardScore.hint}</span>
                      </div>
                    )}
                </div>
              )}
              {guided && study.ready && (
                <div className="jp-study-actions">
                  {study.extension && (
                    <button
                      type="button"
                      className="jp-primary"
                      disabled={!!busy}
                      onClick={() =>
                        void callTeacherEvent({
                          eventType: 'next_step',
                          studentPrompt: study.pacing.instruction,
                          historyStudentLabel: null,
                          fallback: () => ({
                            card: {
                              kind: 'board',
                              title: '迁移加练',
                              zh: study.pacing.instruction,
                            },
                            utterance: {
                              ja: 'もう一度、自分の言葉で言ってみましょう。',
                              zh: study.pacing.instruction,
                            },
                          }),
                        })
                      }
                    >
                      换个场景加练
                    </button>
                  )}
                  {step + 1 < material.sections.length ? (
                    <button
                      type="button"
                      className={study.extension ? 'jp-plain' : 'jp-primary'}
                      disabled={!!busy}
                      onClick={() => goToStep(step + 1)}
                    >
                      进入{PHASE_NAMES[step + 1]} <ArrowRight size={14} />
                    </button>
                  ) : (
                    <button type="button" className="jp-primary" onClick={endClassForReport}>
                      查看本课复盘
                    </button>
                  )}
                </div>
              )}
              {/* Contextual Hint / Next-Step Pill */}
              {liveUtterance?.hint && (
                <button
                  type="button"
                  className="jp-call-pill-tip"
                  onClick={() => {
                    setDraft(liveUtterance.hint || '');
                    setShowTextInput(true);
                    window.setTimeout(() => textInputRef.current?.focus(), 30);
                  }}
                >
                  <Lightbulb size={13} /> 参考开口：{liveUtterance.hint}（可直接照着说，或点我填入）
                </button>
              )}

              {!guided && liveUtterance?.readyForNext && step + 1 < material.sections.length && (
                <button
                  type="button"
                  className="jp-call-advance-pill"
                  disabled={!!busy}
                  onClick={() => goToStep(step + 1)}
                >
                  <CheckCircle2 size={14} />
                  {liveUtterance.readyReason || '这一步已经练顺了'} · 进入下一环节{' '}
                  <ArrowRight size={14} />
                </button>
              )}

              {softNotice && <p className="jp-soft-notice">{softNotice}</p>}
              {voiceError && (
                <p className="jp-error" role="alert">
                  语音播报提示：{voiceError}
                </p>
              )}
              {error && (
                <p className="jp-error" role="alert">
                  {error}{' '}
                  <button type="button" className="jp-plain" onClick={settings}>
                    模型设置
                  </button>
                </p>
              )}
            </section>
          )}
        </main>

        {/* Bottom Voice-Call Control Dock */}
        {inCall && !record.finished && (
          <footer className="jp-call-dock">
            {showTextInput && (
              <form className="jp-dock-textform" onSubmit={handleTextSubmit}>
                {local && (
                  <div
                    className="jp-dictate-append-group"
                    role="group"
                    aria-label="分段语音追加输入"
                    title="无需打字：分段点「+中」「+日」依次口述并自动拼接到输入框，拼好整句后一键发送"
                  >
                    <button
                      type="button"
                      className={`jp-dictate-pill ${appendDictateLang === 'zhja' && busy === 'listening' ? 'is-recording' : ''}`}
                      disabled={
                        !!busy && !(appendDictateLang === 'zhja' && busy === 'listening' && canStop)
                      }
                      onClick={() => toggleAppendDictation('zhja')}
                      title="一口气中日混说（Fun-ASR-Nano CPU 引擎）追加到输入框（再点结束录音）"
                    >
                      {appendDictateLang === 'zhja' && busy === 'listening' ? (
                        <>
                          <Square size={12} /> 停·混
                        </>
                      ) : appendDictateLang === 'zhja' && busy === 'transcribing' ? (
                        <>
                          <Loader2 size={12} className="animate-spin" /> 混说…
                        </>
                      ) : (
                        <>
                          <Mic size={13} /> +混说
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`jp-dictate-pill ${appendDictateLang === 'zh' && busy === 'listening' ? 'is-recording' : ''}`}
                      disabled={
                        !!busy && !(appendDictateLang === 'zh' && busy === 'listening' && canStop)
                      }
                      onClick={() => toggleAppendDictation('zh')}
                      title="说一段中文追加到输入框（再点结束本段录音）"
                    >
                      {appendDictateLang === 'zh' && busy === 'listening' ? (
                        <>
                          <Square size={12} /> 停·中
                        </>
                      ) : appendDictateLang === 'zh' && busy === 'transcribing' ? (
                        <>
                          <Loader2 size={12} className="animate-spin" /> 识中…
                        </>
                      ) : (
                        <>
                          <Mic size={13} /> +中
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`jp-dictate-pill ${appendDictateLang === 'ja' && busy === 'listening' ? 'is-recording' : ''}`}
                      disabled={
                        !!busy && !(appendDictateLang === 'ja' && busy === 'listening' && canStop)
                      }
                      onClick={() => toggleAppendDictation('ja')}
                      title="说一段日语（Parakeet-JA 引擎）追加到输入框（再点结束本段录音）"
                    >
                      {appendDictateLang === 'ja' && busy === 'listening' ? (
                        <>
                          <Square size={12} /> 停·日
                        </>
                      ) : appendDictateLang === 'ja' && busy === 'transcribing' ? (
                        <>
                          <Loader2 size={12} className="animate-spin" /> 识日…
                        </>
                      ) : (
                        <>
                          <Mic size={13} /> +日
                        </>
                      )}
                    </button>
                  </div>
                )}
                <input
                  ref={textInputRef}
                  aria-label="课堂输入"
                  type="text"
                  value={draft}
                  maxLength={1000}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleTextKeyDown}
                  placeholder={
                    local
                      ? '分段口述或打字，回车发送'
                      : '输入日语回答或用中文向老师提问，按回车直接发送…'
                  }
                  disabled={!!busy && !appendDictateLang}
                />
                <button type="submit" className="jp-primary" disabled={!draft.trim() || !!busy}>
                  <Send size={14} /> 发送
                </button>
                <button
                  type="button"
                  className="jp-icon"
                  aria-label="收起输入框"
                  onClick={() => setShowTextInput(false)}
                >
                  <X size={15} />
                </button>
              </form>
            )}

            {local && !showTextInput && (
              <div className="jp-dock-mode-row">
                {canShadowCard && (
                  <div className="jp-mode-switch" role="group" aria-label="麦克风模式">
                    <button
                      type="button"
                      disabled={!!busy}
                      aria-pressed={!manualMode}
                      className={!manualMode ? 'is-active' : ''}
                      onClick={() => setManualMode(undefined)}
                    >
                      自动{!manualMode && (micMode === 'shadow' ? ' · 跟读' : ' · 对话')}
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      aria-pressed={manualMode === 'shadow'}
                      className={manualMode === 'shadow' ? 'is-active' : ''}
                      onClick={() => setManualMode('shadow')}
                    >
                      跟读评测
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      aria-pressed={manualMode === 'chat'}
                      className={manualMode === 'chat' ? 'is-active' : ''}
                      onClick={() => setManualMode('chat')}
                    >
                      语音对话
                    </button>
                  </div>
                )}
                {(!canShadowCard || micMode === 'chat') && (
                  <div
                    className="jp-mode-switch jp-asr-lang-switch"
                    role="group"
                    aria-label="语音识别语言"
                    title="「中日混说」使用 Fun-ASR-Nano (CPU) 支持一句话中日夹杂；读纯日语短词可切「仅日语」(Parakeet-JA)"
                  >
                    <button
                      type="button"
                      className={asrLang === 'zhja' ? 'is-active' : ''}
                      onClick={() => setAsrLang('zhja')}
                    >
                      中日混说
                    </button>
                    <button
                      type="button"
                      className={asrLang === 'ja' ? 'is-active' : ''}
                      onClick={() => setAsrLang('ja')}
                    >
                      仅日语
                    </button>
                    <button
                      type="button"
                      className={asrLang === 'zh' ? 'is-active' : ''}
                      onClick={() => setAsrLang('zh')}
                    >
                      仅中文
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="jp-dock-controls">
              <div className="jp-dock-side">
                <button
                  type="button"
                  className="jp-dock-mini"
                  disabled={!!busy || !liveUtterance}
                  onClick={() => liveUtterance && speakUtterance(liveUtterance)}
                  title="重听老师刚才的话"
                >
                  <RotateCcw size={16} />
                  <span>重听</span>
                </button>
                <button
                  type="button"
                  className={`jp-dock-mini ${!voice ? 'is-muted' : ''}`}
                  onClick={() => {
                    setVoice(!voice);
                    if (voice) stopVoice();
                  }}
                  title="开关老师语音"
                >
                  {voice ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  <span>{voice ? '语音开' : '已静音'}</span>
                </button>
                <button
                  type="button"
                  className="jp-dock-mini"
                  disabled={!!busy}
                  onClick={() =>
                    submitStudentText(
                      '老师我有点卡壳，能用中文提示一下并给半句开口示范吗？',
                      'hint_request',
                    )
                  }
                  title="卡壳求提示"
                >
                  <Lightbulb size={16} />
                  <span>求提示</span>
                </button>
              </div>

              {/* Central Hero Mic / PTT Button */}
              <div className="jp-dock-center">
                {local ? (
                  <button
                    type="button"
                    className={`jp-mic-hero ${busy === 'listening' ? 'is-recording' : ''} ${
                      micMode === 'shadow' && canShadowCard ? 'is-shadow' : ''
                    }`}
                    disabled={!!busy && !(busy === 'listening' && canStop)}
                    aria-label={
                      busy === 'listening'
                        ? '结束录音'
                        : micMode === 'shadow'
                          ? '跟读评测「' + shadowTarget + '」'
                          : '开始语音对话'
                    }
                    onClick={handlePrimaryMicClick}
                  >
                    {busy === 'listening' && canStop ? (
                      <Square size={22} />
                    ) : busy === 'thinking' || busy === 'transcribing' || busy === 'scoring' ? (
                      <Loader2 size={24} className="animate-spin" />
                    ) : (
                      <Mic size={26} />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="jp-mic-hero"
                    onClick={() => {
                      setShowTextInput(true);
                      window.setTimeout(() => textInputRef.current?.focus(), 30);
                    }}
                  >
                    <Keyboard size={24} />
                  </button>
                )}
                <small className="jp-mic-caption">
                  {busy === 'listening'
                    ? '再点发送（或松开空格）'
                    : local
                      ? micMode === 'shadow' && canShadowCard
                        ? `跟读「${shadowTarget.length > 16 ? `${shadowTarget.slice(0, 16)}…` : shadowTarget}」`
                        : asrLang === 'ja'
                          ? '按住空格 / 点击说日语'
                          : asrLang === 'zh'
                            ? '按住空格 / 点击说中文'
                            : '按住空格 / 点击直说（中日）'
                      : '点击打字与老师对话'}
                </small>
              </div>

              <div className="jp-dock-side">
                {local && (
                  <button
                    type="button"
                    className={`jp-dock-mini ${showTextInput ? 'is-active' : ''}`}
                    onClick={() => {
                      const next = !showTextInput;
                      setShowTextInput(next);
                      if (next) window.setTimeout(() => textInputRef.current?.focus(), 30);
                    }}
                    title="分段口述或打字"
                  >
                    <Keyboard size={16} />
                    <span>混说/字</span>
                  </button>
                )}
                {busy ? (
                  <button type="button" className="jp-dock-mini" onClick={cancelTask}>
                    <X size={16} />
                    <span>取消</span>
                  </button>
                ) : (
                  step + 1 < material.sections.length &&
                  liveCard.kind !== 'warmup' &&
                  !(guided ? study.ready : liveUtterance?.readyForNext) && (
                    <button
                      type="button"
                      className="jp-dock-mini"
                      onClick={() => goToStep(step + 1)}
                      title={guided ? '跳到下一环节，未完成任务仍会保留' : '切到下一环节'}
                    >
                      <ArrowRight size={16} />
                      <span>{guided ? '跳过本段' : '下一步'}</span>
                    </button>
                  )
                )}
              </div>
            </div>
          </footer>
        )}

        {/* Slide-Over Classroom Notes, Full Transcript & Reference Drawer */}
        {showDrawer && (
          <div
            className="jp-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="课堂笔记与完整记录"
            onClick={(e) => e.target === e.currentTarget && setShowDrawer(false)}
          >
            <aside className="jp-drawer">
              <header>
                <div>
                  <h3>课堂笔记与大纲</h3>
                  <p>{material.title}</p>
                </div>
                <button
                  type="button"
                  className="jp-icon"
                  aria-label="关闭笔记抽屉"
                  onClick={() => setShowDrawer(false)}
                >
                  <X size={18} />
                </button>
              </header>

              <div className="jp-drawer-body">
                {guided && (
                  <section className="jp-drawer-sec">
                    <h4>本阶段目标 · {PHASE_NAMES[step]}</h4>
                    <p>{block.goal}</p>
                    {!!material.guardrails?.length && (
                      <details>
                        <summary>本课授课规范</summary>
                        <ul>
                          {material.guardrails.map((rule, i) => (
                            <li key={i}>{rule}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </section>
                )}
                <section className="jp-drawer-sec">
                  <h4>本课环节（点击可让老师直接带你跳到该步）</h4>
                  <div className="jp-drawer-steps">
                    {material.sections.map((s, i) => (
                      <button
                        key={i}
                        type="button"
                        className={i === step && !record.finished ? 'is-active' : ''}
                        onClick={() =>
                          goToStep(i, record.finished ? { forceEnterCall: true } : undefined)
                        }
                      >
                        <span>
                          {i + 1}. {s.phase ? s.durationMinutes + ' 分' : kinds[s.kind]} · {s.title}
                        </span>
                        {phaseDone(s, i) && <Check size={13} />}
                      </button>
                    ))}
                  </div>
                </section>

                {block.phase !== 'roleplay' && block.examples.length > 0 && (
                  <section className="jp-drawer-sec">
                    <h4>当前环节例句（点击可上主舞台跟读）</h4>
                    <div className="jp-drawer-examples">
                      {block.examples.map((ex, idx) => {
                        const sc = record.scores[`${step}/${idx}`];
                        return (
                          <div key={idx} className="jp-drawer-ex">
                            <div>
                              <p lang="ja">
                                <JapaneseText text={ex.ja} kana={ex.kana} />
                              </p>
                              {!inlineReadings && ex.kana !== ex.ja && (
                                <small lang="ja">{ex.kana}</small>
                              )}
                              <span>{ex.zh}</span>
                            </div>
                            <div className="jp-drawer-ex-btns">
                              <button
                                type="button"
                                className="jp-icon"
                                aria-label="听例句"
                                onClick={() => play([{ lang: 'ja', text: ex.ja }])}
                              >
                                <Volume2 size={14} />
                              </button>
                              <button
                                type="button"
                                className="jp-plain"
                                onClick={() => {
                                  setShowDrawer(false);
                                  if (!inCall) setInCall(true);
                                  focusExampleOnStage(idx);
                                }}
                              >
                                {sc ? `${sc.value}% 再练` : '上屏练'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {activeDueReviews.length > 0 && (
                  <section className="jp-drawer-sec">
                    <h4>今日夹带复习（{activeDueReviews.length}）</h4>
                    <div className="jp-srs-chips">
                      {activeDueReviews.slice(0, 10).map((item) => (
                        <span
                          key={item.id}
                          className={item.weak ? 'jp-chip-weak' : 'jp-chip-due'}
                          title={`${item.reading} · ${item.meaningZh}`}
                        >
                          {item.weak ? '薄弱·' : ''}
                          {item.kind === 'vocab' ? (
                            <JapaneseText text={item.label} kana={item.reading} />
                          ) : (
                            item.label
                          )}
                        </span>
                      ))}
                    </div>
                  </section>
                )}

                <section className="jp-drawer-sec">
                  <h4>本课完整对话记录（{record.turns.length} 轮）</h4>
                  {record.turns.length === 0 ? (
                    <p className="jp-drawer-empty">
                      开课后，你和老师的每轮对话都会记在这里方便复盘。
                    </p>
                  ) : (
                    <div className="jp-drawer-turns">
                      {record.turns.map((t, i) => (
                        <div key={i} className="jp-drawer-turn">
                          <p className="jp-drawer-st">你：{t.student}</p>
                          <div className="jp-drawer-te">
                            <p lang="ja">
                              <JapaneseText text={t.teacher.ja} />
                            </p>
                            <p>{t.teacher.zh}</p>
                            {t.teacher.correction && <small>纠偏：{t.teacher.correction}</small>}
                            <button
                              type="button"
                              className="jp-chip-btn"
                              onClick={() =>
                                play(aloud(t.teacher, t.teacher.speakOrder || 'zh_first'))
                              }
                            >
                              <Volume2 size={12} /> 重听
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {!isSharedClassroom() && (
                  <Link className="jp-other" href="/pronunciation/new">
                    <Headphones size={14} /> 单独打开音素发音实验室
                  </Link>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    </ReadingProvider>
  );
}
