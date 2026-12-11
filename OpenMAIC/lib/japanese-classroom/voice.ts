'use client';

import { playBrowserTTSPreview } from '@/lib/audio/browser-tts-preview';
import {
  DEFAULT_TTS_VOICES,
  TTS_PROVIDERS,
  resolveTTSModelForVoice,
} from '@/lib/audio/constants';
import { getVoxCPMProviderOptions } from '@/lib/audio/voxcpm-voices';
import { useSettingsStore } from '@/lib/store/settings';
import type { Pair, Section } from './lesson';

export type SpeechLine = { lang: 'ja' | 'zh'; text: string };
export type ClassroomVoiceEngine = 'local' | 'openmaic-tts';

export interface ClassroomVoicePrefs {
  /** 'local': offline Kokoro-82M + MeloTTS with cross-lingual style blending
   *  'openmaic-tts': follow OpenMAIC TTS Settings (MiniMax / ElevenLabs / Azure / OpenAI / Qwen Clone / VoxCPM2 / Custom) */
  engine: ClassroomVoiceEngine;
  zhVoice: string;
  jaVoice: string;
  /** 0.0 - 0.65: symmetric style-vector blend between Kokoro ZH and Kokoro JA voices */
  crossBlend: number;
  /** Legacy fallback speed kept in sync with zhSpeed for older callers */
  speed: number;
  /** Independent Mandarin explanation speed (0.75 - 1.35) */
  zhSpeed: number;
  /** Independent Japanese demonstration speed (0.75 - 1.35) */
  jaSpeed: number;
  /** When engine === 'openmaic-tts', share one multilingual/cloned voice across ZH & JA */
  sharedExternalVoice: boolean;
  externalZhVoice: string;
  externalJaVoice: string;
  /** Keep classroom TTS calm and understated: softens dramatic punctuation and sends calm emotion/stability tags */
  calmTone: boolean;
  /** Convert Japanese Kanji to Hiragana before TTS so bilingual models never misread Kanji as Chinese */
  jaKanjiToKana: boolean;
}

export interface LocalVoiceOption {
  id: string;
  name: string;
  engine: 'qwen3-17b' | 'cosyvoice3' | 'fish-s1' | 'f5-tts' | 'kokoro' | 'melo' | 'openjtalk' | 'qwen3-clone';
  gender: 'female' | 'male';
  blendable: boolean;
  hasRefText?: boolean;
}

export interface LocalVoicesCatalog {
  backendStatus: 'ok' | 'stale' | 'offline';
  kokoroReady: boolean;
  kokoroZhReady: boolean;
  qwen17bReady: boolean;
  cosy3Ready: boolean;
  fishReady: boolean;
  f5Ready: boolean;
  cloneReady: boolean;
  cloneGpu: string;
  activeHeavyEngine: string;
  clonedVoices: LocalVoiceOption[];
  defaultZhVoice: string;
  defaultJaVoice: string;
  zhVoices: LocalVoiceOption[];
  jaVoices: LocalVoiceOption[];
  allKokoroVoices: string[];
}

export interface VoicePreset {
  id: string;
  name: string;
  tag: string;
  zhVoice: string;
  jaVoice: string;
  crossBlend: number;
}

const LEGACY_VOICE_PREFS_KEY_V1 = 'jp-classroom-voice-prefs-v1';
const LEGACY_VOICE_PREFS_KEY_V2 = 'jp-classroom-voice-prefs-v2';
export const VOICE_PREFS_STORAGE_KEY = 'jp-classroom-voice-prefs-v3';

export const DEFAULT_VOICE_PREFS: ClassroomVoicePrefs = {
  engine: 'local',
  zhVoice: 'qwen17b:Serena',
  jaVoice: 'qwen17b:Ono_Anna',
  crossBlend: 0,
  speed: 1.0,
  zhSpeed: 1.0,
  jaSpeed: 1.0,
  sharedExternalVoice: true,
  externalZhVoice: '',
  externalJaVoice: '',
  calmTone: true,
  jaKanjiToKana: true,
};

export const VOICE_PRESETS: VoicePreset[] = [
  {
    id: 'qwen17b-female',
    name: 'Qwen3-1.7B 温柔女师（旗舰推荐）',
    tag: 'Serena 标准中文 + 小野杏 原生东京日语',
    zhVoice: 'qwen17b:Serena',
    jaVoice: 'qwen17b:Ono_Anna',
    crossBlend: 0,
  },
  {
    id: 'qwen17b-same-female',
    name: 'Qwen3-1.7B 同人女师（零切换感）',
    tag: 'Serena 同一个人讲中日双语',
    zhVoice: 'qwen17b:Serena',
    jaVoice: 'qwen17b:Serena',
    crossBlend: 0,
  },
  {
    id: 'qwen17b-male',
    name: 'Qwen3-1.7B 沉稳男师（旗舰推荐）',
    tag: 'Uncle_Fu 磁性沉稳男声 · 中日双语',
    zhVoice: 'qwen17b:Uncle_Fu',
    jaVoice: 'qwen17b:Uncle_Fu',
    crossBlend: 0,
  },
  {
    id: 'cosy3-female',
    name: '阿里 CosyVoice 3 口语女师',
    tag: 'CosyVoice 3 (0.5B-2512) · 自然中文+日语',
    zhVoice: 'cosy3:zh_female',
    jaVoice: 'cosy3:zh_female',
    crossBlend: 0,
  },
  {
    id: 'fish-female',
    name: 'Fish S1-mini 44kHz 拟人女师',
    tag: 'OpenAudio S1-mini · 高清强表现力中日',
    zhVoice: 'fish:zh_female',
    jaVoice: 'fish:zh_female',
    crossBlend: 0,
  },
  {
    id: 'f5-female',
    name: '极速轻量组合（F5 + Kokoro）',
    tag: 'F5-TTS 播音中文 + Alpha 270ms 日语',
    zhVoice: 'f5:zh_female',
    jaVoice: 'jf_alpha',
    crossBlend: 0,
  },
];

