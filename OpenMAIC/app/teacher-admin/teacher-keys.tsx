'use client';
import { useEffect, useRef, useState } from 'react';
import { KeyRound, CheckCircle2, Download, Loader2, Trash2, Volume2, Bot, X } from 'lucide-react';
import { PROVIDERS, type ProviderId } from '@/lib/ai/providers';
import {
  DEFAULT_TTS_VOICES,
  DEFAULT_DOUBAO_3_VOICE,
  getTTSProvider,
  TTS_PROVIDERS,
} from '@/lib/audio/constants';
import type { TTSProviderId } from '@/lib/audio/types';
import { englishKokoroVoice } from '@/lib/audio/classroom-voices';
import { EnglishEngineField, useEnglishCatalog } from '@/components/settings/english-speech';
import {
  englishPreferences,
  englishVoiceKey,
  resolveEnglishSettings,
  type EnglishSettings,
} from '@/lib/audio/english-local';
import { savedVoicePrefs } from '@/lib/japanese-classroom/voice';
import type { SettingsState } from '@/lib/store/settings';
import { createKVPersistStorage } from '@/lib/store/kv-persist';
import { settingsStorageKey } from '@/lib/classroom-path';
import {
  customChat,
  customSpeech,
  englishLocalSpeech,
  englishEngineNames,
  japaneseLocalModel,
  japaneseLocalSpeech,
  speakerNames,
  type AdminServices,
  type ClassroomLanguage,
  type JapaneseVoicePair,
  type ServiceKind,
  type TeacherService,
  type Speaker,
} from '@/lib/teacher-services';
import {
  JapaneseVoiceOptions,
  JapaneseVoiceSettings,
  useJapaneseVoices,
  type VoiceChoice,
} from './japanese-voices';
import s from './dashboard.module.css';

const api = (language: ClassroomLanguage) => '/api/teacher-admin/keys?language=' + language;
const account = createKVPersistStorage<Partial<SettingsState>>('account');
const chatList = [
  ...Object.values(PROVIDERS).filter((p) => p.id !== 'bedrock'),
  { id: customChat, name: '自定义 OpenAI 兼容接口' },
];
const ttsList = [
  ...Object.values(TTS_PROVIDERS).filter(
    (p) => !['browser-native-tts', 'voxcpm-tts'].includes(p.id),
  ),
  { id: customSpeech, name: '自定义 OpenAI 兼容语音' },
];

const roles: Record<ClassroomLanguage, Speaker[]> = { en: ['en', 'partner'], ja: ['ja', 'zh'] };
const qwenSuggestions: Record<Speaker, string[]> = {
  en: ['Jennifer', 'Aiden', 'Cherry'],
  partner: ['Aiden', 'Jennifer', 'Ethan'],
  ja: ['Ono Anna'],
  zh: ['Serena', 'Cherry', 'Ethan'],
};

function localConfig(voices: JapaneseVoicePair = { ja: '', zh: '' }, enabled = true) {
  return {
    kind: 'tts',
    provider: japaneseLocalSpeech,
    model: japaneseLocalModel,
    baseUrl: '',
    voices,
    enabled,
  } as const;
}

function englishConfig(
  settings: EnglishSettings = resolveEnglishSettings({ model: 'auto' }),
  enabled = true,
) {
  return { kind: 'tts', provider: englishLocalSpeech, ...settings, baseUrl: '', enabled } as const;
}

