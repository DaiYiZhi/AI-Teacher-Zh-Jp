import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecordingPart, type EnglishVoice } from '@/app/english/audio';
import { prepareListening, playListening, type ListeningCache } from '@/app/english/listening';
import { passageParts, recordingParts } from '@/app/english/recording-parts';

vi.mock('@/app/english/audio', () => ({ getRecordingPart: vi.fn() }));

const clips = [
  { text: 'A: Hello!', slow: true, questions: '1–2' },
  { text: 'The museum closes at six.', slow: false, questions: '3–4' },
];

function samples(values: number[]) {
  const data = new Float32Array(values);
  return {
    sampleRate: 4,
    length: data.length,
    numberOfChannels: 1,
    getChannelData: () => data,
    copyToChannel: (source: Float32Array, _channel: number, at: number) => data.set(source, at),
  } as unknown as AudioBuffer;
}

const decode = vi.fn(async (bytes: ArrayBuffer) => samples([...new Uint8Array(bytes)]));
const decoder = {
  sampleRate: 4,
  decodeAudioData: decode,
  createBuffer: (_channels: number, size: number) => samples(Array(size).fill(0)),
} as unknown as BaseAudioContext;
const recording = vi.mocked(getRecordingPart);
const limitedVoice: EnglishVoice = {
  providerId: 'glm-tts',
  voice: 'fixture',
  speed: 1,
  config: { enabled: true, apiKey: 'fixture', baseUrl: '' },
};

beforeEach(() => {
  recording.mockReset();
  decode.mockClear();
});

