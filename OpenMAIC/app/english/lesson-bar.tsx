'use client';
import { useState, useEffect, useRef } from 'react';
import { Pause, Play, Timer, Check } from 'lucide-react';
import { classroomKey } from '@/lib/classroom-path';
import { phases, type Exercise, type Sequence } from '@/lib/english-classroom/tutorial';
import styles from './room.module.css';

// Count time in the foreground. A long break, a hidden tab and an explicit
// pause don't run up the clock. The target only guides pacing.
function StudyTime({ storage, stopped }: { storage: string; stopped: boolean }) {
  const key = classroomKey('english-study-v1:seconds:' + storage);
  const [seconds, update] = useState(() => {
    try {
      return Math.max(0, Math.floor(Number(localStorage.getItem(key)) || 0));
    } catch {
      return 0;
    }
  });
  const [paused, pause] = useState(false);
  const [idle, setIdle] = useState(false);
  const elapsed = useRef(seconds);
  useEffect(() => {
    if (stopped || paused) return;
    let last = performance.now();
    let activeUntil = last + 180000;
    function save() {
      try {
        localStorage.setItem(key, String(elapsed.current));
      } catch {
        /* private browsing */
      }
    }
    function tick() {
      const now = performance.now();
      const active = !document.hidden && now < activeUntil;
      if (active) elapsed.current += Math.min(2, (now - last) / 1000);
      last = now;
      const value = Math.floor(elapsed.current);
      update(value);
      setIdle(!active);
      if (active && value % 5 === 0) save();
    }
    function activity() {
      if (performance.now() >= activeUntil) setIdle(false);
      activeUntil = performance.now() + 180000;
    }
    function visibility() {
      last = performance.now();
      if (document.hidden) save();
      else activity();
    }
    const timer = setInterval(tick, 1000);
    const types = ['click', 'keydown', 'wheel', 'touchstart'] as const;
    for (const type of types) document.addEventListener(type, activity, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', save);
    return () => {
      clearInterval(timer);
      for (const type of types) document.removeEventListener(type, activity);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [key, stopped, paused]);
  return (
    <div className={styles.elapsed}>
      <Timer size={15} /> {stopped ? '本次用时' : paused || idle ? '已暂停' : '已学习'}{' '}
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      {!stopped && (
        <button
          type="button"
          title="切到后台或连续三分钟无操作会自动暂停计时"
          aria-label={paused || idle ? '继续计时' : '暂停计时'}
          onClick={() => {
            pause(!(paused || idle));
            setIdle(false);
          }}
        >
          {paused || idle ? <Play size={13} /> : <Pause size={13} />}
        </button>
      )}
    </div>
  );
}

export function LessonBar({
  plan,
  tasks,
  step,
  finished,
  storage,
}: {
  plan: Sequence;
  tasks: Exercise[];
  step: number;
  finished: boolean;
  storage: string;
}) {
  const current = finished ? undefined : tasks[step]?.phase;
  const done = finished ? tasks.length : step;
  return (
    <section className={styles.session} aria-label="本课进度">
      <div className={styles.bar}>
        <strong>
          90 分钟私教课{' '}
          <small>
            已完成 {done} / {tasks.length} 项
          </small>
        </strong>
        <StudyTime storage={storage} stopped={finished} />
      </div>
      <ol>
        {phases.map((name, index) => {
          const total = tasks.filter((t) => t.phase === index).length;
          if (!total) return null;
          const count = tasks.slice(0, done).filter((t) => t.phase === index).length;
          return (
            <li
              key={name}
              aria-current={index === current && !finished ? 'step' : undefined}
              data-complete={total === count}
            >
              <div>
                {total === count ? <Check size={14} /> : index + 1} {name}
              </div>
              <small>
                {index === 7 ? '加练' : plan.times[index] + ' 分'} · {count}/{total}
              </small>
              <progress value={count} max={total} aria-label={name + '进度'} />
            </li>
          );
        })}
      </ol>
      <small>按任务推进，时间为建议用时。离开后自动保存，可分次完成。</small>
    </section>
  );
}
