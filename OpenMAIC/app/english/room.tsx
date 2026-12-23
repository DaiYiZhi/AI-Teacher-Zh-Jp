'use client';
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import dynamic from 'next/dynamic';
import { z } from 'zod';
import { classroomPath, isSharedClassroom } from '@/lib/classroom-path';
import { useSettingsStore } from '@/lib/store/settings';
import { useTeacherService } from '@/lib/teacher-defaults';
import type { TTSProviderId } from '@/lib/audio/types';
import { englishKokoroVoice } from '@/lib/audio/classroom-voices';
import { englishPreferences, resolveEnglishSettings } from '@/lib/audio/english-local';
import { englishLocalSpeech, type EnglishEngine } from '@/lib/teacher-services';
import {
  Archive,
  ArrowLeft,
  BookOpen,
  ClipboardList,
  GraduationCap,
  Headphones,
  Mic,
  PenLine,
  Settings,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  course,
  tracks,
  stages,
  skills,
  type Lesson,
  type Track,
} from '@/lib/english-classroom/course';
import {
  lessonId,
  progressBook,
  readProgress,
  writeProgress,
  type Progress,
} from '@/lib/english-classroom/practice';
import { EnglishVoiceContext, useSaved } from './tools';
import { LiveTutor } from './live-tutor';
import { GeneralizeStudio } from './generalize';
import { Worksheet } from './worksheet';
import { ArchiveVault } from './archive-vault';
import {
  ARCHIVE_UPDATED_EVENT,
  listArchiveRecords,
  type ArchivedEnglishRecord,
} from '@/lib/english-classroom/archive';
import { Roadmap } from './roadmap';
import styles from './room.module.css';

const SettingsDialog = dynamic(
  () => import('@/components/settings').then((m) => m.SettingsDialog),
  { ssr: false },
);
const icons = { listening: Headphones, reading: BookOpen, speaking: Mic, writing: PenLine };

export type LearnProps = {
  unit: Lesson;
  track: Track;
  progress: Progress;
  update: Dispatch<SetStateAction<Progress>>;
  ai: boolean;
};

function Study({
  track,
  ai,
  id,
  select,
}: {
  track: Track;
  ai: boolean;
  id: string;
  select: (id: string) => void;
}) {
  const lessons = course(track);
  const [book, saveBook, err] = useSaved('progress', progressBook, {
    foundation: {},
    Academic: {},
    'General Training': {},
  });
  const progress = readProgress(book, track);
  const update: LearnProps['update'] = (next) =>
    saveBook((prev) =>
      writeProgress(
        prev,
        track,
        typeof next === 'function' ? next(readProgress(prev, track)) : next,
      ),
    );
  const [tab, setTab] = useSaved<'tutor' | 'generalize' | 'paper' | 'archive'>(
    'tab-v3',
    z.enum(['tutor', 'generalize', 'paper', 'archive']),
    'tutor',
  );
  const [archiveCount, setArchiveCount] = useState(0);
  const [replayRecord, setReplayRecord] = useState<ArchivedEnglishRecord | null>(null);

  useEffect(() => {
    let cancelled = false;
    const syncCount = () => {
      void listArchiveRecords().then((rows) => {
        if (!cancelled) setArchiveCount(rows.length);
      });
    };
    syncCount();
    window.addEventListener(ARCHIVE_UPDATED_EVENT, syncCount);
    return () => {
      cancelled = true;
      window.removeEventListener(ARCHIVE_UPDATED_EVENT, syncCount);
    };
  }, []);

  const current = lessons.findIndex((l) => l.id === id);
  const unit = lessons[current >= 0 ? current : 0]!;
  const Icon = icons[unit.skill];
  const props = { unit, track, progress, update, ai };
  function choose(nextId: string) {
    select(nextId);
    window.scrollTo({ top: 0 });
  }
  return (
    <main className={styles.layout}>
      <Roadmap lessons={lessons} unit={unit} progress={progress} choose={choose} />
      <div className={styles.content}>
        <header className={styles.title}>
          <div className={styles.eyebrow}>
            <Icon size={16} />
            {unit.level} · 第 {unit.number} 课 · {skills[unit.skill]}　
            {unit.exam ? 'IELTS · ' + unit.exam : stages[unit.level]}
          </div>
          <h1>{unit.title}</h1>
          <p className={styles.meta}>
            单元 {unit.moduleNumber}　{unit.module}
          </p>
          {err && <small role="alert">本次进度无法保存，请检查浏览器存储空间。</small>}
          <div className={styles.tabs}>
            <button aria-pressed={tab === 'tutor'} onClick={() => setTab('tutor')}>
              <GraduationCap size={17} />
              一对一私教
            </button>
            <button aria-pressed={tab === 'generalize'} onClick={() => setTab('generalize')}>
              <Sparkles size={16} />
              AI 泛化精练
            </button>
            <button aria-pressed={tab === 'paper'} onClick={() => setTab('paper')}>
              <ClipboardList size={16} />
              习题与试卷
            </button>
            <button aria-pressed={tab === 'archive'} onClick={() => setTab('archive')}>
              <Archive size={16} />
              本地记录{archiveCount > 0 ? ` (${archiveCount})` : ''}
            </button>
          </div>
        </header>
        {tab === 'archive' ? (
          <ArchiveVault
            track={track}
            onGoToTutor={() => setTab('tutor')}
            onGoToGeneralize={() => setTab('generalize')}
            onReplayLiveLesson={(rec) => {
              if (course(track).some((l) => l.id === rec.unitId)) {
                select(rec.unitId);
              }
              setReplayRecord(rec);
              setTab('tutor');
              window.scrollTo({ top: 0 });
            }}
          />
        ) : tab === 'paper' ? (
          <Worksheet key={track + unit.id} {...props} openArchive={() => setTab('archive')} />
        ) : tab === 'generalize' ? (
          <GeneralizeStudio key={track} {...props} openArchive={() => setTab('archive')} />
        ) : (
          <LiveTutor
            key={track + unit.id}
            {...props}
            practice={() => setTab('paper')}
            openArchive={() => setTab('archive')}
            replayRecord={replayRecord}
            onConsumeReplay={() => setReplayRecord(null)}
            next={current + 1 < lessons.length ? () => choose(lessons[current + 1].id) : undefined}
          />
        )}
      </div>
    </main>
  );
}

