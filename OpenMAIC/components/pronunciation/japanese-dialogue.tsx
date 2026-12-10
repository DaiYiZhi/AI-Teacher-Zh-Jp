'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Volume2 } from 'lucide-react';
import { recordWav } from '@/lib/pronunciation/local-client';
import { teacherModelHeaders } from '@/lib/pronunciation/feedback';

interface Turn {
  role: 'student' | 'teacher';
  text: string;
  correction?: string;
}

export function JapaneseDialogue({
  topic,
  examples,
  microphone,
  play,
  stopAudio,
}: {
  topic: string;
  examples: string[];
  microphone: boolean;
  play: (text: string) => Promise<void>;
  stopAudio: () => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const finish = useRef<(() => void) | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function run(action: 'record' | 'send') {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    stopAudio();
    try {
      if (action === 'record') {
        const wav = await recordWav(controller.signal, (stop) => {
          finish.current = stop;
          if (!controller.signal.aborted) setRecording(Boolean(stop));
        });
        const form = new FormData();
        form.set('audio', wav, 'turn.wav');
        form.set('providerId', 'funasr-asr');
        form.set('modelId', 'sensevoice');
        form.set('language', 'auto');
        const res = await fetch('/api/transcription', {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });
        const body = await res.json();
        if (!res.ok || !body.text?.trim())
          throw new Error(body.error || '没有识别到语音，请重试。');
        setDraft(body.text.trim());
      } else {
        const student: Turn = { role: 'student', text: draft.trim() };
        if (!student.text) return;
        const next = [...turns, student];
        const res = await fetch('/api/pronunciation/teacher/dialogue', {
          method: 'POST',
          headers: teacherModelHeaders(),
          signal: controller.signal,
          body: JSON.stringify({
            topic: topic.slice(0, 240),
            examples: examples.slice(0, 6),
            turns: next.slice(-11).map(({ role, text }) => ({ role, text })),
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || '对话请求失败。');
        setTurns([...next, { role: 'teacher', text: body.japanese, correction: body.correction }]);
        setDraft('');
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        setRecording(false);
      }
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        用日语开始对话，卡住时也可以用中文提问。录音转成文字后可以修改，再发给老师。
      </p>
      <ol className="space-y-3" aria-live="polite">
        {turns.map((turn, index) => (
          <li key={index} className="rounded-lg border bg-card p-3">
            <span className="text-xs text-muted-foreground">
              {turn.role === 'teacher' ? '老师' : '学生'}
            </span>
            <p>{turn.text}</p>
            {turn.correction && <p className="mt-1 text-sm">{turn.correction}</p>}
            {turn.role === 'teacher' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void play(turn.text)}
                className="mt-1 inline-flex items-center gap-1 text-sm"
              >
                <Volume2 className="h-4 w-4" /> 听老师说
              </button>
            )}
          </li>
        ))}
      </ol>
      <label className="block text-sm">
        你的回答
        <textarea
          value={draft}
          maxLength={600}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          className="mt-1 block w-full rounded border bg-background p-2"
          rows={2}
        />
      </label>
      <div className="flex gap-2">
        {microphone && (
          <button
            type="button"
            disabled={busy && !recording}
            onClick={() => (recording ? finish.current?.() : void run('record'))}
            className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm"
          >
            {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {recording ? '结束录音' : '说一句'}
          </button>
        )}
        <button
          type="button"
          onClick={() => void run('send')}
          disabled={busy || !draft.trim()}
          className="rounded bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          发给老师
        </button>
      </div>
      {busy && !recording && (
        <p role="status" className="text-sm">
          处理中…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
