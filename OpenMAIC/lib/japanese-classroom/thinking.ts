import { findModelById } from '@/lib/ai/model-aliases';
import { classroomKey } from '@/lib/classroom-path';
import { getCatalogThinkingCapability } from '@/lib/ai/model-metadata';
import {
  normalizeThinkingConfig,
  supportsConfigurableThinking,
} from '@/lib/ai/thinking-config';
import { useSettingsStore } from '@/lib/store/settings';
import type { ThinkingCapability, ThinkingConfig } from '@/lib/types/provider';

export type ClassroomThinkingPreset = 'off' | 'low' | 'medium' | 'high' | 'auto';

export const CLASSROOM_THINKING_STORAGE_KEY = 'jp-classroom-thinking-v1';

/**
 * Default to 'off' for 1-on-1 live voice tutoring so reasoning models
 * (Gemini 2.5/3, GPT-5, Claude 4, Qwen3, DeepSeek, GLM, Doubao, Kimi)
 * respond in ~1s instead of spending 8–20s on hidden chain-of-thought.
 */
export const DEFAULT_CLASSROOM_THINKING: ClassroomThinkingPreset = 'off';

export const CLASSROOM_THINKING_OPTIONS: {
  value: ClassroomThinkingPreset;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    value: 'off',
    label: '思考：关 (极速)',
    shortLabel: '思考关',
    description: '关闭或降到最低思考深度，实时口语响应最快',
  },
  {
    value: 'low',
    label: '思考：低',
    shortLabel: '思考低',
    description: '轻度推理，兼顾速度与语法纠错细致度',
  },
  {
    value: 'medium',
    label: '思考：中',
    shortLabel: '思考中',
    description: '中等推理深度，适合复杂语法拆解',
  },
  {
    value: 'high',
    label: '思考：高',
    shortLabel: '思考高',
    description: '深度思考，延迟最高',
  },
  {
    value: 'auto',
    label: '思考：模型默认',
    shortLabel: '模型默认',
    description: '不覆盖模型自带的默认思考策略',
  },
];

const VALID_PRESETS = new Set<ClassroomThinkingPreset>(['off', 'low', 'medium', 'high', 'auto']);

export function loadClassroomThinkingPreset(): ClassroomThinkingPreset {
  if (typeof window === 'undefined') return DEFAULT_CLASSROOM_THINKING;
  try {
    const raw = window.localStorage.getItem(classroomKey(CLASSROOM_THINKING_STORAGE_KEY));
    if (raw && VALID_PRESETS.has(raw as ClassroomThinkingPreset)) {
      return raw as ClassroomThinkingPreset;
    }
  } catch {
    /* ignore storage errors */
  }
  return DEFAULT_CLASSROOM_THINKING;
}

export function saveClassroomThinkingPreset(preset: ClassroomThinkingPreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(classroomKey(CLASSROOM_THINKING_STORAGE_KEY), preset);
  } catch {
    /* ignore storage errors */
  }
}

export function presetToRawThinkingConfig(
  preset: ClassroomThinkingPreset,
): ThinkingConfig | undefined {
  switch (preset) {
    case 'off':
      return {
        mode: 'disabled',
        enabled: false,
        effort: 'none',
        level: 'minimal',
        budgetTokens: 0,
      };
    case 'low':
      return {
        mode: 'enabled',
        enabled: true,
        effort: 'low',
        level: 'low',
        budgetTokens: 1024,
      };
    case 'medium':
      return {
        mode: 'enabled',
        enabled: true,
        effort: 'medium',
        level: 'medium',
        budgetTokens: 4096,
      };
    case 'high':
      return {
        mode: 'enabled',
        enabled: true,
        effort: 'high',
        level: 'high',
        budgetTokens: 12288,
      };
    case 'auto':
    default:
      return undefined;
  }
}

export function resolveThinkingConfigForPreset(
  preset: ClassroomThinkingPreset,
  providerId: string,
  modelId: string,
  modelCapability?: ThinkingCapability,
): ThinkingConfig | undefined {
  if (preset === 'auto') return undefined;
  const raw = presetToRawThinkingConfig(preset);
  if (!raw) return undefined;

  const capability = modelCapability ?? getCatalogThinkingCapability(providerId, modelId);
  if (supportsConfigurableThinking(capability)) {
    return normalizeThinkingConfig(capability, raw) ?? raw;
  }
  // For custom / unlisted providers & relays, pass the unified intent through
  // so providers.ts / llm.ts can translate it (with automatic fallback on 400).
  return raw;
}

export function getActiveClassroomThinkingConfig(
  presetOverride?: ClassroomThinkingPreset,
): ThinkingConfig | undefined {
  const preset = presetOverride ?? loadClassroomThinkingPreset();
  const { providerId, modelId, providersConfig, thinkingConfigs } = useSettingsStore.getState();
  if (preset === 'auto') {
    const providerCfg = providersConfig[providerId];
    const modelInfo = findModelById(providerId, providerCfg?.models, modelId);
    const capability =
      modelInfo?.capabilities?.thinking ?? getCatalogThinkingCapability(providerId, modelId);
    if (!supportsConfigurableThinking(capability)) return undefined;
    const key = `${providerId}:${modelId}`;
    return normalizeThinkingConfig(capability, thinkingConfigs[key]);
  }
  const providerCfg = providersConfig[providerId];
  const modelInfo = findModelById(providerId, providerCfg?.models, modelId);
  return resolveThinkingConfigForPreset(
    preset,
    providerId,
    modelId,
    modelInfo?.capabilities?.thinking,
  );
}
