'use client';

import { playBrowserTTSPreview } from '@/lib/audio/browser-tts-preview';
import { fetchTTSRecording } from '@/lib/audio/tts-recording';
import { classroomPath, classroomKey } from '@/lib/classroom-path';
import {
  DEFAULT_TTS_VOICES,
  TTS_PROVIDERS,
  resolveTTSModelForVoice,
} from '@/lib/audio/constants';
import { getVoxCPMProviderOptions } from '@/lib/audio/voxcpm-voices';
import { useSettingsStore } from '@/lib/store/settings';
import { useTeacherDefaults } from '@/lib/teacher-defaults';
import type { Pair, Section } from './lesson';
import {
  cleanForSpeech,
  isolatedSound,
  maxSpeechSeconds,
  resolveReadings,
  spokenPiece,
} from './speech-text';
export { cleanForSpeech } from './speech-text';

export type SpeechLine = { lang: 'ja' | 'zh'; text: string; segmentIndex?: number };
export type ClassroomVoiceEngine = 'local' | 'openmaic-tts';
export type TeachingMode = 'ja_only' | 'bilingual';

export interface SubtitleSegment {
  ja: string;
  zh: string;
}

export interface SpeakCallbacks {
  /** Fired right when a chunk begins playing (sample-aligned on Web Audio timeline) */
  onChunkStart?: (chunkIndex: number, chunk: SpeechLine) => void;
}

export interface ClassroomVoicePrefs {
  /** 'local': offline Kokoro-82M + MeloTTS with cross-lingual style blending
   *  'openmaic-tts': follow OpenMAIC TTS Settings (MiniMax / ElevenLabs / Azure / OpenAI / Qwen Clone / VoxCPM2 / Custom) */
  engine: ClassroomVoiceEngine;
  /** 'ja_only': teacher speaks 100% pure Japanese with live sentence-by-sentence Chinese translation;
   *  'bilingual': teacher mixes Mandarin explanations with Japanese demonstrations */
  teachingMode: TeachingMode;
  /** Show real-time Chinese side-by-side translation under live Japanese subtitles */
  showLiveTranslation: boolean;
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
  /** Synthesize multiple bilingual chunks in parallel and stitch gaplessly on Web Audio timeline */
  parallelSynthesis: boolean;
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
  qwen17bWarmed?: boolean;
  cosy3Ready: boolean;
  cosy3Warmed?: boolean;
  fishReady: boolean;
  fishWarmed?: boolean;
  f5Ready: boolean;
  f5Warmed?: boolean;
  cloneReady: boolean;
  cloneWarmed?: boolean;
  cloneGpu: string;
  activeHeavyEngine: string;
  warmingEngine?: string;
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
  teachingMode: 'ja_only',
  showLiveTranslation: true,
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
  parallelSynthesis: true,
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
  qwen17bWarmed: false,
  cosy3Ready: false,
  cosy3Warmed: false,
  fishReady: false,
  fishWarmed: false,
  f5Ready: false,
  f5Warmed: false,
  cloneReady: false,
  cloneWarmed: false,
  cloneGpu: '',
  activeHeavyEngine: '',
  warmingEngine: '',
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

export type LocalHeavySlot = 'qwen17b' | 'cosy3' | 'fish' | 'clone';

export interface LocalHeavyConflict {
  zhSlot: LocalHeavySlot;
  jaSlot: LocalHeavySlot;
  zhLabel: string;
  jaLabel: string;
}

/**
 * Returns the exclusive 8 GB VRAM heavy-engine slot for a local voice ID,
 * or null for lightweight engines (Kokoro ~415 MB, F5-TTS ~750 MB, Melo/OpenJTalk CPU)
 * that coexist in memory without evicting the active heavy model.
 */
export function getLocalHeavySlot(voiceId: string): LocalHeavySlot | null {
  const v = voiceId.trim().toLowerCase();
  if (v.startsWith('qwen17b:')) return 'qwen17b';
  if (v.startsWith('cosy3:')) return 'cosy3';
  if (v.startsWith('fish:')) return 'fish';
  if (v.startsWith('clone:')) return 'clone';
  return null;
}

export function describeLocalHeavySlot(slot: string): string {
  switch (slot.trim().toLowerCase()) {
    case 'qwen17b':
      return 'Qwen3-1.7B';
    case 'cosy3':
      return 'CosyVoice 3';
    case 'fish':
      return 'Fish S1-mini';
    case 'clone':
      return 'Qwen3-0.6B 克隆';
    case 'f5':
      return 'F5-TTS';
    case 'kokoro':
      return 'Kokoro FP16';
    default:
      return slot || '本地 GPU';
  }
}

/**
 * Detects when ZH and JA are assigned two DIFFERENT exclusive heavy GPU models
 * (e.g. CosyVoice 3 + Qwen3-1.7B), which would force a 10–15s model reload on every ZH↔JA switch.
 */
export function getLocalHeavyConflict(zhVoice: string, jaVoice: string): LocalHeavyConflict | null {
  const zhSlot = getLocalHeavySlot(zhVoice);
  const jaSlot = getLocalHeavySlot(jaVoice);
  if (!zhSlot || !jaSlot || zhSlot === jaSlot) return null;
  return {
    zhSlot,
    jaSlot,
    zhLabel: describeLocalHeavySlot(zhSlot),
    jaLabel: describeLocalHeavySlot(jaSlot),
  };
}

/**
 * Given a heavy-engine voice chosen for one language, pick the best same-engine voice
 * for the partner language so ZH↔JA switches with zero GPU model swapping.
 */
export function matchingPartnerVoice(voiceId: string, partnerLang: 'zh' | 'ja'): string | null {
  const trimmed = voiceId.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('qwen17b:')) {
    if (partnerLang === 'ja' && lower === 'qwen17b:serena') return 'qwen17b:Ono_Anna';
    if (partnerLang === 'zh' && lower === 'qwen17b:ono_anna') return 'qwen17b:Serena';
    return trimmed;
  }
  if (lower.startsWith('cosy3:') || lower.startsWith('fish:') || lower.startsWith('clone:')) {
    return trimmed;
  }
  return null;
}

