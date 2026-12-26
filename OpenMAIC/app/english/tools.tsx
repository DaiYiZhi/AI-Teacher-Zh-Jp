'use client';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { Loader2, Mic, Play, RotateCcw, Square, Timer, Undo2, Volume2 } from 'lucide-react';
import { z } from 'zod';
import { classroomPath, classroomKey } from '@/lib/classroom-path';
import { teacherModelHeaders } from '@/lib/pronunciation/feedback';
import { recordWav } from '@/lib/pronunciation/local-client';
import { takeDictation } from '@/lib/japanese-classroom/client';
import { getActiveClassroomThinkingConfig } from '@/lib/japanese-classroom/thinking';
import type { ThinkingConfig } from '@/lib/types/provider';
import type { EnglishPurpose } from '@/lib/teacher-services';
import { letters, selectedLetters, type Exercise } from '@/lib/english-classroom/ielts';
import { getRecording, readEnglish, stopReading, type EnglishVoice } from './audio';
import {
  answerKey,
  dataTable,
  guideSchema,
  packSchema,
  taskInstruction,
  type Item,
  type Lesson,
  type Pack,
  type Track,
} from '@/lib/english-classroom/course';
import {
  generalizedSetSchema,
  words,
  type Advice,
  type AuthoringOptions,
  type GeneralizedSet,
  type Progress,
  type Turn,
} from '@/lib/english-classroom/practice';
import {
  liveGeneratedBundleSchema,
  liveTutorReplySchema,
  type LiveGeneratedBundle,
  type LiveTutorReply,
} from '@/lib/english-classroom/live-lesson';
import styles from './room.module.css';

export function useSaved<T>(
  name: string,
  schema: z.ZodType<T>,
  initial: T,
): [T, Dispatch<SetStateAction<T>>, boolean] {
  const key = classroomKey('english-study-v1:' + name);
  const [error, setError] = useState(false);
  const [state, setState] = useState<T>(() => {
    try {
      const data = schema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'));
      return data.success ? data.data : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      queueMicrotask(() => setError(true));
    }
  }, [key, state]);
  return [state, setState, error];
}

const FAST_AUTHORING_THINKING: ThinkingConfig = {
  mode: 'enabled',
  enabled: true,
  effort: 'low',
  level: 'low',
  budgetTokens: 1024,
};

