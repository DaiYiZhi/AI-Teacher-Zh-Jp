import { getRecording, type EnglishVoice } from './audio';
import { decodeMono, joinMono } from './track';

export type Clip = { text: string; slow: boolean; questions: string };
export type ListeningCache = { decoded: AudioBuffer[]; track?: AudioBuffer; voice?: EnglishVoice };
export const pauseSeconds = 2;

// Decode before starting the audio clock. A retry can reuse whole, verified clips.
export async function prepareListening(
  context: BaseAudioContext,
  clips: Clip[],
  cache: ListeningCache,
  signal: AbortSignal,
  progress: (count: number) => void,
  voice?: EnglishVoice,
) {
  signal.throwIfAborted();
  if (cache.voice !== voice) {
    cache.voice = voice;
    cache.decoded = [];
    cache.track = undefined;
  }
  if (cache.track) return cache.track;
  progress(cache.decoded.length);
  for (const clip of clips.slice(cache.decoded.length)) {
    const wav = await getRecording(clip.text, clip.slow, signal, voice);
    const buffer = await decodeMono(context, wav, signal);
    signal.throwIfAborted();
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
