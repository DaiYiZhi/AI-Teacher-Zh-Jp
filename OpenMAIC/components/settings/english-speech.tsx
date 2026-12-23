'use client';

import { useEffect, useRef, useState } from 'react';
import { classroomPath } from '@/lib/classroom-path';
import { englishKokoroVoices } from '@/lib/audio/classroom-voices';
import { englishSpeechForm, type EnglishSettings } from '@/lib/audio/english-local';
import {
  englishEngines,
  englishEngineNames,
  type EnglishEngine,
  type EnglishVoicePair,
} from '@/lib/teacher-services';

type Catalog = { englishEngines: string[]; allKokoroVoices: string[] };

export function useEnglishCatalog(active: boolean) {
  const [state, set] = useState<Catalog | null>();
  const [version, reload] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetch(classroomPath('/api/japanese-classroom/voices'), {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.englishEngines) || !Array.isArray(data.allKokoroVoices))
          throw new Error('Speech service needs update');
        if (!controller.signal.aborted) set(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) set(null);
      });
    return () => controller.abort();
  }, [active, version]);
  const choices = englishKokoroVoices.filter((v) => !state || state.allKokoroVoices.includes(v.id));
  const supports = (id: EnglishEngine) =>
    id === 'auto' || id === 'kokoro' || !!state?.englishEngines.includes(id);
  return {
    choices,
    supports,
    state,
    available: ({ model, voices }: EnglishSettings) =>
      !!state?.englishEngines.includes('kokoro') &&
      supports(model) &&
      voices.en !== voices.partner &&
      [voices.en, voices.partner].every((id) => choices.some((v) => v.id === id)),
    refresh: () => {
      set(undefined);
      reload((v) => v + 1);
    },
  };
}

const help: Record<EnglishEngine, string> = {
  auto: '短句用 Kokoro，对话优先 F5，听力优先 S2-Pro，缺少模型时尝试 S1-mini。长文按预计耗时选用 F5 或 Kokoro。',
  kokoro: '使用本机 CPU，适合单词、跟读和快速试听。',
  f5: '优先响应速度，适合即时问答和长篇朗读。',
  fish: '使用较小的 Fish 模型，适合双人对话和情景练习。',
  s2pro: '适合精听和情景对白。首次加载较慢，会与日语大模型轮换使用显存。',
};

