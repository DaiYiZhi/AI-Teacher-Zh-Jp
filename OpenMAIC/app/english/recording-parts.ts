import { englishSpeech } from '@/lib/audio/classroom-speech';
import { TTS_MAX_TEXT_LENGTH } from '@/lib/audio/tts-utils';
import type { EnglishVoice } from './audio';
import { decodeMono, joinMono } from './track';

// Multi-sentence packing target used only when a passage exceeds the provider limit.
const paragraphTarget = 1024;
type Part = { text: string; pauseBefore: number };
export type PartProgress = { done: number; total: number };

/** Submit each listening passage intact whenever the selected endpoint permits it. */
export function passageParts(raw: string, voice?: EnglishVoice): Part[] {
  const text = englishSpeech(raw);
  const local = !voice || !!voice.offlineVoice || voice.providerId === 'browser-native-tts';
  const limit = local
    ? 9000
    : (TTS_MAX_TEXT_LENGTH[voice.providerId] ??
      (voice.providerId === 'lemonade-tts' && !voice.shared && voice.config?.isServerConfigured
        ? 9000
        : 4000));
  // The built-in reference endpoint handles A/B labels itself. Other providers
  // need separate speakers, so keep their turns independently retryable.
  if (text.length <= limit && (local || !/\n[AB]:/m.test(text))) {
    return [{ text, pauseBefore: 0 }];
  }
  return recordingParts(raw, 'paragraph', limit);
}

// Intl.Segmenter also reports line wraps, titles and initials as boundaries.
// Prefer keeping two sentences together over splitting a name or abbreviation.
function endsSentence(text: string) {
  const end = text.trimEnd().replace(/["'”’)\]]+$/u, '');
  return (
    /[.!?。！？]$/u.test(end) &&
    !/\b(?:Mr|Mrs|Ms|Dr|Prof|Rev|Sr|Jr|St|Mt|Gen|Capt|No|Fig|vs|etc|Inc|Ltd|[a-z])\.$/i.test(end)
  );
}

function paragraphs(turn: string) {
  const result: string[] = [];
  for (const line of turn.split(/\n+/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const previous = result.at(-1);
    if (previous && !endsSentence(previous)) result[result.length - 1] += ' ' + trimmed;
    else result.push(trimmed);
  }
  return result;
}

function* wholeSentences(paragraph: string) {
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  let pending = '';
  for (const { segment } of sentences.segment(paragraph)) {
    pending += segment;
    if (endsSentence(pending)) {
      yield pending.trim();
      pending = '';
    }
  }
  if (pending.trim()) yield pending.trim();
}

export function recordingParts(
  raw: string,
  mode: 'paragraph' | 'sentence' = 'paragraph',
  target = paragraphTarget,
): Part[] {
  const text = englishSpeech(raw);
  const parts: Part[] = [];
  for (const turn of text.split(/(?=^[AB]:)/m)) {
    // Repeat the label on every continuation so both local and shared voice
    // selection keep the same speaker. The synthesizer removes the label.
    const label = turn.match(/^[AB]:[ \t]*/)?.[0] ?? '';
    for (const paragraph of paragraphs(turn.slice(label.length))) {
      let pauseBefore = parts.length ? 0.35 : 0;
      if (mode === 'paragraph' && label.length + paragraph.length <= target) {
        parts.push({ text: label + paragraph, pauseBefore });
        continue;
      }
      let current = '';
      for (const sentence of wholeSentences(paragraph)) {
        const next = current ? current + ' ' + sentence : label + sentence;
        if (current && (mode === 'sentence' || next.length > target)) {
          parts.push({ text: current, pauseBefore });
          pauseBefore = 0.12;
          current = label + sentence;
        } else {
          current = next;
        }
      }
      if (current) parts.push({ text: current, pauseBefore });
    }
  }
  if (!parts.length) throw new Error('没有可朗读的英文。');
  return parts;
}

export async function decodeRecordingParts(
  context: BaseAudioContext,
  parts: Part[],
  decoded: AudioBuffer[],
  synthesize: (text: string) => Promise<Blob>,
  signal: AbortSignal,
  progress?: (value: PartProgress) => void,
) {
  // Serialize requests so they don't queue behind each other on the local
  // speech engine. Only fully decoded audio survives cancellation or retry.
  for (let i = decoded.length; i < parts.length; i++) {
    signal.throwIfAborted();
    if (parts.length > 1) progress?.({ done: i, total: parts.length });
    const blob = await synthesize(parts[i].text);
    const buffer = await decodeMono(context, blob, signal);
    signal.throwIfAborted();
    decoded.push(buffer);
  }
  return joinMono(context, decoded, (i) => parts[i].pauseBefore);
}
