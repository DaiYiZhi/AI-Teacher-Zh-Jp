import { shallow } from 'zustand/shallow';
import { getRecordingPart, type EnglishVoice } from './audio';
import { joinMono } from './track';
import { decodeRecordingParts, passageParts, type PartProgress } from './recording-parts';

export type Clip = { text: string; slow: boolean; questions: string };
export type ListeningCache = {
  decoded: AudioBuffer[];
  partial?: AudioBuffer[];
  track?: AudioBuffer;
  voice?: EnglishVoice;
};
export const pauseSeconds = 2;

// A settings refresh may replace the config object while a long passage is
// loading. Shared voices must still invalidate when the teacher changes them.
export function sameListeningVoice(a?: EnglishVoice, b?: EnglishVoice) {
  if (a === b) return true;
  if (!a || !b || a.shared || b.shared) return false;
  const { config: left, ...first } = a;
  const { config: right, ...second } = b;
  return (
    shallow(first, second) &&
    shallow(
      { ...left, serverDisabled: !!left?.serverDisabled },
      { ...right, serverDisabled: !!right?.serverDisabled },
    )
  );
}

// Decode before starting the audio clock. A retry can reuse whole, verified clips.
export async function prepareListening(
  context: BaseAudioContext,
  clips: Clip[],
  cache: ListeningCache,
  signal: AbortSignal,
  progress: (count: number, part?: PartProgress) => void,
  voice?: EnglishVoice,
) {
  signal.throwIfAborted();
  if (!sameListeningVoice(cache.voice, voice)) {
    cache.voice = voice;
    cache.decoded = [];
    cache.partial = undefined;
    cache.track = undefined;
  }
  if (cache.track) return cache.track;
  progress(cache.decoded.length);
  for (const clip of clips.slice(cache.decoded.length)) {
    const buffer = await decodeRecordingParts(
      context,
      passageParts(clip.text, voice),
      (cache.partial ??= []),
      (text) => getRecordingPart(text, clip.slow, signal, voice, 'listening'),
      signal,
      (part) => progress(cache.decoded.length, part),
    );
    signal.throwIfAborted();
    cache.partial = undefined;
    cache.decoded.push(buffer);
    progress(cache.decoded.length);
  }
  cache.track = joinMono(context, cache.decoded, pauseSeconds);
  cache.decoded = [];
  return cache.track;
}

// A single source plays the whole test. No timers, network or synthesis between sections.
export function playListening(context: AudioContext, track: AudioBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  const source = context.createBufferSource();
  source.buffer = track;
  source.connect(context.destination);
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      source.stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    source.onended = () => {
      signal.removeEventListener('abort', stop);
      source.disconnect();
      resolve();
    };
    source.start();
  });
}