export default function Room() {
  const [track, setTrack] = useSaved<Track>('track', z.enum(tracks), 'Academic');
  const [id, select] = useSaved('active', lessonId, course(track)[0].id);
  const exam = course(track).find((l) => l.id === id)?.exam;
  const [ai, setAi] = useSaved('ai', z.boolean(), true);
  const [settings, setSettings] = useState<'providers' | 'tts' | null>(null);
  const [useProvider, setUseProvider] = useSaved('tts', z.boolean(), false);
  const [preferences, savePreferences] = useSaved('local-speech', englishPreferences, {
    model: 'auto',
  });
  const providerId = useSettingsStore((s) => s.ttsProviderId);
  const config = useSettingsStore((s) => s.ttsProvidersConfig[s.ttsProviderId]);
  const selectedVoice = useSettingsStore((s) => s.ttsVoice);
  const localConfig = useSettingsStore((s) => s.ttsProvidersConfig['lemonade-tts']);
  const localVoice = englishKokoroVoice(
    providerId === 'lemonade-tts' ? selectedVoice : localConfig?.preferredVoice,
  );
  const voice = providerId === 'lemonade-tts' ? localVoice : selectedVoice;
  const local = useMemo(
    () => resolveEnglishSettings(preferences, localVoice),
    [preferences, localVoice],
  );
  const speed = useSettingsStore((s) => s.ttsSpeed);
  const sharedVoice = useTeacherService('tts');
  const speech = useMemo(
    () =>
      sharedVoice
        ? {
            shared: true,
            providerId:
              sharedVoice.provider === englishLocalSpeech
                ? ('lemonade-tts' as const)
                : (sharedVoice.provider as TTSProviderId),
            engine:
              sharedVoice.provider === englishLocalSpeech
                ? (sharedVoice.model as EnglishEngine)
                : undefined,
            voice: 'en',
            speed: 1,
            config: {
              apiKey: '',
              baseUrl: '',
              enabled: true,
              isServerConfigured: true,
              modelId: sharedVoice.model,
            },
          }
        : useProvider
          ? {
              providerId,
              config,
              voice,
              speed,
              offlineVoice: providerId === 'browser-native-tts' ? localVoice : undefined,
            }
          : {
              providerId: 'lemonade-tts' as const,
              config: localConfig,
              voice: local.voices.en,
              partner: local.voices.partner,
              engine: local.model,
              speed,
              offlineVoice: local.voices.en,
            },
    [useProvider, providerId, config, voice, speed, sharedVoice, localVoice, localConfig, local],
  );
  return (
    <div className={styles.room} lang="zh-CN">
      <header className={styles.top}>
        <div>
          <a href={classroomPath('/japanese')}>
            <ArrowLeft size={16} /> 日语课堂
          </a>
          <strong>英语私教</strong>
          {!isSharedClassroom() && <a href="/teacher-admin">课堂管理</a>}
          {exam && (
            <select
              aria-label="雅思类别"
              value={track}
              onChange={(e) => setTrack(e.target.value as Track)}
            >
              <option value="Academic">雅思学术类 · A</option>
              <option value="General Training">雅思培训类 · G</option>
            </select>
          )}
          <select
            aria-label="私教模式"
            title="AI 私教会将当前课题和作答发送到配置的模型"
            value={ai ? 'ai' : 'local'}
            onChange={(e) => setAi(e.target.value === 'ai')}
          >
            <option value="ai">AI 私教</option>
            <option value="local">本地带练</option>
          </select>
          <button onClick={() => setSettings('tts')}>
            <Volume2 size={15} /> TTS 设置
          </button>
          <button onClick={() => setSettings('providers')}>
            <Settings size={15} /> 模型设置
          </button>
        </div>
      </header>
      <EnglishVoiceContext.Provider value={speech}>
        <Study track={track} ai={ai} id={id} select={select} />
      </EnglishVoiceContext.Provider>
      {settings && (
        <SettingsDialog
          open
          initialSection={settings}
          classroomTTS={{
            language: 'en',
            active: useProvider,
            onChange: setUseProvider,
            english: {
              value: local,
              shared: !!sharedVoice,
              change: ({ model, voices }) => savePreferences({ model, ...voices }),
            },
          }}
          onOpenChange={(open) => {
            if (!open) setSettings(null);
          }}
        />
      )}
    </div>
  );
}
