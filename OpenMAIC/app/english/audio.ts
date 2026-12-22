import { ensureVoicesLoaded, playBrowserTTSPreview } from '@/lib/audio/browser-tts-preview';
import { getTTSProvider, resolveTTSModelForVoice } from '@/lib/audio/constants';
import { isTTSProviderConfigured } from '@/lib/audio/provider-enablement';
import { fetchTTSRecording } from '@/lib/audio/tts-recording';
import { audioBufferToMonoWav } from '@/lib/audio/wav-utils';
import { classroomPath } from '@/lib/classroom-path';
import type { SettingsState } from '@/lib/store/settings';
import { decodeMono, joinMono } from './track';
import { decodeRecordingParts, passageParts, recordingParts } from './recording-parts';

export type EnglishVoice = {
  providerId: SettingsState['ttsProviderId'];
  voice: string;
  speed: number;
  shared?: boolean;
  /** When present, synthesize recordings locally, including WAVs for browser speech. */
  offlineVoice?: string;
  config: SettingsState['ttsProvidersConfig'][SettingsState['ttsProviderId']];
};

let active: AbortController | undefined;

export function stopReading() {
  active?.abort();
}

function readingRate(slow: boolean, speed = 0.96) {
  return Number((speed * (slow ? 0.875 : 1)).toFixed(3));
}

async function providerRecording(
  text: string,
  slow: boolean,
  signal: AbortSignal,
  settings: EnglishVoice,
) {
  const { providerId, config, voice, speed } = settings;
  if (config?.serverDisabled || !isTTSProviderConfigured(providerId, config))
    throw new Error('请在 TTS 设置中配置当前服务商。');
  const provider = getTTSProvider(providerId);
  const model = config.modelId || provider?.defaultModelId;
  const modelId = resolveTTSModelForVoice(providerId, voice, model);
  const candidates = (provider?.voices ?? []).filter(
    (v) =>
      v.id !== voice &&
      (!v.compatibleModels || !modelId || v.compatibleModels.includes(modelId)) &&
      resolveTTSModelForVoice(providerId, v.id, model) === modelId,
  );
  const main = provider?.voices.find((v) => v.id === voice);
  const partner =
    candidates.find((v) => v.language === main?.language && v.gender !== main.gender)?.id ??
    candidates.find((v) => v.language.startsWith('en'))?.id ??
    candidates[0]?.id ??
    config.customVoices?.find((v) => v.id !== voice)?.id ??
    voice;
  const turns = text
    .trim()
    .split(/(?=^[AB]:[ \t]*)/m)
    .map((row) => ({
      text: row.replace(/^[AB]:\s*/, '').trim(),
      voice: row.startsWith('B:') ? partner : voice,
      second: row.startsWith('B:'),
    }))
    .filter((row) => row.text);
  if (!turns.length || turns.length > 40) throw new Error('Invalid English dialogue');
  const rate = readingRate(slow, speed);
  const providerOptions = { ...config.providerOptions };
  if (providerId === 'qwen-tts') providerOptions.languageType = 'English';
  if (providerId === 'voxcpm-tts') {
    const { getVoxCPMProviderOptions } = await import('@/lib/audio/voxcpm-voices');
    Object.assign(
      providerOptions,
      await getVoxCPMProviderOptions(voice, { role: 'teacher', locale: 'en-US' }),
    );
  }
  const synthesize = (turn: (typeof turns)[number]) => {
    signal.throwIfAborted();
    if (settings.shared)
      return fetchTTSRecording(
        {
          text: turn.text,
          teacherVoice: turn.second ? 'partner' : 'en',
          speed: rate,
        },
        'english',
        signal,
      );
    return fetchTTSRecording(
      {
        ...turn,
        providerId,
        modelId,
        speed: Math.max(
          provider?.speedRange?.min ?? 0.5,
          Math.min(provider?.speedRange?.max ?? 2, rate),
        ),
        apiKey: config.apiKey,
        baseUrl: config.baseUrl || config.customDefaultBaseUrl,
        providerOptions,
      },
      'english',
      signal,
    );
  };
  if (turns.length === 1) return synthesize(turns[0]);
  const recordings: AudioBuffer[] = [];
  const context = new OfflineAudioContext(1, 1, 24000);
  for (const turn of turns) {
    recordings.push(await decodeMono(context, await synthesize(turn), signal));
  }
  // Match the pause between Kokoro speakers. Playback starts after the entire dialogue.
  return new Blob([audioBufferToMonoWav(joinMono(context, recordings, 0.35))], {
    type: 'audio/wav',
  });
}