function initial(kind: ServiceKind, id = kind === 'chat' ? 'openai' : 'qwen-tts'): TeacherService {
  if (kind === 'chat') {
    const provider = id as ProviderId;
    return {
      kind,
      provider,
      baseUrl: '',
      model: provider === 'openai' ? 'gpt-4o-mini' : (PROVIDERS[provider]?.models[0]?.id ?? ''),
      enabled: true,
    };
  }
  const provider = id as TTSProviderId;
  const vendor = getTTSProvider(provider);
  const model = vendor?.defaultModelId ?? '';
  const voices = vendor?.voices ?? [];
  const first = DEFAULT_TTS_VOICES[provider as keyof typeof DEFAULT_TTS_VOICES] || 'alloy';
  const english = voices.filter((v) => v.language.startsWith('en'));
  const en = english.find((v) => v.id === first)?.id ?? english[0]?.id ?? first;
  const partner =
    english.find((v) => v.id !== en && v.gender !== english.find((a) => a.id === en)?.gender)?.id ??
    english.find((v) => v.id !== en)?.id ??
    voices.find((v) => v.id !== en)?.id ??
    en;
  const ja = voices.find((v) => v.language.startsWith('ja'))?.id ?? first;
  const zh = voices.find((v) => v.language.startsWith('zh'))?.id ?? first;
  const presets: Partial<Record<TTSProviderId, Record<Speaker, string>>> = {
    'qwen-tts': { en: 'Cherry', partner: 'Ethan', ja: 'Ono Anna', zh: 'Serena' },
    'doubao-tts': { en, partner, ja: DEFAULT_DOUBAO_3_VOICE, zh: DEFAULT_DOUBAO_3_VOICE },
    'lemonade-tts': { en: 'bf_emma', partner: 'bm_george', ja: 'jf_alpha', zh: 'zf_xiaoxiao' },
    'azure-tts': {
      en: 'en-US-JennyNeural',
      partner: 'en-US-GuyNeural',
      ja: 'ja-JP-NanamiNeural',
      zh: 'zh-CN-XiaoxiaoNeural',
    },
  };
  return {
    kind,
    provider,
    baseUrl: provider === 'lemonade-tts' ? 'http://127.0.0.1:18765/v1' : '',
    enabled: true,
    model,
    voices: presets[provider] ?? { en, partner, ja, zh },
  };
}

