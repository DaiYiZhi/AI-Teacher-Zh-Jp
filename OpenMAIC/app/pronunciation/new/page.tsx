'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { nanoid } from 'nanoid';
import { ArrowLeft, Loader2 } from 'lucide-react';

import { useStageStore } from '@/lib/store';
import { flushStageSave, markStagePersistenceDirty } from '@/lib/store/stage';
import { useI18n } from '@/lib/hooks/use-i18n';
import { createLogger } from '@/lib/logger';
import { teacherModelHeaders } from '@/lib/pronunciation/feedback';
import {
  DEFAULT_PASS_THRESHOLD,
  PRONUNCIATION_LANGUAGES,
  buildPronunciationScene,
  buildPronunciationStage,
  parsePronunciationTargets,
} from '@/lib/pronunciation/authoring';

const log = createLogger('PronunciationAuthoring');

export default function NewPronunciationLessonPage() {
  const router = useRouter();
  const { t } = useI18n();

  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<string>(PRONUNCIATION_LANGUAGES[0].code);
  const [passThreshold, setPassThreshold] = useState<number>(DEFAULT_PASS_THRESHOLD);
  const [targetsText, setTargetsText] = useState('');
  const [creating, setCreating] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function draftPractice() {
    if (!title.trim()) {
      setError(t('pronunciation.enterTopic'));
      return;
    }
    setDrafting(true);
    setError(null);
    try {
      const response = await fetch('/api/pronunciation/teacher/draft', {
        method: 'POST',
        headers: teacherModelHeaders(),
        body: JSON.stringify({ topic: title.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Lesson generation failed');
      const lines = data.targets.map(
        (target: { text: string; reading: string; translation: string }) =>
          [target.text, target.reading, target.translation]
            .map((s) => s.replace(/[|\r\n]/g, ' '))
            .join(' | '),
      );
      setTargetsText((previous) => [previous.trim(), ...lines].filter(Boolean).join('\n'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  }

  const handleCreate = async () => {
    const targets = parsePronunciationTargets(targetsText);
    if (targets.length === 0) {
      setError(t('pronunciation.authoring.errorNoTargets'));
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const stageId = nanoid(10);
      const lessonTitle = title.trim() || t('pronunciation.authoring.defaultTitle');
      const store = useStageStore.getState();

      store.setStage(buildPronunciationStage(stageId, lessonTitle));
      const scene = buildPronunciationScene(stageId, 1, {
        title: lessonTitle,
        language,
        passThreshold,
        targets,
      });
      store.addScene(scene);
      store.setCurrentSceneId(scene.id);
      markStagePersistenceDirty([{ kind: 'currentScene' }]);

      await flushStageSave();
      router.push(`/classroom/${stageId}`);
    } catch (err) {
      log.error('Failed to create pronunciation lesson:', err);
      setError(err instanceof Error ? err.message : t('pronunciation.authoring.errorCreate'));
      setCreating(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-gradient-to-b from-slate-50 to-slate-100 dark:from-slate-950 dark:to-slate-900 flex justify-center p-4 pt-16 md:p-8 md:pt-16">
      <div className="w-full max-w-2xl">
        <button
          type="button"
          onClick={() => router.back()}
          className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> {t('pronunciation.authoring.back')}
        </button>

        <h1 className="text-2xl font-semibold">{t('pronunciation.authoring.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('pronunciation.authoring.subtitle')}
        </p>

        <div className="mt-6 space-y-5 rounded-xl border bg-card p-5">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="pr-title">
              {t('pronunciation.authoring.lessonTitle')}
            </label>
            <input
              id="pr-title"
              maxLength={240}
              disabled={drafting}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('pronunciation.authoring.defaultTitle')}
              className="w-full rounded border border-input bg-background px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-5">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="pr-language">
                {t('pronunciation.authoring.language')}
              </label>
              <select
                id="pr-language"
                disabled={drafting}
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="rounded border border-input bg-background px-3 py-2 text-sm"
              >
                {PRONUNCIATION_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="pr-threshold">
                {t('pronunciation.authoring.passThreshold')}
              </label>
              <input
                id="pr-threshold"
                type="number"
                min={0}
                max={100}
                value={passThreshold}
                onChange={(e) => setPassThreshold(Number(e.target.value))}
                className="w-24 rounded border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="pr-targets">
              {t('pronunciation.authoring.targets')}
            </label>
            <textarea
              id="pr-targets"
              value={targetsText}
              onChange={(e) => setTargetsText(e.target.value)}
              rows={8}
              placeholder={t('pronunciation.authoring.targetsPlaceholder')}
              className="w-full rounded border border-input bg-background px-3 py-2 font-mono text-sm"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {t('pronunciation.authoring.targetsHint')}
            </p>
            {language === 'ja-JP' && (
              <button
                type="button"
                onClick={draftPractice}
                disabled={drafting || creating}
                className="mt-2 inline-flex items-center gap-2 rounded border px-3 py-2 text-sm disabled:opacity-60"
              >
                {drafting && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('pronunciation.draftWithAi')}
              </button>
            )}
          </div>

          {error && (
            <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={handleCreate}
            disabled={creating || drafting}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {creating && <Loader2 className="h-4 w-4 animate-spin" />}
            {creating ? t('pronunciation.authoring.creating') : t('pronunciation.authoring.create')}
          </button>
        </div>
      </div>
    </div>
  );
}
