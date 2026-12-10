'use client';

import dynamic from 'next/dynamic';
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
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  CircleHelp,
  Clock,
  FileText,
  Headphones,
  Lightbulb,
  Loader2,
  Lock,
  MessagesSquare,
  Mic,
  Play,
  RefreshCw,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  Square,
  Unlock,
  Volume2,
  X,
} from 'lucide-react';
import { assessLocally } from '@/lib/pronunciation/local-client';
import { requestPronunciationFeedback } from '@/lib/pronunciation/feedback';
import {
  archiveLessonToSrs,
  askTeacher,
  fetchWorkspaceCatalog,
  fetchWorkspaceUnit,
  takeDictation,
  type WorkspaceCatalog,
} from '@/lib/japanese-classroom/client';
import {
  evaluateLessonGate,
  kinds,
  type Pair,
  type Reply,
  type SrsSignal,
} from '@/lib/japanese-classroom/lesson';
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
  aloud,
  lectureSpeech,
  loadVoicePrefs,
  saveVoicePrefs,
  speak,
  type ClassroomVoicePrefs,
  type SpeechLine,
} from '@/lib/japanese-classroom/voice';
import { OutlineDesk } from './outline-desk';
import { VoiceMatcher } from './voice-matcher';

const ModelSettings = dynamic(() => import('@/components/settings').then((m) => m.SettingsDialog), {
  ssr: false,
});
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

export function JapaneseClassroom({ sample }: { sample: string }) {
  const [current, setCurrent] = useState<Classroom | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceCatalog | null>(null);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'outline' | 'voices' | 'settings' | null>(null);
  const [settingsOverModal, setSettingsOverModal] = useState<'providers' | 'tts' | null>(null);
  const [local, setLocal] = useState(false);
  const [voicePrefs, setVoicePrefs] = useState<ClassroomVoicePrefs>(DEFAULT_VOICE_PREFS);

  useEffect(() => {
    setVoicePrefs(loadVoicePrefs());
  }, []);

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

    // Initialize Dexie classroom; if first visit & workspace JLPT N4-01 is available,
    // offer it seamlessly alongside the offline sample.
    void seedClassroom(sample)
      .then(() => {
        if (live) sub = observeClassroom(setCurrent, fail);
      })
      .catch(fail);

    void fetchWorkspaceCatalog(ctl.signal)
      .then((cat) => {
        if (live) setWorkspace(cat);
      })
      .catch(() => {});

    void fetch('/api/server-providers', { signal: ctl.signal })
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

  const jumpToCurrentUnit = useCallback(async () => {
    if (!workspace?.available) return;
    const unitId = workspace.currentUnit || 'N4-01';
    try {
      const loaded = await fetchWorkspaceUnit(unitId);
      await openWorkspaceUnitLesson({
        unitId: loaded.unit.unit_id,
        title: loaded.unit.title,
        outlineText: loaded.outlineText,
        material: loaded.instantLesson,
      });
    } catch (e) {
      setError(message(e));
    }
  }, [workspace]);

  return (
    <div className="jp-room">
      <header className="jp-top">
        <div className="jp-top-inner">
          <div className="jp-brand">
            <span className="jp-brand-icon">
              <BookOpen size={21} />
            </span>
            <span>中日双语 AI 互动课堂</span>
          </div>
          <nav aria-label="课堂设置">
            {workspace?.available && !current?.record.material.unitId && (
              <button
                type="button"
                className="jp-primary"
                onClick={() => void jumpToCurrentUnit()}
              >
                进入主线 {workspace.currentUnit || 'N4-01'}
              </button>
            )}
            <button type="button" onClick={() => setPanel('outline')} disabled={!current}>
              <FileText size={16} />
              课程与 SRS 库
            </button>
            <button type="button" onClick={() => setPanel('voices')}>
              <Sliders size={16} />
              音色配对
            </button>
            <button type="button" onClick={() => setPanel('settings')}>
              <Settings size={16} />
              模型设置
            </button>
          </nav>
        </div>
      </header>
      {error && (
        <p role="alert" className="jp-error jp-top-alert">
          课堂提示：{error}
        </p>
      )}
      {current ? (
        <Room
          key={current.record.id}
          current={current}
          workspace={workspace}
          local={local}
          voicePrefs={voicePrefs}
          suspended={panel !== null}
          outline={() => setPanel('outline')}
          settings={() => setPanel('settings')}
          refreshWorkspace={() => {
            void fetchWorkspaceCatalog()
              .then(setWorkspace)
              .catch(() => {});
          }}
        />
      ) : (
        !error && (
          <p role="status" className="jp-loading">
            正在打开课堂…
          </p>
        )
      )}
      {current && panel === 'outline' && (
        <OutlineDesk
          current={current}
          close={() => setPanel(null)}
          settings={() => setSettingsOverModal('providers')}
        />
      )}
      {panel === 'voices' && (
        <VoiceMatcher
          prefs={voicePrefs}
          local={local}
          onChange={updateVoicePrefs}
          onOpenSettings={() => setSettingsOverModal('tts')}
          close={() => setPanel(null)}
        />
      )}
      {(panel === 'settings' || settingsOverModal !== null) && (
        <ModelSettings
          open
          initialSection={settingsOverModal || 'providers'}
          onOpenChange={(open) => {
            if (!open) {
              if (settingsOverModal !== null) setSettingsOverModal(null);
              else setPanel(null);
            }
          }}
        />
      )}
    </div>
  );
}

