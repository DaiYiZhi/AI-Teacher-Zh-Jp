'use client';

import { useEffect, useRef, useState } from 'react';
import { updateLesson, type ClassRecord } from '@/lib/japanese-classroom/notebook';
import type { Clock } from '@/lib/japanese-classroom/study';

// Only a visible, active class consumes the budget. Persist on pause, navigation and page hide.
export function useStudyClock(record: ClassRecord, step: number, running: boolean) {
  const [clock, setClock] = useState<Clock>(() => record.clock ?? {});
  const current = useRef(clock);
  const id = record.id;
  useEffect(() => {
    if (!running) return;
    let start = performance.now();
    let visible = !document.hidden;
    let unsaved = 0;
    function flush() {
      if (!unsaved) return;
      const seconds = unsaved;
      unsaved = 0;
      void updateLesson(id, (v) => {
        v.clock ??= {};
        v.clock[step] = (v.clock[step] || 0) + seconds;
      }).catch(() => {
        unsaved += seconds;
      });
    }
    function tick() {
      const now = performance.now();
      const n = Math.floor((now - start) / 1000);
      if (!visible || n <= 0) return;
      start += n * 1000;
      current.current = { ...current.current, [step]: (current.current[step] || 0) + n };
      setClock(current.current);
      unsaved += n;
      if (unsaved >= 10) flush();
    }
    function change() {
      tick();
      flush();
      start = performance.now();
      visible = !document.hidden;
    }
    const interval = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', change);
    window.addEventListener('pagehide', change);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('pagehide', change);
      tick();
      flush();
    };
  }, [id, running, step]);
  return clock;
}