function SpeakerField({
  role,
  provider,
  localOptions,
  value,
  onChange,
  preview,
  pending,
  playing,
}: {
  role: Speaker;
  provider: TTSProviderId | typeof japaneseLocalSpeech | typeof englishLocalSpeech;
  localOptions?: VoiceChoice[];
  value: string;
  onChange: (voice: string) => void;
  preview: () => void;
  pending: boolean;
  playing: boolean;
}) {
  const [editingId, setEditingId] = useState(false);
  const qwen = provider === 'qwen-tts';
  const voices = (
    provider === japaneseLocalSpeech || provider === englishLocalSpeech
      ? []
      : (getTTSProvider(provider)?.voices ?? [])
  ).filter(
    (v) => provider !== 'lemonade-tts' || v.language.startsWith(role === 'partner' ? 'en' : role),
  );
  const suggestions = qwen ? qwenSuggestions[role] : [];
  const manual = editingId || !voices.some((voice) => voice.id === value);
  const name = speakerNames[role];
  const option = (v: (typeof voices)[number]) => {
    const gender = v.gender === 'male' ? '男声' : v.gender === 'female' ? '女声' : '';
    return (
      <option key={v.id} value={v.id}>
        {[v.name, qwen ? gender : v.language].filter(Boolean).join(' · ')}
      </option>
    );
  };
  return (
    <div className={s.speaker}>
      <label>
        {name}
        {localOptions ? (
          <select
            value={value}
            disabled={!localOptions.length}
            onChange={(e) => onChange(e.target.value)}
          >
            {!localOptions.some((v) => v.id === value) && (
              <option value={value} disabled>
                {value ? value + '（不可用）' : '暂无可用音色'}
              </option>
            )}
            <JapaneseVoiceOptions options={localOptions} />
          </select>
        ) : voices.length > 0 ? (
          <select
            value={manual ? '' : value}
            onChange={(e) => {
              setEditingId(!e.target.value);
              onChange(e.target.value);
            }}
          >
            {qwen ? (
              <>
                <optgroup label="推荐试听">
                  {voices.filter((v) => suggestions.includes(v.id)).map(option)}
                </optgroup>
                <optgroup label="其他音色">
                  {voices.filter((v) => !suggestions.includes(v.id)).map(option)}
                </optgroup>
              </>
            ) : (
              voices.map(option)
            )}
            <option value="">手动输入音色 ID</option>
          </select>
        ) : (
          <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="音色 ID" />
        )}
      </label>
      {!!voices.length && manual && (
        <input
          aria-label={name + ' ID'}
          value={value}
          placeholder="音色 ID"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <button
        type="button"
        disabled={!value.trim() || (localOptions && !localOptions.some((v) => v.id === value))}
        onClick={preview}
      >
        {pending ? <Loader2 size={14} className="animate-spin" /> : <Volume2 size={14} />}
        {pending ? '正在合成' : playing ? '停止试听' : '试听'}
        {name}
      </button>
    </div>
  );
}

function ServiceEditor({
  kind,
  language,
  services,
  update,
  focused,
  visible,
}: {
  kind: ServiceKind;
  language: ClassroomLanguage;
  services: AdminServices;
  update: (next: AdminServices) => void;
  focused: boolean;
  visible: boolean;
}) {
  const saved = services[kind];
  const japaneseTts = language === 'ja' && kind === 'tts';
  const englishTts = language === 'en' && kind === 'tts';
  const initialForm = () => (japaneseTts ? localConfig() : initial(kind));
  const [draft, set] = useState<TeacherService>(() => saved?.config ?? initialForm());
  const directory = useJapaneseVoices(visible && draft.provider === japaneseLocalSpeech);
  const form =
    draft.provider === japaneseLocalSpeech && !draft.voices.ja && !draft.voices.zh
      ? localConfig(directory.defaults, draft.enabled)
      : draft;
  const localSpeech = form.provider === japaneseLocalSpeech;
  const englishSpeech = form.provider === englishLocalSpeech;
  const onDevice = localSpeech || englishSpeech;
  const englishDirectory = useEnglishCatalog(visible && englishSpeech);
  const unavailable =
    (localSpeech && !directory.available(form.voices)) ||
    (englishSpeech && !englishDirectory.available(form));
  const [secret, enter] = useState('');
  const [busy, working] = useState<Speaker | 'request' | ''>('');
  const [playing, setPlaying] = useState<Speaker>();
  const [message, notify] = useState('');
  const [warning, warn] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const audition = useRef<AbortController | null>(null);
  useEffect(() => {
    const player = audio.current;
    return () => {
      player?.pause();
      audition.current?.abort();
    };
  }, [visible]);
  const chat = kind === 'chat';
  const providers = chat ? chatList : ttsList;
  const info =
    form.kind === 'chat'
      ? PROVIDERS[form.provider]
      : onDevice
        ? undefined
        : getTTSProvider(form.provider);
  const title = chat ? '对话模型' : '语音合成 TTS';
  const compact =
    focused &&
    !!saved &&
    saved.config.provider === form.provider &&
    saved.config.baseUrl === form.baseUrl &&
    saved.config.model === form.model &&
    !secret;
  const savedVoices: Partial<Record<Speaker, string>> | undefined =
    saved?.config.kind === 'tts' ? saved.config.voices : undefined;
  const currentVoices: Partial<Record<Speaker, string>> = form.kind === 'tts' ? form.voices : {};
  const voiceChanged =
    form.kind === 'tts' &&
    (saved?.config.provider !== form.provider ||
      saved?.config.model !== form.model ||
      roles[language].some((role) => savedVoices?.[role] !== currentVoices[role]));
  const keySource =
    saved && [japaneseLocalSpeech, englishLocalSpeech].includes(saved.config.provider)
      ? services.alternateTts
      : saved;
  const retain =
    keySource?.hasKey &&
    keySource.config.provider === form.provider &&
    keySource.config.baseUrl === form.baseUrl;
  function clear() {
    audio.current?.pause();
    notify('');
    warn('');
  }
  function change(next: TeacherService) {
    clear();
    if (next.provider !== form.provider || next.baseUrl !== form.baseUrl) enter('');
    set(next);
  }
  function switchEngine(local: boolean) {
    if (local === onDevice) return;
    const stored = [saved, services.alternateTts].find(
      (row) =>
        row && [japaneseLocalSpeech, englishLocalSpeech].includes(row.config.provider) === local,
    );
    const next =
      stored?.config ?? (local ? (englishTts ? englishConfig() : localConfig()) : initial('tts'));
    change({ ...next, enabled: form.enabled });
  }
  async function importFromBrowser() {
    clear();
    const prefs = japaneseTts ? savedVoicePrefs() : undefined;
    if (prefs?.engine === 'local') {
      change(localConfig({ ja: prefs.jaVoice, zh: prefs.zhVoice }, form.enabled));
      return notify('已导入本机课堂的日语和中文音色，保存后才会共享。');
    }
    const snapshot =
      (await account.getItem(settingsStorageKey(language))) ??
      (await account.getItem('settings-storage'));
    const state = snapshot?.state;
    if (englishTts) {
      try {
        if (localStorage.getItem('english-study-v1:tts') !== 'true') {
          const prefs = englishPreferences.safeParse(
            JSON.parse(localStorage.getItem(englishVoiceKey) ?? 'null'),
          );
          const fallback =
            state?.ttsProviderId === 'lemonade-tts'
              ? state.ttsVoice
              : state?.ttsProvidersConfig?.['lemonade-tts']?.preferredVoice;
          if (prefs.success) {
            change(englishConfig(resolveEnglishSettings(prefs.data, fallback), form.enabled));
            return notify('已导入本机英语引擎、主声和搭档。保存后才会共享。');
          }
        }
      } catch {
        return warn('无法读取本机英语音色，请在此重新选择。');
      }
    }
    if (!state) return warn('此浏览器没有本机课堂设置，请在这里填写。');
    if (chat) {
      const current = state.providerId && state.providersConfig?.[state.providerId];
      if (!current || !state.providerId || !state.modelId || !current.apiKey?.trim())
        return warn('此浏览器的本机课堂没有已选且填写密钥的模型。也可以直接在这里填写。');
      const custom = state.providerId.startsWith('custom-');
      const provider = custom
        ? current.type === 'openai'
          ? customChat
          : current.type
        : state.providerId;
      if (!chatList.some((item) => item.id === provider))
        return warn('此服务商不支持直接导入，请手动选择接口。');
      const chatConfig = initial('chat', provider);
      if (chatConfig.kind !== 'chat') return;
      set({
        ...chatConfig,
        model: state.modelId,
        baseUrl: current.baseUrl || (custom ? current.defaultBaseUrl : '') || '',
      });
      enter(current.apiKey);
    } else {
      const current = state.ttsProviderId && state.ttsProvidersConfig?.[state.ttsProviderId];
      if (
        !state.ttsProviderId ||
        !current ||
        (!current.apiKey?.trim() && state.ttsProviderId !== 'lemonade-tts')
      )
        return warn('当前浏览器没有可导入的语音密钥。使用本机语音时可以不启用共享 TTS。');
      const provider = state.ttsProviderId.startsWith('custom-')
        ? customSpeech
        : state.ttsProviderId;
      if (!ttsList.some((item) => item.id === provider))
        return warn('此语音服务商不支持直接导入，请手动选择。');
      const preset = initial('tts', provider);
      if (
        preset.kind !== 'tts' ||
        preset.provider === japaneseLocalSpeech ||
        preset.provider === englishLocalSpeech
      )
        return;
      const imported =
        provider === 'lemonade-tts' && language === 'en'
          ? englishKokoroVoice(state.ttsVoice)
          : state.ttsVoice;
      const voices = { ...preset.voices, [language]: imported || preset.voices[language] };
      if (prefs) {
        voices.ja = (!prefs.sharedExternalVoice && prefs.externalJaVoice.trim()) || voices.ja;
        voices.zh =
          (!prefs.sharedExternalVoice && prefs.externalZhVoice.trim()) || imported || voices.zh;
      }
      if (provider === 'lemonade-tts' && language === 'ja' && !/^[jz][fm]_/.test(voices.ja)) {
        voices.ja = preset.voices.ja;
      }
      set({
        ...preset,
        enabled: form.enabled,
        baseUrl: current.baseUrl || current.customDefaultBaseUrl || preset.baseUrl,
        model: current.modelId || preset.model,
        voices,
      });
      enter(current.apiKey || '');
    }
    notify('已从本机课堂填入。请核对设置，保存后才会共享。');
  }
  async function submit(method: 'PUT' | 'POST' | 'DELETE' | 'PATCH', preview?: Speaker) {
    if (
      method === 'DELETE' &&
      !confirm(
        japaneseTts
          ? '清除日语课堂的本机音色、共享服务商设置和密钥？'
          : '清除后台保存的' + title + '设置和密钥？共享课堂将停止使用它。',
      )
    )
      return;
    clear();
    working(preview ?? 'request');
    const controller = method === 'POST' ? new AbortController() : null;
    audition.current = controller;
    try {
      const timeout = AbortSignal.timeout(englishSpeech ? 600000 : localSpeech ? 80000 : 35000);
      const body =
        method === 'DELETE' || method === 'PATCH'
          ? { kind, revision: saved?.revision }
          : { config: form, apiKey: secret, revision: saved?.revision, preview };
      const res = await fetch(api(language), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: controller ? AbortSignal.any([controller.signal, timeout]) : timeout,
      });
      const result = await res.json();
      if (controller?.signal.aborted) return;
      if (!res.ok) return warn(result.error || '操作失败，请重试。');
      if (preview && audio.current) {
        const player = audio.current;
        if (player.closest('[hidden]')) return;
        player.src = 'data:audio/' + result.format + ';base64,' + result.base64;
        await player
          .play()
          .then(() => {
            setPlaying(preview);
            if (englishSpeech && Object.hasOwn(englishEngineNames, result.engine))
              notify(
                '本次试听使用 ' +
                  englishEngineNames[result.engine as keyof typeof englishEngineNames] +
                  '。',
              );
          })
          .catch(() => warn('未能播放试听音频，请检查音色和浏览器声音权限。'));
        return;
      }
      if (method === 'POST')
        return notify(chat ? '对话模型已返回文字，连接正常。' : '语音合成成功，主声音色可用。');
      update(result);
      set(result[kind]?.config ?? initialForm());
      enter('');
      notify(
        method === 'DELETE'
          ? '已清除共享设置。'
          : result[kind]?.config.enabled
            ? chat
              ? '已启用，学员无需填写密钥。'
              : '音色已保存。学员切回课堂或刷新后即可使用。'
            : '已停用共享，设置已保留。',
      );
    } catch {
      if (!controller?.signal.aborted) warn('请求未完成，请检查本机课堂服务后重试。');
    } finally {
      audition.current = null;
      working('');
    }
  }
  return (
    <section className={s.editor} aria-label={title} hidden={chat && focused}>
      <div className={s.serviceHead}>
        <h3>
          {chat ? <Bot size={18} /> : <Volume2 size={18} />}
          {title}
        </h3>
        <span data-on={!!saved?.config.enabled}>
          {saved?.config.enabled ? '共享中' : saved ? '已停用' : '未设置'}
        </span>
        {saved && (
          <button disabled={!!busy || voiceChanged} type="button" onClick={() => submit('PATCH')}>
            {saved.config.enabled ? '暂停共享' : '恢复共享'}
          </button>
        )}
      </div>
      <p>
        {chat
          ? '用于本课程的私教、出题和批改。'
          : englishSpeech
            ? '由老师电脑合成英文录音。主声和搭档分别保存，无需密钥。'
            : localSpeech
              ? '由老师电脑上的日语课堂合成，无需 API Key。'
              : compact
                ? [info?.name || '自定义语音', form.model, retain && '沿用已保存的密钥']
                    .filter(Boolean)
                    .join(' · ')
                : '可选。未启用时仍可使用本机语音。'}
      </p>
      <fieldset disabled={!!busy} className={s.fields}>
        {(japaneseTts || englishTts) && (
          <div
            className={s.actions}
            role="group"
            aria-label={englishTts ? '英语语音引擎' : '日语语音引擎'}
          >
            <button type="button" aria-pressed={onDevice} onClick={() => switchEngine(true)}>
              本机语音
            </button>
            <button type="button" aria-pressed={!onDevice} onClick={() => switchEngine(false)}>
              TTS 服务商
            </button>
          </div>
        )}
        {englishSpeech && (
          <>
            <EnglishEngineField
              directory={englishDirectory}
              value={form.model}
              change={(model) => change({ ...form, model })}
            />
            {form.voices.en === form.voices.partner && (
              <p className={s.warn}>主声和搭档需要选择不同的音色。</p>
            )}
            {busy && (
              <small role="status">正在处理本机语音，首次加载大型模型可能需要一两分钟。</small>
            )}
          </>
        )}
        {localSpeech && (
          <JapaneseVoiceSettings
            directory={directory}
            voices={form.voices}
            onChange={(voices) => change({ ...form, voices })}
          />
        )}
        {form.kind === 'tts' && (
          <div className={s.voices}>
            <audio
              ref={audio}
              onPause={() => setPlaying(undefined)}
              onEnded={() => setPlaying(undefined)}
            />
            <div className={s.row}>
              {roles[language].map((role) => (
                <SpeakerField
                  key={form.provider + role + saved?.revision}
                  role={role}
                  provider={form.provider}
                  localOptions={
                    englishSpeech
                      ? englishDirectory.choices.map((v) => ({
                          id: v.id,
                          name: v.name + (v.gender === 'male' ? ' · 男声' : ' · 女声'),
                          group: v.language === 'en-GB' ? '英式英语' : '美式英语',
                        }))
                      : localSpeech && (role === 'ja' || role === 'zh')
                        ? directory[role]
                        : undefined
                  }
                  value={currentVoices[role] ?? ''}
                  pending={busy === role}
                  playing={playing === role}
                  onChange={(voice) => {
                    if (localSpeech)
                      change(localConfig({ ...form.voices, [role]: voice }, form.enabled));
                    else if (englishSpeech && (role === 'en' || role === 'partner')) {
                      const voices = { ...form.voices, [role]: voice };
                      const other = role === 'en' ? 'partner' : 'en';
                      if (voices[other] === voice) voices[other] = form.voices[role];
                      change({ ...form, voices });
                    } else if (englishSpeech) return;
                    else change({ ...form, voices: { ...form.voices, [role]: voice } });
                  }}
                  preview={() => {
                    if (playing === role && !audio.current?.paused) audio.current?.pause();
                    else void submit('POST', role);
                  }}
                />
              ))}
            </div>
            {saved && voiceChanged && (
              <p className={s.unsaved}>
                {saved.config.enabled
                  ? '音色尚未保存，学员仍使用原来的设置。'
                  : '共享已暂停，请先保存设置，再恢复共享。'}
              </p>
            )}
          </div>
        )}
        {(!compact || japaneseTts || englishTts) && (
          <button type="button" className={s.import} onClick={importFromBrowser}>
            <Download size={15} />
            从本机课堂导入{chat ? '模型' : '语音'}
          </button>
        )}
        {!compact && !onDevice && (
          <>
            <div className={s.row}>
              <label>
                服务商
                <select
                  value={form.provider}
                  onChange={(e) =>
                    change({ ...initial(kind, e.target.value), enabled: form.enabled })
                  }
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                模型 ID
                <input
                  list={'models-' + language + '-' + kind}
                  autoComplete="off"
                  value={form.model}
                  onChange={(e) => change({ ...form, model: e.target.value })}
                  placeholder={chat ? '填写模型名称或部署 ID' : '使用默认模型'}
                />
                <datalist id={'models-' + language + '-' + kind}>
                  {info?.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </label>
            </div>
            <label>
              API 地址（Base URL）
              <input
                autoComplete="off"
                spellCheck={false}
                value={form.baseUrl}
                onChange={(e) => change({ ...form, baseUrl: e.target.value })}
                placeholder={info?.defaultBaseUrl || 'https://服务商域名/v1'}
              />
            </label>
            <label>
              API Key{' '}
              {retain ? ' · 已保存，留空保留' : info?.requiresApiKey === false ? ' · 可选' : ''}
              <input
                autoComplete="new-password"
                type="password"
                spellCheck={false}
                value={secret}
                onChange={(e) => {
                  clear();
                  enter(e.target.value);
                }}
                placeholder={retain ? '留空沿用已保存的密钥' : '粘贴密钥'}
              />
            </label>
            {form.provider === 'doubao-tts' && (
              <p>
                单密钥直接粘贴，双凭据请填 <code>AppID:AccessKey</code>。
              </p>
            )}
          </>
        )}
        <div className={s.actions}>
          <button className={s.primary} disabled={unavailable} onClick={() => submit('PUT')}>
            {form.enabled ? '保存并共享' : '保存设置'}
          </button>
          {!compact && (
            <button disabled={unavailable} onClick={() => submit('POST')}>
              测试连接
            </button>
          )}
          {saved && !compact && (
            <button aria-label={'清除' + title} onClick={() => submit('DELETE')}>
              <Trash2 size={15} />
              清除
            </button>
          )}
          {busy === 'request' && <Loader2 className="animate-spin" size={16} />}
        </div>
      </fieldset>
      {englishSpeech && busy && busy !== 'request' && (
        <button type="button" onClick={() => audition.current?.abort()}>
          取消合成
        </button>
      )}
      {warning && (
        <p className={s.warn} role="alert">
          {warning}
        </p>
      )}
      {message && (
        <p className={s.ok} role="status">
          <CheckCircle2 size={15} />
          {message}
        </p>
      )}
    </section>
  );
}

function LanguageServices({
  language,
  focused,
  visible,
}: {
  language: ClassroomLanguage;
  focused: boolean;
  visible: boolean;
}) {
  const [data, load] = useState<AdminServices>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    void fetch(api(language), { cache: 'no-store', signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (!ctl.signal.aborted) load(result);
      })
      .catch(() => {
        if (!ctl.signal.aborted) fail(true);
      });
    return () => ctl.abort();
  }, [language]);
  if (!data)
    return <p role="status">{failed ? '未能加载设置，请关闭后重试。' : '正在读取本机配置…'}</p>;
  return (
    <div className={focused ? s.voicePanel : s.services}>
      {(['chat', 'tts'] as const).map((kind) => (
        <ServiceEditor
          key={kind}
          language={language}
          kind={kind}
          services={data}
          focused={focused}
          visible={visible}
          update={(result) =>
            load((old) => ({
              ...old,
              [kind]: result[kind],
              ...(kind === 'tts' && { alternateTts: result.alternateTts }),
            }))
          }
        />
      ))}
    </div>
  );
}

