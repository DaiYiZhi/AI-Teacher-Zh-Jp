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
import { TTS_PROVIDERS } from '@/lib/audio/constants';
import { useSettingsStore } from '@/lib/store/settings';
import {
  DEFAULT_VOICE_PREFS,
  FALLBACK_LOCAL_CATALOG,
  VOICE_PRESETS,
  fetchLocalVoices,
  isKokoroVoiceId,
  speak,
  type ClassroomVoicePrefs,
  type LocalVoicesCatalog,
  type SpeechLine,
} from '@/lib/japanese-classroom/voice';

const DEFAULT_ZH_SAMPLE = '记住，名词接「なんです」时要加「な」，请先听一遍示范。';
const DEFAULT_JA_SAMPLE = '東京は初めてなんです。すみませんが、ちょっと聞きたいんですが。';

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
  const abortRef = useRef<AbortController | null>(null);

  const openmaicProviderId = useSettingsStore((s) => s.ttsProviderId);
  const openmaicVoice = useSettingsStore((s) => s.ttsVoice);
  const openmaicConfigs = useSettingsStore((s) => s.ttsProvidersConfig);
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

  const canBlend = isKokoroVoiceId(prefs.zhVoice) && isKokoroVoiceId(prefs.jaVoice);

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
  const blendPct = Math.round(prefs.crossBlend * 100);
  const keepPct = 100 - blendPct;
  const externalVoicesList = activeProviderMeta?.voices || [];

  return (
    <div
      className="jp-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="中日音色配对台"
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="jp-desk jp-voice-desk">
        <header>
          <div>
            <h2>
              <Sliders size={18} style={{ display: 'inline', marginRight: 6, verticalAlign: '-3px' }} />
              中日音色配对台
            </h2>
            <p>自由配对中文讲解与日语示范音色，实时融合拉近声线并当场连读盲挑</p>
          </div>
          <button type="button" className="jp-icon" onClick={close} aria-label="关闭">
            <X size={18} />
          </button>
        </header>

        <div className="jp-desk-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={prefs.engine === 'local'}
            className={prefs.engine === 'local' ? 'is-active' : ''}
            onClick={() => patch({ engine: 'local' })}
          >
            方案 1 · 本机离线声线配对（F5-TTS 中文 / Kokoro / 克隆）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prefs.engine === 'openmaic-tts'}
            className={prefs.engine === 'openmaic-tts' ? 'is-active' : ''}
            onClick={() => patch({ engine: 'openmaic-tts' })}
          >
            方案 3 · 同声线克隆 / 云端 TTS
          </button>
        </div>

        <div className="jp-voice-body">
          {prefs.engine === 'local' ? (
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

              {catalog.clonedVoices.length > 0 && (
                <div className="jp-voice-clone-banner">
                  <span className="jp-voice-label">
                    <Sparkles size={13} /> 本机 GPU 零样本克隆音色（中日 100% 同一个人 ·{' '}
                    {catalog.cloneGpu || 'Qwen3-TTS 0.6B'}）
                  </span>
                  <div className="jp-preset-grid">
                    {catalog.clonedVoices.map((cv) => {
                      const active = prefs.zhVoice === cv.id && prefs.jaVoice === cv.id;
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
                          <small>一键同时用于中文讲解 + 日语示范</small>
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

              <div className="jp-voice-pair-grid">
                <label className="jp-voice-field">
                  <span>中文讲解声线</span>
                  <select
                    value={prefs.zhVoice}
                    onChange={(e) => patch({ zhVoice: e.target.value })}
                  >
                    {catalog.zhVoices.some((v) => v.engine === 'f5-tts') && (
                      <optgroup label="F5-TTS v1 Base（RTX 独显 · 标准普通话 · 推荐）">
                        {catalog.zhVoices
                          .filter((v) => v.engine === 'f5-tts')
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {catalog.clonedVoices.length > 0 && (
                      <optgroup label="本机 GPU 克隆音色（Qwen3-TTS 跨语种）">
                        {catalog.clonedVoices.map((v) => (
                          <option key={`zh-${v.id}`} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Kokoro-82M 中文声线（支持与日语同声底融合）">
                      {catalog.zhVoices
                        .filter((v) => v.engine === 'kokoro')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="MeloTTS 中文引擎（无独显备用）">
                      {catalog.zhVoices
                        .filter((v) => v.engine === 'melo')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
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
                  <span>日语示范声线</span>
                  <select
                    value={prefs.jaVoice}
                    onChange={(e) => patch({ jaVoice: e.target.value })}
                  >
                    {catalog.clonedVoices.length > 0 && (
                      <optgroup label="本机 GPU 克隆音色（Qwen3-TTS 跨语种）">
                        {catalog.clonedVoices.map((v) => (
                          <option key={`ja-${v.id}`} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Kokoro-82M 日语神经声线">
                      {catalog.jaVoices
                        .filter((v) => v.engine === 'kokoro')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="备用引擎">
                      {catalog.jaVoices
                        .filter((v) => v.engine !== 'kokoro')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </optgroup>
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
                      : prefs.zhVoice.startsWith('f5:')
                        ? '当前中文使用 F5-TTS 独立标准普通话模型（音质最自然）；仅当两端均为 Kokoro 时才需要融合滑块。'
                        : prefs.zhVoice.startsWith('clone:') || prefs.jaVoice.startsWith('clone:')
                          ? '当前使用 Qwen3-TTS 零样本克隆声线，无需 Kokoro 向量融合。'
                          : '将中文声线切换到任意 Kokoro 中文声线即可启用融合。'}
                  </small>
                </div>

                <div className="jp-slider-row">
                  <div className="jp-slider-head">
                    <span>朗读语速</span>
                    <strong>{prefs.speed.toFixed(2)}x</strong>
                  </div>
                  <input
                    type="range"
                    min={0.8}
                    max={1.25}
                    step={0.05}
                    value={prefs.speed}
                    onChange={(e) => patch({ speed: Number(e.target.value) })}
                  />
                </div>
              </div>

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
              <div className="jp-ext-card">
                <div>
                  <strong>当前 OpenMAIC TTS 引擎：{activeProviderMeta?.name || openmaicProviderId}</strong>
                  <p>
                    当前默认声线：<code>{openmaicVoice || 'default'}</code>
                    {openmaicConfigs[openmaicProviderId]?.modelId
                      ? ` · 模型 ${openmaicConfigs[openmaicProviderId]?.modelId}`
                      : ''}
                  </p>
                  <small>
                    支持 <b>VoxCPM2（本机 RTX 5060 独显零样本克隆，上传 5–10 秒音频即可同人讲中日）</b>、
                    <b>MiniMax Speech-2.8-HD</b>、<b>Qwen-TTS 克隆</b>、<b>ElevenLabs</b>、<b>Azure Multilingual</b>、
                    <b>OpenAI gpt-4o-mini-tts</b> 或任意自定义 OpenAI 兼容克隆端（CosyVoice2 / GPT-SoVITS / Fish-Speech）。
                  </small>
                </div>
                <button type="button" className="jp-primary" onClick={onOpenSettings}>
                  <Settings size={15} /> 去「TTS 设置」配置克隆 / 云端音色
                </button>
              </div>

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
                    {externalVoicesList.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.language})
                      </option>
                    ))}
                  </datalist>
                </div>
              )}

              <div className="jp-slider-row">
                <div className="jp-slider-head">
                  <span>朗读语速</span>
                  <strong>{prefs.speed.toFixed(2)}x</strong>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={1.25}
                  step={0.05}
                  value={prefs.speed}
                  onChange={(e) => patch({ speed: Number(e.target.value) })}
                />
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
      </div>
    </div>
  );
}
