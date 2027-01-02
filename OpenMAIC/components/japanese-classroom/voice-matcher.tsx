'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_DOUBAO_3_VOICE,
  DEFAULT_MOSS_TTS_MODEL,
  DEFAULT_MOSS_VOICE,
  DEFAULT_TTS_VOICES,
  DOUBAO_ICL_2_MODEL,
  DOUBAO_TTS_2_MODEL,
  DOUBAO_TTS_3_MODEL,
  MOSS_TTS_MODELS,
  QWEN_TTS_REALTIME_MODEL,
  TTS_PROVIDERS,
  resolveDoubaoResourceId,
} from '@/lib/audio/constants';
import { useSettingsStore } from '@/lib/store/settings';
import { setPersonal, useTeacherService } from '@/lib/teacher-defaults';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DEFAULT_VOICE_PREFS,
  FALLBACK_LOCAL_CATALOG,
  VOICE_PRESETS,
  describeLocalHeavySlot,
  fetchLocalVoices,
  getLocalHeavyConflict,
  getLocalHeavySlot,
  isKokoroVoiceId,
  isLocalVoiceWarmed,
  matchingPartnerVoice,
  speak,
  warmLocalVoices,
  type ClassroomVoicePrefs,
  type LocalVoicesCatalog,
  type SpeechLine,
} from '@/lib/japanese-classroom/voice';

const DEFAULT_ZH_SAMPLE = '记住，名词接「なんです」时要加「な」，请先听一遍示范。';
const DEFAULT_JA_SAMPLE = '東京は初めてなんです。すみませんが、ちょっと聞きたいんですが。';

const CLOUD_RECOMMENDATIONS = [
  {
    id: 'doubao-tts' as const,
    title: '豆包 TTS 3.0 / 2.0（火山引擎）',
    desc: 'Seed-TTS 3.0 多语种中日自然切换 + 2.0 / 复刻',
  },
  {
    id: 'minimax-tts' as const,
    title: 'MiniMax Speech-2.8-HD',
    desc: '情感拟人度极高，支持中日同人（已适配 Clash 代理）',
  },
  {
    id: 'elevenlabs-tts' as const,
    title: 'ElevenLabs Multilingual v2',
    desc: '电影级情感表现力，多语种同声线自然顺滑',
  },
  {
    id: 'qwen-tts' as const,
    title: '阿里云百炼 Qwen3-TTS（支持实时流式）',
    desc: 'Realtime 模式首音仅 ~380ms，支持 Serena / 小野杏 / 复刻',
  },
  {
    id: 'moss-tts' as const,
    title: 'MOSS TTS 2.0（模思开放平台）',
    desc: '支持 2.0 Flash / Pro 多语种与自定义音色 ID',
  },
];

