'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Sparkles,
  Volume2,
  Square,
} from 'lucide-react';
import type { PronunciationContent } from '@openmaic/dsl';

import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/hooks/use-i18n';
import { createLogger } from '@/lib/logger';
import { usePronunciationStore } from '@/lib/store/pronunciation';
import { assessPronunciation } from '@/lib/pronunciation/azure-client';
import { assessLocally, referenceAudio } from '@/lib/pronunciation/local-client';
import { playBrowserTTSPreview } from '@/lib/audio/browser-tts-preview';
import { JapaneseDialogue } from '@/components/pronunciation/japanese-dialogue';
import { getOrCreateClassId } from '@/lib/pronunciation/class-session';
import { loadClassAttempts, recordPronunciationAttempt } from '@/lib/pronunciation/runtime';
import {
  requestPronunciationFeedback,
  type PronunciationFeedback,
} from '@/lib/pronunciation/feedback';
import { syncClassAttemptsToServer } from '@/lib/pronunciation/class-session-server';
import { summarizePronunciationAttempts } from '@/lib/pronunciation/summary';
import type {
  PronunciationAssessmentResult,
  PronunciationAttemptPayload,
  PronunciationWord,
} from '@/lib/pronunciation/types';

const log = createLogger('PronunciationView');

const DEFAULT_PASS_THRESHOLD = 80;

interface PronunciationViewProps {
  readonly content: PronunciationContent;
  readonly sceneId: string;
  readonly stageId: string;
  readonly title?: string;
}

function wordColor(score: number): string {
  if (score >= 80) return 'text-emerald-600';
  if (score >= 60) return 'text-amber-600';
  return 'text-red-600';
}

function WordChip({ word }: { word: PronunciationWord }) {
  const errored = word.errorType && word.errorType !== 'None';
  return (
    <span
      className={cn(
        'inline-flex flex-col items-center rounded px-1.5 py-0.5',
        errored && 'bg-red-50',
      )}
      title={errored ? word.errorType : undefined}
    >
      <span className={cn('text-lg leading-tight', wordColor(word.accuracyScore))}>
        {word.word}
      </span>
      <span className="text-[10px] text-muted-foreground">{Math.round(word.accuracyScore)}</span>
    </span>
  );
}