async function request<T>(
  payload: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs = 600_000,
) {
  const action = payload.action;
  // The saved provider and model determine which thinking settings are supported.
  const thinkingConfig =
    action === 'author_live'
      ? getActiveClassroomThinkingConfig('off')
      : action === 'turn' || action === 'coach'
        ? getActiveClassroomThinkingConfig()
        : FAST_AUTHORING_THINKING;
  const bodyPayload = thinkingConfig ? { ...payload, thinkingConfig } : payload;

  const result = await fetch(classroomPath('/api/english-classroom'), {
    method: 'POST',
    headers: teacherModelHeaders(),
    body: JSON.stringify(bodyPayload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
  const json = (await result.json().catch(() => null)) as
    | { result?: T; error?: { message?: string } | string }
    | null;
  if (!result.ok) {
    const errMsg =
      typeof json?.error === 'string'
        ? json.error
        : json?.error?.message || `模型请求失败 (HTTP ${result.status})`;
    throw new Error(errMsg);
  }
  if (json?.result == null) throw new Error('课堂接口未返回内容，请检查登录状态和模型连接。');
  return json.result;
}

function generationRequest(
  track: Track,
  id: string,
  variant: number,
  progress: Progress,
  options?: AuthoringOptions,
) {
  return {
    action: 'generate',
    track,
    id,
    variant,
    review: !!progress[id]?.review,
    missed: progress[id]?.missed,
    practiced: Object.keys(progress).filter((key) => progress[key].attempts > 0),
    ...(options?.freeExam ? { freeExam: true } : {}),
    ...(options?.blueprint && options.blueprint !== 'default'
      ? { blueprint: options.blueprint }
      : {}),
    ...(options?.itemCount ? { itemCount: options.itemCount } : {}),
    ...(options?.exercise ? { exercise: options.exercise } : {}),
    ...(options?.avoidSources?.length ? { avoidSources: options.avoidSources.slice(-4) } : {}),
  };
}

function ensureFresh(pack: Pack, previous?: Pack) {
  if (
    previous &&
    previous.source === pack.source &&
    previous.items.length === pack.items.length &&
    previous.items.every((item, i) => item.prompt === pack.items[i]?.prompt)
  )
    throw new Error('Repeated exercise');
}

export async function newLesson(
  track: Track,
  id: string,
  variant: number,
  progress: Progress,
  signal: AbortSignal,
  previous: Pack,
) {
  const result = await request<unknown>(
    { ...generationRequest(track, id, variant, progress), withGuide: true },
    signal,
  );
  const lesson = z.object({ guide: guideSchema, pack: packSchema }).parse(result);
  ensureFresh(lesson.pack, previous);
  return lesson;
}

export async function newExercise(
  track: Track,
  id: string,
  variant: number,
  progress: Progress,
  signal: AbortSignal,
  previous?: Pack,
  options?: AuthoringOptions,
) {
  const pack = packSchema.parse(
    await request<unknown>(generationRequest(track, id, variant, progress, options), signal),
  );
  ensureFresh(pack, previous);
  return pack;
}

export async function askLiveTutorTurn(
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<LiveTutorReply> {
  const raw = await request<unknown>({ action: 'turn', ...payload }, signal);
  return liveTutorReplySchema.parse(raw);
}

export async function generateGeneralizedSet(
  payload: {
    exercise?: Exercise;
    level: Lesson['level'];
    track: Track;
    mode: 'listening' | 'reading';
    itemCount: number;
    completedCount: number;
    weakPrompts?: string[];
    avoidTopics?: string[];
    customInterest?: string;
    seed: number;
  },
  signal: AbortSignal,
): Promise<GeneralizedSet> {
  const raw = await request<unknown>({ action: 'generalize', ...payload }, signal);
  return generalizedSetSchema.parse(raw);
}

export async function authorLiveLesson(
  payload: {
    exercise?: Exercise;
    track: Track;
    id: string;
    variant: number;
    avoidTopics?: string[];
    weakPrompts?: string[];
    seed: number;
  },
  signal: AbortSignal,
): Promise<LiveGeneratedBundle> {
  const raw = await request<unknown>({ action: 'author_live', ...payload }, signal);
  return liveGeneratedBundleSchema.parse(raw);
}

export const adviceSchema = z.object({
  tip: z.string(),
  example: z.string(),
  followUp: z.string(),
  review: z.boolean(),
});
export const turnSchema = z.object({
  student: z.string(),
  advice: adviceSchema,
  ask: z.boolean(),
  ai: z.boolean(),
});

export function useOperation() {
  const current = useRef<AbortController | null>(null);
  const [pending, setPending] = useState('');
  const [startedAt, setStartedAt] = useState<number | null>(null);

  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
    },
    [],
  );

  function cancel() {
    current.current?.abort();
    current.current = null;
    setPending('');
    setStartedAt(null);
  }

  async function run(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (current.current && !current.current.signal.aborted) return;
    const ctl = new AbortController();
    current.current = ctl;
    setPending(label);
    setStartedAt(Date.now());
    try {
      await work(ctl.signal);
    } finally {
      // Always release the controller slot if we still own it (including after StrictMode abort!)
      if (current.current === ctl) {
        current.current = null;
        setPending('');
        setStartedAt(null);
      }
    }
  }

  return { pending, startedAt, run, cancel };
}

export function Pending({ operation }: { operation: ReturnType<typeof useOperation> }) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const { pending, startedAt, cancel } = operation;

  useEffect(() => {
    if (!pending || !startedAt) return;
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pending, startedAt]);

  return pending ? (
    <div className={styles.status} role="status">
      <Loader2 className="animate-spin" size={15} />
      <span>
        {pending}
        {startedAt ? `（已用时 ${elapsedSec}s）` : ''}
      </span>
      <button type="button" onClick={cancel}>
        取消
      </button>
    </div>
  ) : null;
}

export const EnglishVoiceContext = createContext<EnglishVoice | undefined>(undefined);

export function Listen({
  text,
  label = '听示范',
  slow = false,
  purpose = 'example',
}: {
  text: string;
  label?: string;
  slow?: boolean;
  purpose?: EnglishPurpose;
}) {
  const op = useOperation();
  const [error, setError] = useState('');
  const voice = useContext(EnglishVoiceContext);
  const cache = useRef<{ text: string; slow: boolean; blob: Blob; voice?: EnglishVoice; purpose: EnglishPurpose } | null>(
    null,
  );
  async function recording(signal: AbortSignal) {
    if (
      cache.current?.text === text &&
      cache.current.slow === slow &&
      cache.current.purpose === purpose &&
      cache.current.voice === voice
    )
      return cache.current.blob;
    const blob = await getRecording(text, slow, signal, voice, purpose);
    signal.throwIfAborted();
    cache.current = { text, slow, blob, voice, purpose };
    return blob;
  }
  function run() {
    if (op.pending) {
      op.cancel();
      return;
    }
    setError('');
    void op.run('play', async (signal) => {
      try {
        await readEnglish(text, slow, recording, signal, voice);
      } catch {
        if (!signal.aborted)
          setError(
            voice
              ? '未能播放，请在「TTS 设置」中测试当前服务商，或切回本机语音。'
              : '未能播放，请检查本机语音服务或浏览器的英语语音。',
          );
      }
    });
  }
  return (
    <div className={styles.inline}>
      <button
        type="button"
        className={styles.audio}
        aria-label={op.pending ? '停止朗读' : label}
        onClick={run}
      >
        {op.pending ? <Square size={15} /> : <Volume2 size={16} />}
        {op.pending ? '停止' : label}
      </button>
      {error && <small role="status">{error}</small>}
    </div>
  );
}

export function RecordVoice({
  append,
  label = '口述输入',
}: {
  append: (s: string) => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [stop, setStop] = useState<(() => void) | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  async function start() {
    if (busy) {
      stop?.();
      return;
    }
    stopReading();
    const ctl = new AbortController();
    ctrl.current = ctl;
    setBusy(true);
    setError(false);
    try {
      const result = await takeDictation(ctl.signal, (s) => setStop(() => s), 'en');
      if (!ctl.signal.aborted) append(result);
    } catch {
      if (!ctl.signal.aborted) setError(true);
    } finally {
      if (!ctl.signal.aborted) {
        setBusy(false);
        setStop(null);
      }
    }
  }
  return (
    <div className={styles.inline}>
      <button type="button" onClick={start} disabled={busy && !stop}>
        {stop ? <Square size={15} /> : <Mic size={15} />}
        {stop ? '停止录音' : busy ? '识别中…' : label}
      </button>
      <small>
        {error
          ? '未能转写，请检查麦克风和本地语音服务，或直接打字。'
          : '每次最多 20 秒，可分段追加或校对。'}
      </small>
    </div>
  );
}

export interface ShadowMatchReport {
  heard: string;
  matchedCount: number;
  totalCount: number;
  tokens: { word: string; status: 'hit' | 'near' | 'miss' }[];
  summaryZh: string;
}

function evaluateWordShadowing(referenceText: string, heardText: string): ShadowMatchReport {
  const refWords = words(referenceText);
  const heardWords = words(heardText).map((w) => w.toLowerCase());
  const used = new Set<number>();
  const tokens: ShadowMatchReport['tokens'] = [];
  let matched = 0;

  for (const rw of refWords) {
    const low = rw.toLowerCase();
    const exactIdx = heardWords.findIndex((hw, i) => !used.has(i) && hw === low);
    if (exactIdx !== -1) {
      used.add(exactIdx);
      matched += 1;
      tokens.push({ word: rw, status: 'hit' });
      continue;
    }
    const stem = low.replace(/(ing|ed|es|s)$/, '');
    const nearIdx =
      stem.length >= 3
        ? heardWords.findIndex(
            (hw, i) => !used.has(i) && hw.replace(/(ing|ed|es|s)$/, '') === stem,
          )
        : -1;
    if (nearIdx !== -1) {
      used.add(nearIdx);
      matched += 0.65;
      tokens.push({ word: rw, status: 'near' });
    } else {
      tokens.push({ word: rw, status: 'miss' });
    }
  }

  const nearWords = tokens.filter((t) => t.status === 'near').map((t) => t.word);
  const missWords = tokens.filter((t) => t.status === 'miss').map((t) => t.word);
  const pct = refWords.length ? Math.round((matched / refWords.length) * 100) : 0;

  let summaryZh = `本机跟读词级匹配度 ${pct}%（识别为：“${heardText}”）。`;
  if (!nearWords.length && !missWords.length) {
    summaryZh += '所有单词与词尾发音均清晰到位。';
  } else {
    if (nearWords.length) {
      summaryZh += `留意词尾变形（-s/-ed/-ing）轻吞音：${nearWords.slice(0, 3).join(', ')}。`;
    }
    if (missWords.length) {
      summaryZh += `未识别到或弱读漏词：${missWords.slice(0, 4).join(', ')}。`;
    }
  }

  return {
    heard: heardText,
    matchedCount: Math.round(matched),
    totalCount: refWords.length,
    tokens,
    summaryZh,
  };
}

/**
 * English Shadowing & Self-Replay widget: records student's spoken reading,
 * aligns word & inflection endings locally via SenseVoice, and offers 1-click self-replay vs model audio.
 */
export function ShadowPractice({
  targetText,
  slow = false,
  onEvaluated,
}: {
  targetText: string;
  slow?: boolean;
  onEvaluated?: (report: ShadowMatchReport) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [stop, setStop] = useState<(() => void) | null>(null);
  const [report, setReport] = useState<ShadowMatchReport | null>(null);
  const [error, setError] = useState('');
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    setReport(null);
    setError('');
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [targetText]);

  useEffect(
    () => () => {
      ctrl.current?.abort();
    },
    [],
  );

  async function runShadow() {
    if (busy) {
      stop?.();
      return;
    }
    stopReading();
    const ctl = new AbortController();
    ctrl.current = ctl;
    setBusy(true);
    setError('');
    try {
      const wav = await recordWav(ctl.signal, (s) => setStop(() => s));
      if (ctl.signal.aborted) return;
      const nextUrl = URL.createObjectURL(wav);
      setAudioUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return nextUrl;
      });
      const form = new FormData();
      form.set('audio', wav, 'shadow.wav');
      form.set('providerId', 'funasr-asr');
      form.set('modelId', 'sensevoice');
      form.set('language', 'en');
      const res = await fetch(classroomPath('/api/transcription'), {
        method: 'POST',
        body: form,
        signal: ctl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.text !== 'string' || !data.text.trim()) {
        throw new Error(data.error || '未能清晰识别录音，请靠近麦克风再读一遍。');
      }
      const evaluated = evaluateWordShadowing(targetText, data.text.trim());
      setReport(evaluated);
      onEvaluated?.(evaluated);
    } catch (err) {
      if (!ctl.signal.aborted) {
        setError(err instanceof Error ? err.message : '跟读评测暂不可用，请检查本机语音服务。');
      }
    } finally {
      if (!ctl.signal.aborted) {
        setBusy(false);
        setStop(null);
      }
    }
  }

  function replayMine() {
    if (!audioUrl) return;
    stopReading();
    const player = new Audio(audioUrl);
    void player.play().catch(() => undefined);
  }

  return (
    <div className={styles.shadowBox}>
      <div className={styles.inline}>
        <Listen text={targetText} label="听标准示范" slow={slow} />
        <button type="button" onClick={runShadow} disabled={busy && !stop}>
          {stop ? <Square size={15} /> : <Mic size={15} />}
          {stop ? '完成跟读' : busy ? '核对词尾中…' : '跟读对比'}
        </button>
        {audioUrl && (
          <button type="button" onClick={replayMine}>
            <Play size={14} /> 回放我的发音
          </button>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
      {report && (
        <div className={styles.shadowResult} role="status">
          <div className={styles.shadowTokens} lang="en">
            {report.tokens.map((tok, idx) => (
              <span key={idx} data-match={tok.status}>
                {tok.word}
              </span>
            ))}
          </div>
          <small>{report.summaryZh}</small>
        </div>
      )}
    </div>
  );
}

export function Clock({ unit }: { unit: Lesson }) {
  const initial = unit.minWords === 150 ? 1200 : unit.minWords === 250 ? 2400 : 60;
  const [end, setEnd] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!end) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= end) window.clearInterval(timer);
    }, 300);
    return () => window.clearInterval(timer);
  }, [end]);
  const remaining = end ? Math.max(0, Math.ceil((end - now) / 1000)) : initial;
  if (!unit.minWords && unit.exam !== 'Speaking Part 2') return null;
  return (
    <div className={styles.inline}>
      <button
        type="button"
        onClick={() => {
          const time = Date.now();
          setNow(time);
          setEnd(end ? 0 : time + initial * 1000);
        }}
      >
        <Timer size={15} />
        {end ? '重置' : unit.minWords ? '开始计时' : '准备 1 分钟'}
      </button>
      <small>
        {String(Math.floor(remaining / 60)).padStart(2, '0')}:
        {String(remaining % 60).padStart(2, '0')}{' '}
        {unit.minWords ? `至少 ${unit.minWords} 词` : '准备后连续讲 1 至 2 分钟'}
      </small>
    </div>
  );
}

