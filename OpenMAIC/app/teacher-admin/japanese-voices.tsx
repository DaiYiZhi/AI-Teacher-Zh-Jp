'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  fetchLocalVoices,
  getLocalHeavyConflict,
  matchingPartnerVoice,
  VOICE_PRESETS,
  type LocalVoiceOption,
  type LocalVoicesCatalog,
} from '@/lib/japanese-classroom/voice';
import type { JapaneseVoicePair } from '@/lib/teacher-services';
import s from './dashboard.module.css';

const engines: Record<LocalVoiceOption['engine'], string> = {
  sbv2: 'Style-Bert-VITS2',
  'fish-s2': 'Fish S2-Pro',
  'fish-s1': 'Fish S1-mini',
  'f5-tts': 'F5-TTS',
  kokoro: 'Kokoro',
  openjtalk: 'OpenJTalk',
  melo: 'MeloTTS',
};

export type VoiceChoice = { id: string; name: string; group: string };

export function useJapaneseVoices(active: boolean) {
  const [catalog, setCatalog] = useState<LocalVoicesCatalog>();
  const [version, reload] = useState(0);
  useEffect(() => {
    if (!active) return;
    const ctl = new AbortController();
    void fetchLocalVoices(ctl.signal).then((result) => {
      if (!ctl.signal.aborted) setCatalog(result);
    });
    return () => ctl.abort();
  }, [active, version]);

  function options(lang: 'ja' | 'zh'): VoiceChoice[] {
    // The classroom's offline fallback describes possible voices, not installed ones.
    if (catalog?.backendStatus !== 'ok') return [];
    const voices = lang === 'ja' ? catalog.jaVoices : catalog.zhVoices;
    const extra = catalog.allKokoroVoices.filter((id) => !voices.some((v) => v.id === id));
    return [
      ...voices.map(({ id, name, engine }) => ({
        id,
        name,
        group: engines[engine] || engine || '本机音色',
      })),
      ...extra.map((id) => ({ id, name: id, group: 'Kokoro 跨语种' })),
    ];
  }
  const ja = options('ja');
  const zh = options('zh');
  const has = (lang: 'ja' | 'zh', id: string) => (lang === 'ja' ? ja : zh).some((v) => v.id === id);
  const available = (pair: JapaneseVoicePair) => has('ja', pair.ja) && has('zh', pair.zh);
  const preferred = (lang: 'ja' | 'zh', id?: string) =>
    id && has(lang, id) ? id : ((lang === 'ja' ? ja : zh)[0]?.id ?? '');
  return {
    catalog,
    ja,
    zh,
    available,
    defaults: {
      ja: preferred('ja', catalog?.defaultJaVoice),
      zh: preferred('zh', catalog?.defaultZhVoice),
    },
    refresh() {
      setCatalog(undefined);
      reload((n) => n + 1);
    },
  };
}

export function JapaneseVoiceOptions({ options }: { options: VoiceChoice[] }) {
  return Array.from(new Set(options.map((v) => v.group)), (group) => (
    <optgroup key={group} label={group}>
      {options
        .filter((v) => v.group === group)
        .map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
    </optgroup>
  ));
}

export function JapaneseVoiceSettings({
  directory,
  voices,
  onChange,
}: {
  directory: ReturnType<typeof useJapaneseVoices>;
  voices: JapaneseVoicePair;
  onChange: (voices: JapaneseVoicePair) => void;
}) {
  const { catalog, available, refresh } = directory;
  const ready = catalog?.backendStatus === 'ok';
  const presets = VOICE_PRESETS.filter((p) => available({ ja: p.jaVoice, zh: p.zhVoice }));
  const current = presets.find((p) => p.jaVoice === voices.ja && p.zhVoice === voices.zh);
  const conflict = getLocalHeavyConflict(voices.zh, voices.ja);
  const partner = matchingPartnerVoice(voices.ja, 'zh');
  return (
    <>
      <div className={s.voicePresets}>
        {presets.length > 0 && (
          <label>
            推荐配对
            <select
              value={current?.id ?? ''}
              onChange={(e) => {
                const preset = presets.find((p) => p.id === e.target.value);
                if (preset) onChange({ ja: preset.jaVoice, zh: preset.zhVoice });
              }}
            >
              <option value="" disabled>
                自选音色
              </option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" onClick={refresh} disabled={!catalog}>
          <RefreshCw size={14} />
          {catalog ? '刷新本机音色' : '正在读取本机音色…'}
        </button>
      </div>
      {catalog && !ready && (
        <p className={s.warn} role="alert">
          {catalog.backendStatus === 'stale'
            ? '语音服务版本过旧，请重启新版日语课堂。'
            : '本机语音服务未连接，请启动日语课堂后刷新音色。'}
        </p>
      )}
      {ready && !available(voices) && (
        <p className={s.warn} role="alert">
          所选音色当前不可用，请重新选择或刷新本机音色。
        </p>
      )}
      {ready && conflict && (
        <div className={s.actions}>
          <p>
            中日切换时需要反复加载 {conflict.jaLabel} 和 {conflict.zhLabel}，可能造成停顿。
          </p>
          {partner && available({ ...voices, zh: partner }) && (
            <button type="button" onClick={() => onChange({ ...voices, zh: partner })}>
              匹配中文音色
            </button>
          )}
        </div>
      )}
    </>
  );
}