export function PronunciationView({ content, sceneId, stageId, title }: PronunciationViewProps) {
  const { t, locale } = useI18n();
  const passThreshold = content.passThreshold ?? DEFAULT_PASS_THRESHOLD;

  const classId = usePronunciationStore((s) => s.classId);
  const studentNo = usePronunciationStore((s) => s.currentStudentNo);
  const activeIndex = usePronunciationStore((s) => s.activeTargetIndex);
  const bindScene = usePronunciationStore((s) => s.bindScene);
  const setStudentNo = usePronunciationStore((s) => s.setCurrentStudentNo);
  const setActiveIndex = usePronunciationStore((s) => s.setActiveTargetIndex);

  const [assessing, setAssessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PronunciationAssessmentResult | null>(null);
  const [feedback, setFeedback] = useState<PronunciationFeedback | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [attempts, setAttempts] = useState<PronunciationAttemptPayload[]>([]);
  const [showSummary, setShowSummary] = useState(false);
  const [showDialogue, setShowDialogue] = useState(false);
  const mountedRef = useRef(true);
  const [provider, setProvider] = useState<'loading' | 'local' | 'azure' | 'missing'>('loading');
  const [canStop, setCanStop] = useState(false);
  const stopRecording = useRef<(() => void) | null>(null);
  const pending = useRef<AbortController | null>(null);
  const feedbackPending = useRef<AbortController | null>(null);
  const stopExample = useRef<(() => void) | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setProvider('loading');
    void fetch('/api/server-providers', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load speech providers');
        const { pronunciation = {} } = await response.json();
        if (controller.signal.aborted) return;
        if (content.language.toLowerCase().startsWith('ja') && pronunciation['japanese-local'])
          setProvider('local');
        else if (
          pronunciation['azure-pronunciation'] &&
          !pronunciation['azure-pronunciation'].disabled
        )
          setProvider('azure');
        else setProvider('missing');
      })
      .catch(() => {
        if (!controller.signal.aborted) setProvider('missing');
      });
    return () => controller.abort();
  }, [content.language]);

  useEffect(() => {
    mountedRef.current = true;
    const id = getOrCreateClassId(stageId);
    bindScene({ stageId, classId: id, sceneId });
    void loadClassAttempts(stageId, id)
      .then((loaded) => {
        if (mountedRef.current) setAttempts(loaded);
      })
      .catch((err) => log.warn('Failed to load pronunciation attempts:', err));
    return () => {
      mountedRef.current = false;
      pending.current?.abort();
      feedbackPending.current?.abort();
      stopExample.current?.();
    };
  }, [stageId, sceneId, bindScene]);

  const targetCount = content.targets.length;
  const clampedIndex = targetCount > 0 ? Math.min(activeIndex, targetCount - 1) : 0;
  const activeTarget = content.targets[clampedIndex];
  useEffect(() => {
    feedbackPending.current?.abort();
    feedbackPending.current = null;
    setFeedbackLoading(false);
    setResult(null);
    setFeedback(null);
    setError(null);
    return () => stopExample.current?.();
  }, [sceneId, activeTarget?.id]);

  async function playExample(text: string) {
    stopExample.current?.();
    setError(null);
    if (provider !== 'local') {
      const playback = playBrowserTTSPreview({
        text,
        voice: content.language,
        language: content.language,
      });
      stopExample.current = playback.cancel;
      await playback.promise.catch((err) => {
        if (err.name !== 'AbortError' && mountedRef.current) setError(err.message);
      });
      return;
    }
    const controller = new AbortController();
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    const stop = () => {
      controller.abort();
      audio?.pause();
      if (url) {
        URL.revokeObjectURL(url);
        url = undefined;
      }
    };
    stopExample.current = stop;
    try {
      const blob = await referenceAudio(text, controller.signal);
      controller.signal.throwIfAborted();
      url = URL.createObjectURL(blob);
      audio = new Audio(url);
      audio.onended = stop;
      await audio.play();
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current) setError(String(err));
      stop();
    }
  }

  const summary = useMemo(() => summarizePronunciationAttempts(attempts), [attempts]);

  const handleAssess = useCallback(async () => {
    if (
      !activeTarget ||
      !classId ||
      !studentNo.trim() ||
      pending.current ||
      provider === 'missing' ||
      provider === 'loading'
    )
      return;
    stopExample.current?.();
    feedbackPending.current?.abort();
    feedbackPending.current = null;
    setFeedbackLoading(false);
    const controller = new AbortController();
    pending.current = controller;
    setAssessing(true);
    setError(null);
    setResult(null);
    setFeedback(null);
    try {
      const assessment =
        provider === 'local'
          ? await assessLocally(activeTarget.text, controller.signal, (stop) => {
              stopRecording.current = stop;
              if (mountedRef.current && !controller.signal.aborted) setCanStop(Boolean(stop));
            })
          : await assessPronunciation({
              referenceText: activeTarget.text,
              language: content.language,
              granularity: content.granularity ?? 'Phoneme',
            });
      if (!mountedRef.current || controller.signal.aborted) return;
      setResult(assessment);

      const payload = await recordPronunciationAttempt({
        stageId,
        classId,
        studentNo: studentNo.trim(),
        result: assessment,
        targetId: activeTarget.id,
        sceneId,
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      const nextAttempts = [...attempts, payload];
      setAttempts(nextAttempts);
      // Fire-and-forget: local state is authoritative; the server copy backs
      // the TA console's backend summary.
      void syncClassAttemptsToServer(stageId, nextAttempts);

      // Fetch AI teacher advice asynchronously so buttons unlock immediately after local scoring.
      const fbController = new AbortController();
      feedbackPending.current = fbController;
      setFeedbackLoading(true);
      void requestPronunciationFeedback({
        referenceText: activeTarget.text,
        language: content.language,
        passThreshold,
        result: assessment,
        adviceLanguage: provider === 'local' ? 'zh-CN' : locale,
        signal: fbController.signal,
      })
        .then((advice) => {
          if (mountedRef.current && !fbController.signal.aborted) {
            setFeedback(advice);
          }
        })
        .catch((err) => {
          if (!fbController.signal.aborted) {
            log.warn('Pronunciation feedback unavailable:', err);
          }
        })
        .finally(() => {
          if (feedbackPending.current === fbController) {
            feedbackPending.current = null;
            if (mountedRef.current) setFeedbackLoading(false);
          }
        });
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      log.error('Pronunciation assessment failed:', err);
      setError(message);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (mountedRef.current) {
          setAssessing(false);
          setCanStop(false);
        }
      }
    }
  }, [
    activeTarget,
    classId,
    studentNo,
    content.language,
    content.granularity,
    stageId,
    sceneId,
    attempts,
    passThreshold,
    provider,
    locale,
  ]);

  const passed = result ? result.scores.pronScore >= passThreshold : false;

  if (!activeTarget) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-muted-foreground">
        {t('pronunciation.noTargets')}
      </div>
    );
  }

  if (showDialogue && content.language.startsWith('ja'))
    return (
      <section className="h-full space-y-4 overflow-y-auto p-4 sm:p-6">
        <button
          type="button"
          onClick={() => {
            stopExample.current?.();
            setShowDialogue(false);
          }}
          className="text-sm underline"
        >
          返回跟读练习
        </button>
        <h2 className="text-lg font-semibold">{title || '日语情景对话'}</h2>
        <JapaneseDialogue
          key={sceneId}
          topic={title || activeTarget.translation || activeTarget.text}
          examples={content.targets.map((target) => target.text)}
          microphone={provider === 'local'}
          play={playExample}
          stopAudio={() => stopExample.current?.()}
        />
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </section>
    );
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('pronunciation.title')}</h2>
          <p className="text-xs text-muted-foreground">
            {content.language} · {clampedIndex + 1}/{content.targets.length}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {content.language.startsWith('ja') && (
            <button
              type="button"
              disabled={assessing}
              onClick={() => {
                stopExample.current?.();
                setShowDialogue(true);
                setError(null);
              }}
              className="rounded border px-2 py-1 text-sm"
            >
              情景对话
            </button>
          )}
          <label className="text-xs text-muted-foreground" htmlFor="pronunciation-student-no">
            {t('pronunciation.studentNo')}
          </label>
          <input
            id="pronunciation-student-no"
            value={studentNo}
            onChange={(e) => setStudentNo(e.target.value)}
            placeholder={t('pronunciation.studentNoPlaceholder')}
            inputMode="numeric"
            className="w-24 rounded border border-input bg-background px-2 py-1 text-sm"
          />
          <button
            type="button"
            onClick={() => setShowSummary((v) => !v)}
            className="rounded border px-2 py-1 text-xs hover:bg-muted"
          >
            {showSummary ? t('pronunciation.hideSummary') : t('pronunciation.showSummary')}
          </button>
        </div>
      </header>

      <section className="rounded-lg border bg-card p-5 text-center">
        <p className="text-3xl font-semibold leading-snug">{activeTarget.text}</p>
        {activeTarget.reading && (
          <p className="mt-1 text-sm text-muted-foreground">{activeTarget.reading}</p>
        )}
        {activeTarget.translation && (
          <p className="mt-1 text-sm text-muted-foreground">{activeTarget.translation}</p>
        )}
        <button
          type="button"
          onClick={() => void playExample(activeTarget.text)}
          disabled={assessing}
          className="mt-3 inline-flex items-center gap-2 rounded border px-3 py-1 text-sm"
        >
          <Volume2 className="h-4 w-4" /> {t('pronunciation.listenExample')}
        </button>
      </section>

      <section className="flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => setActiveIndex(Math.max(0, clampedIndex - 1))}
          disabled={clampedIndex === 0 || assessing}
          className="rounded-full border p-2 disabled:opacity-40"
          aria-label={t('pronunciation.previous')}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={canStop ? () => stopRecording.current?.() : handleAssess}
          disabled={
            (assessing && !canStop) ||
            !studentNo.trim() ||
            provider === 'loading' ||
            provider === 'missing'
          }
          className={cn(
            'flex items-center gap-2 rounded-full px-6 py-3 text-sm font-medium text-white',
            assessing ? 'bg-muted-foreground' : 'bg-primary hover:bg-primary/90',
            !studentNo.trim() && 'opacity-50',
          )}
        >
          {canStop ? (
            <>
              <Square className="h-4 w-4" /> {t('pronunciation.finishRecording')}
            </>
          ) : assessing ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> {t('pronunciation.listening')}
            </>
          ) : (
            <>
              <Mic className="h-5 w-5" /> {t('pronunciation.record')}
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveIndex(Math.min(content.targets.length - 1, clampedIndex + 1))}
          disabled={clampedIndex >= content.targets.length - 1 || assessing}
          className="rounded-full border p-2 disabled:opacity-40"
          aria-label={t('pronunciation.next')}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </section>

      {!studentNo.trim() && (
        <p className="text-center text-sm text-amber-600">{t('pronunciation.enterStudentNo')}</p>
      )}
      {provider === 'missing' && (
        <p className="text-center text-sm text-amber-700">{t('pronunciation.noProvider')}</p>
      )}

      {error && (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          <button
            type="button"
            onClick={handleAssess}
            className="mt-2 inline-flex items-center gap-1 text-xs underline"
          >
            <RotateCcw className="h-3 w-3" /> {t('pronunciation.retry')}
          </button>
        </div>
      )}

      {result && (
        <section className="rounded-lg border bg-card p-4">
          {result.phoneComparison && (
            <p className="mb-2 text-center text-sm font-medium">{t('pronunciation.phoneMatch')}</p>
          )}
          <div className="flex items-baseline justify-center gap-3">
            <span
              className={cn('text-4xl font-bold', passed ? 'text-emerald-600' : 'text-amber-600')}
            >
              {Math.round(result.scores.pronScore)}
            </span>
            <span className="text-sm text-muted-foreground">
              {t('pronunciation.passThreshold', { threshold: passThreshold })}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs sm:grid-cols-4">
            <ScoreCell label={t('pronunciation.accuracy')} value={result.scores.accuracyScore} />
            {typeof result.scores.fluencyScore === 'number' && (
              <ScoreCell label={t('pronunciation.fluency')} value={result.scores.fluencyScore} />
            )}
            <ScoreCell
              label={t('pronunciation.completeness')}
              value={result.scores.completenessScore}
            />
            {typeof result.scores.prosodyScore === 'number' && (
              <ScoreCell label={t('pronunciation.prosody')} value={result.scores.prosodyScore} />
            )}
          </div>
          {result.recognizedText && (
            <p className="mt-3 text-sm">
              {t('pronunciation.transcript')} · {result.recognizedText}
            </p>
          )}
          {result.phoneComparison && (
            <div className="mt-2 space-y-1 break-words text-sm">
              <p>
                {t('pronunciation.expectedPhones')} · {result.phoneComparison.expected.join(' ')}
              </p>
              <p>
                {t('pronunciation.heardPhones')} · {result.phoneComparison.heard.join(' ')}
              </p>
              {result.phoneComparison.edits.length > 0 && (
                <p className="text-amber-700">
                  {t('pronunciation.phoneChanges')} ·{' '}
                  {result.phoneComparison.edits
                    .slice(0, 8)
                    .map((e) => `#${e.at + 1} ${e.expected || '∅'} → ${e.heard || '∅'}`)
                    .join(' / ')}
                </p>
              )}
            </div>
          )}
          {result.words.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-xs font-medium text-muted-foreground">
                {t('pronunciation.wordBreakdown')}
              </p>
              <div className="flex flex-wrap items-end justify-center gap-1">
                {result.words.map((word, i) => (
                  <WordChip key={`${word.word}-${i}`} word={word} />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {(feedbackLoading || feedback) && (
        <section className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-violet-700">
            <Sparkles className="h-4 w-4" />
            {t(
              feedback?.source === 'rules'
                ? 'pronunciation.title'
                : 'pronunciation.teacherFeedback',
            )}
          </div>
          {feedbackLoading ? (
            <p className="text-violet-700/70">{t('pronunciation.teacherThinking')}</p>
          ) : (
            <>
              <p className="text-violet-900">{feedback?.advice}</p>
              {feedback?.focusWords && feedback.focusWords.length > 0 && (
                <p className="mt-1 text-xs text-violet-700">
                  {t('pronunciation.focusWords')}: {feedback.focusWords.join('、')}
                </p>
              )}
              {feedback?.shouldRepeat && (
                <p className="mt-1 text-xs font-medium text-amber-700">
                  {t('pronunciation.aiSuggestsRepeat')}
                </p>
              )}
            </>
          )}
        </section>
      )}

      {showSummary && (
        <section className="rounded-lg border bg-card p-4">
          <h3 className="mb-2 text-sm font-semibold">{t('pronunciation.classSummary')}</h3>
          {summary.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pronunciation.noAttempts')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">{t('pronunciation.studentNo')}</th>
                    <th className="py-1 pr-3">{t('pronunciation.attempts')}</th>
                    <th className="py-1 pr-3">{t('pronunciation.average')}</th>
                    <th className="py-1 pr-3">{t('pronunciation.best')}</th>
                    <th className="py-1">{t('pronunciation.weakWords')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.rows.map((row) => (
                    <tr key={row.studentNo} className="border-t">
                      <td className="py-1.5 pr-3 font-medium">{row.studentNo}</td>
                      <td className="py-1.5 pr-3">{row.attemptCount}</td>
                      <td className="py-1.5 pr-3">{row.averagePronScore}</td>
                      <td className="py-1.5 pr-3">{row.bestPronScore}</td>
                      <td className="py-1.5 text-red-600">{row.weakWords.join('、')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {assessing && (
        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <MicOff className="h-3 w-3" /> {t('pronunciation.speakPrompt')}
        </p>
      )}
    </div>
  );
}

function ScoreCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-muted/50 px-2 py-1">
      <div className="text-base font-semibold">{Math.round(value)}</div>
      <div className="text-muted-foreground">{label}</div>
    </div>
  );
}
