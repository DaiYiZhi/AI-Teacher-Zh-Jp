'use client';
import { useEffect, useState } from 'react';
import { KeyRound, CheckCircle2, Download, Loader2, Trash2, Volume2, Bot, X } from 'lucide-react';
import { PROVIDERS, type ProviderId } from '@/lib/ai/providers';
import {
  DEFAULT_TTS_VOICES,
  DEFAULT_DOUBAO_3_VOICE,
  getTTSProvider,
  TTS_PROVIDERS,
} from '@/lib/audio/constants';
import type { TTSProviderId } from '@/lib/audio/types';
import type { SettingsState } from '@/lib/store/settings';
import { createKVPersistStorage } from '@/lib/store/kv-persist';
import { settingsStorageKey } from '@/lib/classroom-path';
import {
  customChat,
  customSpeech,
  speakerNames,
  type AdminServices,
  type ClassroomLanguage,
  type ServiceKind,
  type TeacherService,
  type Speaker,
} from '@/lib/teacher-services';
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

function ServiceEditor({
  kind,
  language,
  services,
  update,
}: {
  kind: ServiceKind;
  language: ClassroomLanguage;
  services: AdminServices;
  update: (next: AdminServices) => void;
}) {
  const saved = services[kind];
  const [form, set] = useState<TeacherService>(() => saved?.config ?? initial(kind));
  const [secret, enter] = useState('');
  const [busy, working] = useState('');
  const [message, notify] = useState('');
  const [warning, warn] = useState('');
  const chat = kind === 'chat';
  const providers = chat ? chatList : ttsList;
  const info = form.kind === 'chat' ? PROVIDERS[form.provider] : getTTSProvider(form.provider);
  const title = chat ? '对话模型' : '语音合成 TTS';
  const retain =
    saved?.hasKey &&
    saved.config.provider === form.provider &&
    saved.config.baseUrl === form.baseUrl;
  function clear() {
    notify('');
    warn('');
  }
  function change(next: TeacherService) {
    clear();
    if (next.provider !== form.provider || next.baseUrl !== form.baseUrl) enter('');
    set(next);
  }
  async function importFromBrowser() {
    clear();
    const snapshot =
      (await account.getItem(settingsStorageKey(language))) ??
      (await account.getItem('settings-storage'));
    const state = snapshot?.state;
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
      set({
        ...initial('chat', provider),
        model: state.modelId,
        baseUrl: current.baseUrl || (custom ? current.defaultBaseUrl : '') || '',
      });
      enter(current.apiKey);
    } else {
      const current = state.ttsProviderId && state.ttsProvidersConfig?.[state.ttsProviderId];
      if (!state.ttsProviderId || !current?.apiKey?.trim())
        return warn('当前浏览器没有可导入的语音密钥。使用本机语音时可以不启用共享 TTS。');
      const provider = state.ttsProviderId.startsWith('custom-')
        ? customSpeech
        : state.ttsProviderId;
      if (!ttsList.some((item) => item.id === provider))
        return warn('此语音服务商不支持直接导入，请手动选择。');
      const preset = initial('tts', provider);
      if (preset.kind !== 'tts') return;
      set({
        ...preset,
        baseUrl: current.baseUrl || current.customDefaultBaseUrl || '',
        model: current.modelId || preset.model,
        voices: { ...preset.voices, [language]: state.ttsVoice || preset.voices[language] },
      });
      enter(current.apiKey);
    }
    notify('已从本机课堂填入。请核对设置，保存后才会共享。');
  }
  async function submit(method: 'PUT' | 'POST' | 'DELETE' | 'PATCH') {
    if (
      method === 'DELETE' &&
      !confirm('清除后台保存的' + title + '设置和密钥？共享课堂将停止使用它。')
    )
      return;
    clear();
    working(method);
    try {
      const body =
        method === 'DELETE' || method === 'PATCH'
          ? { kind, revision: saved?.revision }
          : { config: form, apiKey: secret, revision: saved?.revision };
      const res = await fetch(api(language), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(35000),
      });
      const result = await res.json();
      if (!res.ok) return warn(result.error || '操作失败，请重试。');
      if (method === 'POST')
        return notify(chat ? '对话模型已返回文字，连接正常。' : '语音合成成功，主声音色可用。');
      update(result);
      set(result[kind]?.config ?? initial(kind));
      enter('');
      notify(
        method === 'DELETE'
          ? '已清除共享设置。'
          : result[kind]?.config.enabled
            ? '已启用，学员无需填写密钥。'
            : '已停用共享，设置已保留。',
      );
    } catch {
      warn('请求未完成，请检查本机课堂服务后重试。');
    } finally {
      working('');
    }
  }
  return (
    <section className={s.editor} aria-label={title}>
      <div className={s.serviceHead}>
        <h3>
          {chat ? <Bot size={18} /> : <Volume2 size={18} />}
          {title}
        </h3>
        <span data-on={!!saved?.config.enabled}>
          {saved?.config.enabled ? '共享中' : saved ? '已停用' : '未设置'}
        </span>
        {saved && (
          <button disabled={!!busy} type="button" onClick={() => submit('PATCH')}>
            {saved.config.enabled ? '暂停共享' : '恢复共享'}
          </button>
        )}
      </div>
      <p>{chat ? '用于本课程的私教、出题和批改。' : '可选。未启用时仍可使用本机语音。'}</p>
      <fieldset disabled={!!busy} className={s.fields}>
        <button type="button" className={s.import} onClick={importFromBrowser}>
          <Download size={15} />
          从本机课堂导入{chat ? '模型' : '语音'}
        </button>
        <div className={s.row}>
          <label>
            服务商
            <select value={form.provider} onChange={(e) => change(initial(kind, e.target.value))}>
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
          API Key {retain ? ' · 已保存，留空保留' : info?.requiresApiKey === false ? ' · 可选' : ''}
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
        {form.kind === 'tts' && (
          <details className={s.voices}>
            <summary>{language === 'en' ? '英语主声与对话搭档' : '日语示范与中文讲解'}</summary>
            <div className={s.row}>
              {((language === 'en' ? ['en', 'partner'] : ['ja', 'zh']) as Speaker[]).map((role) => (
                <label key={role}>
                  {speakerNames[role]}
                  <input
                    list={'teacher-voices-' + language}
                    value={form.voices[role]}
                    onChange={(e) =>
                      change({ ...form, voices: { ...form.voices, [role]: e.target.value } })
                    }
                  />
                </label>
              ))}
            </div>
            <datalist id={'teacher-voices-' + language}>
              {getTTSProvider(form.provider)?.voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </datalist>
          </details>
        )}
        <div className={s.actions}>
          <button className={s.primary} onClick={() => submit('PUT')}>
            {form.enabled ? '保存并共享' : '保存设置'}
          </button>
          <button onClick={() => submit('POST')}>测试连接</button>
          {saved && (
            <button aria-label={'清除' + title} onClick={() => submit('DELETE')}>
              <Trash2 size={15} />
              清除
            </button>
          )}
          {busy && <Loader2 className="animate-spin" size={16} />}
        </div>
      </fieldset>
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

function LanguageServices({ language }: { language: ClassroomLanguage }) {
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
    <div className={s.services}>
      {(['chat', 'tts'] as const).map((kind) => (
        <ServiceEditor
          key={kind}
          language={language}
          kind={kind}
          services={data}
          update={(result) => load((old) => ({ ...old, [kind]: result[kind] }))}
        />
      ))}
    </div>
  );
}

export function TeacherKeys({ close, sharing }: { close: () => void; sharing: boolean }) {
  const [language, select] = useState<ClassroomLanguage>('en');
  return (
    <section className={s.keys} id="shared-keys">
      <div className={s.serviceHead}>
        <h2>
          <KeyRound size={19} />
          共享 API 设置
        </h2>
        <button onClick={close} aria-label="关闭共享设置">
          <X size={16} />
        </button>
      </div>
      <p>
        给通过访问验证的学员统一配置。密钥保存在本机服务器，学员浏览器只收到服务商和模型信息。已打开的课堂约
        30 秒内同步。测试和使用可能产生服务商费用。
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
          <LanguageServices language={id} />
        </div>
      ))}
    </section>
  );
}