export function isLocalVoiceWarmed(voiceId: string, catalog: LocalVoicesCatalog): boolean {
  const v = voiceId.trim().toLowerCase();
  if (v.startsWith('qwen17b:')) return Boolean(catalog.qwen17bWarmed);
  if (v.startsWith('cosy3:')) return Boolean(catalog.cosy3Warmed);
  if (v.startsWith('fish:')) return Boolean(catalog.fishWarmed);
  if (v.startsWith('clone:')) return Boolean(catalog.cloneWarmed);
  if (v.startsWith('f5:')) return Boolean(catalog.f5Warmed);
  if (v === 'melo_zh' || v === 'openjtalk') return true;
  return Boolean(catalog.kokoroReady);
}

export interface WarmLocalResponse {
  ok: boolean;
  status: 'already_warm' | 'warming' | 'unavailable' | string;
  targets?: string[];
  activeHeavyEngine?: string;
  warmingEngine?: string;
}

export async function warmLocalVoices(
  prefs: Pick<ClassroomVoicePrefs, 'engine' | 'zhVoice' | 'jaVoice'> & { teachingMode?: TeachingMode },
  signal?: AbortSignal,
): Promise<WarmLocalResponse | null> {
  if (prefs.engine !== 'local') return null;
  try {
    const body =
      prefs.teachingMode === 'ja_only'
        ? { voice: prefs.jaVoice, jaVoice: prefs.jaVoice }
        : { zhVoice: prefs.zhVoice, jaVoice: prefs.jaVoice };
    const res = await fetch(classroomPath('/api/japanese-classroom/voices'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as WarmLocalResponse | null;
    return data;
  } catch {
    return null;
  }
}

const SENTENCE_SPLIT_RE = /[^。！？!?\n]+[。！？!?\n]+[」』”’"）\)]*|[^。！？!?\n]+/gu;

function continuesQuote(previous: string, next: string) {
  return /[」』”"][\s*_\x60]*$/u.test(previous) &&
    /^[\s*_\x60]*(?:と|を|に|で|が|は|も|の|から|って)/u.test(next);
}

function splitSentencesSimple(raw: string): string[] {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const sentences: string[] = [];
  for (const part of cleaned.match(SENTENCE_SPLIT_RE) || [cleaned]) {
    const text = part.trim();
    if (!text) continue;
    if (continuesQuote(sentences.at(-1) || '', text))
      sentences[sentences.length - 1] += text;
    else sentences.push(text);
  }
  return sentences;
}

/**
 * Produces sentence-aligned {ja, zh} pairs for real-time synchronized bilingual subtitles.
 * Uses explicit LLM `segments` when present; otherwise splits and aligns `ja` and `zh` sentences cleanly.
 */
export function alignBilingualSegments(
  ja: string,
  zh: string,
  explicitSegments?: SubtitleSegment[] | null,
): SubtitleSegment[] {
  if (Array.isArray(explicitSegments) && explicitSegments.length > 0) {
    const valid: SubtitleSegment[] = [];
    for (const segment of explicitSegments) {
      const line = { ja: (segment.ja || '').trim(), zh: (segment.zh || '').trim() };
      if (!line.ja && !line.zh) continue;
      const previous = valid.at(-1);
      if (previous && continuesQuote(previous.ja, line.ja)) {
        previous.ja += line.ja;
        previous.zh += line.zh;
      } else valid.push(line);
    }
    if (valid.length > 0) return valid;
  }

  const jaSents = splitSentencesSimple(ja || '');
  const zhSents = splitSentencesSimple(zh || '');

  if (jaSents.length === 0 && zhSents.length === 0) return [];
  if (jaSents.length === 0) return [{ ja: '', zh: zhSents.join(' ') }];
  if (zhSents.length === 0) return jaSents.map((s) => ({ ja: s, zh: '' }));
  if (jaSents.length === zhSents.length) {
    return jaSents.map((s, i) => ({ ja: s, zh: zhSents[i] }));
  }

  // Proportional sentence alignment when JA and ZH sentence counts differ slightly
  if (jaSents.length > zhSents.length) {
    return jaSents.map((s, i) => {
      const start = Math.floor((i * zhSents.length) / jaSents.length);
      const end = Math.floor(((i + 1) * zhSents.length) / jaSents.length);
      const matched =
        end > start
          ? zhSents.slice(start, end).join(' ')
          : i === 0
            ? zhSents[0]
            : '';
      return { ja: s, zh: matched };
    });
  }

  // Fewer JA sentences than ZH sentences: distribute ZH sentences evenly across JA rows
  return jaSents.map((s, i) => {
    const start = Math.floor((i * zhSents.length) / jaSents.length);
    const end = i === jaSents.length - 1 ? zhSents.length : Math.floor(((i + 1) * zhSents.length) / jaSents.length);
    return { ja: s, zh: zhSents.slice(start, Math.max(start + 1, end)).join(' ') };
  });
}

function clampSpeed(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0.75, Math.min(1.35, value))
    : fallback;
}

export function loadVoicePrefs(): ClassroomVoicePrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_VOICE_PREFS };
  try {
    const rawV3 = window.localStorage.getItem(classroomKey(VOICE_PREFS_STORAGE_KEY));
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as Partial<ClassroomVoicePrefs>;
      const baseSpeed = clampSpeed(parsed.speed, DEFAULT_VOICE_PREFS.speed);
      const zhSpeed = clampSpeed(parsed.zhSpeed, baseSpeed);
      const jaSpeed = clampSpeed(parsed.jaSpeed, baseSpeed);
      return {
        engine: parsed.engine === 'openmaic-tts' ? 'openmaic-tts' : 'local',
        teachingMode: parsed.teachingMode === 'bilingual' ? 'bilingual' : DEFAULT_VOICE_PREFS.teachingMode,
        showLiveTranslation:
          typeof parsed.showLiveTranslation === 'boolean'
            ? parsed.showLiveTranslation
            : DEFAULT_VOICE_PREFS.showLiveTranslation,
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
        parallelSynthesis:
          typeof parsed.parallelSynthesis === 'boolean'
            ? parsed.parallelSynthesis
            : DEFAULT_VOICE_PREFS.parallelSynthesis,
      };
    }
    // Migrate legacy v2/v1 prefs: preserve explicit cloud TTS or clone:* choices,
    // while upgrading legacy local defaults to flagship Qwen3-1.7B CustomVoice.
    const rawLegacy =
      window.localStorage.getItem(classroomKey(LEGACY_VOICE_PREFS_KEY_V2)) ||
      window.localStorage.getItem(classroomKey(LEGACY_VOICE_PREFS_KEY_V1));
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
      teachingMode: parsed.teachingMode === 'bilingual' ? 'bilingual' : DEFAULT_VOICE_PREFS.teachingMode,
      showLiveTranslation:
        typeof parsed.showLiveTranslation === 'boolean'
          ? parsed.showLiveTranslation
          : DEFAULT_VOICE_PREFS.showLiveTranslation,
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
      parallelSynthesis:
        typeof parsed.parallelSynthesis === 'boolean'
          ? parsed.parallelSynthesis
          : DEFAULT_VOICE_PREFS.parallelSynthesis,
    };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

export function saveVoicePrefs(prefs: ClassroomVoicePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(classroomKey(VOICE_PREFS_STORAGE_KEY), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchLocalVoices(signal?: AbortSignal): Promise<LocalVoicesCatalog> {
  try {
    const res = await fetch(classroomPath('/api/japanese-classroom/voices'), {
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
      qwen17bWarmed: Boolean(data.qwen17bWarmed),
      cosy3Ready: Boolean(data.cosy3Ready),
      cosy3Warmed: Boolean(data.cosy3Warmed),
      fishReady: Boolean(data.fishReady),
      fishWarmed: Boolean(data.fishWarmed),
      f5Ready: Boolean(data.f5Ready),
      f5Warmed: Boolean(data.f5Warmed),
      cloneReady: Boolean(data.cloneReady),
      cloneWarmed: Boolean(data.cloneWarmed),
      cloneGpu: typeof data.cloneGpu === 'string' ? data.cloneGpu : '',
      activeHeavyEngine: typeof data.activeHeavyEngine === 'string' ? data.activeHeavyEngine : '',
      warmingEngine: typeof data.warmingEngine === 'string' ? data.warmingEngine : '',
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
    // Use minor pauses, then balance the last two pieces instead of leaving
    // an orphaned syllable or punctuation-only tail.
    const minorParts = part.match(MINOR_CLAUSE_RE) || [part];
    for (const sub of minorParts) {
      if (buf && buf.length + sub.length > limit) {
        flush();
      }
      if (sub.length <= limit) {
        buf += sub;
      } else {
        flush();
        const count = Math.ceil(sub.length / limit);
        for (let i = 0; i < count; i++) {
          const slice = sub.slice(Math.ceil(i * sub.length / count), Math.ceil((i + 1) * sub.length / count)).trim();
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
    // Avoid cutting a complete Japanese sentence just to hit the start-up
    // budget. Tiny trailing segments (e.g. ます。) sound like a new utterance.
    const limit =
      isFirstGlobal() && chunks.length === 0 && lang !== 'ja' ? opts.firstChunkMax : opts.maxChunk;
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
const ZH_ONLY_HINT_RE = /[与见绍词语说练习题课简释们这那个为给请谢吗呢吧啊哦啦的了把被须必读听讲促拨浊]/u;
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
    const trimmed = rawText.trim();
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
    // A complete Japanese example can also appear unquoted after a Chinese label.
    if (/^[\p{Script=Han}々ぁ-ヿ（）()、。！？\s]+$/u.test(segment) &&
        /[ぁ-ゖ](?:[\p{Script=Han}々]+[（(][ぁ-ヿ]+[）)]|[ぁ-ゖ])[ぁ-ヿ]+[。！？\s]*$/u.test(segment) &&
        !ZH_ONLY_HINT_RE.test(segment) && !/[是指换加]/u.test(segment)) {
      pushPiece('ja', resolveReadings(segment));
      return;
    }
    // 1. Handle inline `Word（pure-kana）` furigana first so `切る（きる）` never splits or reads twice.
    const furiRe = /([一-鿿々〆]+[ぁ-ゖ]*|[ぁ-ゖァ-ヶー]+)[（(]([ぁ-ゖァ-ヶー]+)[）)]/gu;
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

      const hasKanaInBefore = /[ぁ-ヿ]/u.test(before);
      const prefix = /^(.+(?:跟读|请读|发音是|比如|用)|跟读|请读|动词|名词)(?=[一-鿿])/u.exec(before)?.[0];
      if (prefix) {
        pushPiece('zh', prefix);
        pushPiece('ja', reading);
      } else if (hasKanaInBefore) {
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
          (atBoundary || /[ぁ-ヿ]/u.test(prevChar) || afterChar === '：' || afterChar === ':');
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
        const prevIsDelimiter = idx === 0 || JA_DELIMITER_CHAR_RE.test(prevChar) || /[ぁ-ヿ]/u.test(prevChar);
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

  // The teacher uses Japanese corner quotes even for words written only in
  // kanji. Do not route a quoted Chinese explanation through the Japanese voice.
  const marked = cleaned
    .replace(/\{[\p{Script=Han}々]+\|([ぁ-ゖァ-ヶー]+)\}/gu, '「$1」')
    .replace(/[『“"]([^』”"\n]*[ぁ-ヿ][^』”"\n]*)[』”"]/gu, '「$1」');
  for (const part of marked.split(/(「[^」]*」)/u)) {
    if (!part) continue;
    if (part.startsWith('「') && part.endsWith('」')) {
      const inner = part.slice(1, -1).trim();
      if (/[ぁ-ヿ]/u.test(inner) ||
          (/^[\p{Script=Han}々]{1,8}$/u.test(inner) && !/[这说词读写练请动语课们为个问]/u.test(inner))) {
        pushPiece('ja', resolveReadings(inner));
        continue;
      }
    }
    splitPlainSegment(part);
  }
  return out;
}

export function speechChunks(lines: SpeechLine[], options?: ChunkingOptions): SpeechLine[] {
  const opts = {
    firstChunkMax: Math.max(1, options?.firstChunkMax ?? 28),
    maxChunk: Math.max(1, options?.maxChunk ?? 52),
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
      const text = spokenPiece(piece.text, lang);
      if (!hasSpeakableContent(text, lang)) continue;
      const subChunks = splitPieceIntoNaturalChunks(
        text,
        lang,
        () => chunks.length === 0,
        opts,
      );
      for (const sc of subChunks) {
        chunks.push(
          typeof line.segmentIndex === 'number'
            ? { ...sc, segmentIndex: line.segmentIndex }
            : sc,
        );
      }
    }
  }
  return chunks;
}

const JA_KANJI_RE = /[\u4e00-\u9fff々〆ヵヶ]/u;
const jaKanaCache = new Map<string, string>();

export async function convertJaKanjiToKana(text: string, signal?: AbortSignal): Promise<string> {
  const inlineResolved = resolveReadings(text);
  if (!JA_KANJI_RE.test(inlineResolved)) {
    return inlineResolved;
  }
  const cached = jaKanaCache.get(inlineResolved);
  if (cached) return cached;
  try {
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(2_500)])
      : AbortSignal.timeout(2_500);
    const res = await fetch(classroomPath('/api/japanese-classroom/ja-kana'), {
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
  const res = await fetch(classroomPath('/api/pronunciation/local/reference'), {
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
  const qwenLangOpt =
    providerId === 'qwen-tts'
      ? { languageType: lang === 'ja' ? 'Japanese' : 'Chinese' }
      : {};
  const providerOptions = {
    ...(calmTone && providerId === 'minimax-tts' ? { emotion: 'calm' } : {}),
    ...(calmTone && providerId === 'elevenlabs-tts' ? { stability: 0.72 } : {}),
    ...(baseProviderOptions || {}),
    ...qwenLangOpt,
  };
  const hasProviderOptions = Object.keys(providerOptions).length > 0;

  const spokenText =
    lang === 'ja' && prefs.jaKanjiToKana !== false
      ? await convertJaKanjiToKana(text, signal)
      : text;

  return fetchTTSRecording(
    {
      text: spokenText,
      providerId,
      modelId,
      voice,
      speed: speedForLang(prefs, lang) || state.ttsSpeed || 1.0,
      apiKey: providerConfig?.apiKey,
      baseUrl: providerConfig?.baseUrl || providerConfig?.customDefaultBaseUrl,
      providerOptions: hasProviderOptions ? providerOptions : undefined,
    },
    `jp-${lang}`,
    signal,
  );
}

class AbnormalSpeech extends Error {
  constructor() {
    super('这段语音相对原文过长，已停止播放。可以重听或换用本机音色。');
  }
}

async function playBlob(blob: Blob, signal: AbortSignal, limit: number) {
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
      player.onloadedmetadata = () => {
        if (Number.isFinite(player.duration) && player.duration > limit) reject(new AbnormalSpeech());
      };
      player.ontimeupdate = () => {
        if (player.currentTime > limit) reject(new AbnormalSpeech());
      };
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
  callbacks?: SpeakCallbacks,
) {
  const browserVoice = prefs.engine === 'openmaic-tts' ? useSettingsStore.getState().ttsVoice : '';
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const { lang, text } = chunk;
    signal.throwIfAborted();
    callbacks?.onChunkStart?.(i, chunk);
    const language = lang === 'ja' ? 'ja-JP' : 'zh-CN';
    const spoken =
      lang === 'ja' && prefs.jaKanjiToKana !== false
        ? await convertJaKanjiToKana(text, signal)
        : text;
    const playback = playBrowserTTSPreview({
      text: spoken,
      voice: lang === 'ja' && browserVoice && browserVoice !== 'default' ? browserVoice : language,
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

function trimSilenceBuffer(ctx: AudioContext, buffer: AudioBuffer): AudioBuffer {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  if (!sr || len < Math.floor(sr * 0.16)) return buffer;

  const threshold = 0.008; // ~ -42 dBFS
  const channels = buffer.numberOfChannels;
  let first = len;
  let last = -1;

  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < first; i++) {
      if (Math.abs(data[i]) > threshold) {
        first = i;
        break;
      }
    }
    for (let i = len - 1; i > last; i--) {
      if (Math.abs(data[i]) > threshold) {
        last = i;
        break;
      }
    }
  }

  if (last <= first) return buffer;
  const leadPad = Math.floor(sr * 0.018);
  const tailPad = Math.floor(sr * 0.03);
  const start = Math.max(0, first - leadPad);
  const end = Math.min(len, last + 1 + tailPad);
  const trimmedLen = end - start;
  // Skip copy if we're saving less than 30ms total
  if (trimmedLen <= 0 || len - trimmedLen < Math.floor(sr * 0.03)) return buffer;

  const out = ctx.createBuffer(channels, trimmedLen, sr);
  const fadeSamples = Math.min(Math.floor(sr * 0.003), Math.floor(trimmedLen / 4));
  for (let ch = 0; ch < channels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(start, end));
    for (let i = 0; i < fadeSamples; i++) {
      const gain = i / fadeSamples;
      dst[i] *= gain;
      dst[trimmedLen - 1 - i] *= gain;
    }
  }
  return out;
}

async function decodeBlobBuffer(ctx: AudioContext, blob: Blob): Promise<AudioBuffer> {
  const buf = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(buf);
  return trimSilenceBuffer(ctx, decoded);
}

export interface ParallelQueueOptions {
  /** Speed-adjusted duration limit and optional offline recovery for one faulty clip. */
  durationLimit?: (chunk: SpeechLine) => number;
  recover?: (chunk: SpeechLine) => Promise<Blob>;
  /** Number of chunks launched immediately at t=0 in parallel */
  initialParallel: number;
  /** Maximum lookahead chunks kept synthesizing in parallel */
  maxInflight: number;
  /** Optional small delay (ms) before launching chunks 1..N when sharing 1 GPU lock so chunk 0 wins first */
  staggerMs?: number;
  /** Optional custom playback handler (used in tests or non-WebAudio fallbacks) */
  playChunk?: (chunk: SpeechLine, blob: Blob, signal: AbortSignal) => Promise<void>;
  /** Fired right when each chunk begins audible playback */
  onChunkStart?: (chunkIndex: number, chunk: SpeechLine) => void;
}

/**
 * Parallel bilingual synthesis queue with sample-accurate gapless Web Audio timeline scheduling.
 * Fires multiple ZH/JA chunks concurrently so by the time chunk 0 finishes playing,
 * subsequent cross-lingual chunks are already decoded in memory and scheduled seamlessly.
 */
export async function runParallelSpeechQueue(
  chunks: SpeechLine[],
  synthesize: (chunk: SpeechLine) => Promise<Blob>,
  options: ParallelQueueOptions,
  signal: AbortSignal,
) {
  if (chunks.length === 0) return;

  const initialParallel = Math.max(1, Math.min(chunks.length, options.initialParallel));
  const maxInflight = Math.max(initialParallel, options.maxInflight);
  const staggerMs = Math.max(0, options.staggerMs ?? 0);

  const ctx = options.playChunk ? null : getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    // Resume immediately inside the user click gesture before async awaits
    void ctx.resume().catch(() => {});
  }

  type DecodedItem = { blob: Blob; buffer: AudioBuffer | null };
  const inflight = new Map<number, Promise<DecodedItem>>();
  const activeSources = new Set<AudioBufferSourceNode>();
  const staggerTimers: ReturnType<typeof setTimeout>[] = [];
  const syncTimers: ReturnType<typeof setTimeout>[] = [];

  const scheduleChunkCallback = (idx: number, chunk: SpeechLine, delayMs: number) => {
    if (!options.onChunkStart) return;
    if (delayMs <= 12) {
      if (!signal.aborted) options.onChunkStart(idx, chunk);
      return;
    }
    const timer = setTimeout(() => {
      if (!signal.aborted) options.onChunkStart?.(idx, chunk);
    }, delayMs);
    syncTimers.push(timer);
  };

  const stopAllSources = () => {
    for (const timer of staggerTimers) clearTimeout(timer);
    staggerTimers.length = 0;
    for (const timer of syncTimers) clearTimeout(timer);
    syncTimers.length = 0;
    for (const src of activeSources) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    activeSources.clear();
  };

  let consumed = 0;
  const ensureQueued = (index: number) => {
    if (index < consumed || index >= chunks.length || inflight.has(index) || signal.aborted) return;
    const chunk = chunks[index];
    const p = synthesize(chunk).then(async (blob): Promise<DecodedItem> => {
      if (!ctx || signal.aborted) return { blob, buffer: null };
      const limit = options.durationLimit?.(chunk) ?? maxSpeechSeconds(chunk);
      let buffer = await decodeBlobBuffer(ctx, blob).catch(() => null);
      if (buffer && buffer.duration > limit) {
        signal.throwIfAborted();
        if (!options.recover) throw new AbnormalSpeech();
        blob = await options.recover(chunk);
        buffer = await decodeBlobBuffer(ctx, blob);
        if (buffer.duration > limit) throw new AbnormalSpeech();
      }
      return { blob, buffer };
    });
    // Prevent unhandled rejection noise when user stops playback mid-prefetch
    p.catch(() => {});
    inflight.set(index, p);
  };

  // Launch chunk 0 immediately for minimal TTFA.
  ensureQueued(0);
  // Launch additional parallel chunks immediately (for cloud / dual-engine) or after a short
  // stagger (for single-GPU local models so chunk 0 always grabs the GPU lock first).
  if (staggerMs > 0) {
    for (let k = 1; k < maxInflight && k < chunks.length; k++) {
      const idx = k;
      const timer = setTimeout(() => ensureQueued(idx), staggerMs * idx);
      staggerTimers.push(timer);
    }
  } else {
    for (let k = 1; k < initialParallel; k++) {
      ensureQueued(k);
    }
  }

  const onAbort = () => stopAllSources();
  signal.addEventListener('abort', onAbort, { once: true });

  let scheduledEnd = 0;
  let lastEndedPromise: Promise<void> = Promise.resolve();

  try {
    for (let i = 0; i < chunks.length; i++) {
      signal.throwIfAborted();
      ensureQueued(i);
      const currentItem = await inflight.get(i)!;
      inflight.delete(i);
      consumed = i + 1;
      signal.throwIfAborted();

      // Keep the sliding parallel synthesis window full ahead of playback.
      for (let offset = 1; offset <= maxInflight; offset++) {
        ensureQueued(i + offset);
      }

      if (options.playChunk) {
        options.onChunkStart?.(i, chunks[i]);
        await options.playChunk(chunks[i], currentItem.blob, signal);
        continue;
      }

      if (ctx && currentItem.buffer) {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        signal.throwIfAborted();

        // Pace scheduling if we already have >6s queued ahead on the Web Audio clock
        while (scheduledEnd - ctx.currentTime > 6.0) {
          await new Promise<void>((resolve, reject) => {
            const onStop = () => {
              clearTimeout(waitId);
              reject(new DOMException('Stopped', 'AbortError'));
            };
            const waitId = setTimeout(() => {
              signal.removeEventListener('abort', onStop);
              resolve();
            }, 120);
            signal.addEventListener('abort', onStop, { once: true });
          });
          signal.throwIfAborted();
        }

        const interGap =
          i === 0 ? 0.01 : chunks[i].lang !== chunks[i - 1].lang ? 0.045 : 0.025;
        const startAt = Math.max(ctx.currentTime + 0.008, scheduledEnd + interGap);
        scheduledEnd = startAt + currentItem.buffer.duration;

        const source = ctx.createBufferSource();
        source.buffer = currentItem.buffer;
        source.connect(ctx.destination);
        activeSources.add(source);

        lastEndedPromise = new Promise<void>((resolve) => {
          source.onended = () => {
            activeSources.delete(source);
            try {
              source.disconnect();
            } catch {
              // Ignore disconnect errors
            }
            resolve();
          };
        });
        source.start(startAt);
        scheduleChunkCallback(i, chunks[i], Math.max(0, (startAt - ctx.currentTime) * 1000));
      } else {
        // Wait for any Web Audio buffered tail before falling back to HTMLAudioElement
        await lastEndedPromise;
        scheduledEnd = 0;
        options.onChunkStart?.(i, chunks[i]);
        await playBlob(currentItem.blob, signal, options.durationLimit?.(chunks[i]) ?? maxSpeechSeconds(chunks[i]));
      }
    }

    // Wait for the final scheduled Web Audio buffer to finish playing (abortable immediately)
    if (activeSources.size > 0) {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Stopped', 'AbortError'));
          return;
        }
        const onStop = () => reject(new DOMException('Stopped', 'AbortError'));
        signal.addEventListener('abort', onStop, { once: true });
        lastEndedPromise.then(() => {
          signal.removeEventListener('abort', onStop);
          resolve();
        });
      });
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    stopAllSources();
  }
}

export function localVoiceBackendGroup(voiceId: string): string {
  const v = voiceId.trim().toLowerCase();
  if (
    v.startsWith('qwen17b:') ||
    v.startsWith('cosy3:') ||
    v.startsWith('fish:') ||
    v.startsWith('clone:') ||
    v.startsWith('f5:')
  ) {
    return 'gpu-torch';
  }
  if (v === 'melo_zh') return 'cpu-melo';
  if (v === 'openjtalk') return 'cpu-jtalk';
  return 'kokoro';
}

/**
 * Fast-start streaming playback for Qwen3-TTS-Flash-Realtime:
 * Streams chunk 0 as live 24kHz Int16LE PCM (~380ms TTFA!) while synthesizing chunks 1..N
 * concurrently in parallel and stitching them gaplessly on the same Web Audio timeline.
 */
async function speakQwenRealtimeHybrid(
  chunks: SpeechLine[],
  prefs: ClassroomVoicePrefs,
  modelId: string,
  signal: AbortSignal,
  callbacks?: SpeakCallbacks,
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx || chunks.length === 0) return false;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const state = useSettingsStore.getState();
  const providerConfig = state.ttsProvidersConfig['qwen-tts'];
  const providerDefault = DEFAULT_TTS_VOICES['qwen-tts'] || 'Cherry';
  const rawDefaultVoice = state.ttsVoice || providerDefault;
  const defaultVoice = isLocalOnlyVoiceId(rawDefaultVoice) ? providerDefault : rawDefaultVoice;
  const firstChunk = chunks[0];
  const customExt = firstChunk.lang === 'zh' ? prefs.externalZhVoice.trim() : prefs.externalJaVoice.trim();
  const safeExt = customExt && !isLocalOnlyVoiceId(customExt) ? customExt : '';
  const firstVoice = prefs.sharedExternalVoice ? defaultVoice : safeExt || defaultVoice;
  const firstText =
    firstChunk.lang === 'ja' && prefs.jaKanjiToKana !== false
      ? await convertJaKanjiToKana(firstChunk.text, signal)
      : firstChunk.text;

  // Kick off chunks 1..4 in parallel IMMEDIATELY at t=0 while chunk 0 streams live!
  const parallelOn = prefs.parallelSynthesis !== false;
  const maxAhead = parallelOn ? 4 : 1;
  type DecodedItem = { blob: Blob; buffer: AudioBuffer | null };
  const inflight = new Map<number, Promise<DecodedItem>>();
  const ensureQueued = (index: number) => {
    if (index < 1 || index >= chunks.length || inflight.has(index) || signal.aborted) return;
    const p = synthesizeOpenMAICChunk(chunks[index].text, chunks[index].lang, prefs, signal).then(
      async (blob): Promise<DecodedItem> => {
        if (signal.aborted) return { blob, buffer: null };
        try {
          return { blob, buffer: await decodeBlobBuffer(ctx, blob) };
        } catch {
          return { blob, buffer: null };
        }
      },
    );
    p.catch(() => {});
    inflight.set(index, p);
  };
  if (parallelOn) {
    for (let k = 1; k < Math.min(chunks.length, 1 + maxAhead); k++) ensureQueued(k);
  }

  const res = await fetch(classroomPath('/api/japanese-classroom/qwen-realtime-tts'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: firstText,
      voice: firstVoice,
      modelId,
      speed: speedForLang(prefs, firstChunk.lang) || state.ttsSpeed || 1.0,
      languageType: firstChunk.lang === 'ja' ? 'Japanese' : 'Chinese',
      ...(providerConfig?.apiKey && !providerConfig?.isServerConfigured
        ? { apiKey: providerConfig.apiKey }
        : {}),
      ...(providerConfig?.baseUrl && !providerConfig?.isServerConfigured
        ? { baseUrl: providerConfig.baseUrl }
        : {}),
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    return false;
  }

  const sampleRate = Number(res.headers.get('X-Sample-Rate'));
  if (res.headers.get('X-Audio-Format') !== 'pcm_s16le' || sampleRate !== 24000) {
    await res.body.cancel();
    return false;
  }
  const firstLimit = maxSpeechSeconds(firstChunk, speedForLang(prefs, firstChunk.lang));
  const activeSources = new Set<AudioBufferSourceNode>();
  const syncTimers: ReturnType<typeof setTimeout>[] = [];
  const scheduleChunkCallback = (idx: number, chunk: SpeechLine, delayMs: number) => {
    if (!callbacks?.onChunkStart) return;
    if (delayMs <= 12) {
      if (!signal.aborted) callbacks.onChunkStart(idx, chunk);
      return;
    }
    const timer = setTimeout(() => {
      if (!signal.aborted) callbacks.onChunkStart?.(idx, chunk);
    }, delayMs);
    syncTimers.push(timer);
  };
  const stopAll = () => {
    for (const t of syncTimers) clearTimeout(t);
    syncTimers.length = 0;
    for (const s of activeSources) {
      try {
        s.stop();
      } catch {
        // Ignore
      }
      try {
        s.disconnect();
      } catch {
        // Ignore
      }
    }
    activeSources.clear();
  };
  signal.addEventListener('abort', stopAll, { once: true });

  let scheduledEnd = 0;
  let lastEndedPromise: Promise<void> = Promise.resolve();
  let playedAnyPcm = false;

  const scheduleBuffer = (buffer: AudioBuffer, gapSec: number): number => {
    const startAt = Math.max(ctx.currentTime + 0.008, scheduledEnd + gapSec);
    scheduledEnd = startAt + buffer.duration;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    activeSources.add(src);
    lastEndedPromise = new Promise<void>((resolve) => {
      src.onended = () => {
        activeSources.delete(src);
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
        resolve();
      };
    });
    src.start(startAt);
    return startAt;
  };

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const reader = res.body.getReader();
    let carryByte: number | null = null;
    // Buffer ~120ms of PCM (5760 bytes @ 24kHz s16le) per Web Audio node for clean gapless slices
    const MIN_SLICE_BYTES = Math.floor(sampleRate * 0.12) * 2;
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    let received = 0;

    const flushPending = () => {
      if (pendingBytes < 2) return;
      const merged = new Uint8Array(pendingBytes);
      let off = 0;
      for (const b of pending) {
        merged.set(b, off);
        off += b.byteLength;
      }
      pending = [];
      pendingBytes = 0;

      const sampleCount = Math.floor(merged.byteLength / 2);
      if (sampleCount <= 0) return;
      const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
      const ch = audioBuf.getChannelData(0);
      const dv = new DataView(merged.buffer, merged.byteOffset, sampleCount * 2);
      for (let i = 0; i < sampleCount; i++) {
        ch[i] = dv.getInt16(i * 2, true) / 32768;
      }
      const startAt = scheduleBuffer(audioBuf, playedAnyPcm ? 0 : 0.01);
      if (!playedAnyPcm) {
        scheduleChunkCallback(0, chunks[0], Math.max(0, (startAt - ctx.currentTime) * 1000));
      }
      playedAnyPcm = true;
    };

    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      received += value.byteLength;
      if (received > firstLimit * sampleRate * 2) {
        void reader.cancel().catch(() => {});
        throw new AbnormalSpeech();
      }

      let piece = value;
      if (carryByte !== null) {
        const joined = new Uint8Array(1 + piece.byteLength);
        joined[0] = carryByte;
        joined.set(piece, 1);
        piece = joined;
        carryByte = null;
      }
      if (piece.byteLength % 2 === 1) {
        carryByte = piece[piece.byteLength - 1];
        piece = piece.subarray(0, piece.byteLength - 1);
      }
      if (piece.byteLength > 0) {
        pending.push(piece);
        pendingBytes += piece.byteLength;
        if (pendingBytes >= MIN_SLICE_BYTES) {
          flushPending();
        }
      }
    }
    flushPending();

    if (!playedAnyPcm) {
      return false;
    }

    // Stitch remaining parallel-synthesized chunks seamlessly onto the same timeline!
    for (let i = 1; i < chunks.length; i++) {
      signal.throwIfAborted();
      ensureQueued(i);
      const item = await inflight.get(i)!;
      inflight.delete(i);
      signal.throwIfAborted();
      for (let offset = 1; offset <= maxAhead; offset++) ensureQueued(i + offset);

      const limit = maxSpeechSeconds(chunks[i],speedForLang(prefs,chunks[i].lang));
      if (item.buffer) {
        if (item.buffer.duration > limit) throw new AbnormalSpeech();
        const gap = chunks[i].lang !== chunks[i - 1].lang ? 0.045 : 0.025;
        const startAt = scheduleBuffer(item.buffer, gap);
        scheduleChunkCallback(i, chunks[i], Math.max(0, (startAt - ctx.currentTime) * 1000));
      } else {
        await lastEndedPromise;
        scheduledEnd = 0;
        callbacks?.onChunkStart?.(i, chunks[i]);
        await playBlob(item.blob, signal, limit);
      }
    }

    if (activeSources.size > 0) {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Stopped', 'AbortError'));
          return;
        }
        const onStop = () => reject(new DOMException('Stopped', 'AbortError'));
        signal.addEventListener('abort', onStop, { once: true });
        lastEndedPromise.then(() => {
          signal.removeEventListener('abort', onStop);
          resolve();
        });
      });
    }
    return true;
  } finally {
    signal.removeEventListener('abort', stopAll);
    stopAll();
  }
}

/**
 * Speak bilingual lines with low-TTFA sentence/clause chunking, parallel TTS generation,
 * silence trimming, and sample-accurate gapless Web Audio playback.
 * Supports both:
 *  - Mode 1 ('local'): offline Kokoro-82M (RTX CUDA FP16 / CPU) / MeloTTS / Qwen3-1.7B / CosyVoice3 / Fish S1-mini / F5-TTS
 *  - Mode 2 ('openmaic-tts'): OpenMAIC TTS Settings (MiniMax / ElevenLabs / Azure / VoxCPM2 / Qwen Clone / OpenAI / Custom)
 */
export async function speak(
  lines: SpeechLine[],
  local: boolean,
  signal: AbortSignal,
  prefsInput?: ClassroomVoicePrefs,
  callbacks?: SpeakCallbacks,
) {
  const prefs = prefsInput || loadVoicePrefs();
  const useExternal = prefs.engine === 'openmaic-tts';
  const parallelOn = prefs.parallelSynthesis !== false;
  const { services, personal } = useTeacherDefaults.getState();
  const offline = ({ text, lang }: SpeechLine) =>
    synthesizeLocalChunk(
      text, lang, { ...prefs, jaVoice: 'jf_alpha', zhVoice: 'zf_xiaoxiao', crossBlend: 0 }, signal,
    );
  const guard = {
    durationLimit: (chunk: SpeechLine) => maxSpeechSeconds(chunk, speedForLang(prefs, chunk.lang)),
    recover: local ? offline : undefined,
  };
  const externalOptions = {
    ...guard,
    initialParallel: parallelOn ? 4 : 1,
    maxInflight: parallelOn ? 4 : 1,
    onChunkStart: callbacks?.onChunkStart,
  };
  if (services.tts && !personal.tts) {
    const chunks = speechChunks(lines, {
      firstChunkMax: 30, maxChunk: 58, minMerge: 10,
      preserveMixedLang: false, calmTone: prefs.calmTone !== false,
    });
    if (!chunks.length) return;
    await runParallelSpeechQueue(
      chunks,
      async ({ text, lang }) => {
        if (local && services.tts?.provider === 'qwen-tts' && isolatedSound({ text, lang }))
          return offline({ text, lang });
        const spoken = lang === 'ja' && prefs.jaKanjiToKana !== false
          ? await convertJaKanjiToKana(text, signal) : text;
        return fetchTTSRecording(
          { text: spoken, teacherVoice: lang, speed: speedForLang(prefs, lang) },
          'jp-' + lang, signal,
        );
      },
      externalOptions,
      signal,
    );
    return;
  }

  if (useExternal) {
    const providerId = useSettingsStore.getState().ttsProviderId;
    const splitDiffSpeed = Math.abs(speedForLang(prefs, 'zh') - speedForLang(prefs, 'ja')) > 0.01;
    const needsLangSplit = providerId === 'qwen-tts' || providerId === 'browser-native-tts' ||
      !prefs.sharedExternalVoice || splitDiffSpeed || prefs.jaKanjiToKana !== false;
    const externalChunks = speechChunks(lines, {
      firstChunkMax: 30,
      maxChunk: 58,
      minMerge: 10,
      preserveMixedLang: !needsLangSplit,
      calmTone: prefs.calmTone !== false,
    });
    if (externalChunks.length === 0) return;
    if (providerId === 'browser-native-tts') {
      await playBrowserChunks(externalChunks, prefs, signal, callbacks);
      return;
    }
    // Fast-start live PCM streaming for Qwen3-TTS-Flash-Realtime (~380ms first audio!)
    const activeQwenModel = useSettingsStore.getState().ttsProvidersConfig['qwen-tts']?.modelId || '';
    if (providerId === 'qwen-tts' && /realtime/i.test(activeQwenModel) &&
        !externalChunks.some(isolatedSound)) {
      try {
        const streamed = await speakQwenRealtimeHybrid(
          externalChunks,
          prefs,
          activeQwenModel,
          signal,
          callbacks,
        );
        if (streamed) return;
      } catch (err) {
        if (signal.aborted || err instanceof AbnormalSpeech) throw err;
        // Fall through cleanly to standard parallel queue on transient stream error
      }
    }
    await runParallelSpeechQueue(
      externalChunks,
      (chunk) => local && providerId === 'qwen-tts' && isolatedSound(chunk)
        ? offline(chunk)
        : synthesizeOpenMAICChunk(chunk.text, chunk.lang, prefs, signal),
      externalOptions,
      signal,
    );
    return;
  }

  const hasZhLine = lines.some((l) => l.lang === 'zh');
  const hasJaLine = lines.some((l) => l.lang === 'ja');
  const usesLocalGpuHeavy =
    (hasZhLine && isHeavyLocalGpuVoice(prefs.zhVoice)) ||
    (hasJaLine && isHeavyLocalGpuVoice(prefs.jaVoice));
  const dualIndependentLocal =
    hasZhLine &&
    hasJaLine &&
    localVoiceBackendGroup(prefs.zhVoice) !== localVoiceBackendGroup(prefs.jaVoice);

  const chunks = speechChunks(
    lines,
    usesLocalGpuHeavy
      ? { firstChunkMax: 24, maxChunk: 48, minMerge: 8, calmTone: prefs.calmTone !== false }
      : { firstChunkMax: 28, maxChunk: 52, minMerge: 10, calmTone: prefs.calmTone !== false },
  );
  if (chunks.length === 0) return;

  if (!local) {
    await playBrowserChunks(chunks, prefs, signal, callbacks);
    return;
  }

  const queueOpts: ParallelQueueOptions = !parallelOn
    ? { initialParallel: 1, maxInflight: 1, onChunkStart: callbacks?.onChunkStart }
    : dualIndependentLocal
      ? { initialParallel: 3, maxInflight: 3, onChunkStart: callbacks?.onChunkStart }
      : usesLocalGpuHeavy
        ? { initialParallel: 1, maxInflight: 3, staggerMs: 60, onChunkStart: callbacks?.onChunkStart }
        : { initialParallel: 3, maxInflight: 3, onChunkStart: callbacks?.onChunkStart };

  await runParallelSpeechQueue(
    chunks,
    (chunk) => synthesizeLocalChunk(chunk.text, chunk.lang, prefs, signal),
    { ...queueOpts, ...guard },
    signal,
  );
}
