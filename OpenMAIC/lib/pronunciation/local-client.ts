'use client';

import { audioBlobToWav } from '@/lib/audio/wav-utils';
import type { PronunciationAssessmentResult } from './types';

async function post(action: string, data: FormData, signal: AbortSignal) {
  const res = await fetch(`/api/pronunciation/local/${action}`, {
    method: 'POST',
    body: data,
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `Speech service: HTTP ${res.status}`);
  }
  return res;
}

export async function referenceAudio(
  referenceText: string,
  signal: AbortSignal,
  language: 'ja' | 'zh' = 'ja',
) {
  const form = new FormData();
  form.set('referenceText', referenceText);
  form.set('language', language);
  return (await post('reference', form, signal)).blob();
}

export async function recordWav(
  signal: AbortSignal,
  onRecording: (stop: (() => void) | null) => void,
): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortRecording: (() => void) | undefined;
  let recorded: Blob;
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorded = await new Promise<Blob>((resolve, reject) => {
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      abortRecording = () => {
        stop();
        reject(new DOMException('Canceled', 'AbortError'));
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => reject(new Error('Microphone recording failed'));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
      recorder.start();
      signal.addEventListener('abort', abortRecording, { once: true });
      timer = setTimeout(stop, 20_000);
      onRecording(stop);
    });
  } finally {
    if (abortRecording) signal.removeEventListener('abort', abortRecording);
    clearTimeout(timer);
    stream.getTracks().forEach((track) => track.stop());
    onRecording(null);
  }
  signal.throwIfAborted();
  return audioBlobToWav(recorded);
}

export async function assessLocally(
  referenceText: string,
  signal: AbortSignal,
  onRecording: (stop: (() => void) | null) => void,
): Promise<PronunciationAssessmentResult> {
  const wav = await recordWav(signal, onRecording);
  const form = new FormData();
  form.set('referenceText', referenceText);
  form.set('audio', wav, 'reading.wav');
  const result = await (await post('assess', form, signal)).json();
  if (!result.phoneComparison || !Number.isFinite(result.scores?.pronScore)) {
    throw new Error('Invalid local pronunciation result');
  }
  return result;
}