describe('English listening test', () => {
  it('submits every paragraph of one long local passage together, then reuses the recording', async () => {
    const text = Array(90)
      .fill('Please meet the guide at the north entrance of the museum.')
      .join('\n\n');
    const input = [{ ...clips[1], text }];
    const cache: ListeningCache = { decoded: [] };
    const signal = new AbortController().signal;
    recording.mockResolvedValue(new Blob([new Uint8Array([1])]));
    const track = await prepareListening(decoder, input, cache, signal, vi.fn());
    expect(await prepareListening(decoder, input, cache, signal, vi.fn())).toBe(track);
    expect(recording).toHaveBeenCalledOnce();
    expect(recording.mock.calls[0][0]).toBe(text);
    expect(passageParts('A: Hello.\nB: Welcome.')).toHaveLength(1);
    expect(passageParts('A: Hello.\nB: Welcome.', limitedVoice)).toHaveLength(2);
  });

  it('preserves natural paragraphs, but joins a line wrap inside a sentence', () => {
    const first = 'We will meet at the library. '.repeat(26).trim();
    const text = first + '\r\n\r\nThe next tour starts\nat 3 p.m. on Sunday.\nSee you there!';
    expect(recordingParts(text).map((part) => part.text)).toEqual([
      first,
      'The next tour starts at 3 p.m. on Sunday.',
      'See you there!',
    ]);
  });

  it('keeps titles, initials, abbreviations, prices and quotes inside sentences', () => {
    const text = 'Dr. A. Lin cited the U.S. Census. She said, “It costs $3.50.” Then she left.';
    expect(recordingParts(text, 'sentence').map((part) => part.text)).toEqual([
      'Dr. A. Lin cited the U.S. Census.',
      'She said, “It costs $3.50.”',
      'Then she left.',
    ]);
  });

  it('respects a provider limit at sentence boundaries and resumes after a timeout', async () => {
    const sentence = "The tickets cost $3.50 each, and we'll start the tour at ten.";
    const text = Array(52).fill(sentence).join(' ');
    const parts = passageParts(text, limitedVoice);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((p) => p.text).join(' ')).toBe(text);
    expect(parts.every((p) => p.text.length <= 1024 && p.text.endsWith('ten.'))).toBe(true);
    const cache: ListeningCache = { decoded: [] };
    const progress = vi.fn();
    const prepare = () =>
      prepareListening(
        decoder,
        [{ ...clips[1], text }],
        cache,
        new AbortController().signal,
        progress,
        limitedVoice,
      );
    const audio = new Blob([new Uint8Array([1])]);
    recording
      .mockResolvedValueOnce(audio)
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValue(audio);
    await expect(prepare()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(cache.track).toBeUndefined();
    expect(cache.partial).toHaveLength(1);
    expect(progress).toHaveBeenLastCalledWith(0, { done: 1, total: parts.length });
    const track = await prepare();
    expect(recording).toHaveBeenCalledTimes(parts.length + 1);
    expect(cache.partial).toBeUndefined();
    expect(await prepare()).toBe(track);
    expect(recording).toHaveBeenCalledTimes(parts.length + 1);
  });

  it('keeps even an oversized sentence whole and repeats the speaker across paragraphs', () => {
    const line = 'We are ready to visit ' + Array(200).fill('the museum').join(', ') + '.';
    const parts = recordingParts(`A: Hello.\n**B：** Yes. ${line} Thanks!\n\nSee you.\nA: Bye.`);
    expect(parts).toEqual([
      { text: 'A: Hello.', pauseBefore: 0 },
      { text: 'B: Yes.', pauseBefore: 0.35 },
      { text: 'B: ' + line, pauseBefore: 0.12 },
      { text: 'B: Thanks!', pauseBefore: 0.12 },
      { text: 'B: See you.', pauseBefore: 0.35 },
      { text: 'A: Bye.', pauseBefore: 0.35 },
    ]);
    const unbroken = 'a'.repeat(4100);
    expect(recordingParts(unbroken)).toEqual([{ text: unbroken, pauseBefore: 0 }]);
  });

  it('does not reuse partial recordings after a voice change', async () => {
    const text = 'This is a spoken announcement. '.repeat(38);
    const input = [{ ...clips[1], text }];
    const cache: ListeningCache = { decoded: [] };
    const { signal } = new AbortController();
    const audio = new Blob([new Uint8Array([1])]);
    recording
      .mockResolvedValueOnce(audio)
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValue(audio);
    await expect(
      prepareListening(decoder, input, cache, signal, vi.fn(), limitedVoice),
    ).rejects.toThrow('failed');
    await prepareListening(decoder, input, cache, signal, vi.fn(), {
      providerId: 'browser-native-tts',
      voice: 'another voice',
      speed: 1,
      config: { enabled: true, apiKey: '', baseUrl: '' },
    });
    expect(recording).toHaveBeenCalledTimes(3);
    expect(recording.mock.calls[2][0]).toBe(text.trim());
  });

  it('waits for the last clip, inserts fixed silence and uses one source for the entire test', async () => {
    const { resolve, promise } = Promise.withResolvers<Blob>();
    recording
      .mockResolvedValueOnce(new Blob([new Uint8Array([1, 2])]))
      .mockReturnValueOnce(promise);
    const start = vi.fn();
    const source = { start, connect: vi.fn(), disconnect: vi.fn(), onended: vi.fn() };
    const context = { createBufferSource: () => source } as unknown as AudioContext;
    const progress = vi.fn();
    const cache: ListeningCache = { decoded: [] };
    const { signal } = new AbortController();
    const run = prepareListening(decoder, clips, cache, signal, progress).then((track) =>
      playListening(context, track, signal),
    );
    await vi.waitFor(() => expect(recording).toHaveBeenCalledTimes(2));
    expect(start).not.toHaveBeenCalled();
    expect(cache.track).toBeUndefined();
    resolve(new Blob([new Uint8Array([3, 4])]));
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(progress.mock.calls.flat()).toEqual([0, 1, 2]);
    expect(Array.from(cache.track!.getChannelData(0))).toEqual([
      1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 3, 4,
    ]);
    source.onended();
    await run;
    expect(await prepareListening(decoder, clips, cache, signal, progress)).toBe(cache.track);
    expect(recording).toHaveBeenCalledTimes(2);
  });
  it('never produces partial playback after a decode failure and only retries the missing clip', async () => {
    recording.mockResolvedValue(new Blob([new Uint8Array([1])]));
    decode.mockResolvedValueOnce(samples([1])).mockRejectedValueOnce(new Error('bad audio'));
    const { signal } = new AbortController();
    const cache: ListeningCache = { decoded: [] };
    const prepare = () => prepareListening(decoder, clips, cache, signal, vi.fn());
    await expect(prepare()).rejects.toThrow('bad audio');
    expect(cache.track).toBeUndefined();
    expect(cache.decoded).toHaveLength(1);
    await prepare();
    expect(recording.mock.calls.map(([text]) => text)).toEqual([
      clips[0].text,
      clips[1].text,
      clips[1].text,
    ]);
  });
  it('mixes stereo to mono and invalidates a finished track on voice changes', async () => {
    recording.mockResolvedValue(new Blob([new Uint8Array([1])]));
    const stereo = {
      ...samples([1, 1]),
      numberOfChannels: 2,
      getChannelData: (i: number) => new Float32Array(i ? [0, 1] : [1, -1]),
    };
    decode.mockResolvedValueOnce(stereo);
    const cache: ListeningCache = { decoded: [] };
    const { signal } = new AbortController();
    const input = clips.slice(0, 1);
    const first = await prepareListening(decoder, input, cache, signal, vi.fn());
    expect(Array.from(first.getChannelData(0))).toEqual([0.5, 0]);
    const voice = {
      providerId: 'openai-tts' as const,
      voice: 'alloy',
      speed: 1,
      config: { apiKey: '', baseUrl: '', enabled: true, isServerConfigured: true },
    };
    const second = await prepareListening(decoder, input, cache, signal, vi.fn(), voice);
    expect(second).not.toBe(first);
    expect(await prepareListening(decoder, input, cache, signal, vi.fn(), voice)).toBe(second);
    const refreshed = { ...voice, config: { ...voice.config, serverDisabled: false } };
    expect(await prepareListening(decoder, input, cache, signal, vi.fn(), refreshed)).toBe(second);
    expect(recording).toHaveBeenCalledTimes(2);
    const slower = { ...refreshed, speed: 0.8 };
    expect(await prepareListening(decoder, input, cache, signal, vi.fn(), slower)).not.toBe(second);
    expect(recording).toHaveBeenCalledTimes(3);
  });
  it('discards an in-flight decode on cancellation', async () => {
    const ctrl = new AbortController();
    const cache: ListeningCache = { decoded: [] };
    recording.mockResolvedValue(new Blob([new Uint8Array([1])]));
    decode.mockImplementationOnce(async () => {
      ctrl.abort();
      return samples([1]);
    });
    await expect(
      prepareListening(decoder, clips, cache, ctrl.signal, vi.fn()),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(cache.decoded).toHaveLength(0);
    expect(cache.track).toBeUndefined();
    expect(recording).toHaveBeenCalledOnce();
  });
});