export function Material({
  unit,
  source,
  show = false,
  paper = false,
  independent = false,
  useLessonInstruction = true,
}: {
  unit: Lesson;
  source: string;
  show?: boolean;
  paper?: boolean;
  independent?: boolean;
  useLessonInstruction?: boolean;
}) {
  if (!source) return null;
  if (unit.skill === 'listening')
    return (
      <div className={styles.listening}>
        {!paper && (
          <Listen
            text={source}
            label="播放长听力"
            purpose="listening"
            slow={['Pre-A1', 'A1'].includes(unit.level)}
          />
        )}
        {useLessonInstruction && taskInstruction(unit) ? (
          <p lang="en">{taskInstruction(unit)}</p>
        ) : (
          paper && <p>听录音，按录音顺序完成下列题目。</p>
        )}
        {show && (
          <details open={show}>
            <summary>查看听力原文</summary>
            <p lang="en">{source}</p>
          </details>
        )}
        {!paper && !independent && !show && (
          <small>真考盲听模式：交卷或完成本组最后一题后解锁听力原文。</small>
        )}
      </div>
    );
  const table = dataTable(source);
  if (table)
    return (
      <div className={styles.passage}>
        <strong lang="en">{table.title}</strong>
        <table lang="en">
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <>
      {useLessonInstruction && taskInstruction(unit) && <p lang="en">{taskInstruction(unit)}</p>}
      <div lang={/\p{Script=Han}/u.test(source) ? 'zh-CN' : 'en'} className={styles.passage}>
        {source}
      </div>
    </>
  );
}