export function TeacherKeys({
  close,
  sharing,
  voicesOnly,
}: {
  close: () => void;
  sharing: boolean;
  voicesOnly: boolean;
}) {
  const [language, select] = useState<ClassroomLanguage>('en');
  return (
    <section className={s.keys} id="shared-keys">
      <div className={s.serviceHead}>
        <h2>
          {voicesOnly ? <Volume2 size={19} /> : <KeyRound size={19} />}
          {voicesOnly ? '共享 TTS 音色' : '共享 API 设置'}
        </h2>
        <button onClick={close} aria-label="关闭共享设置">
          <X size={16} />
        </button>
      </div>
      <p>
        {voicesOnly
          ? '分别选择音色并试听，保存后约 30 秒内同步给跟随课堂的学员。两门课均分别保留本机和服务商设置。'
          : '给通过访问验证的学员统一配置。密钥保存在本机服务器，学员浏览器只收到服务商和模型信息。已打开的课堂约 30 秒内同步。'}
        云端试听和使用可能产生费用。
      </p>
      <div className={s.languages} role="group" aria-label="配置课堂">
        {(['en', 'ja'] as const).map((id) => (
          <button type="button" key={id} aria-pressed={language === id} onClick={() => select(id)}>
            {id === 'en' ? '英语课堂' : '日语课堂'}
          </button>
        ))}
        <small>两门课分别保存，互不影响。</small>
        {sharing ? (
          <a
            href={'/ai/teacher/' + (language === 'en' ? 'english' : 'japanese')}
            target="_blank"
            rel="noreferrer"
          >
            预览学员课堂 ↗
          </a>
        ) : (
          <small>本机未启用分享。个人学习请在课堂内设置模型和 TTS。</small>
        )}
      </div>
      {(['en', 'ja'] as const).map((id) => (
        <div key={id} hidden={language !== id}>
          <LanguageServices language={id} focused={voicesOnly} visible={language === id} />
        </div>
      ))}
    </section>
  );
}