export function EnglishEngineField({
  directory,
  value,
  change,
}: {
  directory: ReturnType<typeof useEnglishCatalog>;
  value: EnglishEngine;
  change: (v: EnglishEngine) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">
          本机英语引擎
          <select
            className="w-full rounded-md border bg-background p-2"
            value={value}
            onChange={(e) => change(e.target.value as EnglishEngine)}
          >
            {englishEngines.map((id) => (
              <option key={id} value={id} disabled={!directory.supports(id)}>
                {englishEngineNames[id]}
                {directory.state !== undefined && !directory.supports(id) ? '（未就绪）' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded-md border px-3 py-2 text-xs"
          onClick={directory.refresh}
        >
          刷新本机音色
        </button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {help[value]} 音色由 Kokoro 提供，GPU 引擎使用对应的英文合成参考音。
      </p>
      {value !== 'kokoro' && (
        <p className="text-xs text-muted-foreground">
          Fish 和 F5 权重限非商业使用，商用需另行授权。
        </p>
      )}
      {directory.state === undefined ? (
        <p role="status">正在读取本机语音服务…</p>
      ) : !directory.state?.englishEngines.includes('kokoro') ? (
        <p role="alert">本机语音服务未就绪或版本较旧，请重启课堂后刷新。</p>
      ) : (
        !directory.supports(value) && <p role="alert">当前引擎不可用，可切回自动选择。</p>
      )}
    </div>
  );
}

export type PersonalSpeechProps = {
  value: EnglishSettings;
  change: (next: EnglishSettings) => void;
  shared: boolean;
};

export function PersonalEnglishSpeech({
  value,
  change,
  shared,
  speed,
}: PersonalSpeechProps & { speed: number }) {
  const directory = useEnglishCatalog(true);
  const active = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [busy, setBusy] = useState<keyof EnglishVoicePair>();
  const [notice, setNotice] = useState('');
  useEffect(() => () => active.current?.abort(), []);
  function stop() {
    active.current?.abort();
    active.current = null;
    player.current?.pause();
    setBusy(undefined);
    setNotice('');
  }
  async function preview(role: keyof EnglishVoicePair) {
    stop();
    const controller = new AbortController();
    active.current = controller;
    const pair = value.voices;
    setBusy(role);
    try {
      const response = await fetch(classroomPath('/api/pronunciation/local/reference'), {
        method: 'POST',
        signal: controller.signal,
        body: englishSpeechForm(
          role === 'en'
            ? 'Hi, Mark. Has the time of our tour changed?'
            : 'Yes, it starts at nine fifty, not nine fifteen.',
          value.model,
          role === 'en' ? pair : { en: pair.partner, partner: pair.en },
          speed,
          'preview',
        ),
      });
      if (!response.ok) {
        const info = await response.json().catch(() => null);
        if (info?.errorCode === 'ENGLISH_PROMPT_CACHE') {
          if (!controller.signal.aborted) {
            stop();
            setNotice('无法写入英语参考音缓存，请检查当前用户缓存目录的写入权限。');
          }
          return;
        }
        throw new Error('Unavailable');
      }
      const actual = response.headers.get('x-voice-actual')?.replace('kokoro-en', 'kokoro');
      if (value.model !== 'auto' && actual !== value.model) throw new Error('Mismatch');
      const blob = await response.blob();
      if (!player.current || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      controller.signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
      player.current.src = url;
      await player.current.play();
      if (!controller.signal.aborted)
        setNotice('正在试听 ' + (englishEngineNames[actual as EnglishEngine] ?? '本机语音'));
    } catch {
      if (!controller.signal.aborted) {
        stop();
        setNotice('本机试听失败，请检查所选引擎和语音服务。');
      }
    }
  }
  return (
    <section aria-label="本机英语语音" className="space-y-3 rounded-xl border bg-muted/20 p-4">
      <EnglishEngineField
        directory={directory}
        value={value.model}
        change={(model) => {
          stop();
          change({ ...value, model });
        }}
      />
      {shared && <p className="text-sm">当前跟随老师。切换到「用个人设置 · TTS」后生效。</p>}
      <audio ref={player} onEnded={stop} />
      {(['en', 'partner'] as const).map((role) => (
        <div className="flex flex-wrap items-end gap-2" key={role}>
          <label className="flex-1 min-w-0 space-y-1 text-sm">
            {role === 'en' ? '英语音色 · 主声' : '对话搭档'}
            <select
              className="w-full rounded-md border bg-background p-2"
              value={value.voices[role]}
              onChange={(e) => {
                stop();
                const other = role === 'en' ? 'partner' : 'en';
                const voices = { ...value.voices, [role]: e.target.value };
                if (voices[other] === voices[role]) voices[other] = value.voices[role];
                change({ ...value, voices });
              }}
            >
              {directory.choices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.language === 'en-GB' ? '英式' : '美式'} ·{' '}
                  {v.gender === 'male' ? '男声' : '女声'}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="rounded-md border px-3 py-2 text-xs"
            disabled={!busy && !directory.available(value)}
            onClick={() => (busy === role ? stop() : void preview(role))}
          >
            {busy === role ? '停止试听' : role === 'en' ? '试听主声' : '试听搭档'}
          </button>
        </div>
      ))}
      {busy && !notice && (
        <small role="status">正在加载并合成，首次使用大型模型可能需要一两分钟。</small>
      )}
      {notice && <small role="status">{notice}</small>}
    </section>
  );
}