export function VoiceMatcher({
  prefs,
  local,
  onChange,
  onOpenSettings,
  close,
}: {
  prefs: ClassroomVoicePrefs;
  local: boolean;
  onChange: (next: ClassroomVoicePrefs) => void;
  onOpenSettings: () => void;
  close: () => void;
}) {
  const [catalog, setCatalog] = useState<LocalVoicesCatalog>(FALLBACK_LOCAL_CATALOG);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [showAllKokoro, setShowAllKokoro] = useState(false);
  const [zhSample, setZhSample] = useState(DEFAULT_ZH_SAMPLE);
  const [jaSample, setJaSample] = useState(DEFAULT_JA_SAMPLE);
  const [testingMode, setTestingMode] = useState<'zh' | 'ja' | 'pair' | null>(null);
  const [testError, setTestError] = useState('');
  const [autoSyncHint, setAutoSyncHint] = useState('');
  const [warmingLabel, setWarmingLabel] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const openmaicProviderId = useSettingsStore((s) => s.ttsProviderId);
  const sharedVoice = useTeacherService('tts');
  const openmaicVoice = useSettingsStore((s) => s.ttsVoice);
  const openmaicConfigs = useSettingsStore((s) => s.ttsProvidersConfig);
  const setTTSProvider = useSettingsStore((s) => s.setTTSProvider);
  const setTTSVoice = useSettingsStore((s) => s.setTTSVoice);
  const setTTSProviderConfig = useSettingsStore((s) => s.setTTSProviderConfig);
  const activeProviderMeta = TTS_PROVIDERS[openmaicProviderId as keyof typeof TTS_PROVIDERS];

  function reloadCatalog() {
    setRefreshingCatalog(true);
    void fetchLocalVoices()
      .then(setCatalog)
      .finally(() => setRefreshingCatalog(false));
  }

  useEffect(() => {
    const ctl = new AbortController();
    void fetchLocalVoices(ctl.signal).then(setCatalog);
    return () => {
      ctl.abort();
      abortRef.current?.abort();
    };
  }, []);

  const isJaOnly = prefs.teachingMode !== 'bilingual';
  const canBlend = isKokoroVoiceId(prefs.zhVoice) && isKokoroVoiceId(prefs.jaVoice);
  const heavyConflict = useMemo(
    () =>
      prefs.engine === 'local' && !isJaOnly
        ? getLocalHeavyConflict(prefs.zhVoice, prefs.jaVoice)
        : null,
    [prefs.engine, isJaOnly, prefs.zhVoice, prefs.jaVoice],
  );
  const primarySlot = useMemo(
    () =>
      isJaOnly
        ? getLocalHeavySlot(prefs.jaVoice)
        : getLocalHeavySlot(prefs.zhVoice) || getLocalHeavySlot(prefs.jaVoice),
    [isJaOnly, prefs.zhVoice, prefs.jaVoice],
  );
  const currentLocalWarmed = useMemo(() => {
    if (catalog.backendStatus !== 'ok') return false;
    return isJaOnly
      ? isLocalVoiceWarmed(prefs.jaVoice, catalog)
      : isLocalVoiceWarmed(prefs.zhVoice, catalog) && isLocalVoiceWarmed(prefs.jaVoice, catalog);
  }, [catalog, isJaOnly, prefs.zhVoice, prefs.jaVoice]);

  // Proactively prewarm whichever local GPU engine the user selects, and poll until ready.
  useEffect(() => {
    if (sharedVoice || !local || prefs.engine !== 'local' || heavyConflict) {
      setWarmingLabel('');
      return;
    }
    const ctl = new AbortController();
    let pollId: ReturnType<typeof setInterval> | null = null;
    let pollCount = 0;

    void warmLocalVoices({
      engine: prefs.engine,
      teachingMode: prefs.teachingMode,
      zhVoice: prefs.zhVoice,
      jaVoice: prefs.jaVoice,
    }, ctl.signal).then((res) => {
      if (ctl.signal.aborted || !res) return;
      if (res.status === 'warming') {
        const target = res.warmingEngine || res.targets?.[0] || primarySlot || '';
        setWarmingLabel(describeLocalHeavySlot(target));
        pollId = setInterval(() => {
          pollCount += 1;
          if (pollCount > 25) {
            if (pollId) clearInterval(pollId);
            setWarmingLabel('');
            return;
          }
          void fetchLocalVoices(ctl.signal).then((nextCat) => {
            if (ctl.signal.aborted) return;
            setCatalog(nextCat);
            const ready = isJaOnly
              ? isLocalVoiceWarmed(prefs.jaVoice, nextCat)
              : isLocalVoiceWarmed(prefs.zhVoice, nextCat);
            if (!nextCat.warmingEngine && ready) {
              setWarmingLabel('');
              if (pollId) clearInterval(pollId);
            }
          });
        }, 2000);
      } else {
        setWarmingLabel('');
        void fetchLocalVoices(ctl.signal).then((nextCat) => {
          if (!ctl.signal.aborted) setCatalog(nextCat);
        });
      }
    });

    return () => {
      ctl.abort();
      if (pollId) clearInterval(pollId);
    };
  }, [local, prefs.engine, prefs.teachingMode, prefs.zhVoice, prefs.jaVoice, heavyConflict, primarySlot, isJaOnly, sharedVoice]);

  const extraKokoroVoices = useMemo(() => {
    if (!showAllKokoro) return [];
    const known = new Set([
      ...catalog.zhVoices.map((v) => v.id),
      ...catalog.jaVoices.map((v) => v.id),
    ]);
    return catalog.allKokoroVoices.filter((v) => !known.has(v));
  }, [catalog, showAllKokoro]);

  function stopTest() {
    abortRef.current?.abort();
    abortRef.current = null;
    setTestingMode(null);
  }

  async function runSample(mode: 'zh' | 'ja' | 'pair') {
    if (testingMode === mode) {
      stopTest();
      return;
    }
    stopTest();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setTestingMode(mode);
    setTestError('');
    const lines: SpeechLine[] =
      mode === 'zh'
        ? [{ lang: 'zh', text: zhSample.trim() || DEFAULT_ZH_SAMPLE }]
        : mode === 'ja'
          ? [{ lang: 'ja', text: jaSample.trim() || DEFAULT_JA_SAMPLE }]
          : [
              { lang: 'zh', text: zhSample.trim() || DEFAULT_ZH_SAMPLE },
              { lang: 'ja', text: jaSample.trim() || DEFAULT_JA_SAMPLE },
            ];
    try {
      await speak(lines, local, ctl.signal, prefs);
    } catch (e) {
      if (!ctl.signal.aborted) {
        setTestError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (abortRef.current === ctl) {
        abortRef.current = null;
        setTestingMode(null);
      }
    }
  }

  const patch = (partial: Partial<ClassroomVoicePrefs>) => onChange({ ...prefs, ...partial });

  function handleZhVoiceChange(nextZh: string) {
    const conflict = getLocalHeavyConflict(nextZh, prefs.jaVoice);
    if (conflict) {
      const syncedJa = matchingPartnerVoice(nextZh, 'ja');
      if (syncedJa) {
        patch({ zhVoice: nextZh, jaVoice: syncedJa, crossBlend: 0 });
        setAutoSyncHint(
          `已自动同步日语声线为同引擎（${conflict.zhLabel}），避免 8 GB 显存来回卸载重载导致中日切换卡顿 10–15 秒。如需混搭，日语可自由改选 Kokoro 轻量声线。`,
        );
        return;
      }
    }
    setAutoSyncHint('');
    patch({ zhVoice: nextZh });
  }

  function handleJaVoiceChange(nextJa: string) {
    const conflict = getLocalHeavyConflict(prefs.zhVoice, nextJa);
    if (conflict) {
      const syncedZh = matchingPartnerVoice(nextJa, 'zh');
      if (syncedZh) {
        patch({ zhVoice: syncedZh, jaVoice: nextJa, crossBlend: 0 });
        setAutoSyncHint(
          `已自动同步中文声线为同引擎（${conflict.jaLabel}），避免 8 GB 显存来回卸载重载导致中日切换卡顿 10–15 秒。如需混搭，中文可自由改选 F5-TTS 或 Kokoro 轻量声线。`,
        );
        return;
      }
    }
    setAutoSyncHint('');
    patch({ jaVoice: nextJa });
  }
  const blendPct = Math.round(prefs.crossBlend * 100);
  const keepPct = 100 - blendPct;
  const externalVoicesList = activeProviderMeta?.voices ?? [];
  const mergedExternalVoices = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; language?: string }> = [];
    for (const v of [
      ...externalVoicesList,
      ...(openmaicConfigs[openmaicProviderId]?.customVoices ?? []),
    ]) {
      if (!v?.id || seen.has(v.id)) continue;
      seen.add(v.id);
      list.push(v);
    }
    return list;
  }, [externalVoicesList, openmaicConfigs, openmaicProviderId]);
  const providerVoices = openmaicConfigs[openmaicProviderId]?.customVoices ?? externalVoicesList;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="jp-room jp-voice-desk" showCloseButton={false}>
        <header>
          <div>
            <DialogTitle>
              <Sliders size={18} style={{ display: 'inline', marginRight: 6, verticalAlign: '-3px' }} />
              中日音色配对台
            </DialogTitle>
            <DialogDescription>选择讲解与示范的声音，调整语速并试听。更改会自动保存。</DialogDescription>
          </div>
          <button type="button" className="jp-icon" onClick={close} aria-label="关闭">
            <X size={18} />
          </button>
        </header>

        {!sharedVoice && <div className="jp-desk-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={prefs.engine === 'local'}
            className={prefs.engine === 'local' ? 'is-active' : ''}
            onClick={() => patch({ engine: 'local' })}
          >
            本机语音
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prefs.engine === 'openmaic-tts'}
            className={prefs.engine === 'openmaic-tts' ? 'is-active' : ''}
            onClick={() => patch({ engine: 'openmaic-tts' })}
          >
            TTS 服务商
          </button>
        </div>}

        <div className="jp-voice-body">
          {sharedVoice ? (
            <div className="jp-ext-card">
              <div>
                <strong>课堂语音 · {sharedVoice.model || sharedVoice.provider}</strong>
                <p>日语示范与中文讲解使用老师配置的音色，可以直接试听。</p>
              </div>
              <button type="button" className="jp-plain" onClick={() => setPersonal('tts', true)}>
                改用个人设置
              </button>
            </div>
          ) : prefs.engine === 'local' ? (
            <>
              {catalog.backendStatus === 'stale' && (
                <div className="jp-voice-stale-alert" role="alert">
                  <AlertTriangle size={16} />
                  <div>
                    <strong>检测到本机语音后端仍是旧进程，新的中文换声与跨语种融合尚未加载！</strong>
                    <p>
                      网页热更新不会重启 Python 语音服务（端口 18765）。请在黑色启动窗口按{' '}
                      <code>Ctrl+C</code> 关闭，再重新双击 <code>启动日语课堂.cmd</code>，之后点右侧按钮即可生效。
                    </p>
                  </div>
                  <button
                    type="button"
                    className="jp-plain"
                    disabled={refreshingCatalog}
                    onClick={reloadCatalog}
                  >
                    <RefreshCw size={13} className={refreshingCatalog ? 'animate-spin' : ''} /> 重新检测
                  </button>
                </div>
              )}

              {catalog.zhVoices.some((v) => (v.engine === 'fish-s2' || v.engine === 'fish-s1') && v.custom) && (
                <div className="jp-voice-clone-banner">
                  <span className="jp-voice-label">
                    <Sparkles size={13} /> 本机 GPU 零样本克隆音色（中日 100% 同一个人 ·{' '}
                    {catalog.cloneGpu || 'Fish S2-Pro / S1-mini'}）
                  </span>
                  <div className="jp-preset-grid">
                    {catalog.zhVoices
                      .filter((v) => (v.engine === 'fish-s2' || v.engine === 'fish-s1') && v.custom)
                      .map((cv) => {
                        const active = isJaOnly
                          ? prefs.jaVoice === cv.id
                          : prefs.zhVoice === cv.id && prefs.jaVoice === cv.id;
                        return (
                          <button
                            key={cv.id}
                            type="button"
                            className={`jp-preset-btn ${active ? 'is-active' : ''}`}
                            onClick={() =>
                              patch({
                                zhVoice: cv.id,
                                jaVoice: cv.id,
                                crossBlend: 0,
                              })
                            }
                          >
                            <strong>
                              {active && <Check size={12} />} {cv.name}
                            </strong>
                            <small>一键应用于授课音色（支持 S2-Pro Q4_K_M / Q5_K_M / Q6_K 与 S1-mini）</small>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="jp-voice-presets">
                <span className="jp-voice-label">
                  <Sparkles size={13} /> 推荐配对预设（点完再微调）
                </span>
                <div className="jp-preset-grid">
                  {VOICE_PRESETS.map((preset) => {
                    const active =
                      prefs.zhVoice === preset.zhVoice &&
                      prefs.jaVoice === preset.jaVoice &&
                      Math.abs(prefs.crossBlend - preset.crossBlend) < 0.01;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`jp-preset-btn ${active ? 'is-active' : ''}`}
                        onClick={() =>
                          patch({
                            zhVoice: preset.zhVoice,
                            jaVoice: preset.jaVoice,
                            crossBlend: preset.crossBlend,
                          })
                        }
                      >
                        <strong>
                          {active && <Check size={12} />} {preset.name}
                        </strong>
                        <small>{preset.tag}</small>
                      </button>
                    );
                  })}
                </div>
              </div>

              {catalog.backendStatus === 'ok' && catalog.cloneReady && (
                <div className="jp-gpu-status-bar" role="status">
                  {warmingLabel || catalog.warmingEngine ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>
                        正在后台预热本地 GPU 模型（{warmingLabel || describeLocalHeavySlot(catalog.warmingEngine || '')}），预热完成后开课即说…
                      </span>
                    </>
                  ) : heavyConflict ? (
                    <>
                      <AlertTriangle size={13} />
                      <span>当前选中两个互斥大模型，建议先点下方「一键统一」消除中日切换卡顿</span>
                    </>
                  ) : currentLocalWarmed ? (
                    <>
                      <Check size={13} />
                        <span>
                          本地 GPU 已就绪
                          {catalog.activeHeavyEngine
                            ? `（常驻 ${
                                catalog.activeHeavyEngine === 's2pro' && catalog.activeS2ProQuant
                                  ? `Fish S2-Pro ${catalog.activeS2ProQuant.toUpperCase()}`
                                  : describeLocalHeavySlot(catalog.activeHeavyEngine)
                              }${catalog.f5Warmed ? ' + F5-TTS' : ''}）`
                            : catalog.f5Warmed
                              ? '（常驻 F5-TTS + Kokoro FP16）'
                              : '（Kokoro FP16）'}
                          · 中日零重载切换
                        </span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} />
                      <span>
                        本地显卡 {catalog.cloneGpu || 'CUDA'} 已连接
                        {catalog.activeHeavyEngine
                          ? ` · 当前驻留 ${describeLocalHeavySlot(catalog.activeHeavyEngine)}`
                          : ''}
                      </span>
                    </>
                  )}
                </div>
              )}

              {heavyConflict && (
                <div className="jp-voice-conflict-alert" role="alert">
                  <AlertTriangle size={16} />
                  <div>
                    <strong>
                      检测到中日切换卡顿根因：中文（{heavyConflict.zhLabel}）与日语（{heavyConflict.jaLabel}）是两个互斥的本地 GPU 大模型！
                    </strong>
                    <p>
                      8 GB 显存同一时间只能驻留 1 个大模型（单语连续朗读很快，但每次中日切换都会卸载旧模型再重新加载新模型，耗费 10–15 秒）。建议一键统一为同一引擎，或用可共存的 F5-TTS / Kokoro 搭配：
                    </p>
                    <div className="jp-conflict-actions">
                      <button
                        type="button"
                        className="jp-primary"
                        onClick={() => {
                          const partner = matchingPartnerVoice(prefs.zhVoice, 'ja');
                          if (partner) {
                            patch({ jaVoice: partner, crossBlend: 0 });
                            setAutoSyncHint('');
                          }
                        }}
                      >
                        一键统一为 {heavyConflict.zhLabel}（零切换）
                      </button>
                      <button
                        type="button"
                        className="jp-plain"
                        onClick={() => {
                          const partner = matchingPartnerVoice(prefs.jaVoice, 'zh');
                          if (partner) {
                            patch({ zhVoice: partner, crossBlend: 0 });
                            setAutoSyncHint('');
                          }
                        }}
                      >
                        一键统一为 {heavyConflict.jaLabel}（零切换）
                      </button>
                      <button
                        type="button"
                        className="jp-plain"
                        onClick={() => {
                          patch({ jaVoice: 'jf_alpha', crossBlend: 0 });
                          setAutoSyncHint('');
                        }}
                      >
                        日语改用 Kokoro 极速（~270ms 不抢显存）
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {autoSyncHint && !heavyConflict && (
                <p className="jp-voice-sync-hint" role="status">
                  <Check size={13} /> {autoSyncHint}
                </p>
              )}

              <div className="jp-voice-pair-grid">
                <label className={`jp-voice-field ${isJaOnly ? 'is-dimmed' : ''}`}>
                  <span>{isJaOnly ? '中文讲解声线（全日语模式下不朗读）' : '中文讲解声线'}</span>
                  <select
                    value={prefs.zhVoice}
                    onChange={(e) => handleZhVoiceChange(e.target.value)}
                  >
                    {catalog.zhVoices.some((v) => v.engine === 'fish-s2') && (
                      <optgroup label="Fish Audio S2-Pro 多档量化（Q5_K_M 甜点 / Q4_K_M 防爆 / Q6_K 满血 + 克隆）">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'fish-s2')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {catalog.zhVoices.some((v) => v.engine === 'fish-s1') && (
                      <optgroup label="Fish Audio OpenAudio S1-mini（44.1 kHz 拟人主力 + 克隆）">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'fish-s1')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {catalog.zhVoices.some((v) => v.engine === 'f5-tts') && (
                      <optgroup label="F5-TTS v1 Base（播音级极速中文 · 可与 SBV2/Fish S1 共存）">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'f5-tts')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    <optgroup label="Kokoro-82M 轻量中文声线（~270ms · 支持融合）">
                      {catalog.zhVoices
                        .filter((v) => v.engine === 'kokoro')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
                    {(!catalog.kokoroZhReady || prefs.zhVoice === 'melo_zh') && (
                      <optgroup label="无独显备用引擎">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'melo')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {showAllKokoro && (
                      <optgroup label="用日语 / 其他 Kokoro 声线讲中文（实验跨语种）">
                        {catalog.jaVoices
                          .filter((v) => v.engine === 'kokoro')
                          .map((v) => (
                            <option key={`ja-for-zh-${v.id}`} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        {extraKokoroVoices.map((vid) => (
                          <option key={`extra-zh-${vid}`} value={vid}>
                            {vid} (Kokoro 跨语种)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>

                <label className="jp-voice-field">
                  <span>{isJaOnly ? '授课日语声线（全日语模式全程使用此声线）' : '日语示范声线'}</span>
                  <select
                    value={prefs.jaVoice}
                    onChange={(e) => handleJaVoiceChange(e.target.value)}
                  >
                    {catalog.jaVoices.some((v) => v.engine === 'sbv2') && (
                      <optgroup label="Style-Bert-VITS2 纯正日语声线（44.1 kHz 母语高低音 · 纯日授课首选）">
                        {catalog.jaVoices
                          .filter((v) => v.engine === 'sbv2')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {catalog.jaVoices.some((v) => v.engine === 'fish-s2') && (
                      <optgroup label="Fish Audio S2-Pro 多档量化（Q5_K_M 甜点 / Q4_K_M 防爆 / Q6_K 满血 + 克隆）">
                        {catalog.jaVoices
                          .filter((v) => v.engine === 'fish-s2')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {catalog.jaVoices.some((v) => v.engine === 'fish-s1') && (
                      <optgroup label="Fish Audio OpenAudio S1-mini（44.1 kHz 拟人主力 + 克隆）">
                        {catalog.jaVoices
                          .filter((v) => v.engine === 'fish-s1')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    <optgroup label="Kokoro-82M 轻量日语声线（~270ms 极速）">
                      {catalog.jaVoices
                        .filter((v) => v.engine === 'kokoro')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
                    {(!catalog.kokoroReady || prefs.jaVoice === 'openjtalk') && (
                      <optgroup label="无独显备用引擎">
                        {catalog.jaVoices
                          .filter((v) => v.engine === 'openjtalk')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {showAllKokoro && (
                      <optgroup label="用中文 / 其他 Kokoro 声线讲日语（实验跨语种）">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'kokoro')
                          .map((v) => (
                            <option key={`zh-for-ja-${v.id}`} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        {extraKokoroVoices.map((vid) => (
                          <option key={`extra-ja-${vid}`} value={vid}>
                            {vid} (Kokoro 跨语种)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
              </div>

              <div className="jp-voice-sliders">
                <div className="jp-slider-row">
                  <div className="jp-slider-head">
                    <span>跨语种声线融合度（拉近中日声线）</span>
                    <strong>{canBlend ? `${blendPct}%` : '仅两端均为 Kokoro 时可用'}</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={5}
                    disabled={!canBlend}
                    value={canBlend ? blendPct : 0}
                    onChange={(e) => patch({ crossBlend: Number(e.target.value) / 100 })}
                  />
                  <small className="jp-slider-hint">
                    {canBlend
                      ? blendPct === 0
                        ? '当前不融合：中文与日语各自保持原声线。'
                        : blendPct === 50
                          ? `50% 中点融合：中文与日语共用完全相同的混合向量（${prefs.zhVoice} + ${prefs.jaVoice}），声线最接近同一个人！`
                          : `中文 = ${keepPct}% ${prefs.zhVoice} + ${blendPct}% ${prefs.jaVoice}；日语 = ${keepPct}% ${prefs.jaVoice} + ${blendPct}% ${prefs.zhVoice}`
                      : prefs.jaVoice.startsWith('sbv2:')
                        ? '当前使用 Style-Bert-VITS2 原生日语引擎（~2 GB 显存极速推理，自动保留日语汉字交由日文 DeBERTa 精确判定同音词高低重音）。'
                        : prefs.zhVoice.startsWith('s2pro:') || prefs.jaVoice.startsWith('s2pro:')
                          ? '当前使用 Fish Audio S2-Pro 量化引擎（44.1 kHz，llama.cpp CUDA 加速；8 GB 显卡推荐 Q5_K_M 均衡档或 Q4_K_M 省显存防爆档，切换前会自动清空辅助显存）。'
                          : prefs.zhVoice.startsWith('fish:') || prefs.jaVoice.startsWith('fish:')
                            ? '当前使用 Fish Audio OpenAudio S1-mini（44.1 kHz 高清拟人 + 零样本中日同人）。'
                            : prefs.zhVoice.startsWith('f5:')
                              ? '当前中文使用 F5-TTS（仅占 ~750 MB 显存，可与 Style-Bert-VITS2 / Fish S1-mini / Kokoro 同时常驻显存）。'
                              : '将中文声线切换到任意 Kokoro 中文声线即可启用融合。'}
                  </small>
                </div>

                <div className="jp-voice-pair-grid">
                  <div className="jp-slider-row">
                    <div className="jp-slider-head">
                      <span>中文讲解语速</span>
                      <strong>{(prefs.zhSpeed || prefs.speed || 1.0).toFixed(2)}x</strong>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.35}
                      step={0.05}
                      value={prefs.zhSpeed || prefs.speed || 1.0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        patch({ zhSpeed: v, speed: v });
                      }}
                    />
                  </div>
                  <div className="jp-slider-row">
                    <div className="jp-slider-head">
                      <span>日语示范语速</span>
                      <strong>{(prefs.jaSpeed || prefs.speed || 1.0).toFixed(2)}x</strong>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.35}
                      step={0.05}
                      value={prefs.jaSpeed || prefs.speed || 1.0}
                      onChange={(e) => patch({ jaSpeed: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </div>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.parallelSynthesis !== false}
                  onChange={(e) => patch({ parallelSynthesis: e.target.checked })}
                />
                <span>并行预生成语音（多段同时合成 + 自动裁切段间静音，中日切换更连贯不卡顿）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.jaKanjiToKana !== false}
                  onChange={(e) => patch({ jaKanjiToKana: e.target.checked })}
                />
                <span>日语汉字先转假名再朗读（防止双语模型把日语汉字误读成中文，如「東京→とうきょう」）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.calmTone !== false}
                  onChange={(e) => patch({ calmTone: e.target.checked })}
                />
                <span>平淡自然课堂语气（自动柔化感叹号/波浪号，并让 Style-Bert-VITS2 / Fish 保持平缓不夸张）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={showAllKokoro}
                  onChange={(e) => setShowAllKokoro(e.target.checked)}
                />
                <span>展开全部 {catalog.allKokoroVoices.length || 54} 个 Kokoro 声线（允许把英/中/日声线跨语种混搭）</span>
              </label>
            </>
          ) : (
            <div className="jp-voice-external">
              <div className="jp-voice-presets">
                <span className="jp-voice-label">
                  <Sparkles size={13} /> 常用服务商
                </span>
                <div className="jp-preset-grid">
                  {CLOUD_RECOMMENDATIONS.map((item) => {
                    const active = openmaicProviderId === item.id;
                    const config = openmaicConfigs[item.id];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`jp-preset-btn ${active ? 'is-active' : ''}`}
                        onClick={() => setTTSProvider(item.id)}
                      >
                        <strong>
                          {active && <Check size={12} />} {item.title}
                        </strong>
                        <small>
                          {config?.isServerConfigured ? '服务端已配置 · ' : config?.apiKey?.trim() ? '已填 Key · ' : '待填 Key · '}
                          {item.desc}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="jp-ext-card">
                <div>
                  <strong>{activeProviderMeta?.name || openmaicConfigs[openmaicProviderId]?.customName || openmaicProviderId}</strong>
                  <p>
                    默认声线 <code>{openmaicVoice || 'default'}</code>
                    {openmaicConfigs[openmaicProviderId]?.modelId
                      ? ` · 模型 ${openmaicConfigs[openmaicProviderId]?.modelId}`
                      : ''}
                    {openmaicConfigs[openmaicProviderId]?.isServerConfigured
                      ? ' · 服务端已配置'
                      : openmaicConfigs[openmaicProviderId]?.apiKey?.trim()
                        ? ' · 已配置 API Key'
                        : activeProviderMeta?.requiresApiKey ? ' · 未填 API Key' : ''}
                  </p>
                  <small>可在 TTS 设置中选择其他服务商、填写 API Key 或选择音色。</small>
                </div>
                <button type="button" className="jp-primary" onClick={onOpenSettings}>
                  <Settings size={15} /> TTS 设置
                </button>
              </div>

              {prefs.sharedExternalVoice && providerVoices.length > 0 &&
                !['qwen-tts', 'doubao-tts', 'moss-tts', 'voxcpm-tts', 'browser-native-tts'].includes(openmaicProviderId) && (
                <label className="jp-voice-field">
                  <span>服务商音色</span>
                  <select value={openmaicVoice} onChange={(e) => setTTSVoice(e.target.value)}>
                    {!providerVoices.some((v) => v.id === openmaicVoice) && (
                      <option value={openmaicVoice}>{openmaicVoice}</option>
                    )}
                    {providerVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}{'language' in v && typeof v.language === 'string' ? ' · ' + v.language : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {openmaicProviderId === 'qwen-tts' && (
                <div className="jp-voice-pair-grid">
                  <label className="jp-voice-field">
                    <span>Qwen 合成模式</span>
                    <select
                      value={openmaicConfigs['qwen-tts']?.modelId || 'qwen3-tts-flash'}
                      onChange={(e) => {
                        setTTSProviderConfig('qwen-tts', { modelId: e.target.value });
                      }}
                    >
                      <option value={QWEN_TTS_REALTIME_MODEL}>
                        实时流式 WebSocket（qwen3-tts-flash-realtime · ~380ms 推荐）
                      </option>
                      <option value="qwen3-tts-flash">标准 HTTP（qwen3-tts-flash）</option>
                    </select>
                  </label>
                  <label className="jp-voice-field">
                    <span>Qwen 官方音色（推荐 Serena / Ono Anna / Cherry）</span>
                    <select
                      value={
                        TTS_PROVIDERS['qwen-tts'].voices.some((v) => v.id === openmaicVoice)
                          ? openmaicVoice
                          : 'Cherry'
                      }
                      onChange={(e) => setTTSVoice(e.target.value)}
                    >
                      {TTS_PROVIDERS['qwen-tts'].voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.language})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {openmaicProviderId === 'doubao-tts' && (
                <div className="jp-voice-pair-grid">
                  <label className="jp-voice-field">
                    <span>豆包语音版本（Resource ID）</span>
                    <select
                      value={resolveDoubaoResourceId(
                        openmaicVoice,
                        openmaicConfigs['doubao-tts']?.modelId,
                      )}
                      onChange={(e) => {
                        const nextModel = e.target.value;
                        setTTSProviderConfig('doubao-tts', { modelId: nextModel });
                        if (
                          nextModel === DOUBAO_TTS_3_MODEL &&
                          !/_v3_/i.test(openmaicVoice) &&
                          !openmaicVoice.startsWith('S_')
                        ) {
                          setTTSVoice(DEFAULT_DOUBAO_3_VOICE);
                        } else if (
                          nextModel === DOUBAO_TTS_2_MODEL &&
                          /_v3_/i.test(openmaicVoice)
                        ) {
                          setTTSVoice(DEFAULT_TTS_VOICES['doubao-tts']);
                        }
                      }}
                    >
                      <option value={DOUBAO_TTS_3_MODEL}>豆包 3.0 (seed-tts-3.0 · 推荐)</option>
                      <option value={DOUBAO_TTS_2_MODEL}>豆包 2.0 (seed-tts-2.0)</option>
                      <option value={DOUBAO_ICL_2_MODEL}>豆包声音复刻 2.0 (seed-icl-2.0)</option>
                    </select>
                  </label>
                  <label className="jp-voice-field">
                    <span>豆包音色（可选 3.0 / 2.0 或直接填控制台 ID）</span>
                    <input
                      type="text"
                      list="jp-doubao-voice-list"
                      value={openmaicVoice}
                      placeholder={DEFAULT_DOUBAO_3_VOICE}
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
                    />
                    <datalist id="jp-doubao-voice-list">
                      {TTS_PROVIDERS['doubao-tts'].voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.language})
                        </option>
                      ))}
                    </datalist>
                  </label>
                </div>
              )}

              {openmaicProviderId === 'moss-tts' && (
                <div className="jp-voice-pair-grid">
                  <label className="jp-voice-field">
                    <span>MOSS 模型版本</span>
                    <select
                      value={openmaicConfigs['moss-tts']?.modelId || DEFAULT_MOSS_TTS_MODEL}
                      onChange={(e) => {
                        setTTSProviderConfig('moss-tts', { modelId: e.target.value });
                      }}
                    >
                      {MOSS_TTS_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="jp-voice-field">
                    <span>MOSS 音色（可选预设/已同步或粘贴 Voice ID）</span>
                    <input
                      type="text"
                      list="jp-moss-voice-list"
                      value={openmaicVoice}
                      placeholder={DEFAULT_MOSS_VOICE}
                      onChange={(e) => {
                        setTTSVoice(e.target.value.trim());
                      }}
                    />
                    <datalist id="jp-moss-voice-list">
                      {mergedExternalVoices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}{v.language ? ` (${v.language})` : ''}
                        </option>
                      ))}
                    </datalist>
                  </label>
                </div>
              )}

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.parallelSynthesis !== false}
                  onChange={(e) => patch({ parallelSynthesis: e.target.checked })}
                />
                <span>并行预生成语音（云端多段并发合成 + Web Audio 无缝拼接，彻底消除中日切换停顿）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.jaKanjiToKana !== false}
                  onChange={(e) => patch({ jaKanjiToKana: e.target.checked })}
                />
                <span>日语汉字先转假名再送云端 TTS（彻底防止 MiniMax / 豆包等双语模型把日语汉字读成中文）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.calmTone !== false}
                  onChange={(e) => patch({ calmTone: e.target.checked })}
                />
                <span>平淡自然课堂语气（自动柔化感叹号/波浪号，并为 MiniMax 注入 calm 情感、为 ElevenLabs 提高 stability）</span>
              </label>

              <label className="jp-voice-check">
                <input
                  type="checkbox"
                  checked={prefs.sharedExternalVoice}
                  onChange={(e) => patch({ sharedExternalVoice: e.target.checked })}
                />
                <span>中日共用同一个声线（推荐：多语种 / 声音克隆模型天然就是同一个人讲中+日）</span>
              </label>

              {!prefs.sharedExternalVoice && (
                <div className="jp-voice-pair-grid">
                  <label className="jp-voice-field">
                    <span>中文专用 Voice ID（留空则用默认声线）</span>
                    <input
                      type="text"
                      list="jp-ext-voice-list"
                      placeholder={openmaicVoice || '例如 zh-CN-XiaoxiaoNeural'}
                      value={prefs.externalZhVoice}
                      onChange={(e) => patch({ externalZhVoice: e.target.value })}
                    />
                  </label>
                  <label className="jp-voice-field">
                    <span>日语专用 Voice ID（留空则用默认声线）</span>
                    <input
                      type="text"
                      list="jp-ext-voice-list"
                      placeholder={openmaicVoice || '例如 ja-JP-NanamiNeural'}
                      value={prefs.externalJaVoice}
                      onChange={(e) => patch({ externalJaVoice: e.target.value })}
                    />
                  </label>
                  <datalist id="jp-ext-voice-list">
                    {mergedExternalVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}{v.language ? ` (${v.language})` : ''}
                      </option>
                    ))}
                  </datalist>
                </div>
              )}

              <div className="jp-voice-pair-grid">
                <div className="jp-slider-row">
                  <div className="jp-slider-head">
                    <span>中文讲解语速</span>
                    <strong>{(prefs.zhSpeed || prefs.speed || 1.0).toFixed(2)}x</strong>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.35}
                    step={0.05}
                    value={prefs.zhSpeed || prefs.speed || 1.0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      patch({ zhSpeed: v, speed: v });
                    }}
                  />
                </div>
                <div className="jp-slider-row">
                  <div className="jp-slider-head">
                    <span>日语示范语速</span>
                    <strong>{(prefs.jaSpeed || prefs.speed || 1.0).toFixed(2)}x</strong>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.35}
                    step={0.05}
                    value={prefs.jaSpeed || prefs.speed || 1.0}
                    onChange={(e) => patch({ jaSpeed: Number(e.target.value) })}
                  />
                </div>
              </div>

              <p className="jp-slider-hint">
                提示：切换此处仅改变老师朗读音色；本机 HuBERT 日语音素跟读打分与 SenseVoice 录音转写仍全程在本地免费运行。
              </p>
            </div>
          )}

          <section className="jp-voice-audition">
            <div className="jp-voice-audition-head">
              <strong>
                <Volume2 size={15} /> 现场中日连读试听台
              </strong>
              <button
                type="button"
                className="jp-plain"
                onClick={() => onChange({ ...DEFAULT_VOICE_PREFS })}
              >
                <RotateCcw size={13} /> 恢复推荐默认
              </button>
            </div>
            <div className="jp-audition-inputs">
              <label>
                <span>中文试听句</span>
                <input
                  type="text"
                  value={zhSample}
                  onChange={(e) => setZhSample(e.target.value)}
                />
              </label>
              <label>
                <span>日语试听句</span>
                <input
                  type="text"
                  lang="ja"
                  value={jaSample}
                  onChange={(e) => setJaSample(e.target.value)}
                />
              </label>
            </div>
            <div className="jp-audition-actions">
              <button
                type="button"
                className="jp-primary"
                onClick={() => void runSample('pair')}
              >
                {testingMode === 'pair' ? (
                  <>
                    <Square size={13} /> 停止试听
                  </>
                ) : (
                  <>
                    <Play size={14} /> 中日连读对比试听
                  </>
                )}
              </button>
              <button type="button" className="jp-plain" onClick={() => void runSample('zh')}>
                {testingMode === 'zh' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 仅听中文
              </button>
              <button type="button" className="jp-plain" onClick={() => void runSample('ja')}>
                {testingMode === 'ja' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 仅听日语
              </button>
            </div>
            {testError && (
              <p role="alert" className="jp-error">
                试听失败：{testError}
              </p>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