export const FALLBACK_LOCAL_CATALOG: LocalVoicesCatalog = {
  backendStatus: 'offline',
  kokoroReady: true,
  kokoroZhReady: true,
  qwen17bReady: false,
  cosy3Ready: false,
  fishReady: false,
  f5Ready: false,
  cloneReady: false,
  cloneGpu: '',
  activeHeavyEngine: '',
  clonedVoices: [],
  defaultZhVoice: 'qwen17b:Serena',
  defaultJaVoice: 'qwen17b:Ono_Anna',
  zhVoices: [
    { id: 'qwen17b:Serena', name: 'Serena (Qwen3-1.7B 女 · 温柔知性 · 中日双语)', engine: 'qwen3-17b', gender: 'female', blendable: false },
    { id: 'qwen17b:Vivian', name: 'Vivian (Qwen3-1.7B 女 · 明快清晰 · 中日双语)', engine: 'qwen3-17b', gender: 'female', blendable: false },
    { id: 'qwen17b:Uncle_Fu', name: 'Uncle_Fu (Qwen3-1.7B 男 · 沉稳磁性 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'qwen17b:Dylan', name: 'Dylan (Qwen3-1.7B 男 · 标准北京 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'qwen17b:Eric', name: 'Eric (Qwen3-1.7B 男 · 轻松自然 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'cosy3:zh_female', name: '清亮女师 (CosyVoice 3 · 中日口语)', engine: 'cosyvoice3', gender: 'female', blendable: false },
    { id: 'cosy3:zh_male', name: '沉稳男师 (CosyVoice 3 · 中日口语)', engine: 'cosyvoice3', gender: 'male', blendable: false },
    { id: 'fish:zh_female', name: '清亮女师 (Fish S1-mini · 44kHz 拟人)', engine: 'fish-s1', gender: 'female', blendable: false },
    { id: 'fish:zh_male', name: '沉稳男师 (Fish S1-mini · 44kHz 拟人)', engine: 'fish-s1', gender: 'male', blendable: false },
    { id: 'f5:zh_female', name: '清亮女师 (F5-TTS · 标准普通话)', engine: 'f5-tts', gender: 'female', blendable: false },
    { id: 'f5:zh_male', name: '沉稳男师 (F5-TTS · 标准普通话)', engine: 'f5-tts', gender: 'male', blendable: false },
    { id: 'zf_xiaoxiao', name: '晓晓 (Kokoro 女 · 标准普通话)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'zf_xiaoyi', name: '晓伊 (Kokoro 女 · 温柔普通话)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'zm_yunxi', name: '云希 (Kokoro 男 · 清朗普通话)', engine: 'kokoro', gender: 'male', blendable: true },
    { id: 'zm_yunjian', name: '云健 (Kokoro 男 · 沉稳普通话)', engine: 'kokoro', gender: 'male', blendable: true },
    { id: 'zm_yunxia', name: '云夏 (Kokoro 男 · 年轻普通话)', engine: 'kokoro', gender: 'male', blendable: true },
    { id: 'zm_yunyang', name: '云扬 (Kokoro 男 · 播报普通话)', engine: 'kokoro', gender: 'male', blendable: true },
    { id: 'zf_xiaoni', name: '晓妮 (Kokoro 女 · 陕西口音)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'zf_xiaobei', name: '晓贝 (Kokoro 女 · 东北口音)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'melo_zh', name: 'MeloTTS 离线中文女声（无独显备用）', engine: 'melo', gender: 'female', blendable: false },
  ],
  jaVoices: [
    { id: 'qwen17b:Ono_Anna', name: '小野杏 Ono_Anna (Qwen3-1.7B 女 · 原生东京日语)', engine: 'qwen3-17b', gender: 'female', blendable: false },
    { id: 'qwen17b:Serena', name: 'Serena (Qwen3-1.7B 女 · 温柔知性 · 中日双语)', engine: 'qwen3-17b', gender: 'female', blendable: false },
    { id: 'qwen17b:Vivian', name: 'Vivian (Qwen3-1.7B 女 · 明快清晰 · 中日双语)', engine: 'qwen3-17b', gender: 'female', blendable: false },
    { id: 'qwen17b:Uncle_Fu', name: 'Uncle_Fu (Qwen3-1.7B 男 · 沉稳磁性 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'qwen17b:Dylan', name: 'Dylan (Qwen3-1.7B 男 · 标准北京 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'qwen17b:Eric', name: 'Eric (Qwen3-1.7B 男 · 轻松自然 · 中日双语)', engine: 'qwen3-17b', gender: 'male', blendable: false },
    { id: 'cosy3:zh_female', name: '清亮女师 (CosyVoice 3 · 中日口语)', engine: 'cosyvoice3', gender: 'female', blendable: false },
    { id: 'cosy3:zh_male', name: '沉稳男师 (CosyVoice 3 · 中日口语)', engine: 'cosyvoice3', gender: 'male', blendable: false },
    { id: 'fish:zh_female', name: '清亮女师 (Fish S1-mini · 44kHz 拟人)', engine: 'fish-s1', gender: 'female', blendable: false },
    { id: 'fish:zh_male', name: '沉稳男师 (Fish S1-mini · 44kHz 拟人)', engine: 'fish-s1', gender: 'male', blendable: false },
    { id: 'jf_alpha', name: 'Alpha (Kokoro 女 · 清亮标准)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'jf_gongitsune', name: 'Gongitsune (Kokoro 女 · 柔和叙事)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'jf_nezumi', name: 'Nezumi (Kokoro 女 · 轻快活泼)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'jf_tebukuro', name: 'Tebukuro (Kokoro 女 · 温润沉稳)', engine: 'kokoro', gender: 'female', blendable: true },
    { id: 'jm_kumo', name: 'Kumo (Kokoro 男 · 沉稳清晰)', engine: 'kokoro', gender: 'male', blendable: true },
    { id: 'openjtalk', name: 'OpenJTalk Mei (旧版机械音对比)', engine: 'openjtalk', gender: 'female', blendable: false },
  ],
  allKokoroVoices: [],
};

export function isKokoroVoiceId(voiceId: string): boolean {
  const v = voiceId.trim().toLowerCase();
  return (
    Boolean(v) &&
    v !== 'melo_zh' &&
    v !== 'openjtalk' &&
    !v.startsWith('clone:') &&
    !v.startsWith('f5:') &&
    !v.startsWith('qwen17b:') &&
    !v.startsWith('cosy3:') &&
    !v.startsWith('fish:')
  );
}

function isLocalOnlyVoiceId(voiceId: string): boolean {
  const v = voiceId.trim().toLowerCase();
  return (
    !v ||
    v === 'melo_zh' ||
    v === 'openjtalk' ||
    v.startsWith('qwen17b:') ||
    v.startsWith('cosy3:') ||
    v.startsWith('fish:') ||
    v.startsWith('f5:') ||
    v.startsWith('clone:') ||
    v.startsWith('jf_') ||
    v.startsWith('jm_') ||
    v.startsWith('zf_') ||
    v.startsWith('zm_')
  );
}

function isHeavyLocalGpuVoice(voiceId: string): boolean {
  const v = voiceId.trim().toLowerCase();
  return v.startsWith('qwen17b:') || v.startsWith('cosy3:') || v.startsWith('fish:') || v.startsWith('clone:');
}

function clampSpeed(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0.75, Math.min(1.35, value))
    : fallback;
}

export function loadVoicePrefs(): ClassroomVoicePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_VOICE_PREFS };
  try {
    const rawV3 = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as Partial<ClassroomVoicePrefs>;
      const baseSpeed = clampSpeed(parsed.speed, DEFAULT_VOICE_PREFS.speed);
      const zhSpeed = clampSpeed(parsed.zhSpeed, baseSpeed);
      const jaSpeed = clampSpeed(parsed.jaSpeed, baseSpeed);
      return {
        engine: parsed.engine === 'openmaic-tts' ? 'openmaic-tts' : 'local',
        zhVoice: typeof parsed.zhVoice === 'string' && parsed.zhVoice.trim() ? parsed.zhVoice.trim() : DEFAULT_VOICE_PREFS.zhVoice,
        jaVoice: typeof parsed.jaVoice === 'string' && parsed.jaVoice.trim() ? parsed.jaVoice.trim() : DEFAULT_VOICE_PREFS.jaVoice,
        crossBlend:
          typeof parsed.crossBlend === 'number' && Number.isFinite(parsed.crossBlend)
            ? Math.max(0, Math.min(0.65, parsed.crossBlend))
            : DEFAULT_VOICE_PREFS.crossBlend,
        speed: zhSpeed,
        zhSpeed,
        jaSpeed,
        sharedExternalVoice:
          typeof parsed.sharedExternalVoice === 'boolean'
            ? parsed.sharedExternalVoice
            : DEFAULT_VOICE_PREFS.sharedExternalVoice,
        externalZhVoice: typeof parsed.externalZhVoice === 'string' ? parsed.externalZhVoice : '',
        externalJaVoice: typeof parsed.externalJaVoice === 'string' ? parsed.externalJaVoice : '',
        calmTone: typeof parsed.calmTone === 'boolean' ? parsed.calmTone : DEFAULT_VOICE_PREFS.calmTone,
        jaKanjiToKana:
          typeof parsed.jaKanjiToKana === 'boolean'
            ? parsed.jaKanjiToKana
            : DEFAULT_VOICE_PREFS.jaKanjiToKana,
      };
    }
    // Migrate legacy v2/v1 prefs: preserve explicit cloud TTS or clone:* choices,
    // while upgrading legacy local defaults to flagship Qwen3-1.7B CustomVoice.
    const rawLegacy =
      window.localStorage.getItem(LEGACY_VOICE_PREFS_KEY_V2) ||
      window.localStorage.getItem(LEGACY_VOICE_PREFS_KEY_V1);
    if (!rawLegacy) return { ...DEFAULT_VOICE_PREFS };
    const parsed = JSON.parse(rawLegacy) as Partial<ClassroomVoicePrefs>;
    const oldZh = typeof parsed.zhVoice === 'string' ? parsed.zhVoice.trim() : '';
    const oldJa = typeof parsed.jaVoice === 'string' ? parsed.jaVoice.trim() : '';
    const keepOldZh = oldZh.startsWith('clone:');
    const keepOldJa = oldJa.startsWith('clone:');
    const preferMale = oldZh.startsWith('zm_') || oldZh === 'f5:zh_male';
    const upgradedZh = keepOldZh ? oldZh : preferMale ? 'qwen17b:Uncle_Fu' : DEFAULT_VOICE_PREFS.zhVoice;
    const upgradedJa = keepOldJa ? oldJa : preferMale ? 'qwen17b:Uncle_Fu' : DEFAULT_VOICE_PREFS.jaVoice;
    const baseSpeed = clampSpeed(parsed.speed, DEFAULT_VOICE_PREFS.speed);
    const zhSpeed = clampSpeed(parsed.zhSpeed, baseSpeed);
    const jaSpeed = clampSpeed(parsed.jaSpeed, baseSpeed);
    return {
      engine: parsed.engine === 'openmaic-tts' ? 'openmaic-tts' : 'local',
      zhVoice: upgradedZh,
      jaVoice: upgradedJa,
      crossBlend: 0,
      speed: zhSpeed,
      zhSpeed,
      jaSpeed,
      sharedExternalVoice:
        typeof parsed.sharedExternalVoice === 'boolean'
          ? parsed.sharedExternalVoice
          : DEFAULT_VOICE_PREFS.sharedExternalVoice,
      externalZhVoice: typeof parsed.externalZhVoice === 'string' ? parsed.externalZhVoice : '',
      externalJaVoice: typeof parsed.externalJaVoice === 'string' ? parsed.externalJaVoice : '',
      calmTone: typeof parsed.calmTone === 'boolean' ? parsed.calmTone : DEFAULT_VOICE_PREFS.calmTone,
      jaKanjiToKana:
        typeof parsed.jaKanjiToKana === 'boolean'
          ? parsed.jaKanjiToKana
          : DEFAULT_VOICE_PREFS.jaKanjiToKana,
    };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

export function saveVoicePrefs(prefs: ClassroomVoicePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchLocalVoices(signal?: AbortSignal): Promise<LocalVoicesCatalog> {
  try {
    const res = await fetch('/api/japanese-classroom/voices', {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (res.status === 404) {
      return {
        ...FALLBACK_LOCAL_CATALOG,
        backendStatus: 'stale',
        kokoroZhReady: false,
      };
    }
    if (!res.ok) return { ...FALLBACK_LOCAL_CATALOG, backendStatus: 'offline' };
    const data = (await res.json()) as Partial<LocalVoicesCatalog>;
    if (!Array.isArray(data.zhVoices) || !Array.isArray(data.jaVoices)) {
      return { ...FALLBACK_LOCAL_CATALOG, backendStatus: 'stale', kokoroZhReady: false };
    }
    return {
      backendStatus: 'ok',
      kokoroReady: Boolean(data.kokoroReady),
      kokoroZhReady: Boolean(data.kokoroZhReady),
      qwen17bReady: Boolean(data.qwen17bReady),
      cosy3Ready: Boolean(data.cosy3Ready),
      fishReady: Boolean(data.fishReady),
      f5Ready: Boolean(data.f5Ready),
      cloneReady: Boolean(data.cloneReady),
      cloneGpu: typeof data.cloneGpu === 'string' ? data.cloneGpu : '',
      activeHeavyEngine: typeof data.activeHeavyEngine === 'string' ? data.activeHeavyEngine : '',
      clonedVoices: Array.isArray(data.clonedVoices) ? data.clonedVoices : [],
      defaultZhVoice: data.defaultZhVoice || DEFAULT_VOICE_PREFS.zhVoice,
      defaultJaVoice: data.defaultJaVoice || DEFAULT_VOICE_PREFS.jaVoice,
      zhVoices: data.zhVoices,
      jaVoices: data.jaVoices,
      allKokoroVoices: Array.isArray(data.allKokoroVoices) ? data.allKokoroVoices : [],
    };
  } catch {
    return { ...FALLBACK_LOCAL_CATALOG, backendStatus: 'offline' };
  }
}

export const aloud = (p: Pair, order: 'zh_first' | 'ja_first' = 'zh_first'): SpeechLine[] =>
  order === 'ja_first'
    ? [
        { lang: 'ja', text: p.ja },
        { lang: 'zh', text: p.zh },
      ]
    : [
        { lang: 'zh', text: p.zh },
        { lang: 'ja', text: p.ja },
      ];

export function lectureSpeech(section: Section): SpeechLine[] {
  return [
    ...aloud(section.teacher),
    ...section.examples.flatMap((e) => [
      { lang: 'ja' as const, text: e.ja },
      { lang: 'zh' as const, text: e.zh },
    ]),
    ...aloud(section.question),
  ];
}

export function cleanForSpeech(raw: string, calmTone = true, lang?: 'ja' | 'zh'): string {
  let out = raw
    .replace(/[*_`#]+/g, '')
    .replace(/\p{Extended_Pictographic}+/gu, '')
    .replace(/[①②③④⑤⑥⑦⑧⑨⑩]/g, (ch) => String('①②③④⑤⑥⑦⑧⑨⑩'.indexOf(ch) + 1))
    .replace(/[→⇒]/g, '，');

  if (lang === 'zh') {
    // Strip dictionary POS tags like 【他动1】【自动2】【名】 and trailing English example glosses
    // so Mandarin TTS only reads the actual Japanese term and Chinese meaning.
    out = out
      .replace(/【[^】]{1,10}】/gu, '')
      .replace(/\s*[·•]\s*[A-Za-z][A-Za-z0-9\s,'"’.;:!?()\-]{4,}$/u, '');
  }

  if (calmTone) {
    // Soften theatrical prosody triggers only for TTS audio (on-screen text stays unchanged).
    out = out
      .replace(/[（(【\[](?:笑|微笑|轻笑|哈哈|叹气|兴奋|开心|大笑)[）)】\]]/gu, '')
      .replace(/[！!]+[？?]+|[？?]+[！!]+/gu, '？')
      .replace(/[！!]+/gu, '。')
      .replace(/[～〜~]+/gu, ' ')
      .replace(/……+|\.{3,}/gu, '，')
      .replace(/。{2,}/gu, '。')
      .replace(/，{2,}/gu, '，');
  }

  return out.replace(/\s+/g, ' ').trim();
}

function hasSpeakableContent(text: string, lang: 'ja' | 'zh'): boolean {
  if (lang === 'ja') {
    return /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9fff]/u.test(text);
  }
  return /[A-Za-z0-9\u4e00-\u9fff]/u.test(text);
}

export interface ChunkingOptions {
  /** Max length of the very first emitted chunk so audio begins almost immediately. */
  firstChunkMax?: number;
  /** Max length of subsequent chunks along natural sentence/clause boundaries. */
  maxChunk?: number;
  /** Merge ultra-short same-language fragments below this threshold when within budget. */
  minMerge?: number;
  /** Keep mixed ZH/JA lines together (for multilingual cloud/external shared voice). */
  preserveMixedLang?: boolean;
  /** Soften exclamations/tildes/emojis for calmer TTS prosody (default true). */
  calmTone?: boolean;
}

const HARD_SENTENCE_RE = /[^。！？!?；;\n]+[。！？!?；;\n]+[」』”’）\)]*|[^。！？!?；;\n]+/gu;
const MAJOR_CLAUSE_RE = /[^，,：:—…]+[，,：:—…]+[」』”’）\)]*|[^，,：:—…]+/gu;
const MINOR_CLAUSE_RE = /[^、\s]+[、\s]+|[^、\s]+/gu;

function splitUnitByBudget(text: string, limit: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];

  const out: string[] = [];
  const majorParts = trimmed.match(MAJOR_CLAUSE_RE) || [trimmed];
  let buf = '';

  const flush = () => {
    const s = buf.trim();
    if (s) out.push(s);
    buf = '';
  };

  for (const part of majorParts) {
    if (buf && buf.length + part.length > limit) {
      flush();
    }
    if (part.length <= limit) {
      buf += part;
      continue;
    }
    // Single clause still exceeds budget: split at minor pauses (、 or spaces), then hard-slice.
    const minorParts = part.match(MINOR_CLAUSE_RE) || [part];
    for (const sub of minorParts) {
      if (buf && buf.length + sub.length > limit) {
        flush();
      }
      if (sub.length <= limit) {
        buf += sub;
      } else {
        flush();
        for (let i = 0; i < sub.length; i += limit) {
          const slice = sub.slice(i, i + limit).trim();
          if (slice) out.push(slice);
        }
      }
    }
  }
  flush();
  return out;
}

function splitPieceIntoNaturalChunks(
  text: string,
  lang: 'ja' | 'zh',
  isFirstGlobal: () => boolean,
  opts: Required<Omit<ChunkingOptions, 'preserveMixedLang' | 'calmTone'>>,
): SpeechLine[] {
  const rawSentences = (text.match(HARD_SENTENCE_RE) || [text])
    .map((s) => s.trim())
    .filter((s) => hasSpeakableContent(s, lang));

  const chunks: SpeechLine[] = [];
  for (const sentence of rawSentences) {
    const limit = isFirstGlobal() && chunks.length === 0 ? opts.firstChunkMax : opts.maxChunk;
    const pieces = splitUnitByBudget(sentence, limit).filter((s) => hasSpeakableContent(s, lang));
    for (const p of pieces) {
      const prev = chunks[chunks.length - 1];
      const prevIsGlobalFirst = isFirstGlobal() && chunks.length === 1;
      // Merge ultra-short orphan fragments (e.g. "第一，" / "はい。") with neighbor unless
      // doing so would delay the first chunk past a fast-start size.
      if (
        prev &&
        prev.text.length < opts.minMerge &&
        prev.text.length + p.length <= (prevIsGlobalFirst ? opts.firstChunkMax : opts.maxChunk)
      ) {
        prev.text = `${prev.text}${p}`;
      } else {
        chunks.push({ lang, text: p });
      }
    }
  }
  return chunks;
}

const ZH_PREFIX_BOUNDARY_RE = /[词是说用接加把被给对从向将并及或与像叫在里中如为作比第课语形体动名促拨音]/u;
const ZH_ONLY_HINT_RE = /[与见绍词语说学练习题课简释们这那个为给请谢吗呢吧啊哦啦的了把被须必读听讲促拨浊]/u;
const JA_OKURIGANA_SINGLE_RE = /^[るくぐすつぬぶむういたてだで]$/u;
const JA_DELIMITER_CHAR_RE = /^[\s「」『』【】（）()、，,。；;：:·•・/｜|\-—]$/u;

/**
 * Split Mandarin teaching text into accurate ZH / JA runs:
 *  1. Quoted Japanese `「...」` (containing kana) -> single JA run (collapsing inner `漢字（かな）` -> `かな`).
 *  2. Inline furigana `切る（きる）` / `切手（きって）` / `动词食べる（たべる）` -> single JA reading ONCE
 *     (never "切"+"ru"+"kiru"), while preserving Chinese glosses like `初次见面与自我介绍（はじめまして）`.
 *  3. Delimiter-bounded unquoted Japanese words like `切る：` / `、切ってください。` -> single JA run
 *     (so Kanji + okurigana stays intact for Kanji->Kana conversion), while keeping Chinese terms
 *     like `名词和な形容词` / `促音っ` / `前面必须接んです` cleanly separated.
 */
function splitZhSegmentIntoLangPieces(cleaned: string): SpeechLine[] {
  const out: SpeechLine[] = [];

  const pushPiece = (lang: 'ja' | 'zh', rawText: string) => {
    const trimmed =
      lang === 'zh' ? rawText.replace(/^[\s：:·•・｜|]+/u, '').trim() : rawText.trim();
    if (!trimmed) return;
    if (lang === 'zh' && /^[\s：:，,、。；;（）()·•・/｜|\-—]+$/u.test(trimmed)) return;
    const prev = out[out.length - 1];
    if (prev && prev.lang === lang) {
      prev.text = `${prev.text} ${trimmed}`.trim();
    } else {
      out.push({ lang, text: trimmed });
    }
  };

  const splitPlainSegment = (segment: string) => {
    // 1. Handle inline `Word（pure-kana）` furigana first so `切る（きる）` never splits or reads twice.
    const furiRe = /([\u4e00-\u9fff々〆ヵヶ\u3040-\u30ffー]+)[（(]([\u3040-\u30ffー・\s]+)[）)]/gu;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = furiRe.exec(segment)) !== null) {
      const fullStart = match.index;
      const before = match[1];
      const reading = match[2].trim();
      const prevChar = fullStart > 0 ? segment[fullStart - 1] : '';
      const atBoundary = fullStart === 0 || JA_DELIMITER_CHAR_RE.test(prevChar);
      const afterChar = segment[furiRe.lastIndex] || '';

      if (fullStart > cursor) {
        splitNoFuriganaSegment(segment.slice(cursor, fullStart));
      }

      const hasKanaInBefore = /[\u3040-\u30ff]/u.test(before);
      if (hasKanaInBefore) {
        // E.g. `切る（きる）`, `ゆっくり（ゆっくり）`, or `动词食べる（たべる）`
        let splitIdx = 0;
        if (!atBoundary || ZH_PREFIX_BOUNDARY_RE.test(before)) {
          for (let i = 0; i < before.length; i++) {
            if (ZH_PREFIX_BOUNDARY_RE.test(before[i])) {
              splitIdx = i + 1;
            }
          }
        }
        const zhPrefix = before.slice(0, splitIdx);
        if (zhPrefix) splitNoFuriganaSegment(zhPrefix);
        pushPiece('ja', reading);
      } else {
        // Kanji-only before `（kana）`: distinguish Japanese headword (`切手（きって）`, `大丈夫（だいじょうぶ）`)
        // from Chinese translation (`初次见面与自我介绍（はじめまして）`).
        const isShortJaKanjiHeadword =
          before.length <= 4 &&
          !ZH_ONLY_HINT_RE.test(before) &&
          (atBoundary || afterChar === '：' || afterChar === ':');
        if (isShortJaKanjiHeadword) {
          pushPiece('ja', reading);
        } else {
          splitNoFuriganaSegment(before);
          pushPiece('ja', reading);
        }
      }
      cursor = furiRe.lastIndex;
    }
    if (cursor < segment.length) {
      splitNoFuriganaSegment(segment.slice(cursor));
    }
  };

  const splitNoFuriganaSegment = (segment: string) => {
    // Match either:
    //  - delimiter-bounded Kanji(1-3)+Kana Japanese word (e.g. `切る：`, `、切ってください。`), OR
    //  - bare Kana run (e.g. `なんです`, `な`, `っ`).
    const tokenRe =
      /(?:([\u4e00-\u9fff々〆ヵヶ]{1,3})([ぁ-ヿー]+(?:[\u4e00-\u9fff々〆ヵヶぁ-ヿー]*[ぁ-ヿー])?))|([～〜]?[ぁ-ヿー]+(?:[・、\s]?[ぁ-ヿー]+)*)/gu;
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(segment)) !== null) {
      const idx = m.index;
      const kanjiPart = m[1];
      const kanaAfterKanji = m[2];
      const bareKana = m[3];

      if (kanjiPart && kanaAfterKanji) {
        const prevChar = idx > 0 ? segment[idx - 1] : '';
        const nextChar = segment[tokenRe.lastIndex] || '';
        const prevIsDelimiter = idx === 0 || JA_DELIMITER_CHAR_RE.test(prevChar);
        const nextIsDelimiter = !nextChar || JA_DELIMITER_CHAR_RE.test(nextChar);
        const kanaLooksLikeWord =
          kanaAfterKanji.length >= 2 || (JA_OKURIGANA_SINGLE_RE.test(kanaAfterKanji) && nextIsDelimiter);
        const attachKanjiToJa =
          prevIsDelimiter &&
          !ZH_ONLY_HINT_RE.test(kanjiPart) &&
          !ZH_PREFIX_BOUNDARY_RE.test(kanjiPart[kanjiPart.length - 1]) &&
          kanaLooksLikeWord;

        if (attachKanjiToJa) {
          if (idx > cursor) pushPiece('zh', segment.slice(cursor, idx));
          pushPiece('ja', `${kanjiPart}${kanaAfterKanji}`);
        } else {
          pushPiece('zh', segment.slice(cursor, idx + kanjiPart.length));
          pushPiece('ja', kanaAfterKanji);
        }
        cursor = tokenRe.lastIndex;
      } else if (bareKana) {
        if (idx > cursor) pushPiece('zh', segment.slice(cursor, idx));
        pushPiece('ja', bareKana);
        cursor = tokenRe.lastIndex;
      }
    }
    if (cursor < segment.length) {
      pushPiece('zh', segment.slice(cursor));
    }
  };

  for (const part of cleaned.split(/(「[^」]*[ぁ-ヿ][^」]*」)/u)) {
    if (!part) continue;
    if (/^「[^」]*[ぁ-ヿ][^」]*」$/u.test(part)) {
      const inner = part
        .slice(1, -1)
        .replace(/([\u4e00-\u9fff々〆ヵヶ\u3040-\u30ffー]+)[（(]([\u3040-\u30ffー・\s]+)[）)]/gu, '$2');
      pushPiece('ja', inner);
    } else {
      splitPlainSegment(part);
    }
  }
  return out;
}

export function speechChunks(lines: SpeechLine[], options?: ChunkingOptions): SpeechLine[] {
  const opts = {
    firstChunkMax: options?.firstChunkMax ?? 28,
    maxChunk: options?.maxChunk ?? 52,
    minMerge: options?.minMerge ?? 10,
  };
  const preserveMixed = Boolean(options?.preserveMixedLang);
  const calmTone = options?.calmTone ?? true;
  const chunks: SpeechLine[] = [];

  for (const line of lines) {
    const cleaned = cleanForSpeech(line.text, calmTone, line.lang);
    const rawPieces: SpeechLine[] =
      !preserveMixed && line.lang === 'zh'
        ? splitZhSegmentIntoLangPieces(cleaned)
        : [{ lang: line.lang, text: cleaned }];

    for (const piece of rawPieces) {
      const lang = piece.lang;
      const text = piece.text.trim();
      if (!hasSpeakableContent(text, lang)) continue;
      const subChunks = splitPieceIntoNaturalChunks(
        text,
        lang,
        () => chunks.length === 0,
        opts,
      );
      chunks.push(...subChunks);
    }
  }
  return chunks;
}

const JA_KANJI_RE = /[\u4e00-\u9fff々〆ヵヶ]/u;
const JA_INLINE_FURI_RE = /([\u4e00-\u9fff々〆ヵヶ\u3040-\u30ffー]+)[（(]([\u3040-\u30ffー・\s]+)[）)]/gu;
const JA_BRACE_FURI_RE = /\{[^|{}]+\|([ぁ-ヿー・\s]+)\}/gu;
const jaKanaCache = new Map<string, string>();

export async function convertJaKanjiToKana(text: string, signal?: AbortSignal): Promise<string> {
  const inlineResolved = text
    .replace(JA_BRACE_FURI_RE, (_, reading: string) => reading.trim())
    .replace(JA_INLINE_FURI_RE, (_, _word: string, reading: string) => reading.trim());
  if (!JA_KANJI_RE.test(inlineResolved)) {
    return inlineResolved;
  }
  const cached = jaKanaCache.get(inlineResolved);
  if (cached) return cached;
  try {
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(2_500)])
      : AbortSignal.timeout(2_500);
    const res = await fetch('/api/japanese-classroom/ja-kana', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: inlineResolved }),
      signal: reqSignal,
    });
    if (!res.ok) return inlineResolved;
    const data = (await res.json().catch(() => null)) as { kana?: string } | null;
    const kana = typeof data?.kana === 'string' && data.kana.trim() ? data.kana.trim() : inlineResolved;
    if (jaKanaCache.size > 500) jaKanaCache.clear();
    jaKanaCache.set(inlineResolved, kana);
    return kana;
  } catch {
    return inlineResolved;
  }
}

function speedForLang(prefs: ClassroomVoicePrefs, lang: 'ja' | 'zh'): number {
  const raw = lang === 'ja' ? prefs.jaSpeed : prefs.zhSpeed;
  return clampSpeed(raw, clampSpeed(prefs.speed, 1.0));
}

async function synthesizeLocalChunk(
  text: string,
  lang: 'ja' | 'zh',
  prefs: ClassroomVoicePrefs,
  signal: AbortSignal,
): Promise<Blob> {
  const form = new FormData();
  form.set('referenceText', text);
  form.set('language', lang);
  const voice = lang === 'zh' ? prefs.zhVoice : prefs.jaVoice;
  if (voice) form.set('voice', voice);
  form.set('speed', String(speedForLang(prefs, lang)));
  form.set('tone', prefs.calmTone === false ? 'natural' : 'calm');
  if (lang === 'ja') {
    form.set('kanjiToKana', prefs.jaKanjiToKana === false ? '0' : '1');
  }
  if (prefs.crossBlend > 0 && isKokoroVoiceId(prefs.zhVoice) && isKokoroVoiceId(prefs.jaVoice)) {
    const partner = lang === 'zh' ? prefs.jaVoice : prefs.zhVoice;
    if (partner && partner !== voice) {
      form.set('blendVoice', partner);
      form.set('blendRatio', String(prefs.crossBlend));
    }
  }
  const res = await fetch('/api/pronunciation/local/reference', {
    method: 'POST',
    body: form,
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `Speech service: HTTP ${res.status}`);
  }
  return res.blob();
}

async function synthesizeOpenMAICChunk(
  text: string,
  lang: 'ja' | 'zh',
  prefs: ClassroomVoicePrefs,
  signal: AbortSignal,
): Promise<Blob> {
  const state = useSettingsStore.getState();
  const providerId = state.ttsProviderId;
  const providerConfig = state.ttsProvidersConfig[providerId];
  const providerMeta = TTS_PROVIDERS[providerId as keyof typeof TTS_PROVIDERS];
  const providerDefault =
    DEFAULT_TTS_VOICES[providerId as keyof typeof DEFAULT_TTS_VOICES] || 'default';
  const rawDefaultVoice = state.ttsVoice || providerDefault;
  const defaultVoice =
    providerId !== 'lemonade-tts' && isLocalOnlyVoiceId(rawDefaultVoice)
      ? providerDefault
      : rawDefaultVoice;

  const customExtVoice = lang === 'zh' ? prefs.externalZhVoice.trim() : prefs.externalJaVoice.trim();
  const safeCustomExtVoice =
    customExtVoice && (providerId === 'lemonade-tts' || !isLocalOnlyVoiceId(customExtVoice))
      ? customExtVoice
      : '';
  const voice = prefs.sharedExternalVoice ? defaultVoice : safeCustomExtVoice || defaultVoice;

  const modelId = resolveTTSModelForVoice(
    providerId,
    voice,
    providerConfig?.modelId || providerMeta?.defaultModelId || '',
  );

  const baseProviderOptions =
    providerId === 'voxcpm-tts'
      ? {
          ...(providerConfig?.providerOptions || {}),
          ...(await getVoxCPMProviderOptions(voice, {
            role: 'teacher',
            locale: lang === 'ja' ? 'ja-JP' : 'zh-CN',
          })),
        }
      : providerConfig?.providerOptions;

  const calmTone = prefs.calmTone !== false;
  const providerOptions = calmTone
    ? {
        ...(providerId === 'minimax-tts' ? { emotion: 'calm' } : {}),
        ...(providerId === 'elevenlabs-tts' ? { stability: 0.72 } : {}),
        ...(baseProviderOptions || {}),
      }
    : baseProviderOptions;

  const spokenText =
    lang === 'ja' && prefs.jaKanjiToKana !== false
      ? await convertJaKanjiToKana(text, signal)
      : text;

  const body: Record<string, unknown> = {
    text: spokenText,
    audioId: `jp-${lang}`,
    ttsProviderId: providerId,
    ttsModelId: modelId,
    ttsVoice: voice,
    ttsSpeed: speedForLang(prefs, lang) || state.ttsSpeed || 1.0,
  };
  if (providerConfig?.apiKey?.trim()) body.ttsApiKey = providerConfig.apiKey;
  const customBaseUrl = providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl || '';
  if (customBaseUrl.trim()) body.ttsBaseUrl = customBaseUrl;
  if (providerOptions) body.ttsProviderOptions = providerOptions;

  const res = await fetch('/api/generate/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok || !data.base64) {
    throw new Error(data.error || `OpenMAIC TTS failed (HTTP ${res.status})`);
  }
  const binaryStr = atob(data.base64 as string);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
  return new Blob([bytes], { type: `audio/${(data.format as string) || 'mp3'}` });
}

async function playBlob(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const player = new Audio(url);
  let abort: () => void = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(new DOMException('Stopped', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      player.onended = () => resolve();
      player.onerror = () => reject(new Error('示范音频未能播放。'));
      player.play().catch(reject);
    });
  } finally {
    signal.removeEventListener('abort', abort);
    player.pause();
    player.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function playBrowserChunks(
  chunks: SpeechLine[],
  prefs: ClassroomVoicePrefs,
  signal: AbortSignal,
) {
  for (const { lang, text } of chunks) {
    signal.throwIfAborted();
    const language = lang === 'ja' ? 'ja-JP' : 'zh-CN';
    const spoken =
      lang === 'ja' && prefs.jaKanjiToKana !== false
        ? await convertJaKanjiToKana(text, signal)
        : text;
    const playback = playBrowserTTSPreview({
      text: spoken,
      voice: language,
      language,
      rate: speedForLang(prefs, lang),
    });
    signal.addEventListener('abort', playback.cancel, { once: true });
    try {
      await playback.promise;
    } finally {
      signal.removeEventListener('abort', playback.cancel);
    }
  }
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

async function decodeBlobBuffer(ctx: AudioContext, blob: Blob): Promise<AudioBuffer> {
  const buf = await blob.arrayBuffer();
  return ctx.decodeAudioData(buf);
}

async function playAudioBuffer(ctx: AudioContext, buffer: AudioBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }
  signal.throwIfAborted();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  let abort: () => void = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => {
        try {
          source.stop();
        } catch {
          // Ignore already stopped
        }
        reject(new DOMException('Stopped', 'AbortError'));
      };
      signal.addEventListener('abort', abort, { once: true });
      source.onended = () => resolve();
      source.start(0);
    });
  } finally {
    signal.removeEventListener('abort', abort);
    try {
      source.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}

async function runPrefetchedQueue(
  chunks: SpeechLine[],
  synthesize: (chunk: SpeechLine) => Promise<Blob>,
  prefetchAhead: number,
  signal: AbortSignal,
) {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    // Resume immediately inside the user click gesture before async awaits
    void ctx.resume().catch(() => {});
  }

  type DecodedItem = { blob: Blob; buffer: AudioBuffer | null };
  const inflight = new Map<number, Promise<DecodedItem>>();

  const ensureQueued = (index: number) => {
    if (index < chunks.length && !inflight.has(index)) {
      const p = synthesize(chunks[index]).then(async (blob): Promise<DecodedItem> => {
        if (!ctx || signal.aborted) return { blob, buffer: null };
        try {
          const buffer = await decodeBlobBuffer(ctx, blob);
          return { blob, buffer };
        } catch {
          return { blob, buffer: null };
        }
      });
      // Prevent unhandled rejection noise when user stops playback mid-prefetch
      p.catch(() => {});
      inflight.set(index, p);
    }
  };

  // Start synthesizing chunk 0 immediately for minimal time-to-first-audio.
  ensureQueued(0);

  for (let i = 0; i < chunks.length; i++) {
    signal.throwIfAborted();
    const currentItem = await inflight.get(i)!;
    inflight.delete(i);
    signal.throwIfAborted();
    for (let offset = 1; offset <= prefetchAhead; offset++) {
      ensureQueued(i + offset);
    }
    if (ctx && currentItem.buffer) {
      await playAudioBuffer(ctx, currentItem.buffer, signal);
    } else {
      await playBlob(currentItem.blob, signal);
    }
  }
}

/**
 * Speak bilingual lines with low-TTFA sentence/clause chunking, pre-decoded Web Audio playback,
 * and lookahead prefetching.
 * Supports both:
 *  - Mode 1 ('local'): offline Kokoro-82M (RTX CUDA FP16 / CPU) / MeloTTS / FasterQwen3TTS CUDA Graph clone
 *  - Mode 2 ('openmaic-tts'): OpenMAIC TTS Settings (MiniMax / ElevenLabs / Azure / VoxCPM2 / Qwen Clone / OpenAI / Custom)
 */
export async function speak(
  lines: SpeechLine[],
  local: boolean,
  signal: AbortSignal,
  prefsInput?: ClassroomVoicePrefs,
) {
  const prefs = prefsInput || loadVoicePrefs();
  const useExternal = prefs.engine === 'openmaic-tts';

  if (useExternal) {
    const providerId = useSettingsStore.getState().ttsProviderId;
    const splitDiffSpeed = Math.abs(speedForLang(prefs, 'zh') - speedForLang(prefs, 'ja')) > 0.01;
    const needsLangSplit = !prefs.sharedExternalVoice || splitDiffSpeed || prefs.jaKanjiToKana !== false;
    const externalChunks = speechChunks(lines, {
      firstChunkMax: 30,
      maxChunk: 58,
      minMerge: 10,
      preserveMixedLang: !needsLangSplit,
      calmTone: prefs.calmTone !== false,
    });
    if (externalChunks.length === 0) return;
    if (providerId === 'browser-native-tts') {
      await playBrowserChunks(externalChunks, prefs, signal);
      return;
    }
    await runPrefetchedQueue(
      externalChunks,
      (chunk) => synthesizeOpenMAICChunk(chunk.text, chunk.lang, prefs, signal),
      2,
      signal,
    );
    return;
  }

  const usesLocalGpuHeavy =
    isHeavyLocalGpuVoice(prefs.zhVoice) || isHeavyLocalGpuVoice(prefs.jaVoice);

  // With FasterQwen3TTS CUDA Graphs (RTF ~0.4x), CosyVoice 3 / Fish S1-mini, and Kokoro CUDA FP16,
  // 2-chunk lookahead keeps consecutive sentences gapless while keeping chunk 0 short for fast TTFA.
  const chunks = speechChunks(
    lines,
    usesLocalGpuHeavy
      ? { firstChunkMax: 24, maxChunk: 48, minMerge: 8, calmTone: prefs.calmTone !== false }
      : { firstChunkMax: 28, maxChunk: 52, minMerge: 10, calmTone: prefs.calmTone !== false },
  );
  if (chunks.length === 0) return;

  if (!local) {
    await playBrowserChunks(chunks, prefs, signal);
    return;
  }

  await runPrefetchedQueue(
    chunks,
    (chunk) => synthesizeLocalChunk(chunk.text, chunk.lang, prefs, signal),
    2,
    signal,
  );
}