export async function getRecording(
  text: string,
  slow: boolean,
  signal: AbortSignal,
  settings?: EnglishVoice,
) {
  signal.throwIfAborted();
  const parts = passageParts(text, settings);
  const synthesize = (part: string) => getRecordingPart(part, slow, signal, settings);
  if (parts.length === 1) return synthesize(parts[0].text);
  const context = new OfflineAudioContext(1, 1, 24000);
  const track = await decodeRecordingParts(context, parts, [], synthesize, signal);
  return new Blob([audioBufferToMonoWav(track)], { type: 'audio/wav' });
}

/** Synthesize one normalized part from recordingParts, without cleaning it again. */
export async function getRecordingPart(
  text: string,
  slow: boolean,
  signal: AbortSignal,
  settings?: EnglishVoice,
) {
  signal.throwIfAborted();
  // Browser speech is live-only. Printable tests and downloads need actual recordings.
  if (!/[a-z0-9]/i.test(text.replace(/^[AB]:/gm, ''))) throw new Error('没有可朗读的英文。');
  if (settings && !settings.offlineVoice && settings.providerId !== 'browser-native-tts')
    return providerRecording(text, slow, signal, settings);
  const body = new FormData();
  body.set('language', 'en');
  body.set('referenceText', text);
  if (settings?.offlineVoice) body.set('voice', settings.offlineVoice);
  body.set('speed', String(readingRate(slow, settings?.offlineVoice ? settings.speed : undefined)));
  const response = await fetch(classroomPath('/api/pronunciation/local/reference'), {
    method: 'POST',
    body,
    signal,
  });
  if (response.status === 504) throw new DOMException('语音合成超时。', 'TimeoutError');
  if (!response.ok) throw new Error('English synthesis unavailable');
  return response.blob();
}

async function playRecording(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const player = new Audio(url);
  try {
    await new Promise<void>((resolve, reject) => {
      player.onended = () => resolve();
      player.onerror = () => reject(new Error('Audio failed'));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      void player.play().catch(reject);
    });
  } finally {
    player.pause();
    player.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function browserReading(
  text: string,
  slow: boolean,
  signal: AbortSignal,
  settings?: EnglishVoice,
) {
  const voices = (await ensureVoicesLoaded()).filter((v) => v.lang.toLowerCase().startsWith('en'));
  if (!voices.length) throw new Error('No browser voice');
  const main =
    voices.find((v) => v.voiceURI === settings?.voice || v.name === settings?.voice) ?? voices[0];
  const partner = voices.find((v) => v !== main) ?? main;
  for (const { text: row } of recordingParts(text, 'sentence')) {
    const voice = /^B:/.test(row) ? partner : main;
    signal.throwIfAborted();
    const audio = playBrowserTTSPreview({
      text: row.replace(/^[AB]:\s*/, ''),
      language: voice.lang,
      voice: voice.voiceURI || voice.name,
      voices,
      rate: readingRate(slow, settings?.speed),
    });
    signal.addEventListener('abort', audio.cancel, { once: true });
    try {
      await audio.promise;
    } finally {
      signal.removeEventListener('abort', audio.cancel);
    }
  }
}

export async function withPlayback(
  signal: AbortSignal,
  play: (combined: AbortSignal) => Promise<void>,
) {
  stopReading();
  const controller = new AbortController();
  active = controller;
  const combined = AbortSignal.any([signal, controller.signal]);
  try {
    await play(combined);
  } catch (error) {
    if (!combined.aborted) throw error;
  } finally {
    if (active === controller) active = undefined;
  }
}

export function readEnglish(
  text: string,
  slow: boolean,
  recording: (signal: AbortSignal) => Promise<Blob>,
  signal: AbortSignal,
  settings?: EnglishVoice,
) {
  return withPlayback(signal, async (combined) => {
    if (settings?.providerId === 'browser-native-tts')
      return browserReading(text, slow, combined, settings);
    try {
      await playRecording(await recording(combined), combined);
    } catch (error) {
      if (settings && !settings.offlineVoice) throw error;
      if (!combined.aborted) await browserReading(text, slow, combined);
    }
  });
}