function TileAssembler({
  tiles,
  value,
  change,
  id,
  disabled,
}: {
  tiles: string[];
  value: string;
  change: (s: string) => void;
  id: string;
  disabled: boolean;
}) {
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const activeIndices = value.trim() ? selectedIndices : [];

  function toggleTile(idx: number) {
    if (disabled) return;
    const pos = activeIndices.indexOf(idx);
    const next =
      pos !== -1
        ? activeIndices.filter((i) => i !== idx)
        : [...activeIndices, idx];
    setSelectedIndices(next);
    change(next.map((i) => tiles[i]).join(' '));
  }

  function popLast() {
    if (disabled || !activeIndices.length) return;
    const next = activeIndices.slice(0, -1);
    setSelectedIndices(next);
    change(next.map((i) => tiles[i]).join(' '));
  }

  function clearAll() {
    if (disabled) return;
    setSelectedIndices([]);
    change('');
  }

  return (
    <div className={styles.tileBuilder}>
      <div className={styles.tileSelected} aria-live="polite">
        {activeIndices.length === 0 ? (
          <small>点击下方词块按正确英文语序拼装（注意剔除多余语法干扰块）…</small>
        ) : (
          activeIndices.map((tileIdx, order) => (
            <button
              key={`${tileIdx}-${order}`}
              type="button"
              disabled={disabled}
              onClick={() => toggleTile(tileIdx)}
              title="点击移除该词块"
            >
              {tiles[tileIdx]}
            </button>
          ))
        )}
      </div>
      <div className={styles.tilePool} role="group" aria-label={id + '词块池'}>
        {tiles.map((tile, idx) => {
          const picked = activeIndices.includes(idx);
          return (
            <button
              key={`${tile}-${idx}`}
              type="button"
              aria-pressed={picked}
              disabled={disabled}
              onClick={() => toggleTile(idx)}
              lang="en"
            >
              {tile}
            </button>
          );
        })}
      </div>
      <div className={styles.inline}>
        <button
          type="button"
          disabled={disabled || !activeIndices.length}
          onClick={popLast}
        >
          <Undo2 size={14} /> 退回一块
        </button>
        <button
          type="button"
          disabled={disabled || !activeIndices.length}
          onClick={clearAll}
        >
          <RotateCcw size={14} /> 清空重拼
        </button>
        <input
          aria-label={id}
          lang="en"
          className={styles.tileInputFallback}
          placeholder="也可直接键入完整句子…"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            setSelectedIndices([]);
            change(e.target.value);
          }}
        />
      </div>
    </div>
  );
}

