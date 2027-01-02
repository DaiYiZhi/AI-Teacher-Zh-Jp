'use client';

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useSettingsStore } from '@/lib/store/settings';
import { isSharedClassroom } from '@/lib/classroom-path';
import {
  TTS_PROVIDERS,
  DEFAULT_TTS_VOICES,
  DEFAULT_DOUBAO_3_VOICE,
  DEFAULT_MOSS_TTS_MODEL,
  DEFAULT_MOSS_VOICE,
  DOUBAO_TTS_3_MODEL,
  DOUBAO_TTS_2_MODEL,
  DOUBAO_ICL_2_MODEL,
  MOSS_TTS_MODELS,
  isQwenCloneVoice,
  QWEN_TTS_REALTIME_MODEL,
  QWEN_TTS_VOICE_CLONE_MODEL,
  resolveDoubaoResourceId,
  resolveTTSModelForVoice,
  getManuallySelectableTTSModels,
} from '@/lib/audio/constants';
import type { TTSProviderId } from '@/lib/audio/types';
import {
  Volume2,
  Loader2,
  CheckCircle2,
  XCircle,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Route,
  Server,
  Trash2,
  Upload,
  Wand2,
  FileAudio,
  Mic,
  Square,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { createLogger } from '@/lib/logger';
import { classroomPath } from '@/lib/classroom-path';
import { useTTSPreview } from '@/lib/audio/use-tts-preview';
import { ensureVoicesLoaded } from '@/lib/audio/browser-tts-preview';
import { englishKokoroVoice, englishKokoroVoices } from '@/lib/audio/classroom-voices';
import { PersonalEnglishSpeech, type PersonalSpeechProps } from './english-speech';
import { isTTSProviderConfigured, isTTSProviderEnabled } from '@/lib/audio/provider-enablement';
import { isCustomTTSProvider } from '@/lib/audio/types';
import {
  getVoxCPMProviderOptions,
  normalizeQwenReferenceAudio,
  preserveRecordedVoiceName,
  normalizeVoxCPMReferenceAudio,
  validateVoxCPMReferenceAudio,
  VOXCPM_REFERENCE_AUDIO_MAX_SECONDS,
  useVoxCPMVoiceProfiles,
  useQwenVoiceProfiles,
} from '@/lib/audio/voxcpm-voices';
import {
  VOXCPM_BACKENDS,
  VOXCPM_TTS_PROVIDER_ID,
  buildVoxCPMBackendUrl,
  getVoxCPMBackendEndpoint,
  getVoxCPMProfileVoiceId,
  normalizeVoxCPMBackend,
  VOXCPM_VLLM_MODEL_ID,
  voxCPMBackendSupportsReferenceAudio,
} from '@/lib/audio/voxcpm';

const log = createLogger('TTSSettings');

export interface ClassroomTTS {
  english?: PersonalSpeechProps;
  language: 'en' | 'ja';
  active: boolean;
  onChange: (active: boolean) => void;
}

interface TTSSettingsProps {
  selectedProviderId: TTSProviderId;
  classroom?: ClassroomTTS;
}

function classroomTTSDescription(
  classroom: ClassroomTTS,
  provider: TTSProviderId,
  unavailable: boolean,
) {
  if (!classroom.active) {
    if (classroom.language === 'ja')
      return '当前使用「音色语速」中的本机声线。开启后使用所选服务商。';
    return '当前使用下方本机英语引擎。开启后改用所选 TTS 服务商。';
  }
  if (unavailable) return '请先配置可用的语音服务商。';
  if (classroom.language === 'ja') return '在「音色语速」中可分别调节中文和日语的声音与语速。';
  return provider === 'browser-native-tts'
    ? '示范使用浏览器英语语音。整卷听力和 WAV 仍使用本机 Kokoro。'
    : '示范和听力试卷都会将朗读文本发送给当前服务商。入门课稍慢。';
}

function BrowserVoiceSelect({
  language,
  voice,
  change,
}: {
  language: ClassroomTTS['language'];
  voice: string;
  change: (voice: string) => void;
}) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    let disposed = false;
    const update = () =>
      void ensureVoicesLoaded().then((items) => {
        if (!disposed) setVoices(items.filter((v) => v.lang.toLowerCase().startsWith(language)));
      });
    update();
    window.speechSynthesis?.addEventListener('voiceschanged', update);
    return () => {
      disposed = true;
      window.speechSynthesis?.removeEventListener('voiceschanged', update);
    };
  }, [language]);
  return (
    <label className="block space-y-2">
      <span>浏览器{language === 'en' ? '英语' : '日语'}音色</span>
      <select
        className="w-full rounded-md border bg-background p-2"
        value={voice}
        onChange={(e) => change(e.target.value)}
      >
        <option value="default">自动选择{voices.length ? '' : '（浏览器尚未提供可选音色）'}</option>
        {voices.map((v) => (
          <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>
            {v.name} · {v.lang}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TTSSettings({ selectedProviderId, classroom }: TTSSettingsProps) {
  const { t, locale } = useI18n();
  const english = classroom?.language === 'en';
  const browser = selectedProviderId === 'browser-native-tts';
  const classroomLabel = english ? '英语课堂使用当前 TTS' : '日语课堂使用当前 TTS';
  const sample = english
    ? 'Hello, welcome to your English lesson.'
    : classroom
      ? 'こんにちは。今日も一緒に日本語を勉強しましょう。'
      : t('settings.ttsTestTextDefault');

  const ttsVoice = useSettingsStore((state) => state.ttsVoice);
  const ttsSpeed = useSettingsStore((state) => state.ttsSpeed);
  const setTTSSpeed = useSettingsStore((state) => state.setTTSSpeed);
  const ttsEnabled = useSettingsStore((state) => state.ttsEnabled);
  const setTTSEnabled = useSettingsStore((state) => state.setTTSEnabled);
  const ttsProvidersConfig = useSettingsStore((state) => state.ttsProvidersConfig);
  const setTTSProviderConfig = useSettingsStore((state) => state.setTTSProviderConfig);
  const activeProviderId = useSettingsStore((state) => state.ttsProviderId);
  const setTTSVoice = useSettingsStore((state) => state.setTTSVoice);
  const removeCustomTTSProvider = useSettingsStore((state) => state.removeCustomTTSProvider);

  const ttsProvider = TTS_PROVIDERS[selectedProviderId as keyof typeof TTS_PROVIDERS];
  const isCustom = isCustomTTSProvider(selectedProviderId);
  // Voice-clone models are resolved from the picked voice, never chosen by
  // hand, so they are hidden from the manual model list.
  const manuallySelectableModels = getManuallySelectableTTSModels(selectedProviderId);
  const providerConfig = ttsProvidersConfig[selectedProviderId];
  const isServerConfigured = !!providerConfig?.isServerConfigured;
  // Per-provider enablement (#665): the toggle is meaningful only for an
  // AVAILABLE provider (configured / server-managed). An unconfigured provider
  // can't be "enabled" into the picker, so its toggle is disabled. Server
  // force-disable also locks it. `checked` reflects the true effective state.
  const providerServerDisabled = !!providerConfig?.serverDisabled;
  const providerConfigured = isTTSProviderConfigured(selectedProviderId, providerConfig);
  const providerEnableLocked = providerServerDisabled || !providerConfigured;
  const providerEnabled = isTTSProviderEnabled(selectedProviderId, providerConfig);
  const isVoxCPM = selectedProviderId === 'voxcpm-tts';
  const voxcpmBackend = normalizeVoxCPMBackend(providerConfig?.providerOptions?.backend);
  const requiresApiKey = isCustom
    ? !!providerConfig?.requiresApiKey
    : !!ttsProvider?.requiresApiKey;
  const isKeylessLocalProvider = !isCustom && !requiresApiKey && !!ttsProvider?.defaultBaseUrl;

  // When testing a non-active provider, use that provider's default voice
  // instead of the active provider's voice (which may be incompatible).
  const englishLemonade = english && selectedProviderId === 'lemonade-tts';
  const kokoroVoice = englishKokoroVoice(
    englishLemonade ? ttsVoice : ttsProvidersConfig['lemonade-tts']?.preferredVoice,
  );
  const effectiveVoice = englishLemonade
    ? kokoroVoice
    : selectedProviderId === activeProviderId
      ? ttsVoice
      : isCustomTTSProvider(selectedProviderId)
        ? ((providerConfig?.customVoices as Array<{ id: string }> | undefined) || [])[0]?.id ||
          'default'
        : DEFAULT_TTS_VOICES[selectedProviderId as keyof typeof DEFAULT_TTS_VOICES] || 'default';
  const cloneSpeedDisabled = selectedProviderId === 'qwen-tts' && isQwenCloneVoice(effectiveVoice);

  const [showApiKey, setShowApiKey] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [testText, setTestText] = useState(sample);
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const [syncingMossVoices, setSyncingMossVoices] = useState(false);
  const { previewing: testingTTS, startPreview, stopPreview } = useTTSPreview();

  const isMoss = selectedProviderId === 'moss-tts';
  const mossVoices = (() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; language?: string }> = [];
    for (const v of [
      ...TTS_PROVIDERS['moss-tts'].voices,
      ...((providerConfig?.customVoices as
        | Array<{ id: string; name: string; language?: string }>
        | undefined) || []),
    ]) {
      if (!v?.id || seen.has(v.id)) continue;
      seen.add(v.id);
      list.push(v);
    }
    return list;
  })();

  const handleSyncMossVoices = async () => {
    setSyncingMossVoices(true);
    try {
      const res = await fetch(classroomPath('/api/moss-voices'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: ttsProvidersConfig['moss-tts']?.apiKey || '',
          baseUrl: ttsProvidersConfig['moss-tts']?.baseUrl || '',
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        voices?: Array<{ id: string; name: string; language?: string; scope?: string }>;
      } | null;
      if (!res.ok || !data?.success || !Array.isArray(data.voices)) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      const synced = data.voices.map((v) => ({
        id: v.id,
        name: v.scope === 'private' ? `${v.name}（私有）` : v.name,
      }));
      setTTSProviderConfig('moss-tts', { customVoices: synced });
      toast.success(`已同步 ${synced.length} 个 MOSS 音色`);
    } catch (error) {
      log.error('MOSS voice sync failed:', error);
      toast.error(
        `同步 MOSS 音色失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setSyncingMossVoices(false);
    }
  };

  // Doubao TTS uses compound "appId:accessKey" — split for separate UI fields
  const isDoubao = selectedProviderId === 'doubao-tts';
  const rawApiKey = ttsProvidersConfig[selectedProviderId]?.apiKey || '';
  const doubaoColonIdx = rawApiKey.indexOf(':');
  const doubaoAppId = isDoubao && doubaoColonIdx > 0 ? rawApiKey.slice(0, doubaoColonIdx) : '';
  const doubaoAccessKey =
    isDoubao && doubaoColonIdx > 0
      ? rawApiKey.slice(doubaoColonIdx + 1)
      : isDoubao
        ? rawApiKey
        : '';

  const setDoubaoCompoundKey = (appId: string, accessKey: string) => {
    // Keep the separator while the second field is empty. A bare value is
    // interpreted as a single plan key and would move the App ID to that field.
    const combined = appId ? `${appId}:${accessKey}` : accessKey;
    setTTSProviderConfig(selectedProviderId, { apiKey: combined });
  };
  const incompletePair =
    isDoubao && !isServerConfigured && !!doubaoAppId && !doubaoAccessKey.trim();

  // Keep the sample text in sync with locale changes.
  useEffect(() => {
    setTestText(sample);
  }, [sample]);

  // Reset transient UI state when switching providers.
  useEffect(() => {
    stopPreview();
    setShowApiKey(false);
    setTestStatus('idle');
    setTestMessage('');
  }, [selectedProviderId, effectiveVoice, stopPreview]);

  const handleTestTTS = async () => {
    if (!testText.trim()) return;

    setTestStatus('testing');
    setTestMessage('');

    try {
      const providerOptions =
        selectedProviderId === 'voxcpm-tts'
          ? {
              ...(ttsProvidersConfig[selectedProviderId]?.providerOptions || {}),
              ...(await getVoxCPMProviderOptions(effectiveVoice, {
                role: 'teacher',
                locale: english ? 'en-US' : locale,
              })),
            }
          : english && selectedProviderId === 'qwen-tts'
            ? { languageType: 'English' }
            : selectedProviderId === 'moss-tts'
              ? {
                  ...(ttsProvidersConfig['moss-tts']?.providerOptions || {}),
                  ...(english
                    ? { language: 'English' }
                    : classroom?.language === 'ja' && /[ぁ-ヿ]/u.test(testText)
                      ? { language: 'Japanese' }
                      : {}),
                }
              : undefined;
      await startPreview({
        text: testText,
        providerId: selectedProviderId,
        modelId: resolveTTSModelForVoice(
          selectedProviderId,
          effectiveVoice,
          ttsProvidersConfig[selectedProviderId]?.modelId || ttsProvider?.defaultModelId || '',
        ),
        voice: effectiveVoice,
        speed: ttsSpeed,
        apiKey: ttsProvidersConfig[selectedProviderId]?.apiKey,
        // Managed providers resolve their base URL server-side; only send the
        // client's own base URL (custom providers).
        baseUrl:
          ttsProvidersConfig[selectedProviderId]?.baseUrl ||
          providerConfig?.customDefaultBaseUrl ||
          '',
        providerOptions,
      });
      setTestStatus('success');
      setTestMessage(t('settings.ttsTestSuccess'));
    } catch (error) {
      log.error('TTS test failed:', error);
      setTestStatus('error');
      setTestMessage(
        error instanceof Error && error.message
          ? `${t('settings.ttsTestFailed')}: ${error.message}`
          : t('settings.ttsTestFailed'),
      );
    }
  };

  const effectiveBaseUrl =
    ttsProvidersConfig[selectedProviderId]?.baseUrl ||
    (isCustom ? providerConfig?.customDefaultBaseUrl : ttsProvider?.defaultBaseUrl) ||
    '';
  const endpointPath = (() => {
    if (isCustom) return '/audio/speech';
    switch (selectedProviderId) {
      case 'openai-tts':
      case 'glm-tts':
      case 'lemonade-tts':
        return '/audio/speech';
      case 'azure-tts':
        return '/cognitiveservices/v1';
      case 'qwen-tts':
        return /realtime/i.test(ttsProvidersConfig['qwen-tts']?.modelId || '')
          ? '/api-ws/v1/realtime?model=qwen3-tts-flash-realtime'
          : '/services/aigc/multimodal-generation/generation';
      case 'voxcpm-tts':
        return getVoxCPMBackendEndpoint(voxcpmBackend);
      case 'elevenlabs-tts':
        return '/text-to-speech';
      case 'minimax-tts':
        return '/v1/t2a_v2';
      case 'moss-tts':
        return effectiveBaseUrl.replace(/\/+$/, '').endsWith('/v1')
          ? '/audio/speech'
          : '/v1/audio/speech';
      case 'doubao-tts':
        return '/unidirectional';
      default:
        return '';
    }
  })();
  const requestUrl =
    effectiveBaseUrl && endpointPath
      ? selectedProviderId === 'voxcpm-tts'
        ? buildVoxCPMBackendUrl(effectiveBaseUrl, voxcpmBackend)
        : effectiveBaseUrl.replace(/\/+$/, '') + endpointPath
      : '';
  const isVoxCPMVLLMOmni = voxcpmBackend === 'vllm-omni';

  return (
    <div className={cn('space-y-6', isVoxCPM ? 'max-w-5xl' : 'max-w-3xl')}>
      <div className="flex items-center justify-between rounded-lg border border-border/60 bg-background px-3 py-2.5">
        <div className="min-w-0 pr-3">
          <p className="text-sm font-medium">
            {classroom ? classroomLabel : t('settings.enableTTS')}
          </p>
          <p className="text-xs text-muted-foreground">
            {classroom
              ? classroomTTSDescription(
                  classroom,
                  selectedProviderId,
                  providerEnableLocked || incompletePair,
                )
              : t('settings.ttsEnabledDescription')}
          </p>
        </div>
        <Switch
          checked={classroom ? classroom.active : ttsEnabled}
          onCheckedChange={classroom ? classroom.onChange : setTTSEnabled}
          aria-label={classroom ? classroomLabel : t('settings.enableTTS')}
        />
      </div>

      {english && classroom.english && (
        classroom.active ? (
          <button type="button" className="rounded-md border px-3 py-2 text-sm"
            onClick={() => classroom.onChange(false)}>切换到本机英语引擎 · 自动 / Kokoro / F5 / Fish</button>
        ) : <PersonalEnglishSpeech {...classroom.english} speed={ttsSpeed}/>
      )}
      {english && (classroom.active || !classroom.english) && (!classroom.active || englishLemonade || browser) && (
        <label className="block space-y-2">
          <span>{classroom.active && browser ? '听力与 WAV 音色' : '英语音色'} · Kokoro</span>
          <select
            className="w-full rounded-md border bg-background p-2"
            value={kokoroVoice}
            onChange={(e) =>
              englishLemonade
                ? setTTSVoice(e.target.value)
                : setTTSProviderConfig('lemonade-tts', { preferredVoice: e.target.value })
            }
          >
            {englishKokoroVoices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} · {v.language === 'en-GB' ? '英式' : '美式'} ·{' '}
                {v.gender === 'male' ? '男声' : '女声'}
              </option>
            ))}
          </select>
        </label>
      )}
      {classroom && browser && (
        <BrowserVoiceSelect
          language={classroom.language}
          voice={effectiveVoice}
          change={setTTSVoice}
        />
      )}

      {/* Browser-native TTS can't produce managed audio files, so the Pro-mode
          timeline's per-line audio (preview / regenerate / bulk voiceover) is
          unavailable on it — surface that when this provider is selected. */}
      {!classroom && browser && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          {t('settings.ttsBrowserNativeTimelineNotice')}
        </div>
      )}

      {/* Enable / disable this provider for the voice picker and auto-assignment (#665). */}
      {!classroom && (
        <div className="flex items-center justify-between rounded-lg border border-border/60 bg-background px-3 py-2.5">
          <div className="min-w-0 pr-3">
            <p className="text-sm font-medium">{t('settings.ttsProviderEnabledLabel')}</p>
            <p className="text-[11px] text-muted-foreground">
              {providerServerDisabled
                ? t('settings.ttsProviderDisabledByAdmin')
                : !providerConfigured
                  ? t('settings.ttsProviderUnavailableHint')
                  : t('settings.ttsProviderEnabledHint')}
            </p>
          </div>
          <Switch
            checked={providerEnabled}
            disabled={providerEnableLocked}
            onCheckedChange={(checked) =>
              setTTSProviderConfig(selectedProviderId, { enabled: checked })
            }
          />
        </div>
      )}

      {/* Server-configured notice */}
      {isServerConfigured && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30 p-3 text-sm text-blue-700 dark:text-blue-300">
          {classroom
            ? '服务地址和密钥由服务器管理。你可以在这里选择音色和试听。'
            : t('settings.serverConfiguredNotice')}
        </div>
      )}

      {/* API Key & Base URL — hidden for managed providers, which are admin-owned
          and not overridable from the client. */}
      {!isServerConfigured &&
        (requiresApiKey || isCustom || isVoxCPM || isKeylessLocalProvider) &&
        (isVoxCPM ? (
          <div className="rounded-lg border border-border/60 bg-background px-3 py-2.5">
            <div className="flex flex-col gap-2 md:flex-row md:items-end">
              <div className="min-w-0 md:w-[150px] md:shrink-0">
                <Label className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Server className="h-3 w-3" />
                  {t('settings.voxcpmBackend')}
                </Label>
                <Select
                  value={voxcpmBackend}
                  onValueChange={(backend) =>
                    setTTSProviderConfig(selectedProviderId, {
                      providerOptions: {
                        ...(providerConfig?.providerOptions || {}),
                        backend,
                      },
                    })
                  }
                >
                  <SelectTrigger size="sm" className="w-full rounded-md text-sm shadow-none">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VOXCPM_BACKENDS.map((backend) => (
                      <SelectItem key={backend.id} value={backend.id}>
                        {backend.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 md:flex-1">
                <Label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                  {t('settings.ttsBaseUrl')}
                </Label>
                <Input
                  name={`tts-base-url-${selectedProviderId}`}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={ttsProvider?.defaultBaseUrl || t('settings.enterCustomBaseUrl')}
                  value={ttsProvidersConfig[selectedProviderId]?.baseUrl || ''}
                  onChange={(e) =>
                    setTTSProviderConfig(selectedProviderId, {
                      baseUrl: e.target.value,
                    })
                  }
                  className="h-8 min-w-0 rounded-md font-mono text-sm shadow-none"
                />
              </div>

              {isVoxCPMVLLMOmni && (
                <div className="min-w-0 md:w-[130px] md:shrink-0">
                  <Label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    {t('media.model')}
                  </Label>
                  <Input
                    name={`tts-model-${selectedProviderId}`}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={VOXCPM_VLLM_MODEL_ID}
                    value={ttsProvidersConfig[selectedProviderId]?.modelId || ''}
                    onChange={(e) =>
                      setTTSProviderConfig(selectedProviderId, {
                        modelId: e.target.value,
                      })
                    }
                    className="h-8 min-w-0 rounded-md font-mono text-sm shadow-none"
                  />
                </div>
              )}
            </div>

            <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md bg-muted/25 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              <span className="inline-flex shrink-0 items-center gap-1.5 font-medium">
                <Route className="h-3 w-3" />
                {t('settings.requestUrl')}
              </span>
              {requestUrl ? (
                <code
                  className="min-w-0 flex-1 truncate font-mono text-foreground/80"
                  title={requestUrl}
                >
                  {requestUrl}
                </code>
              ) : (
                <span className="min-w-0 flex-1 truncate">
                  {t('settings.voxcpmBaseUrlPending')}
                </span>
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              className={cn(
                'grid grid-cols-1 gap-4',
                isDoubao ? 'md:grid-cols-3' : 'md:grid-cols-2',
              )}
            >
              {isDoubao ? (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="tts-doubao-app-id" className="text-sm">
                      {t('settings.doubaoAppId')}
                    </Label>
                    <div className="relative">
                      <Input
                        name={`tts-app-id-${selectedProviderId}`}
                        id="tts-doubao-app-id"
                        type={showApiKey ? 'text' : 'password'}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="App ID"
                        value={doubaoAppId}
                        onChange={(e) => setDoubaoCompoundKey(e.target.value, doubaoAccessKey)}
                        className="font-mono text-sm pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="tts-doubao-access-key" className="text-sm">
                      {t('settings.doubaoAccessKey')}
                    </Label>
                    <div className="relative">
                      <Input
                        name={`tts-access-key-${selectedProviderId}`}
                        id="tts-doubao-access-key"
                        type={showApiKey ? 'text' : 'password'}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder={t('settings.enterApiKey')}
                        value={doubaoAccessKey}
                        onChange={(e) => setDoubaoCompoundKey(doubaoAppId, e.target.value)}
                        className="font-mono text-sm pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-2">
                  <Label className="text-sm">{t('settings.ttsApiKey')}</Label>
                  <div className="relative">
                    <Input
                      name={`tts-api-key-${selectedProviderId}`}
                      type={showApiKey ? 'text' : 'password'}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={t('settings.enterApiKey')}
                      value={ttsProvidersConfig[selectedProviderId]?.apiKey || ''}
                      onChange={(e) =>
                        setTTSProviderConfig(selectedProviderId, {
                          apiKey: e.target.value,
                        })
                      }
                      className="font-mono text-sm pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey(!showApiKey)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-2">
                <Label className="text-sm">{t('settings.ttsBaseUrl')}</Label>
                <Input
                  name={`tts-base-url-${selectedProviderId}`}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={
                    isCustom
                      ? providerConfig?.customDefaultBaseUrl || 'http://localhost:8000/v1'
                      : ttsProvider?.defaultBaseUrl || t('settings.enterCustomBaseUrl')
                  }
                  value={ttsProvidersConfig[selectedProviderId]?.baseUrl || ''}
                  onChange={(e) =>
                    setTTSProviderConfig(selectedProviderId, {
                      baseUrl: e.target.value,
                    })
                  }
                  className="text-sm"
                />
              </div>
            </div>
            {requestUrl && (
              <p className="break-all text-xs text-muted-foreground">
                {t('settings.requestUrl')}: {requestUrl}
              </p>
            )}
            {isDoubao && (
              <p className="text-[11px] text-muted-foreground">
                {incompletePair
                  ? '已填写 App ID，请继续填写 Access Key。'
                  : '使用单个 API Key 时，留空 App ID，将密钥填入 Access Key。使用双凭据时，两项都要填写。'}
              </p>
            )}
          </>
        ))}

      {isDoubao && (
        <div className="space-y-3 rounded-lg border border-border/60 bg-background p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-sm">模型版本（X-Api-Resource-Id）</Label>
              <Select
                value={resolveDoubaoResourceId(
                  effectiveVoice,
                  ttsProvidersConfig['doubao-tts']?.modelId,
                )}
                onValueChange={(nextModel) => {
                  setTTSProviderConfig('doubao-tts', { modelId: nextModel });
                  if (
                    nextModel === DOUBAO_TTS_3_MODEL &&
                    !/_v3_/i.test(effectiveVoice) &&
                    !effectiveVoice.startsWith('S_')
                  ) {
                    setTTSVoice(DEFAULT_DOUBAO_3_VOICE);
                  } else if (nextModel === DOUBAO_TTS_2_MODEL && /_v3_/i.test(effectiveVoice)) {
                    setTTSVoice(DEFAULT_TTS_VOICES['doubao-tts']);
                  }
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DOUBAO_TTS_3_MODEL}>
                    豆包语音合成 3.0 (seed-tts-3.0)
                  </SelectItem>
                  <SelectItem value={DOUBAO_TTS_2_MODEL}>
                    豆包语音合成 2.0 (seed-tts-2.0)
                  </SelectItem>
                  <SelectItem value={DOUBAO_ICL_2_MODEL}>
                    豆包声音复刻 2.0 (seed-icl-2.0)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm">预设音色</Label>
              <Select
                value={
                  TTS_PROVIDERS['doubao-tts'].voices.some((v) => v.id === effectiveVoice)
                    ? effectiveVoice
                    : '__custom__'
                }
                onValueChange={(val) => {
                  if (val === '__custom__') return;
                  setTTSVoice(val);
                  setTTSProviderConfig('doubao-tts', {
                    modelId: resolveDoubaoResourceId(
                      val,
                      ttsProvidersConfig['doubao-tts']?.modelId,
                    ),
                  });
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue placeholder="选择预设音色或下方手动输入" />
                </SelectTrigger>
                <SelectContent>
                  {TTS_PROVIDERS['doubao-tts'].voices.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                  {!TTS_PROVIDERS['doubao-tts'].voices.some((v) => v.id === effectiveVoice) && (
                    <SelectItem value="__custom__">自定义音色：{effectiveVoice}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">
              自定义 Speaker ID（可粘贴火山引擎控制台 3.0 音色 ID 或 S_ 开头复刻音色）
            </Label>
            <Input
              value={effectiveVoice}
              onChange={(e) => {
                const nextVoice = e.target.value.trim();
                setTTSVoice(nextVoice);
                if (/_v3_/i.test(nextVoice)) {
                  setTTSProviderConfig('doubao-tts', { modelId: DOUBAO_TTS_3_MODEL });
                } else if (nextVoice.startsWith('S_')) {
                  setTTSProviderConfig('doubao-tts', { modelId: DOUBAO_ICL_2_MODEL });
                } else if (/_uranus_bigtts$/i.test(nextVoice)) {
                  setTTSProviderConfig('doubao-tts', { modelId: DOUBAO_TTS_2_MODEL });
                }
              }}
              placeholder={DEFAULT_DOUBAO_3_VOICE}
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {selectedProviderId === 'qwen-tts' && (
        <div className="space-y-3 rounded-lg border border-border/60 bg-background p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-sm">合成模式 / 模型</Label>
              <Select
                value={
                  ttsProvidersConfig['qwen-tts']?.modelId ||
                  TTS_PROVIDERS['qwen-tts'].defaultModelId ||
                  'qwen3-tts-flash'
                }
                onValueChange={(nextModel) => {
                  setTTSProviderConfig('qwen-tts', { modelId: nextModel });
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={QWEN_TTS_REALTIME_MODEL}>
                    Qwen3 TTS Flash Realtime（实时流式 ~380ms · 推荐）
                  </SelectItem>
                  <SelectItem value="qwen3-tts-flash">Qwen3 TTS Flash（标准 HTTP）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm">官方预置音色</Label>
              <Select
                value={
                  TTS_PROVIDERS['qwen-tts'].voices.some((v) => v.id === effectiveVoice)
                    ? effectiveVoice
                    : '__clone__'
                }
                onValueChange={(val) => {
                  if (val === '__clone__') return;
                  setTTSVoice(val);
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue placeholder="选择 Qwen 音色" />
                </SelectTrigger>
                <SelectContent>
                  {TTS_PROVIDERS['qwen-tts'].voices.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name} ({v.language})
                    </SelectItem>
                  ))}
                  {!TTS_PROVIDERS['qwen-tts'].voices.some((v) => v.id === effectiveVoice) && (
                    <SelectItem value="__clone__">云端复刻音色：{effectiveVoice}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            支持百炼新版 <code>sk-ws-...</code> 与经典 <code>sk-...</code>{' '}
            密钥（北京地域默认即可）。推荐选「实时流式」搭配 <code>Serena</code> /{' '}
            <code>Ono Anna</code> / <code>Cherry</code>，首音延迟仅 ~380ms。
          </p>
        </div>
      )}

      {isMoss && (
        <div className="space-y-3 rounded-lg border border-border/60 bg-background p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-sm">模型版本</Label>
              <Select
                value={
                  ttsProvidersConfig['moss-tts']?.modelId ||
                  TTS_PROVIDERS['moss-tts'].defaultModelId ||
                  DEFAULT_MOSS_TTS_MODEL
                }
                onValueChange={(nextModel) => {
                  setTTSProviderConfig('moss-tts', { modelId: nextModel });
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MOSS_TTS_MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-sm">预设与账号音色</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={
                    syncingMossVoices ||
                    providerServerDisabled ||
                    (!ttsProvidersConfig['moss-tts']?.apiKey?.trim() && !isServerConfigured)
                  }
                  onClick={() => void handleSyncMossVoices()}
                >
                  <RefreshCw className={cn('h-3 w-3', syncingMossVoices && 'animate-spin')} />
                  同步账号音色
                </Button>
              </div>
              <Select
                value={mossVoices.some((v) => v.id === effectiveVoice) ? effectiveVoice : '__custom__'}
                onValueChange={(val) => {
                  if (val === '__custom__') return;
                  setTTSVoice(val);
                }}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue placeholder="选择 MOSS 音色" />
                </SelectTrigger>
                <SelectContent>
                  {mossVoices.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                      {v.language ? ` · ${v.language}` : ''}
                    </SelectItem>
                  ))}
                  {!mossVoices.some((v) => v.id === effectiveVoice) && (
                    <SelectItem value="__custom__">自定义音色：{effectiveVoice}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">
              自定义 Voice ID（可粘贴 MOSS Create 音色库或音色注册接口返回的 voice_id）
            </Label>
            <Input
              value={effectiveVoice}
              onChange={(e) => setTTSVoice(e.target.value.trim())}
              placeholder={DEFAULT_MOSS_VOICE}
              className="font-mono text-xs"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            使用 <code>POST /v1/audio/speech</code>（Bearer Auth，默认{' '}
            <code>https://api.moss.cn/v1</code>）。2.0 / 1.5 模型支持 <code>[pause 0.8s]</code>{' '}
            停顿标记；接口不接受语速参数。
          </p>
        </div>
      )}

      {classroom &&
        !englishLemonade &&
        !isDoubao &&
        !isMoss &&
        selectedProviderId !== 'qwen-tts' &&
        !browser &&
        !isVoxCPM && (
          <label className="block space-y-2">
            <span>{t('settings.ttsVoice')}</span>
            <select
              className="w-full rounded-md border bg-background p-2"
              value={effectiveVoice}
              onChange={(e) => setTTSVoice(e.target.value)}
            >
              {!(providerConfig?.customVoices ?? ttsProvider?.voices)?.some(
                (v) => v.id === effectiveVoice,
              ) && <option value={effectiveVoice}>{effectiveVoice}</option>}
              {(providerConfig?.customVoices ?? ttsProvider?.voices)?.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name}
                  {'language' in voice && ` · ${voice.language}`}
                </option>
              ))}
            </select>
          </label>
        )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm">
            {classroom?.language === 'ja' ? '试听语速' : t('settings.ttsSpeed')}
          </Label>
          <span className="text-xs text-muted-foreground">
            {cloneSpeedDisabled ? '1×' : `${ttsSpeed.toFixed(2)}×`}
          </span>
        </div>
        <input
          aria-label={t('settings.ttsSpeed')}
          type="range"
          min={ttsProvider?.speedRange?.min ?? 0.5}
          max={ttsProvider?.speedRange?.max ?? 2}
          step={0.05}
          value={cloneSpeedDisabled ? 1 : ttsSpeed}
          disabled={cloneSpeedDisabled}
          onChange={(event) => setTTSSpeed(Number(event.target.value))}
          className="w-full disabled:cursor-not-allowed disabled:opacity-50"
        />
        {cloneSpeedDisabled && (
          <p className="text-xs text-muted-foreground">{t('settings.qwenCloneSpeedHint')}</p>
        )}
      </div>

      {/* Test TTS */}
      <div className="space-y-2">
        <Label className="text-sm">
          {english && !classroom.active
            ? '单独测试服务商 · ' + (ttsProvider?.name || providerConfig?.customName || selectedProviderId)
            : t('settings.testTTS')}
        </Label>
        {english && !classroom.active && (
          <p className="text-xs text-muted-foreground">
            此处只测试服务商。试听所选的本机英语引擎，请用上方的「试听主声」或「试听搭档」。
          </p>
        )}
        <div className="flex gap-2">
          <Input
            placeholder={t('settings.ttsTestTextPlaceholder')}
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            className="flex-1"
          />
          <Button
            onClick={handleTestTTS}
            disabled={
              testingTTS ||
              incompletePair ||
              providerServerDisabled ||
              !testText.trim() ||
              (requiresApiKey &&
                !ttsProvidersConfig[selectedProviderId]?.apiKey?.trim() &&
                !isServerConfigured)
            }
            size="default"
            className="gap-2 w-32"
          >
            {testingTTS ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
            {english && !classroom.active ? '测试服务商' : t('settings.testTTS')}
          </Button>
        </div>
      </div>

      {testMessage && (
        <div
          className={cn(
            'rounded-lg p-3 text-sm overflow-hidden',
            testStatus === 'success' &&
              'bg-green-50 text-green-700 border border-green-200 dark:bg-green-950/50 dark:text-green-400 dark:border-green-800',
            testStatus === 'error' &&
              'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-400 dark:border-red-800',
          )}
        >
          <div className="flex items-start gap-2 min-w-0">
            {testStatus === 'success' && <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />}
            {testStatus === 'error' && <XCircle className="h-4 w-4 mt-0.5 shrink-0" />}
            <p className="flex-1 min-w-0 break-all">{testMessage}</p>
          </div>
        </div>
      )}

      {/* Available Models */}
      {manuallySelectableModels.length > 0 && !isVoxCPM && (
        <div className="space-y-2">
          <Label className="text-sm text-muted-foreground">{t('settings.availableModels')}</Label>
          <div className="flex flex-wrap gap-2">
            {manuallySelectableModels.map((model) => (
              <div
                key={model.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted/50 border border-border/40 text-xs font-mono text-muted-foreground"
              >
                <span className="size-1.5 rounded-full bg-emerald-500/70" />
                {model.name}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground/60">
            {t('settings.modelSelectedViaVoice')}
          </p>
        </div>
      )}

      {!isSharedClassroom() && selectedProviderId === 'voxcpm-tts' && <VoxCPMVoiceManager />}
      {!isSharedClassroom() && selectedProviderId === 'qwen-tts' && <QwenVoiceCloneManager />}

      {/* Custom Voice List Management */}
      {isCustom && (
        <div className="space-y-3">
          <Label className="text-sm">{t('settings.customVoices')}</Label>
          {(providerConfig?.customVoices as Array<{ id: string; name: string }> | undefined)
            ?.length ? (
            <div className="rounded-lg border border-border/60 overflow-hidden">
              {/* Column headers */}
              <div className="grid grid-cols-[1fr_1fr_36px] gap-0 bg-muted/40 px-3 py-1.5 border-b border-border/40">
                <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                  ID
                </span>
                <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                  {t('settings.voiceNamePlaceholder')}
                </span>
                <span />
              </div>
              {/* Voice rows */}
              {(
                providerConfig?.customVoices as Array<{
                  id: string;
                  name: string;
                }>
              ).map((voice, index) => (
                <div
                  key={voice.id}
                  className={cn(
                    'grid grid-cols-[1fr_1fr_36px] gap-0 items-center px-3 py-2 group hover:bg-muted/20 transition-colors',
                    index > 0 && 'border-t border-border/30',
                  )}
                >
                  <span className="text-sm font-mono text-foreground/80 truncate pr-3">
                    {voice.id}
                  </span>
                  <span className="text-sm text-foreground/60 truncate pr-3">{voice.name}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      const voices = [
                        ...(providerConfig?.customVoices as Array<{
                          id: string;
                          name: string;
                        }>),
                      ];
                      voices.splice(index, 1);
                      setTTSProviderConfig(selectedProviderId, {
                        customVoices: voices,
                      });
                    }}
                    className="h-7 w-7 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground/50 italic">{t('settings.noVoicesAdded')}</p>
          )}
          <AddVoiceRow
            existingIds={(
              (providerConfig?.customVoices as Array<{ id: string; name: string }> | undefined) ||
              []
            ).map((v) => v.id)}
            onAdd={(voiceId, voiceName) => {
              const voices = [
                ...((providerConfig?.customVoices as
                  | Array<{ id: string; name: string }>
                  | undefined) || []),
                { id: voiceId, name: voiceName },
              ];
              setTTSProviderConfig(selectedProviderId, {
                customVoices: voices,
              } as Record<string, unknown>);
              // Auto-select the first voice if current voice is 'default'
              if (ttsVoice === 'default' && selectedProviderId === activeProviderId) {
                setTTSVoice(voiceId);
              }
            }}
          />
        </div>
      )}

      {/* Delete Custom Provider */}
      {isCustom && (
        <div className="pt-4 border-t">
          <Button variant="destructive" size="sm" onClick={() => setShowDeleteConfirm(true)}>
            {t('settings.deleteProvider')}
          </Button>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={showDeleteConfirm}
        onOpenChange={(open) => !open && setShowDeleteConfirm(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.deleteProvider')}</AlertDialogTitle>
            <AlertDialogDescription>{t('settings.deleteProviderConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('settings.cancelEdit')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                removeCustomTTSProvider(selectedProviderId);
                setShowDeleteConfirm(false);
              }}
            >
              {t('settings.deleteProvider')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function VoxCPMVoiceManager() {
  const { t, locale } = useI18n();
  const { profiles, addPromptVoice, addCloneVoice, deleteVoice } = useVoxCPMVoiceProfiles();
  const ttsSpeed = useSettingsStore((state) => state.ttsSpeed);
  const ttsProvidersConfig = useSettingsStore((state) => state.ttsProvidersConfig);
  const { previewing, startPreview, stopPreview } = useTTSPreview();
  const voxcpmBackend = normalizeVoxCPMBackend(
    ttsProvidersConfig[VOXCPM_TTS_PROVIDER_ID]?.providerOptions?.backend,
  );
  const supportsReferenceAudio = voxCPMBackendSupportsReferenceAudio(voxcpmBackend);

  const [createMode, setCreateMode] = useState<'prompt' | 'clone'>('prompt');
  const [promptName, setPromptName] = useState('');
  const [voicePrompt, setVoicePrompt] = useState('');
  const [cloneName, setCloneName] = useState('');
  const [clonePromptText, setClonePromptText] = useState('');
  const [cloneVoicePrompt, setCloneVoicePrompt] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [saving, setSaving] = useState<'prompt' | 'clone' | null>(null);
  const [isRecordingReference, setIsRecordingReference] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopRecordingTimer = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const stopRecordingStream = () => {
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
  };

  const startReferenceRecording = async () => {
    if (isRecordingReference) return;
    if (
      typeof navigator === 'undefined' ||
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      toast.error(t('settings.voxcpmRecordingUnsupported'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : undefined;
      const mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordingChunksRef.current = [];
      recordingStreamRef.current = stream;
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      mediaRecorder.onstop = () => {
        void (async () => {
          const type = mediaRecorder.mimeType || 'audio/webm';
          const blob = new Blob(recordingChunksRef.current, { type });
          if (blob.size > 0) {
            try {
              const referenceAudio = await normalizeVoxCPMReferenceAudio(
                blob,
                `voxcpm-reference-${Date.now()}.webm`,
              );
              const file = new File([referenceAudio.blob], referenceAudio.name, {
                type: referenceAudio.mimeType,
              });
              setCloneFile(file);
              if (!cloneName.trim()) setCloneName(t('settings.voxcpmRecordedVoiceName'));
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : t('settings.voxcpmRecordingFailed'),
              );
            }
          }
          recordingChunksRef.current = [];
          setIsRecordingReference(false);
          setRecordingSeconds(0);
          stopRecordingTimer();
          stopRecordingStream();
        })();
      };

      mediaRecorder.start();
      setIsRecordingReference(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((seconds) => {
          const nextSeconds = seconds + 1;
          if (nextSeconds >= VOXCPM_REFERENCE_AUDIO_MAX_SECONDS) {
            stopReferenceRecording();
          }
          return nextSeconds;
        });
      }, 1000);
    } catch (error) {
      setIsRecordingReference(false);
      stopRecordingTimer();
      stopRecordingStream();
      toast.error(
        error instanceof Error ? error.message : t('settings.voxcpmRecordingStartFailed'),
      );
    }
  };

  const stopReferenceRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  useEffect(() => {
    return () => {
      stopRecordingTimer();
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      stopRecordingStream();
    };
  }, []);

  useEffect(() => {
    if (!previewing) setPreviewingVoiceId(null);
  }, [previewing]);

  const handlePreviewVoice = async (voiceId: string) => {
    if (previewingVoiceId === voiceId) {
      stopPreview();
      setPreviewingVoiceId(null);
      return;
    }

    const providerConfig = ttsProvidersConfig[VOXCPM_TTS_PROVIDER_ID];
    // Managed providers resolve their base URL server-side, so only the client's
    // own base URL is sent; a managed VoxCPM is reachable without a local URL.
    const baseUrl = providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl || '';
    if (!providerConfig?.isServerConfigured && !baseUrl.trim()) {
      toast.error(t('settings.voxcpmBaseUrlRequired'));
      return;
    }

    setPreviewingVoiceId(voiceId);
    try {
      const providerOptions = await getVoxCPMProviderOptions(voiceId, {
        role: 'teacher',
        locale,
      });
      await startPreview({
        text: t('settings.ttsTestTextDefault'),
        providerId: VOXCPM_TTS_PROVIDER_ID,
        modelId:
          providerConfig?.modelId || TTS_PROVIDERS[VOXCPM_TTS_PROVIDER_ID]?.defaultModelId || '',
        voice: voiceId,
        speed: ttsSpeed,
        apiKey: providerConfig?.apiKey,
        baseUrl,
        providerOptions: {
          ...(providerConfig?.providerOptions || {}),
          ...providerOptions,
        },
      });
    } catch (error) {
      setPreviewingVoiceId(null);
      toast.error(error instanceof Error ? error.message : t('settings.voxcpmPreviewFailed'));
    }
  };

  const handleAddPromptVoice = async () => {
    if (!promptName.trim() || !voicePrompt.trim()) return;
    setSaving('prompt');
    try {
      await addPromptVoice({
        name: promptName,
        voicePrompt,
      });
      setPromptName('');
      setVoicePrompt('');
      toast.success(t('settings.voxcpmVoiceSaved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('settings.voxcpmVoiceSaveFailed'));
    } finally {
      setSaving(null);
    }
  };

  const handleCloneFileChange = async (file: File | null) => {
    if (!file) {
      setCloneFile(null);
      return;
    }
    try {
      await validateVoxCPMReferenceAudio(file);
      setCloneFile(file);
    } catch (error) {
      setCloneFile(null);
      toast.error(
        error instanceof Error ? error.message : t('settings.voxcpmReferenceAudioInvalid'),
      );
    }
  };

  const handleAddCloneVoice = async () => {
    if (!cloneName.trim() || !cloneFile) return;
    setSaving('clone');
    try {
      await addCloneVoice({
        name: cloneName,
        referenceAudio: cloneFile,
        referenceAudioName: cloneFile.name,
        referenceAudioMimeType: cloneFile.type,
        promptText: clonePromptText,
        voicePrompt: cloneVoicePrompt,
      });
      setCloneName('');
      setClonePromptText('');
      setCloneVoicePrompt('');
      setCloneFile(null);
      toast.success(t('settings.voxcpmCloneSaved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('settings.voxcpmCloneSaveFailed'));
    } finally {
      setSaving(null);
    }
  };

  const promptCount = profiles.filter((profile) => profile.kind !== 'clone').length;
  const cloneCount = profiles.filter((profile) => profile.kind === 'clone').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Label className="text-base font-semibold">{t('settings.voxcpmVoicesTitle')}</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('settings.voxcpmVoicesDescription')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground/70">
            {t('settings.voxcpmAutoVoicePrivacyNote')}
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="rounded-md border border-border/60 px-2 py-1">
            {t('settings.voxcpmPromptCount', { count: promptCount + 1 })}
          </span>
          <span className="rounded-md border border-border/60 px-2 py-1">
            {t('settings.voxcpmCloneCount', { count: cloneCount })}
          </span>
          {!supportsReferenceAudio && (
            <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
              {t('settings.voxcpmCloneUnsupported')}
            </span>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border/70 bg-background">
        <div className="grid lg:grid-cols-[minmax(280px,0.95fr)_minmax(0,1.15fr)]">
          <section className="border-b border-border/60 lg:border-b-0 lg:border-r">
            <div className="flex h-12 items-center justify-between border-b border-border/60 px-4">
              <span className="text-sm font-medium">{t('settings.voxcpmVoicePool')}</span>
              <span className="text-xs text-muted-foreground">
                {t('settings.voxcpmVoiceCount', { count: profiles.length + 1 })}
              </span>
            </div>
            <div className="max-h-[420px] overflow-y-auto">
              <VoiceProfileRow
                icon={<Wand2 className="h-4 w-4" />}
                title={t('settings.voxcpmAutoVoice')}
                badge={t('toolbar.default')}
                badgeTone="default"
                detail={t('settings.voxcpmAutoVoiceDescription')}
                kind="auto"
              />
              {profiles.length > 0 ? (
                profiles.map((profile) => {
                  const voiceId = getVoxCPMProfileVoiceId(profile.id);
                  const canPreview = profile.kind !== 'clone' || supportsReferenceAudio;
                  return (
                    <VoiceProfileRow
                      key={profile.id}
                      icon={
                        profile.kind === 'clone' ? (
                          <FileAudio className="h-4 w-4" />
                        ) : (
                          <Wand2 className="h-4 w-4" />
                        )
                      }
                      title={profile.name}
                      badge={
                        profile.kind === 'clone' && !supportsReferenceAudio
                          ? t('settings.voxcpmUnavailable')
                          : profile.kind === 'clone'
                            ? t('settings.voxcpmClone')
                            : 'Prompt'
                      }
                      badgeTone={
                        profile.kind === 'clone' && !supportsReferenceAudio ? 'warning' : 'neutral'
                      }
                      detail={
                        profile.kind === 'clone' && !supportsReferenceAudio
                          ? t('settings.voxcpmCloneUnsupportedDetail')
                          : profile.kind === 'clone'
                            ? profile.referenceAudioName || 'reference audio'
                            : profile.voicePrompt || ''
                      }
                      kind={profile.kind === 'clone' ? 'clone' : 'prompt'}
                      muted={profile.kind === 'clone' && !supportsReferenceAudio}
                      previewing={canPreview && previewingVoiceId === voiceId}
                      onPreview={canPreview ? () => handlePreviewVoice(voiceId) : undefined}
                      onDelete={async () => {
                        await deleteVoice(profile.id);
                      }}
                    />
                  );
                })
              ) : (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground/60">
                  {t('settings.voxcpmNoCustomVoices')}
                </div>
              )}
            </div>
          </section>

          <section className="p-4">
            <Tabs
              value={createMode}
              onValueChange={(value) => setCreateMode(value as typeof createMode)}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <TabsList className="h-9 rounded-md bg-muted p-1">
                  <TabsTrigger value="prompt" className="gap-1.5 rounded-sm px-3 text-sm">
                    <Wand2 className="h-3.5 w-3.5" />
                    Prompt
                  </TabsTrigger>
                  <TabsTrigger value="clone" className="gap-1.5 rounded-sm px-3 text-sm">
                    <Upload className="h-3.5 w-3.5" />
                    {t('settings.voxcpmClone')}
                  </TabsTrigger>
                </TabsList>
                {createMode === 'clone' && !supportsReferenceAudio && (
                  <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
                    {t('settings.voxcpmCloneSaveOnly')}
                  </span>
                )}
              </div>

              <TabsContent value="prompt" className="mt-4 space-y-3">
                <Input
                  value={promptName}
                  onChange={(e) => setPromptName(e.target.value)}
                  placeholder={t('settings.voxcpmVoiceNamePlaceholder')}
                  className="h-10 rounded-md text-sm"
                />
                <Textarea
                  value={voicePrompt}
                  onChange={(e) => setVoicePrompt(e.target.value)}
                  placeholder={t('settings.voxcpmPromptPlaceholder')}
                  className="min-h-28 resize-none rounded-md text-sm"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={handleAddPromptVoice}
                    disabled={saving === 'prompt' || !promptName.trim() || !voicePrompt.trim()}
                    className="h-9 gap-1.5 rounded-md"
                  >
                    {saving === 'prompt' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    {t('settings.voxcpmAddVoice')}
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="clone" className="mt-4 space-y-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <Input
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder={t('settings.voxcpmCloneVoiceNamePlaceholder')}
                    className="h-10 rounded-md text-sm"
                  />
                  <label className="inline-flex h-10 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm hover:bg-accent hover:text-accent-foreground">
                    <Upload className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[180px] truncate">
                      {cloneFile ? cloneFile.name : t('settings.voxcpmUploadReferenceAudio')}
                    </span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => {
                        void handleCloneFileChange(e.target.files?.[0] || null);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    variant={isRecordingReference ? 'destructive' : 'outline'}
                    size="sm"
                    onClick={
                      isRecordingReference ? stopReferenceRecording : startReferenceRecording
                    }
                    className="h-10 gap-2 rounded-md"
                  >
                    {isRecordingReference ? (
                      <>
                        <Square className="h-3.5 w-3.5" />
                        {formatRecordingTime(recordingSeconds)}
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />
                        {t('settings.voxcpmRecord')}
                      </>
                    )}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground/70">
                  {t('settings.voxcpmReferenceAudioLimitHint')}
                </p>
                <Textarea
                  value={clonePromptText}
                  onChange={(e) => setClonePromptText(e.target.value)}
                  placeholder={t('settings.voxcpmReferenceTextPlaceholder')}
                  className="min-h-20 resize-none rounded-md text-sm"
                />
                <Input
                  value={cloneVoicePrompt}
                  onChange={(e) => setCloneVoicePrompt(e.target.value)}
                  placeholder={t('settings.voxcpmVoiceDescriptionPlaceholder')}
                  className="h-10 rounded-md text-sm"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={handleAddCloneVoice}
                    disabled={saving === 'clone' || !cloneName.trim() || !cloneFile}
                    className="h-9 gap-1.5 rounded-md"
                  >
                    {saving === 'clone' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    {t('settings.voxcpmAddClone')}
                  </Button>
                </div>
              </TabsContent>
            </Tabs>
          </section>
        </div>
      </div>
    </div>
  );
}

function QwenVoiceCloneManager() {
  const { t } = useI18n();
  const { profiles, addCloneVoice, deleteVoice } = useQwenVoiceProfiles();
  const ttsProviderId = useSettingsStore((state) => state.ttsProviderId);
  const ttsVoice = useSettingsStore((state) => state.ttsVoice);
  const ttsSpeed = useSettingsStore((state) => state.ttsSpeed);
  const ttsProvidersConfig = useSettingsStore((state) => state.ttsProvidersConfig);
  const setTTSVoice = useSettingsStore((state) => state.setTTSVoice);
  const setTTSProviderConfig = useSettingsStore((state) => state.setTTSProviderConfig);
  const { previewing, startPreview, stopPreview } = useTTSPreview();
  const providerConfig = ttsProvidersConfig['qwen-tts'];

  const [name, setName] = useState('');
  const [refText, setRefText] = useState('');
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopRecordingTimer = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const stopRecordingStream = () => {
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
  };

  const normalizeFile = async (file: File): Promise<File> => {
    const normalized = await normalizeQwenReferenceAudio(file, file.name);
    return new File([normalized.blob], normalized.name, { type: normalized.mimeType });
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) {
      setReferenceFile(null);
      return;
    }
    try {
      setReferenceFile(await normalizeFile(file));
    } catch (error) {
      setReferenceFile(null);
      toast.error(error instanceof Error ? error.message : t('settings.qwenCloneSaveFailed'));
    }
  };

  const startRecording = async () => {
    if (isRecording) return;
    if (
      typeof navigator === 'undefined' ||
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      toast.error(t('settings.qwenCloneUnsupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordingChunksRef.current = [];
      recordingStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        void (async () => {
          try {
            const blob = new Blob(recordingChunksRef.current, {
              type: recorder.mimeType || 'audio/webm',
            });
            if (blob.size > 0) {
              const file = new File([blob], `qwen-reference-${Date.now()}.webm`, {
                type: blob.type,
              });
              setReferenceFile(await normalizeFile(file));
              setName((currentName) =>
                preserveRecordedVoiceName(currentName, t('settings.voxcpmRecordedVoiceName')),
              );
            }
          } catch (error) {
            toast.error(error instanceof Error ? error.message : t('settings.qwenCloneSaveFailed'));
          } finally {
            recordingChunksRef.current = [];
            setIsRecording(false);
            setRecordingSeconds(0);
            stopRecordingTimer();
            stopRecordingStream();
          }
        })();
      };
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((seconds) => {
          const nextSeconds = seconds + 1;
          if (nextSeconds >= 58 && mediaRecorderRef.current?.state === 'recording') {
            mediaRecorderRef.current.stop();
          }
          return nextSeconds;
        });
      }, 1000);
    } catch (error) {
      setIsRecording(false);
      stopRecordingTimer();
      stopRecordingStream();
      toast.error(error instanceof Error ? error.message : t('settings.qwenCloneUnsupported'));
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
  };

  useEffect(() => {
    return () => {
      stopRecordingTimer();
      if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      stopRecordingStream();
    };
  }, []);

  useEffect(() => {
    if (!previewing) setPreviewingVoiceId(null);
  }, [previewing]);

  const handleSave = async () => {
    if (!name.trim() || !refText.trim() || !referenceFile) return;
    setSaving(true);
    try {
      const voiceId = await addCloneVoice(
        { name, referenceAudio: referenceFile, refText },
        {
          ttsApiKey: providerConfig?.apiKey || undefined,
          ttsBaseUrl: providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl || undefined,
        },
      );
      if (ttsProviderId === 'qwen-tts') setTTSVoice(voiceId);
      setName('');
      setRefText('');
      setReferenceFile(null);
      toast.success(t('settings.qwenCloneSaved'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('settings.qwenCloneSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async (voiceId: string) => {
    if (previewingVoiceId === voiceId) {
      stopPreview();
      setPreviewingVoiceId(null);
      return;
    }
    setPreviewingVoiceId(voiceId);
    try {
      await startPreview({
        text: t('settings.ttsTestTextDefault'),
        providerId: 'qwen-tts',
        modelId: QWEN_TTS_VOICE_CLONE_MODEL,
        voice: voiceId,
        speed: ttsSpeed,
        apiKey: providerConfig?.apiKey,
        baseUrl: providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl,
      });
    } catch (error) {
      setPreviewingVoiceId(null);
      toast.error(error instanceof Error ? error.message : t('settings.qwenCloneSaveFailed'));
    }
  };

  const handleDelete = async (voiceId: string) => {
    const vendorDeleted = await deleteVoice(voiceId, {
      ttsApiKey: providerConfig?.apiKey || undefined,
      ttsBaseUrl: providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl || undefined,
    });
    if (!vendorDeleted) toast.warning(t('settings.qwenCloneDeleteWarning'));
    if (ttsProviderId === 'qwen-tts' && ttsVoice === voiceId) {
      setTTSVoice(DEFAULT_TTS_VOICES['qwen-tts']);
      setTTSProviderConfig('qwen-tts', {
        modelId: TTS_PROVIDERS['qwen-tts'].defaultModelId,
      });
    }
  };

  const recordingSupported =
    typeof navigator !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia;

  return (
    <div className="space-y-4">
      <div>
        <Label className="text-base font-semibold">{t('settings.qwenCloneVoicesTitle')}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{t('settings.qwenCloneRefAudioHint')}</p>
        {!recordingSupported && (
          <p className="mt-1 text-xs text-amber-600 dark:text-amber-300">
            {t('settings.qwenCloneUnsupported')}
          </p>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-border/70 bg-background">
        <div className="grid lg:grid-cols-[minmax(280px,0.95fr)_minmax(0,1.15fr)]">
          <section className="border-b border-border/60 lg:border-b-0 lg:border-r">
            <div className="flex h-12 items-center justify-between border-b border-border/60 px-4">
              <span className="text-sm font-medium">{t('settings.voxcpmVoicePool')}</span>
              <span className="text-xs text-muted-foreground">
                {t('settings.voxcpmVoiceCount', { count: profiles.length })}
              </span>
            </div>
            <div className="max-h-[360px] overflow-y-auto">
              {profiles.length ? (
                profiles.map((profile) => (
                  <VoiceProfileRow
                    key={profile.id}
                    icon={<FileAudio className="h-4 w-4" />}
                    title={profile.name}
                    badge={t('settings.voxcpmClone')}
                    detail={profile.referenceAudioName || profile.id}
                    kind="clone"
                    previewing={previewingVoiceId === profile.id}
                    onPreview={() => handlePreview(profile.id)}
                    onDelete={() => handleDelete(profile.id)}
                  />
                ))
              ) : (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground/60">
                  {t('settings.voxcpmNoCustomVoices')}
                </div>
              )}
            </div>
          </section>

          <section className="space-y-3 p-4">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('settings.voxcpmCloneVoiceNamePlaceholder')}
              className="h-10 rounded-md text-sm"
            />
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <label className="inline-flex h-10 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm hover:bg-accent hover:text-accent-foreground">
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[240px] truncate">
                  {referenceFile ? referenceFile.name : t('settings.voxcpmUploadReferenceAudio')}
                </span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(event) => {
                    void handleFileChange(event.target.files?.[0] || null);
                    event.target.value = '';
                  }}
                />
              </label>
              <Button
                type="button"
                variant={isRecording ? 'destructive' : 'outline'}
                size="sm"
                disabled={!recordingSupported}
                onClick={isRecording ? stopRecording : startRecording}
                className="h-10 gap-2 rounded-md"
              >
                {isRecording ? (
                  <>
                    <Square className="h-3.5 w-3.5" />
                    {formatRecordingTime(recordingSeconds)}
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5" />
                    {t('settings.voxcpmRecord')}
                  </>
                )}
              </Button>
            </div>
            <Textarea
              value={refText}
              onChange={(event) => setRefText(event.target.value)}
              placeholder={t('settings.qwenCloneRefText')}
              className="min-h-24 resize-none rounded-md text-sm"
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={handleSave}
                disabled={saving || !name.trim() || !refText.trim() || !referenceFile}
                className="h-9 gap-1.5 rounded-md"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                {t('settings.voxcpmAddClone')}
              </Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function formatRecordingTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
}

function VoiceProfileRow({
  icon,
  title,
  badge,
  badgeTone = 'neutral',
  detail,
  kind = 'prompt',
  muted,
  previewing,
  onPreview,
  onDelete,
}: {
  icon: ReactNode;
  title: string;
  badge: string;
  badgeTone?: 'default' | 'warning' | 'neutral';
  detail: string;
  kind?: 'auto' | 'prompt' | 'clone';
  muted?: boolean;
  previewing?: boolean;
  onPreview?: () => void;
  onDelete?: () => void | Promise<void>;
}) {
  const iconClassName =
    kind === 'auto'
      ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300'
      : kind === 'clone'
        ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
        : 'bg-muted text-muted-foreground';
  const badgeClassName =
    badgeTone === 'default'
      ? 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-300'
      : badgeTone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300'
        : 'border-border/70 bg-background text-muted-foreground';
  const { t } = useI18n();

  return (
    <div
      className={cn(
        'group relative flex min-h-16 items-center gap-3 border-t border-border/50 px-4 py-3 first:border-t-0',
        muted ? 'opacity-60' : 'hover:bg-muted/35',
      )}
    >
      <div
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-md',
          iconClassName,
        )}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          <span
            className={cn(
              'rounded-md border px-1.5 py-0.5 text-[10px] leading-none',
              badgeClassName,
            )}
          >
            {badge}
          </span>
        </div>
        <p className="mt-1 truncate text-xs text-muted-foreground">{detail}</p>
      </div>
      {onPreview && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onPreview()}
          aria-label={
            previewing ? t('settings.voxcpmStopPreview') : t('settings.voxcpmPreviewVoice')
          }
          className="h-8 w-8 text-muted-foreground opacity-70 hover:text-foreground group-hover:opacity-100"
        >
          {previewing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
      {onDelete && (
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void onDelete()}
          aria-label={t('settings.voxcpmDeleteVoice')}
          className="h-8 w-8 text-muted-foreground opacity-70 hover:text-destructive group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

function AddVoiceRow({
  onAdd,
  existingIds,
}: {
  onAdd: (id: string, name: string) => void;
  existingIds: string[];
}) {
  const { t } = useI18n();
  const [voiceId, setVoiceId] = useState('');
  const [voiceName, setVoiceName] = useState('');

  const handleAdd = () => {
    if (!voiceId.trim()) return;
    if (existingIds.includes(voiceId.trim())) {
      toast.error('Duplicate ID');
      return;
    }
    onAdd(voiceId.trim(), voiceName.trim() || voiceId.trim());
    setVoiceId('');
    setVoiceName('');
  };

  return (
    <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
      <Input
        value={voiceId}
        onChange={(e) => setVoiceId(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        className="text-sm font-mono"
        placeholder={t('settings.voiceIdPlaceholder')}
      />
      <Input
        value={voiceName}
        onChange={(e) => setVoiceName(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        className="text-sm"
        placeholder={t('settings.voiceNamePlaceholder')}
      />
      <Button
        variant="outline"
        size="sm"
        onClick={handleAdd}
        disabled={!voiceId.trim()}
        className="shrink-0 gap-1"
      >
        <Plus className="h-3.5 w-3.5" />
        {t('settings.addVoice')}
      </Button>
    </div>
  );
}
