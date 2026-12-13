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
import { Loader2, Mic, Square, Timer, Volume2 } from 'lucide-react';
import { z } from 'zod';
import { classroomPath, classroomKey } from '@/lib/classroom-path';
import { teacherModelHeaders } from '@/lib/pronunciation/feedback';
import { takeDictation } from '@/lib/japanese-classroom/client';
import { getRecording, readEnglish, stopReading, type EnglishVoice } from './audio';
import {
  dataTable,
  guideSchema,
  packSchema,
  taskInstruction,
  type Item,
  type Lesson,
  type Pack,
  type Track,
} from '@/lib/english-classroom/course';
import { words } from '@/lib/english-classroom/practice';
import type { Advice, Progress, Turn } from '@/lib/english-classroom/practice';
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
async function request<T>(payload: Record<string, unknown>, signal: AbortSignal) {
  const result = await fetch(classroomPath('/api/english-classroom'), {
    method: 'POST',
    headers: teacherModelHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(70000)]),
  });
  if (!result.ok) throw new Error('model unavailable');
  return (await result.json()).result as T;
}

function generationRequest(track: Track, id: string, variant: number, progress: Progress) {
  return {
    action: 'generate',
    track,
    id,
    variant,
    review: !!progress[id]?.review,
    missed: progress[id]?.missed,
    practiced: Object.keys(progress).filter((key) => progress[key].attempts > 0),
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
) {
  const pack = packSchema.parse(
    await request<unknown>(generationRequest(track, id, variant, progress), signal),
  );
  ensureFresh(pack, previous);
  return pack;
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
  useEffect(() => () => current.current?.abort(), []);
  function cancel() {
    current.current?.abort();
    current.current = null;
    setPending('');
  }
  async function run(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (current.current) return;
    const ctl = new AbortController();
    current.current = ctl;
    setPending(label);
    try {
      await work(ctl.signal);
    } finally {
      if (!ctl.signal.aborted) {
        current.current = null;
        setPending('');
      }
    }
  }
  return { pending, run, cancel };
}
export function Pending({ operation }: { operation: ReturnType<typeof useOperation> }) {
  return operation.pending ? (
    <div className={styles.status} role="status">
      <Loader2 className="animate-spin" size={15} />
      {operation.pending}
      <button onClick={operation.cancel}>取消</button>
    </div>
  ) : null;
}

export const EnglishVoiceContext = createContext<EnglishVoice | undefined>(undefined);

export function Listen({
  text,
  label = '听示范',
  slow = false,
}: {
  text: string;
  label?: string;
  slow?: boolean;
}) {
  const op = useOperation();
  const [error, setError] = useState('');
  const voice = useContext(EnglishVoiceContext);
  const cache = useRef<{ text: string; slow: boolean; blob: Blob; voice?: EnglishVoice } | null>(
    null,
  );
  async function recording(signal: AbortSignal) {
    if (
      cache.current?.text === text &&
      cache.current.slow === slow &&
      cache.current.voice === voice
    )
      return cache.current.blob;
    const blob = await getRecording(text, slow, signal, voice);
    signal.throwIfAborted();
    cache.current = { text, slow, blob, voice };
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
function RecordVoice({ append }: { append: (s: string) => void }) {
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
        {stop ? '停止录音' : busy ? '识别中…' : '口述输入'}
      </button>
      <small>
        {error
          ? '未能转写，请检查麦克风和本地语音服务，或直接打字。'
          : '每次最多 20 秒，可分段追加并校对。'}
      </small>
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
}: {
  unit: Lesson;
  source: string;
  show?: boolean;
  paper?: boolean;
  independent?: boolean;
}) {
  if (!source) return null;
  if (unit.skill === 'listening')
    return (
      <div className={styles.listening}>
        {!paper && (
          <Listen text={source} label="播放听力" slow={['Pre-A1', 'A1'].includes(unit.level)} />
        )}
        {taskInstruction(unit) ? (
          <p lang="en">{taskInstruction(unit)}</p>
        ) : (
          paper && <p>听录音，完成下列题目。</p>
        )}
        {((!paper && !independent) || show) && (
          <details open={show}>
            <summary>查看听力原文</summary>
            <p lang="en">{source}</p>
          </details>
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
      {taskInstruction(unit) && <p lang="en">{taskInstruction(unit)}</p>}
      <p lang={/\p{Script=Han}/u.test(source) ? 'zh-CN' : 'en'} className={styles.passage}>
        {source}
      </p>
    </>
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
  if (item.choices)
    return (
      <div className={styles.options} role="group" aria-label={id}>
        {item.choices.map((v, i) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            disabled={disabled}
            onClick={() => change(v)}
          >
            {v !== 'ABCD'[i] && <b>{'ABCD'[i]}</b>}
            {v}
          </button>
        ))}
      </div>
    );
  const long = unit.skill === 'writing' && item.kind === 'open';
  return (
    <>
      <textarea
        aria-label={id}
        lang="en"
        className={styles.answer}
        rows={long ? (unit.minWords ? 10 : 5) : item.kind === 'open' ? 3 : 1}
        placeholder={item.kind === 'open' ? '用英语回答…' : '填写答案…'}
        maxLength={9000}
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
      />
      {item.kind === 'open' && (
        <div className={styles.inline}>
          {unit.skill === 'speaking' && !disabled && (
            <RecordVoice append={(s) => change((last.current + ' ' + s).trim())} />
          )}
          <small>{words(value).length} 词</small>
        </div>
      )}
    </>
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
          <Listen text={advice.example} label="听读音" />
        )}
      </div>
      {advice.followUp && <p>{advice.followUp}</p>}
    </div>
  );
}
export function askForAdvice(data: Record<string, unknown>, signal: AbortSignal) {
  return request<Advice>({ action: 'coach', ...data }, signal);
}