function Room({
  current: { course, record },
  workspace,
  local,
  voicePrefs,
  suspended,
  outline,
  settings,
  refreshWorkspace,
}: {
  current: Classroom;
  workspace: WorkspaceCatalog | null;
  local: boolean;
  voicePrefs: ClassroomVoicePrefs;
  suspended: boolean;
  outline: () => void;
  settings: () => void;
  refreshWorkspace: () => void;
}) {
  const { material, step } = record;
  const block = material.sections[step];
  const passThreshold = material.passThreshold ?? (material.level === 'N5' ? 75 : 80);

  const [voice, setVoice] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<'' | 'typing' | 'dictating' | 'assessing' | 'archiving'>('');
  const [assessingIndex, setAssessingIndex] = useState<number | null>(null);
  const [canStop, setCanStop] = useState(false);
  const [draft, setDraft] = useState('');
  const [dictationReady, setDictationReady] = useState(false);
  const [error, setError] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [archiveNotice, setArchiveNotice] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);

  const audio = useRef<AbortController | null>(null);
  const task = useRef<AbortController | null>(null);
  const feedbackTasks = useRef<Map<string, AbortController>>(new Map());
  const finish = useRef<(() => void) | null>(null);
  const readNext = useRef(false);
  const threadScroller = useRef<HTMLDivElement>(null);
  const previousTurns = useRef(record.turns.length);

  // Live lesson pacing timer (pauses when finished or modal open)
  useEffect(() => {
    if (record.finished || suspended) return;
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [record.finished, suspended]);

  const stopVoice = useCallback(() => {
    audio.current?.abort();
    audio.current = null;
    setPlaying(false);
  }, []);

  const cancel = useCallback(() => {
    task.current?.abort();
    task.current = null;
    finish.current = null;
    setCanStop(false);
    setAssessingIndex(null);
    setBusy('');
  }, []);

  const play = useCallback(
    (lines: SpeechLine[]) => {
      stopVoice();
      const ctl = new AbortController();
      audio.current = ctl;
      setPlaying(true);
      setVoiceError('');
      void speak(lines, local, ctl.signal, voicePrefs)
        .catch((e) => {
          if (!ctl.signal.aborted) setVoiceError(message(e));
        })
        .finally(() => {
          if (audio.current === ctl) {
            audio.current = null;
            setPlaying(false);
          }
        });
    },
    [local, stopVoice, voicePrefs],
  );

  useEffect(
    () => () => {
      audio.current?.abort();
      task.current?.abort();
      feedbackTasks.current.forEach((c) => c.abort());
      feedbackTasks.current.clear();
    },
    [],
  );

  useEffect(() => {
    if (suspended) {
      cancel();
      stopVoice();
    }
  }, [suspended, cancel, stopVoice]);

  const boardRef = useRef(block);
  boardRef.current = block;
  useEffect(() => {
    cancel();
    stopVoice();
    setError('');
    setVoiceError('');
    setDraft('');
    setDictationReady(false);
    if (readNext.current && !record.finished) {
      readNext.current = false;
      play(lectureSpeech(boardRef.current));
    }
  }, [step, record.finished, cancel, stopVoice, play]);

  useEffect(() => {
    if (record.turns.length > previousTurns.current && threadScroller.current) {
      threadScroller.current.scrollTop = threadScroller.current.scrollHeight;
    }
    previousTurns.current = record.turns.length;
  }, [record.turns.length]);

  async function save(fn: (v: ClassRecord) => void) {
    try {
      await updateLesson(record.id, fn);
    } catch (e) {
      setError(message(e));
    }
  }

  function go(next: number) {
    if (next === step && !record.finished) return;
    stopVoice();
    cancel();
    readNext.current = voice;
    void save((v) => {
      v.step = next;
      v.finished = false;
    });
  }

  async function work(kind: Exclude<typeof busy, ''>, fn: (signal: AbortSignal) => Promise<void>) {
    if (task.current) return;
    stopVoice();
    setError('');
    const ctl = new AbortController();
    task.current = ctl;
    setBusy(kind);
    try {
      await fn(ctl.signal);
    } catch (e) {
      if (!ctl.signal.aborted) setError(message(e));
    } finally {
      if (task.current === ctl) {
        task.current = null;
        finish.current = null;
        setCanStop(false);
        setAssessingIndex(null);
        setBusy('');
      }
    }
  }

  function recording(signal: AbortSignal, stop: (() => void) | null) {
    if (task.current?.signal === signal && !signal.aborted) {
      finish.current = stop;
      setCanStop(Boolean(stop));
    }
  }

  const stepTurns = record.turns.filter((t) => t.step === step);
  const latestTeacherTurn = stepTurns[stepTurns.length - 1]?.teacher;

  const stepScoresSummary = useMemo(() => {
    const items: string[] = [];
    block.examples.forEach((ex, idx) => {
      const sc = record.scores[`${step}/${idx}`];
      if (sc) items.push(`「${ex.ja}」:${sc.value}%`);
    });
    return items.join('；');
  }, [block.examples, record.scores, step]);

  const activeDueReviews = material.dueReviews?.length
    ? material.dueReviews
    : (workspace?.due ?? []);

  async function answer(student: string, signal: AbortSignal) {
    const trimmed = student.trim();
    if (!trimmed || trimmed.length > 1000) {
      throw new Error('请把本次发言控制在 1,000 字以内。');
    }
    const response = await askTeacher<Reply>(
      'turn',
      {
        outline: course.source,
        lesson: material,
        step,
        history: record.turns.slice(-10).map(({ sectionTitle, student: st, teacher }) => ({
          sectionTitle,
          student: st,
          teacher,
        })),
        student: trimmed,
        choice: block.check?.choices[record.answers[String(step)]],
        pronunciationSummary: stepScoresSummary || undefined,
        dueReviews: activeDueReviews.slice(0, 8),
      },
      signal,
    );
    signal.throwIfAborted();
    await updateLesson(record.id, (v) => {
      v.turns.push({ step, sectionTitle: block.title, student: trimmed, teacher: response });
      const turnsOnThisStep = v.turns.filter((t) => t.step === step).length;
      // Unlock gate when teacher signals mastery/readyForNext OR after 2 guided attempts (anti-lockout)
      if (
        response.readyForNext ||
        response.masterySignal === 'passed' ||
        turnsOnThisStep >= 2
      ) {
        v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(step)]: true };
      }
    });
    signal.throwIfAborted();
    setDraft('');
    setDictationReady(false);
    if (voice) {
      play([
        ...aloud(response),
        ...(response.correction ? [{ lang: 'zh' as const, text: response.correction }] : []),
      ]);
    }
  }

  function send(e?: FormEvent) {
    e?.preventDefault();
    if (draft.trim()) void work('typing', (s) => answer(draft, s));
  }

  function onTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && draft.trim() && !busy) {
      e.preventDefault();
      send();
    }
  }

  // Speech dictation fills the draft box for verification instead of auto-firing raw ASR.
  function dictate() {
    void work('dictating', async (signal) => {
      const text = await takeDictation(signal, (stop) => recording(signal, stop));
      signal.throwIfAborted();
      setDraft((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      setDictationReady(true);
    });
  }

  function assess(index: number) {
    const line = block.examples[index];
    if (!line) return;
    setAssessingIndex(index);
    void work('assessing', async (signal) => {
      const result = await assessLocally(line.ja, signal, (stop) => recording(signal, stop));
      signal.throwIfAborted();
      const edits = result.phoneComparison?.edits ?? [];
      const firstEdit = edits[0];
      let hint = firstEdit
        ? `请对照示范重听第 ${firstEdit.at + 1} 个音素（目标 ${formatPhoneSymbol(firstEdit.expected)} → 识别 ${formatPhoneSymbol(firstEdit.heard)}）。`
        : '本次检测到的音素与示范一致，清晰度很棒！';
      if (firstEdit?.expected === 'cl')
        hint = '请听示范中的促音「っ」，在下一个辅音前留足一拍停顿再读。';
      if (firstEdit?.expected === 'N')
        hint = '请保留拨音「ん」的鼻音一拍，再顺滑接下一个音。';

      const key = `${step}/${index}`;
      const passedLine = result.scores.pronScore >= passThreshold;
      let attemptNumber = 1;
      await updateLesson(record.id, (v) => {
        const prevAttempts = v.scores[key]?.attempts ?? 0;
        attemptNumber = prevAttempts + 1;
        v.scores[key] = {
          value: result.scores.pronScore,
          completeness: result.scores.completenessScore,
          recognizedText: result.recognizedText,
          hint,
          edits: edits.slice(0, 6),
          attempts: attemptNumber,
        };
        if (passedLine) {
          v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(step)]: true };
        }
      });

      // Release the busy lock immediately once local acoustic scoring is saved;
      // refine the coaching tip asynchronously in the background without blocking UI actions.
      feedbackTasks.current.get(key)?.abort();
      const fbCtl = new AbortController();
      feedbackTasks.current.set(key, fbCtl);
      const recordId = record.id;
      const expectedAttempt = attemptNumber;
      void requestPronunciationFeedback({
        referenceText: line.ja,
        language: 'ja-JP',
        passThreshold,
        adviceLanguage: 'zh-CN',
        result,
        signal: fbCtl.signal,
      })
        .then(async (teacher) => {
          if (fbCtl.signal.aborted || !teacher.advice) return;
          await updateLesson(recordId, (v) => {
            const cur = v.scores[key];
            if (cur && (cur.attempts ?? 1) === expectedAttempt) {
              v.scores[key] = { ...cur, hint: teacher.advice };
            }
          });
        })
        .catch(() => {
          /* Local acoustic phoneme feedback stays visible offline or on timeout. */
        })
        .finally(() => {
          if (feedbackTasks.current.get(key) === fbCtl) {
            feedbackTasks.current.delete(key);
          }
        });
    });
  }

  function choose(index: number) {
    if (!block.check) return;
    void save((v) => {
      v.answers[String(step)] = index;
      v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(step)]: true };
    });
  }

  function unlockCurrentStep() {
    void save((v) => {
      v.unlockedSteps = { ...(v.unlockedSteps ?? {}), [String(step)]: true };
    });
  }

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

  // Collect SRS signals from live teacher turns + pronunciation attempts + unit targets
  const collectArchiveSignals = useCallback((): SrsSignal[] => {
    const map = new Map<string, SrsSignal>();
    for (const turn of record.turns) {
      for (const sig of turn.teacher.srsSignals ?? []) {
        map.set(sig.id || sig.term, sig);
      }
    }
    // Also include example items that were practiced with HuBERT
    material.sections.forEach((sec, sIdx) => {
      sec.examples.forEach((ex, eIdx) => {
        const sc = record.scores[`${sIdx}/${eIdx}`];
        if (!sc) return;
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
    // Ensure unit core grammar gets at least 1 signal if lesson was completed
    if (map.size === 0 && material.unitId) {
      map.set(material.title, {
        term: material.title.slice(0, 80),
        kind: 'grammar',
        rating: gateEval.decision === 'PASS' ? 'good' : 'hard',
        note: gateEval.summary.slice(0, 200),
      });
    }
    return Array.from(map.values()).slice(0, 30);
  }, [record.turns, record.scores, material, passThreshold, gateEval]);

  function archiveToSrs(advanceNextUnit: boolean) {
    void work('archiving', async (signal) => {
      let advanceUnit: string | undefined;
      if (advanceNextUnit && material.unitId && /^N[1-5]-\d{2}$/.test(material.unitId)) {
        const [lvl, numStr] = material.unitId.split('-');
        advanceUnit = `${lvl}-${String(Number(numStr) + 1).padStart(2, '0')}`;
      }
      const res = await archiveLessonToSrs(
        {
          unitId: material.unitId,
          lessonTitle: material.title,
          decision: gateEval.decision,
          weakPoints: gateEval.weakPoints,
          signals: collectArchiveSignals(),
          advanceUnit,
          summaryLine: `随堂题 ${gateEval.metrics.quizRight}/${gateEval.metrics.quizTotal} · 跟读达标 ${gateEval.metrics.pronPassed}/${gateEval.metrics.pronAttempted} · 师生互动 ${gateEval.metrics.turnsCount} 轮`,
        },
        signal,
      );
      signal.throwIfAborted();
      await updateLesson(record.id, (v) => {
        v.archivedAt = res.today;
      });
      setArchiveNotice(
        `已同步艾宾浩斯账本（入账 ${res.recorded} 项），并生成课后日志 ${res.logPath}！`,
      );
      refreshWorkspace();
    });
  }

  function startRemediation() {
    const practiceIdx = material.sections.findIndex((s) => s.kind === 'practice');
    const targetStep = practiceIdx >= 0 ? practiceIdx : Math.max(0, material.sections.length - 1);
    void save((v) => {
      v.remediationRounds = (v.remediationRounds ?? 0) + 1;
      v.finished = false;
      v.step = targetStep;
    });
  }

  const picked = record.answers[String(step)];
  const stepUnlocked =
    Boolean(record.unlockedSteps?.[String(step)]) ||
    picked !== undefined ||
    block.gateMode !== 'quiz';

  const stepPronPassedCount = block.examples.filter(
    (_, idx) => (record.scores[`${step}/${idx}`]?.value ?? 0) >= passThreshold,
  ).length;

  function audioButton(p: Pair) {
    return (
      <button
        className="jp-icon"
        type="button"
        aria-label="朗读老师的双语回复"
        disabled={!!busy}
        onClick={() => play(aloud(p))}
      >
        <Volume2 size={15} />
      </button>
    );
  }

  return (
    <div className="jp-shell">
      <aside className="jp-course">
        <p className="jp-kicker">
          {material.unitId ? `JLPT ${material.unitId}` : '课程目录'}
        </p>
        <h2>{course.plan.title}</h2>
        <button type="button" className="jp-course-picker" onClick={outline}>
          {material.unitId
            ? `切换单元 / 大纲`
            : `第 ${record.index + 1} 课 / 共 ${course.plan.lessons.length} 课`}{' '}
          <ArrowRight size={14} />
        </button>

        {/* Pacing Timer */}
        <div className="jp-timer-card">
          <Clock size={14} />
          <span>
            {formatTimer(elapsedSec)}
            {material.durationMinutes ? ` / 约 ${material.durationMinutes} 分钟` : ''}
          </span>
        </div>

        <nav aria-label="本课环节">
          {material.sections.map((s, i) => {
            const doneStep =
              Boolean(record.unlockedSteps?.[String(i)]) ||
              (s.check ? record.answers[String(i)] === s.check.correct : false);
            return (
              <button
                key={i}
                type="button"
                aria-current={i === step && !record.finished ? 'step' : undefined}
                onClick={() => go(i)}
              >
                <span className="jp-stage-index">
                  {doneStep ? <Check size={13} /> : String(i + 1).padStart(2, '0')}
                </span>
                <span>
                  <small>
                    {kinds[s.kind]}
                    {s.durationMinutes ? ` · ${s.durationMinutes}m` : ''}
                  </small>
                  {s.title}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="jp-goals">
          <h3>本课目标</h3>
          <ul>
            {material.goals.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>

        {activeDueReviews.length > 0 && (
          <div className="jp-srs-box">
            <h3>今日夹带复习（{activeDueReviews.length}）</h3>
            <div className="jp-srs-chips">
              {activeDueReviews.slice(0, 8).map((item) => (
                <span
                  key={item.id}
                  className={item.weak ? 'jp-chip-weak' : 'jp-chip-due'}
                  title={`${item.reading} · ${item.meaningZh}${item.note ? `｜${item.note}` : ''}`}
                >
                  {item.weak ? '薄弱·' : ''}
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        )}

        <Link className="jp-other" href="/pronunciation/new">
          <Headphones size={15} />
          单独练发音
        </Link>
      </aside>

      <main className="jp-board">
        <div className="jp-board-head">
          <p className="jp-kicker">
            {material.unitId ? `${material.unitId} · 过关线 ${passThreshold}%` : `第 ${record.index + 1} 课`}
          </p>
          {!record.finished && (
            <span
              className={`jp-gate-pill ${
                record.unlockedSteps?.[String(step)] ? 'is-pass' : 'is-pending'
              }`}
            >
              {record.unlockedSteps?.[String(step)] ? (
                <>
                  <CheckCircle2 size={13} /> 本环节互动已过关
                </>
              ) : (
                <>
                  <ShieldCheck size={13} /> 互动检验进行中
                </>
              )}
            </span>
          )}
        </div>
        <h1>{material.title}</h1>

        {record.finished ? (
          <section className="jp-summary">
            <div className="jp-gate-header">
              <span className={`jp-summary-check is-${gateEval.decision.toLowerCase()}`}>
                {gateEval.decision === 'HOLD' ? <AlertTriangle size={20} /> : <Check size={20} />}
              </span>
              <div>
                <p className="jp-kicker">课末及格判断与放行决策</p>
                <h2>
                  {gateEval.decision === 'PASS'
                    ? 'PASS · 正式放行全部练习'
                    : gateEval.decision === 'CONDITIONAL_PASS'
                      ? 'CONDITIONAL_PASS · 软放行基础巩固'
                      : 'HOLD · 建议 2 分钟微补救再放行'}
                </h2>
              </div>
            </div>

            <p className="jp-gate-summary">{gateEval.summary}</p>

            {/* 3-Dimension Gate Breakdown */}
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
                  {gateEval.metrics.pronPassed} / {gateEval.metrics.pronAttempted} 句达标
                </strong>
                <span>过关线 {gateEval.passThreshold}% · {gateEval.dimensions.pronunciation}</span>
              </div>
              <div className={`jp-dim-card is-${gateEval.dimensions.communication}`}>
                <small>情景交际输出（30%）</small>
                <strong>{gateEval.metrics.turnsCount} 轮有效对话</strong>
                <span>老师确认 {gateEval.metrics.teacherPassedSteps} 个环节</span>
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
              {gateEval.decision === 'HOLD' && (
                <button type="button" className="jp-primary" onClick={startRemediation}>
                  <RefreshCw size={15} />
                  进入 2 分钟定向微补救（第 {(record.remediationRounds ?? 0) + 1}/2 轮）
                </button>
              )}
              {workspace?.available && (
                <>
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
                </>
              )}
              <button type="button" onClick={() => go(0)}>
                回看本课
              </button>
              <button type="button" onClick={outline}>
                切换单元 / 选下一课 <ArrowRight size={15} />
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="jp-chalk">
              <div className="jp-chalk-meta">
                <span>
                  {kinds[block.kind]} · {step + 1} / {material.sections.length}
                  {block.durationMinutes ? ` · 建议 ${block.durationMinutes} 分钟` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => (playing ? stopVoice() : play(lectureSpeech(block)))}
                  disabled={!!busy}
                >
                  {playing ? <Square size={13} /> : <Play size={14} />}{' '}
                  {playing ? '停止朗读' : '听老师讲'}
                </button>
              </div>
              <h2>{block.title}</h2>
              {block.goal && <p className="jp-stage-goal">本环节目标：{block.goal}</p>}
              <p className="jp-teacher-ja" lang="ja">
                {block.teacher.ja}
              </p>
              <p className="jp-teacher-zh">{block.teacher.zh}</p>
            </section>

            {block.examples.length > 0 && (
              <section className="jp-examples">
                <div className="jp-section-head">
                  <h3>
                    {block.kind === 'model'
                      ? '示范对话（支持逐句听读与音素跟读）'
                      : block.kind === 'practice'
                        ? `跟读闯关（达标线 ${passThreshold}% · 已达标 ${stepPronPassedCount}/${block.examples.length}）`
                        : '课堂例句（可随时点击跟读）'}
                  </h3>
                </div>
                {block.examples.map((e, i) => {
                  const score = record.scores[`${step}/${i}`];
                  const passed = score ? score.value >= passThreshold : false;
                  const isRecordingThis = busy === 'assessing' && assessingIndex === i;
                  return (
                    <div className="jp-example" key={i}>
                      <div>
                        {e.speaker && <small>{e.speaker}</small>}
                        <p lang="ja">{e.ja}</p>
                        <span lang="ja">{e.kana}</span>
                        <div>{e.zh}</div>
                      </div>
                      <div className="jp-example-actions">
                        <button
                          type="button"
                          className="jp-icon"
                          aria-label={`听例句 ${i + 1}`}
                          disabled={!!busy}
                          onClick={() => play([{ lang: 'ja', text: e.ja }])}
                        >
                          <Volume2 size={16} />
                        </button>
                        {local && (
                          <button
                            type="button"
                            className="jp-plain"
                            disabled={!!busy && !isRecordingThis}
                            onClick={() =>
                              isRecordingThis && canStop ? finish.current?.() : assess(i)
                            }
                          >
                            {isRecordingThis && canStop ? (
                              <>
                                <Square size={13} /> 结束评测
                              </>
                            ) : isRecordingThis ? (
                              <>
                                <Loader2 size={13} className="animate-spin" /> 评测中…
                              </>
                            ) : (
                              <>
                                <Mic size={14} /> {score ? '再读' : '跟读'}
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      {score && (
                        <div
                          className={`jp-score ${passed ? 'is-pass' : 'is-retry'}`}
                          role="status"
                        >
                          <div className="jp-score-top">
                            <strong>
                              音素匹配 {score.value}%（{passed ? '已达标' : `目标 ${passThreshold}%`}）
                            </strong>
                            {typeof score.completeness === 'number' && (
                              <span>完整度 {score.completeness}%</span>
                            )}
                            {score.attempts && score.attempts >= 2 && !passed && (
                              <span className="jp-score-cap">已重读 {score.attempts} 次，可先记入薄弱项继续</span>
                            )}
                          </div>
                          <p>{score.hint}</p>
                          {score.recognizedText && (
                            <p className="jp-score-asr">转写识别：{score.recognizedText}</p>
                          )}
                          {score.edits && score.edits.length > 0 && (
                            <div className="jp-phone-edits">
                              {score.edits.slice(0, 5).map((ed, idx) => (
                                <span key={idx}>
                                  #{ed.at + 1} {formatPhoneSymbol(ed.expected)} →{' '}
                                  {formatPhoneSymbol(ed.heard)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {busy === 'assessing' && (
                  <div className="jp-actions">
                    {canStop ? (
                      <button
                        type="button"
                        className="jp-primary"
                        onClick={() => finish.current?.()}
                      >
                        <Square size={13} />
                        结束录音并评测
                      </button>
                    ) : (
                      <span role="status">正在比对日语音素…</span>
                    )}
                    <button type="button" onClick={cancel}>
                      取消
                    </button>
                  </div>
                )}
              </section>
            )}

            {block.check && (
              <section className="jp-check">
                <div className="jp-section-head">
                  <h3>随堂检验（放行题）</h3>
                  {!stepUnlocked && (
                    <span className="jp-lock-tag">
                      <Lock size={13} /> 待老师放行
                    </span>
                  )}
                </div>

                {!stepUnlocked ? (
                  <div className="jp-gate-locked">
                    <p>
                      先在右侧和老师互动 1 轮（或在上方跟读达标 1 句），老师确认你理解核心结构后会立即放行随堂练习题。
                    </p>
                    <button type="button" className="jp-plain" onClick={unlockCurrentStep}>
                      <Unlock size={14} /> 我已掌握，直接解锁做题
                    </button>
                  </div>
                ) : (
                  <>
                    <p lang="ja">{block.question.ja}</p>
                    <p>{block.question.zh}</p>
                    <div className="jp-choices">
                      {block.check.choices.map((c, i) => (
                        <button
                          type="button"
                          aria-pressed={i === picked}
                          key={i}
                          onClick={() => choose(i)}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    {picked !== undefined && (
                      <div className="jp-check-feedback" role="status">
                        <strong>
                          {picked === block.check.correct ? '答对了 ✓' : '再想一想'}
                        </strong>{' '}
                        · {block.check.feedback.zh}
                        <p lang="ja">{block.check.feedback.ja}</p>
                      </div>
                    )}
                  </>
                )}
              </section>
            )}

            <div className="jp-progress">
              <button type="button" disabled={step === 0} onClick={() => go(step - 1)}>
                <ArrowLeft size={15} />
                上一环节
              </button>
              <button
                type="button"
                className="jp-primary"
                onClick={() =>
                  step + 1 < material.sections.length
                    ? go(step + 1)
                    : void save((v) => {
                        v.finished = true;
                      })
                }
              >
                {step + 1 < material.sections.length ? '下一环节' : '完成本课并查看放行报告'}
                <ArrowRight size={15} />
              </button>
            </div>
          </>
        )}

        {voiceError && (
          <p className="jp-error" role="alert">
            {voiceError}
          </p>
        )}
      </main>

      <aside className="jp-conversation" aria-label="师生互动私教">
        <header>
          <span className="jp-talk-icon">
            <MessagesSquare size={19} />
          </span>
          <h2>AI 互动私教</h2>
          <button
            type="button"
            className="jp-voice-toggle"
            aria-pressed={voice}
            onClick={() => {
              setVoice(!voice);
              if (voice) stopVoice();
            }}
          >
            <Volume2 size={14} />
            {voice ? '语音开' : '语音关'}
          </button>
        </header>

        <div className="jp-discuss-scroll" ref={threadScroller}>
          <div className="jp-teacher-bubble">
            <div className="jp-bubble-label">老师引导 {audioButton(block.question)}</div>
            <p lang="ja">{block.question.ja}</p>
            <p>{block.question.zh}</p>
          </div>
          {stepTurns.map((t, i) => (
            <div key={i}>
              <div className="jp-student-bubble">
                <small>你</small>
                <p>{t.student}</p>
              </div>
              <div className="jp-teacher-bubble">
                <div className="jp-bubble-label">
                  <span>
                    老师
                    {t.teacher.masterySignal === 'passed' && (
                      <em className="jp-mastery-tag"> · 已掌握 ✓</em>
                    )}
                  </span>
                  {audioButton(t.teacher)}
                </div>
                <p lang="ja">{t.teacher.ja}</p>
                <p>{t.teacher.zh}</p>
                {t.teacher.correction && (
                  <p className="jp-correction">
                    <b>核心纠偏</b> · {t.teacher.correction}
                  </p>
                )}
                {t.teacher.readyForNext && t.teacher.readyReason && (
                  <p className="jp-ready-banner">
                    <CheckCircle2 size={13} /> {t.teacher.readyReason}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={send}>
          {latestTeacherTurn?.hint && (
            <button
              type="button"
              className="jp-hint-chip"
              onClick={() => setDraft(latestTeacherTurn.hint || '')}
            >
              <Lightbulb size={13} /> 脚手架提示（点击填入）：{latestTeacherTurn.hint}
            </button>
          )}

          {stepTurns.length === 0 && !draft && (
            <div className="jp-quick-prompts">
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void work('typing', (s) => answer('老师，我有点卡壳，能给个半句提示吗？', s))
                }
              >
                卡壳求提示
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void work('typing', (s) => answer('能再举一个日常生活里的例子吗？', s))
                }
              >
                再举个生活例句
              </button>
            </div>
          )}

          <label htmlFor="jp-class-answer">
            <CircleHelp size={14} />
            用日语回答、角色扮演，或用中文随时提问（Ctrl+Enter 发送）
          </label>
          <textarea
            id="jp-class-answer"
            rows={3}
            value={draft}
            maxLength={1000}
            onChange={(e) => {
              setDraft(e.target.value);
              if (dictationReady) setDictationReady(false);
            }}
            onKeyDown={onTextareaKeyDown}
            placeholder="例如：すみません、道に迷ったんですが… 或中文问“这里为什么加な？”"
            disabled={!!busy}
          />
          {dictationReady && (
            <p className="jp-dictation-tip">
              已转为文字，确认无错字后点「发给老师」或按 Ctrl+Enter。
            </p>
          )}
          <div className="jp-actions">
            {local && (
              <button
                type="button"
                disabled={!!busy && !(busy === 'dictating' && canStop)}
                onClick={() => (canStop ? finish.current?.() : dictate())}
              >
                {busy === 'dictating' && canStop ? (
                  <>
                    <Square size={13} />
                    结束录音
                  </>
                ) : (
                  <>
                    <Mic size={15} />
                    说话转文字
                  </>
                )}
              </button>
            )}
            <button className="jp-primary" type="submit" disabled={!draft.trim() || !!busy}>
              <Send size={14} />
              发给老师
            </button>
          </div>
          {busy && busy !== 'assessing' && busy !== 'archiving' && (
            <p className="jp-status" role="status">
              <Loader2 size={14} className="animate-spin" />
              {canStop ? '正在听你说…' : busy === 'dictating' ? '正在转写文字…' : '老师正在思考回应…'}{' '}
              <button type="button" onClick={cancel}>
                <X size={14} />
                取消
              </button>
            </p>
          )}
        </form>
        {error && (
          <p className="jp-error" role="alert">
            {error}{' '}
            <button type="button" onClick={settings}>
              模型设置
            </button>
          </p>
        )}
      </aside>
    </div>
  );
}
