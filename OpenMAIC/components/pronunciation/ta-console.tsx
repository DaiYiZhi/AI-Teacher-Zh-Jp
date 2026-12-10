'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, X, Megaphone, RefreshCw, ChevronLeft, ChevronRight } from 'lucide-react';
import type { PronunciationTarget } from '@openmaic/dsl';

import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useStageStore } from '@/lib/store/stage';
import { usePronunciationStore } from '@/lib/store/pronunciation';
import { getOrCreateClassId } from '@/lib/pronunciation/class-session';
import { loadClassAttempts } from '@/lib/pronunciation/runtime';
import { summarizePronunciationAttempts, type ClassSummary } from '@/lib/pronunciation/summary';
import { fetchServerSummary } from '@/lib/pronunciation/class-session-server';
import type { PronunciationAttemptPayload } from '@/lib/pronunciation/types';

interface TaConsoleProps {
  /** Send a refocus nudge to the AI teacher (wired to the chat interrupt path). */
  readonly onNudge: (text: string) => void;
}

export function TaConsole({ onNudge }: TaConsoleProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [attempts, setAttempts] = useState<PronunciationAttemptPayload[]>([]);
  const [serverSummary, setServerSummary] = useState<ClassSummary | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const stageId = useStageStore((s) => s.stage?.id ?? null);
  const currentSceneId = useStageStore((s) => s.currentSceneId);
  const scenes = useStageStore((s) => s.scenes);

  const classId = usePronunciationStore((s) => s.classId);
  const studentNo = usePronunciationStore((s) => s.currentStudentNo);
  const activeIndex = usePronunciationStore((s) => s.activeTargetIndex);
  const bindScene = usePronunciationStore((s) => s.bindScene);
  const setStudentNo = usePronunciationStore((s) => s.setCurrentStudentNo);
  const setActiveIndex = usePronunciationStore((s) => s.setActiveTargetIndex);

  const targets: PronunciationTarget[] = useMemo(() => {
    const scene = scenes.find((s) => s.id === currentSceneId);
    return scene?.content.type === 'pronunciation' ? scene.content.targets : [];
  }, [scenes, currentSceneId]);

  // Ensure the store is bound and the class id exists even if the pronunciation
  // view has never mounted this session.
  useEffect(() => {
    if (!stageId || classId) return;
    bindScene({ stageId, classId: getOrCreateClassId(stageId), sceneId: currentSceneId ?? '' });
  }, [stageId, classId, currentSceneId, bindScene]);

  const load = useCallback(async () => {
    if (!stageId || !classId) return;
    setRefreshing(true);
    try {
      const [local, server] = await Promise.all([
        loadClassAttempts(stageId, classId),
        fetchServerSummary(stageId),
      ]);
      setAttempts(local);
      setServerSummary(server);
    } finally {
      setRefreshing(false);
    }
  }, [stageId, classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const localSummary = useMemo(() => summarizePronunciationAttempts(attempts), [attempts]);
  const summary = serverSummary ?? localSummary;

  const handleNudge = useCallback(() => {
    onNudge(t('pronunciation.ta.nudgeMessage'));
  }, [onNudge, t]);

  // Global hotkey: Alt+R refocuses the AI teacher.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        handleNudge();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNudge]);

  if (!stageId) return null;

  return (
    <div className="pointer-events-none absolute bottom-4 left-4 z-[60] flex flex-col items-start gap-2">
      {open && (
        <div className="pointer-events-auto w-80 max-h-[70vh] overflow-y-auto rounded-xl border bg-card shadow-lg">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="flex items-center gap-1.5 text-sm font-semibold">
              <ClipboardList className="h-4 w-4" />
              {t('pronunciation.ta.title')}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void load()}
                className="rounded p-1 hover:bg-muted"
                aria-label={t('pronunciation.ta.refresh')}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded p-1 hover:bg-muted"
                aria-label={t('common.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-3 p-3">
            <div>
              <label className="mb-1 block text-xs text-muted-foreground" htmlFor="ta-student-no">
                {t('pronunciation.ta.currentStudent')}
              </label>
              <input
                id="ta-student-no"
                value={studentNo}
                onChange={(e) => setStudentNo(e.target.value)}
                placeholder={t('pronunciation.studentNoPlaceholder')}
                inputMode="numeric"
                className="w-full rounded border border-input bg-background px-2 py-1.5 text-sm"
              />
            </div>

            {targets.length > 0 && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{t('pronunciation.ta.target')}</span>
                  <span>
                    {Math.min(activeIndex + 1, targets.length)}/{targets.length}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveIndex(Math.max(0, activeIndex - 1))}
                    disabled={activeIndex <= 0}
                    className="rounded border p-1 disabled:opacity-40"
                    aria-label={t('pronunciation.previous')}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="flex-1 truncate text-sm" title={targets[activeIndex]?.text}>
                    {targets[Math.min(activeIndex, targets.length - 1)]?.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveIndex(Math.min(targets.length - 1, activeIndex + 1))}
                    disabled={activeIndex >= targets.length - 1}
                    className="rounded border p-1 disabled:opacity-40"
                    aria-label={t('pronunciation.next')}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleNudge}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-amber-500 px-3 py-2 text-sm font-medium text-white hover:bg-amber-600"
              title={t('pronunciation.ta.hotkeyHint')}
            >
              <Megaphone className="h-4 w-4" />
              {t('pronunciation.ta.refocus')}
            </button>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  {t('pronunciation.classSummary')}
                </span>
                {serverSummary && (
                  <span className="text-[10px] text-emerald-600">
                    {t('pronunciation.ta.serverSummary')}
                  </span>
                )}
              </div>
              {summary.rows.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('pronunciation.noAttempts')}</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-0.5 pr-2">{t('pronunciation.studentNo')}</th>
                      <th className="py-0.5 pr-2">{t('pronunciation.attempts')}</th>
                      <th className="py-0.5 pr-2">{t('pronunciation.average')}</th>
                      <th className="py-0.5">{t('pronunciation.weakWords')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.rows.map((row) => (
                      <tr key={row.studentNo} className="border-t">
                        <td className="py-1 pr-2 font-medium">{row.studentNo}</td>
                        <td className="py-1 pr-2">{row.attemptCount}</td>
                        <td className="py-1 pr-2">{row.averagePronScore}</td>
                        <td className="py-1 text-red-600">
                          {row.weakWords.slice(0, 2).join('、')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-slate-900/85 px-3 py-2 text-xs font-medium text-white shadow-lg backdrop-blur hover:bg-slate-900"
      >
        <ClipboardList className="h-4 w-4" />
        {t('pronunciation.ta.open')}
      </button>
    </div>
  );
}
