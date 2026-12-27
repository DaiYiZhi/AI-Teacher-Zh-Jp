import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PREP_HEARTBEAT_MS,
  PREP_IDLE_MS,
  PREP_LIMIT_MS,
  withLectureDeadline,
} from '@/lib/japanese-classroom/lecture-deadline';

describe('Japanese lecture generation deadlines', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function simulatedStream() {
    const parent = new AbortController();
    let finish!: (s: string) => void;
    let packet!: () => void;
    const result = withLectureDeadline(parent.signal, true, (signal, activity) => {
      packet = activity;
      return new Promise<string>((resolve, reject) => {
        finish = resolve;
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
          once: true,
        });
      });
    });
    return { parent, packet, finish, result };
  }

  it('allows a long multi-batch run with heartbeats, and releases its timers', async () => {
    const prep = simulatedStream();
    for (let i = 0; i < 100; i++) {
      vi.advanceTimersByTime(PREP_HEARTBEAT_MS);
      prep.packet();
    }
    prep.finish('done');
    await expect(prep.result).resolves.toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('resets idle time on traffic and labels a lost stream', async () => {
    const prep = simulatedStream();
    vi.advanceTimersByTime(PREP_IDLE_MS - 1);
    prep.packet();
    vi.advanceTimersByTime(PREP_IDLE_MS);
    await expect(prep.result).rejects.toThrow('未收到进度或心跳');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds a stream even if only heartbeats keep arriving', async () => {
    const prep = simulatedStream();
    for (let t = 0; t < PREP_LIMIT_MS + 30_000; t += PREP_HEARTBEAT_MS) {
      vi.advanceTimersByTime(PREP_HEARTBEAT_MS);
      prep.packet();
    }
    await expect(prep.result).rejects.toThrow('30 分钟');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps a user cancellation distinct from a timeout', async () => {
    const prep = simulatedStream();
    prep.parent.abort();
    await expect(prep.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not use the idle deadline for a non-streamed exam', async () => {
    await expect(
      withLectureDeadline(new AbortController().signal, false, async () => {
        vi.advanceTimersByTime(6 * 60_000);
        return 'paper';
      }),
    ).resolves.toBe('paper');
    expect(vi.getTimerCount()).toBe(0);
  });
});
