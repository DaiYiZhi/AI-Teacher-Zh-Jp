'use client';

import { useContext, useRef, useState } from 'react';
import { Download, Headphones, Loader2, Square } from 'lucide-react';
import { audioBufferToMonoWav } from '@/lib/audio/wav-utils';
import { withPlayback } from './audio';
import {
  pauseSeconds,
  playListening,
  prepareListening,
  type Clip,
  type ListeningCache,
} from './listening';
import { EnglishVoiceContext, useOperation } from './tools';
import styles from './room.module.css';

export function ListeningTest({ clips, code }: { clips: Clip[]; code: string }) {
  const cache = useRef<ListeningCache>({ decoded: [] });
  const settings = useContext(EnglishVoiceContext);
  const voice = settings?.providerId === 'browser-native-tts' ? undefined : settings;
  const [progress, setProgress] = useState({ count: 0, voice });
  const loaded = progress.voice === voice ? progress.count : 0;
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const op = useOperation();
  const busy = !!op.pending;
  function run(download: boolean) {
    if (busy) {
      op.cancel();
      setPlaying(false);
      return;
    }
    setError('');
    void op.run(download ? 'download' : 'play', async (signal) => {
      const load = (s: AbortSignal) =>
        prepareListening(
          new OfflineAudioContext(1, 1, 24000),
          clips,
          cache.current,
          s,
          (count) => setProgress({ count, voice }),
          voice,
        );
      try {
        if (download) {
          const track = await load(signal);
          signal.throwIfAborted();
          const link = document.createElement('a');
          link.href = URL.createObjectURL(
            new Blob([audioBufferToMonoWav(track)], { type: 'audio/wav' }),
          );
          link.download = `English-listening-${code}.wav`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60000);
          return;
        }
        await withPlayback(signal, async (combined) => {
          const context = new AudioContext();
          try {
            await context.resume();
            const track = await load(combined);
            combined.throwIfAborted();
            setPlaying(true);
            await playListening(context, track, combined);
          } finally {
            if (!signal.aborted) setPlaying(false);
            await context.close().catch(() => undefined);
          }
        });
      } catch {
        if (!signal.aborted)
          setError(
            cache.current.track
              ? '录音已就绪，请检查声音输出或下载听力文件。'
              : voice
                ? '听力尚未全部就绪，未开始播放。请在「TTS 设置」中测试当前服务商后重试。'
                : '听力尚未全部就绪，未开始播放。请检查本机语音服务和 Kokoro 模型后重试。',
          );
      }
    });
  }
  return (
    <div className={styles.listening}>
      <div className={styles.inline}>
        <button type="button" className={styles.audio} onClick={() => run(false)}>
          {busy ? <Square size={15} /> : <Headphones size={15} />}
          {busy ? (playing ? '停止播放' : '取消加载') : '播放听力'}
        </button>
        <button type="button" onClick={() => run(true)} disabled={busy}>
          <Download size={15} /> 听力 WAV
        </button>
        <small role="status">
          {busy && !playing && <Loader2 size={14} className="animate-spin inline" />}
          {playing
            ? '整卷连续播放中'
            : busy
              ? `正在准备听力 ${loaded} / ${clips.length}`
              : loaded === clips.length
                ? '整卷听力已就绪'
                : '全部录音加载完成后开始播放'}
        </small>
      </div>
      <small>
        听力题号　{clips.map((c) => c.questions).join(' · ')}
        {clips.length > 1 && `　各组间隔 ${pauseSeconds} 秒`}
      </small>
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