export function MatchingOptions({ item }: { item: Item }) {
  if (!item.bank || !item.choices || item.choices.every((v, i) => v === letters[i])) return null;
  return (
    <ol className={styles.matchingOptions} aria-label="配对选项" lang="en">
      {item.choices.map((v, i) => (
        <li key={v}>
          <b>{letters[i]}</b> {v}
        </li>
      ))}
    </ol>
  );
}

export function ResponseField({
  item,
  unit,
  value,
  change,
  id,
  disabled = false,
}: {
  item: Item;
  unit: Lesson;
  value: string;
  change: (s: string) => void;
  id: string;
  disabled?: boolean;
}) {
  const last = useRef(value);
  useEffect(() => {
    last.current = value;
  }, [value]);

  if (item.bank && item.choices) {
    return (
      <select
        className={styles.bankSelect}
        aria-label={id}
        value={value}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">选择匹配项</option>
        {item.choices.map((v, i) => (
          <option key={v} value={v}>
            {v === letters[i] ? v : letters[i] + '. ' + v}
          </option>
        ))}
      </select>
    );
  }
  if (item.choices) {
    const multi = item.kind === 'multi';
    const picks = selectedLetters(value);
    return (
      <div>
        {multi && <small>选两项，全部选对得分 · 已选 {picks.length} / 2</small>}
        <div className={styles.options} role="group" aria-label={id}>
          {item.choices.map((v, i) => (
            <button
              key={v}
              type="button"
              aria-pressed={multi ? picks.includes(letters[i]) : answerKey(value) === answerKey(v)}
              disabled={disabled || (multi && picks.length >= 2 && !picks.includes(letters[i]))}
              onClick={() => {
                if (!multi) return change(v);
                const key = letters[i];
                change(
                  (picks.includes(key) ? picks.filter((c) => c !== key) : [...picks, key])
                    .sort()
                    .join(', '),
                );
              }}
            >
              {v !== letters[i] && <b>{letters[i]}</b>}
              <span>{v}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (item.tiles?.length) {
    return (
      <TileAssembler
        tiles={item.tiles}
        value={value}
        change={change}
        id={id}
        disabled={disabled}
      />
    );
  }

  const long = unit.skill === 'writing' && item.kind === 'open';
  return (
    <>
      <textarea
        aria-label={id}
        lang="en"
        className={styles.answer}
        rows={long ? (unit.minWords ? 10 : 5) : item.kind === 'open' ? 3 : 1}
        placeholder={item.kind === 'open' ? '用英语回答（可点下方麦克风直接开口说）…' : '填写答案…'}
        maxLength={9000}
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
      />
      {item.kind === 'open' && (
        <div className={styles.inline}>
          {!disabled && (
            <RecordVoice
              label={unit.skill === 'speaking' ? '语音开口回答' : '语音口述草稿'}
              append={(s) => change((last.current + ' ' + s).trim())}
            />
          )}
          <small>{words(value).length} 词</small>
        </div>
      )}
    </>
  );
}

export function DistractorBreakdown({
  item,
  selected,
}: {
  item: Item;
  selected?: string;
}) {
  if (!item.choices || !item.distractorNotes) return null;
  const multi = item.kind === 'multi';
  const optionKey = (choice: string) =>
    letters[item.choices!.findIndex((v) => answerKey(v) === answerKey(choice))];
  const entries = Object.entries(item.distractorNotes).filter(
    ([choice, note]) =>
      (multi
        ? !selectedLetters(item.answer).includes(optionKey(choice))
        : answerKey(choice) !== answerKey(item.answer)) && note.trim(),
  );
  if (!entries.length) return null;
  const pickedKey = selected ? answerKey(selected) : '';
  return (
    <ul className={styles.trapList} aria-label="干扰项陷阱拆解">
      {entries.map(([choice, note]) => {
        const hit = multi
          ? selectedLetters(selected ?? '').includes(optionKey(choice))
          : Boolean(pickedKey && answerKey(choice) === pickedKey);
        return (
          <li key={choice} data-picked={hit || undefined}>
            <b>{hit ? '你误选的干扰项' : '干扰项排雷'} · {choice}</b>
            <span>{note}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Feedback({ turn }: { turn: Turn }) {
  const { advice, ai, student, ask } = turn;
  return (
    <div className={styles.feedback}>
      <small>
        {ask ? '追问' : '你的回答'}　{student}
      </small>
      <p>
        <strong>{ai ? 'AI 私教' : '本地带练'}</strong>　{advice.tip}
      </p>
      <div className={styles.inline}>
        <span lang="en">{advice.example}</span>
        {/[A-Za-z]/.test(advice.example) && !/[一-龥]/.test(advice.example) && (
          <Listen text={advice.example} label="听示范" />
        )}
      </div>
      {advice.followUp && <p>{advice.followUp}</p>}
    </div>
  );
}

export function askForAdvice(data: Record<string, unknown>, signal: AbortSignal) {
  return request<Advice>({ action: 'coach', ...data }, signal);
}
