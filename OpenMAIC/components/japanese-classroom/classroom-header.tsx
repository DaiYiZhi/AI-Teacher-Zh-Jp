'use client';

import Link from 'next/link';
import { type ReactNode } from 'react';
import { BookOpen, Languages, Settings, Sliders, Settings2 } from 'lucide-react';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { classroomMount } from '@/lib/classroom-path';
import type { ClassroomVoicePrefs } from '@/lib/japanese-classroom/voice';
import styles from './classroom-header.module.css';

type Props = {
  page: 'tutor' | 'lecture';
  lectureHref?: string;
  shared: boolean;
  prefs: ClassroomVoicePrefs;
  change: (prefs: ClassroomVoicePrefs) => void;
  openVoices: () => void;
  openModel: () => void;
  settingsOpen: boolean;
  onSettingsOpen: (open: boolean) => void;
  modelControls?: ReactNode;
  children: ReactNode;
};

export function ClassroomHeader({
  page,
  lectureHref,
  shared,
  prefs,
  change,
  openVoices,
  openModel,
  settingsOpen,
  onSettingsOpen,
  modelControls,
  children,
}: Props) {
  const base = shared ? classroomMount : '';
  const lecture = page === 'lecture';
  const japanese = prefs.teachingMode !== 'bilingual';
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <nav aria-label="日语课堂" className={styles.links}>
          <span className={styles.brand}>
            <BookOpen size={20} />
            <span>日语课堂</span>
          </span>
          {lecture ? (
            <Link href={base + '/japanese'} prefetch={false}>
              一对一私教
            </Link>
          ) : (
            <span aria-current="page">一对一私教</span>
          )}
          {lecture ? (
            <span aria-current="page">大课讲堂</span>
          ) : (
            lectureHref && (
              <Link href={base + lectureHref} prefetch={false}>
                大课讲堂
              </Link>
            )
          )}
        </nav>
        <div className={styles.actions}>{children}</div>
        <Popover open={settingsOpen} onOpenChange={onSettingsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="课堂设置"
              title="课堂设置"
              className={styles.settings}
            >
              <Settings size={17} />
              <span>课堂设置</span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            collisionPadding={10}
            className={styles.menu}
            aria-label="课堂设置"
          >
            <div role="group" aria-label="授课语言" className={styles.languages}>
              <button
                aria-pressed={japanese}
                onClick={() => change({ ...prefs, teachingMode: 'ja_only' })}
              >
                全日语授课
              </button>
              <button
                aria-pressed={!japanese}
                onClick={() => change({ ...prefs, teachingMode: 'bilingual' })}
              >
                中日双语
              </button>
            </div>
            {lecture && (
              <label className={styles.translation}>
                <input
                  type="checkbox"
                  checked={prefs.showLiveTranslation !== false}
                  onChange={(e) => change({ ...prefs, showLiveTranslation: e.target.checked })}
                />
                显示中文对照
              </label>
            )}
            <PopoverClose asChild>
              <button onClick={openVoices}>
                <Sliders size={16} />
                音色语速
              </button>
            </PopoverClose>
            <PopoverClose asChild>
              <button onClick={openModel}>
                <Settings2 size={16} />
                模型设置
              </button>
            </PopoverClose>
            {modelControls}
            <div className={styles.other}>
              <a href={base + '/english'}>
                <Languages size={15} />
                英语私教
              </a>
              {!shared && <a href="/teacher-admin">课堂管理</a>}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </header>
  );
}
