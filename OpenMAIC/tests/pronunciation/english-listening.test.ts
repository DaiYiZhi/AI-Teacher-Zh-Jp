import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecording } from '@/app/english/audio';
import { prepareListening, playListening, type ListeningCache } from '@/app/english/listening';

vi.mock('@/app/english/audio', () => ({ getRecording: vi.fn() }));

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
const recording = vi.mocked(getRecording);

beforeEach(() => {
  recording.mockReset();
  decode.mockClear();
});

describe('English listening test', () => {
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
    expect(recording).toHaveBeenCalledTimes(2);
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
