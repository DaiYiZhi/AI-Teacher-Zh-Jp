'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Download,
  Headphones,
  MessageCircle,
  RefreshCw,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { z } from 'zod';
import { recordActivity } from '@/lib/teacher-activity';
import {
  createArchiveSessionId,
  getRecentArchivedTopics,
  saveArchiveRecord,
} from '@/lib/english-classroom/archive';
import {
  course,
  levels,
  packSchema,
  stages,
  type Level,
} from '@/lib/english-classroom/course';
import {
  check,
  generalizedSetSchema,
  inferProgressLevel,
  localPart,
  sheetId,
  type GeneralizedSet,
  type Sheet,
  type Turn,
} from '@/lib/english-classroom/practice';
import { scenariosForBand } from '@/lib/english-classroom/listening-bank';
import type { LearnProps } from './room';
import { ListeningTest } from './listening-test';
import {
  DistractorBreakdown,
  Feedback,
  Pending,
  ResponseField,
  askForAdvice,
  generateGeneralizedSet,
  turnSchema,
  useOperation,
  useSaved,
} from './tools';
import styles from './room.module.css';

type GenMode = 'listening' | 'reading' | 'mixed';

const storedEntrySchema = z.object({
  mode: z.enum(['listening', 'reading']),
  set: generalizedSetSchema,
  ai: z.boolean(),
});

const studioStateSchema = z.object({
  sessionId: z.string().max(120).optional(),
  autoBooted: z.boolean().default(false),
  levelOverride: z.enum(levels).optional(),
  mode: z.enum(['listening', 'reading', 'mixed']).default('mixed'),
  itemCount: z.union([z.literal(5), z.literal(8), z.literal(10)]).default(8),
  interest: z.string().max(160).default(''),
  entries: z.array(storedEntrySchema).max(2).default([]),
  answers: z.record(z.string(), z.string().max(9000)).default({}),
  submitted: z.boolean().default(false),
  avoidTopics: z.array(z.string().max(160)).max(24).default([]),
  round: z.number().int().min(1).max(999999).default(1),
  askLog: z.array(turnSchema).max(6).default([]),
});

type StudioState = z.infer<typeof studioStateSchema>;

const initialStudio: StudioState = {
  autoBooted: false,
  mode: 'mixed',
  itemCount: 8,
  interest: '',
  entries: [],
  answers: {},
  submitted: false,
  avoidTopics: [],
  round: 1,
  askLog: [],
};

export function GeneralizeStudio({
  unit,
  track,
  progress,
  ai,
  openArchive,
}: LearnProps & { openArchive?: () => void }) {
  const inferred = useMemo(
    () => inferProgressLevel(track, progress, unit.level),
    [track, progress, unit.level],
  );
  const [state, save, storageErr] = useSaved<StudioState>(
    `generalize-v1:${track}`,
    studioStateSchema,
    initialStudio,
  );
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const op = useOperation();
  const busy = !!op.pending;

  const activeLevel: Level = state.levelOverride ?? inferred.level;
  const slow = ['Pre-A1', 'A1'].includes(activeLevel);
  const reveal = state.submitted || showKey;

  const allQuestions = useMemo(
    () =>
      state.entries.flatMap((entry, eIdx) =>
        entry.set.pack.items.map((item, qIdx) => ({
          entry,
          item,
          key: `${eIdx}-${qIdx}`,
        })),
      ),
    [state.entries],
  );

  const closed = allQuestions.filter((q) => q.item.kind !== 'open');
  const correctCount = closed.filter(({ item, key }) =>
    check(item, state.answers[key] ?? ''),
  ).length;
  const answeredCount = allQuestions.filter(({ key }) => state.answers[key]?.trim()).length;

  const clips = useMemo(
    () =>
      state.entries.flatMap((entry, eIdx) => {
        if (entry.mode !== 'listening' || !entry.set.pack.source.trim()) return [];
        const first = allQuestions.findIndex((q) => q.key === `${eIdx}-0`) + 1;
        const count = entry.set.pack.items.length;
        return [
          {
            text: entry.set.pack.source,
            slow,
            questions: count === 1 ? String(first) : `${first}–${first + count - 1}`,
          },
        ];
      }),
    [state.entries, allQuestions, slow],
  );

  // Convert current generalized entries into a printable Sheet for PDF export
  const printableSheet: Sheet | null = useMemo(() => {
    if (!state.entries.length) return null;
    const all = course(track);
    const listeningAnchor =
      all.find((l) => l.level === activeLevel && l.skill === 'listening') ?? unit;
    const readingAnchor =
      all.find((l) => l.level === activeLevel && l.skill === 'reading') ?? unit;
    return {
      track,
      variant: Math.max(1, state.round % 9999),
      parts: state.entries.map((entry) => ({
        id: entry.mode === 'listening' ? listeningAnchor.id : readingAnchor.id,
        pack: packSchema.parse({
          ...entry.set.pack,
          task: `【${entry.set.genreLabel} · ${entry.set.topicTitle}】${entry.set.pack.task ?? ''}`,
        }),
        ai: entry.ai,
      })),
    };
  }, [state.entries, state.round, track, activeLevel, unit]);

  const code = useMemo(
    () => (printableSheet ? sheetId(printableSheet) : 'GEN'),
    [printableSheet],
  );

  function buildLocalFallback(mode: GenMode, round: number): StudioState['entries'] {
    const out: StudioState['entries'] = [];
    if (mode === 'listening' || mode === 'mixed') {
      const pool = scenariosForBand(activeLevel);
      const picked = pool[round % pool.length]!;
      out.push({
        mode: 'listening',
        ai: false,
        set: {
          topicTitle: picked.title,
          genreLabel: '本地多体裁长听力',
          difficultyNote: `按 ${activeLevel} 级别自动抽选的真实场景长听力（连接对话模型后可无限现编任意题材）。`,
          pack: { task: picked.task, source: picked.source, items: picked.items },
        },
      });
    }
    if (mode === 'reading' || mode === 'mixed') {
      const readings = course(track).filter(
        (l) => l.level === activeLevel && l.skill === 'reading',
      );
      const picked = readings[round % readings.length] ?? unit;
      const pack = localPart(picked, round).pack;
      out.push({
        mode: 'reading',
        ai: false,
        set: {
          topicTitle: `${picked.module} · ${picked.title}`,
          genreLabel: '本地多段阅读理解',
          difficultyNote: `按 ${activeLevel} 级别自动抽选的阅读理解（连接对话模型后可无限现编任意题材）。`,
          pack,
        },
      });
    }
    return out;
  }

  const runGenerate = useCallback(
    (useAI: boolean, skipConfirm = false) => {
      if (
        !skipConfirm &&
        !state.submitted &&
        answeredCount > 0 &&
        !window.confirm('现编全新泛化练习将开启新题组（当前题组已自动保存在「本地记录」中），继续吗？')
      )
        return;
      setError('');
      const nextRound = (state.round % 999990) + 1;
      const newSessionId = createArchiveSessionId('gen');
      const modesToRun: ('listening' | 'reading')[] =
        state.mode === 'mixed' ? ['listening', 'reading'] : [state.mode];

      if (!useAI || !ai) {
        const localEntries = buildLocalFallback(state.mode, nextRound);
        save((prev) => ({
          ...prev,
          sessionId: newSessionId,
          autoBooted: true,
          round: nextRound,
          entries: localEntries,
          answers: {},
          submitted: false,
          askLog: [],
        }));
        setShowKey(false);
        return;
      }

      void op.run(
        state.mode === 'mixed'
          ? `AI 正在按 ${activeLevel} 进度并行现编全新长听力 + 长阅读（自动存入本地记录）…`
          : state.mode === 'listening'
            ? `AI 正在按 ${activeLevel} 进度自由创作全新长听力（${state.itemCount} 题）…`
            : `AI 正在按 ${activeLevel} 进度自由创作全新多段阅读理解（${state.itemCount} 题）…`,
        async (signal) => {
          try {
            const archivedTopics = await getRecentArchivedTopics(24);
            const mergedAvoid = [...new Set([...state.avoidTopics, ...archivedTopics])].slice(-24);
            const results = await Promise.all(
              modesToRun.map((m, idx) =>
                generateGeneralizedSet(
                  {
                    level: activeLevel,
                    track,
                    mode: m,
                    itemCount: state.itemCount,
                    completedCount: inferred.completedCount,
                    weakPrompts: inferred.weakPrompts,
                    avoidTopics: mergedAvoid,
                    customInterest: state.interest.trim() || undefined,
                    seed: nextRound * 17 + idx * 31 + (Date.now() % 1000),
                  },
                  signal,
                ).then((set): { mode: 'listening' | 'reading'; set: GeneralizedSet; ai: boolean } => ({
                  mode: m,
                  set,
                  ai: true,
                })),
              ),
            );
            if (signal.aborted) return;
            const newTitles = results.map((r) => r.set.topicTitle);
            save((prev) => ({
              ...prev,
              sessionId: newSessionId,
              autoBooted: true,
              round: nextRound,
              entries: results,
              answers: {},
              submitted: false,
              askLog: [],
              avoidTopics: [...new Set([...mergedAvoid, ...newTitles])].slice(-24),
            }));
            setShowKey(false);
          } catch (err) {
            if (!signal.aborted) {
              const detail = err instanceof Error && err.message ? `（${err.message}）` : '';
              save((prev) => ({ ...prev, autoBooted: true }));
              setError(
                `未能从 AI 模型生成泛化题${detail}。请检查右上角「模型设置」，或先点「离线备用抽一组」练习。`,
              );
            }
          }
        },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeLevel,
      ai,
      answeredCount,
      inferred.completedCount,
      inferred.weakPrompts,
      op,
      save,
      state.avoidTopics,
      state.interest,
      state.itemCount,
      state.mode,
      state.round,
      state.submitted,
      track,
    ],
  );

  // Auto-generate on first open when entries are empty and AI is active (StrictMode-safe)!
  useEffect(() => {
    if (!ai || state.autoBooted || state.entries.length > 0 || busy) return;
    const timer = window.setTimeout(() => {
      runGenerate(true, true);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [ai, busy, runGenerate, state.autoBooted, state.entries.length]);

  // Auto-sync generated sets & answers to persistent Local Archive!
  useEffect(() => {
    if (!state.entries.length) return;
    const sid = state.sessionId ?? `gen-${track}-r${state.round}`;
    void saveArchiveRecord({
      id: sid,
      kind: 'generalize',
      track,
      level: activeLevel,
      skill:
        state.entries.length > 1
          ? 'mixed'
          : state.entries[0]!.mode,
      unitId: unit.id,
      unitTitle: `${activeLevel} · AI 泛化精练`,
      topicTitle: state.entries.map((e) => e.set.topicTitle).join(' ＋ '),
      genreLabel: state.entries.map((e) => e.set.genreLabel).join(' / '),
      aiGenerated: state.entries.some((e) => e.ai),
      status: state.submitted ? 'completed' : 'in_progress',
      scoreSummary: state.submitted
        ? { correct: correctCount, total: closed.length }
        : undefined,
      packs: state.entries.map((e) => ({
        ...e.set.pack,
        task: `【${e.set.genreLabel} · ${e.set.topicTitle}】${e.set.pack.task ?? ''}`,
      })),
      answers: state.answers,
    });
  }, [
    activeLevel,
    closed.length,
    correctCount,
    state.answers,
    state.entries,
    state.round,
    state.sessionId,
    state.submitted,
    track,
    unit.id,
  ]);

  function submitPaper() {
    if (state.submitted || busy) return;
    recordActivity({
      language: 'en',
      kind: 'paper',
      title: `AI 泛化精练 · ${activeLevel} · ${state.entries.map((e) => e.set.topicTitle).join(' / ')}`,
      items: allQuestions.map(({ item, key }) => {
        const student = state.answers[key]?.trim() ?? '';
        return {
          prompt: item.prompt,
          student,
          expected: item.answer,
          correct: check(item, student),
          teacher: item.why,
        };
      }),
    });
    save((prev) => ({ ...prev, submitted: true }));
  }

  function askTutorAboutSet(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy || !state.entries.length) return;
    setError('');
    const primaryEntry = state.entries[0]!;
    void op.run('外教正在结合本篇语篇为你拆解…', async (signal) => {
      try {
        const advice = await askForAdvice(
          {
            track,
            id: unit.id,
            variant: Math.max(1, state.round % 9999),
            pack: primaryEntry.set.pack,
            index: 0,
            answer: q,
            ask: true,
            history: state.askLog.slice(-4),
          },
          signal,
        );
        if (signal.aborted) return;
        const turn: Turn = { student: q, advice, ask: true, ai: true };
        save((prev) => ({ ...prev, askLog: [...prev.askLog, turn].slice(-6) }));
        setQuestion('');
      } catch {
        if (!signal.aborted) setError('追问需要连接对话模型，请检查模型设置。');
      }
    });
  }

  function exportPdf(teacher: boolean) {
    if (!printableSheet || busy) return;
    setError('');
    void op.run('正在导出 A4 泛化真题卷…', async (signal) => {
      try {
        const { downloadSheet } = await import('./pdf');
        await downloadSheet(printableSheet, teacher, signal);
      } catch {
        if (!signal.aborted) setError('未能导出 PDF，请稍后重试。');
      }
    });
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.bar}>
          <h3>
            AI 开放世界泛化精练{' '}
            <small>
              无需预设场景 · 自动按进度（{inferred.level} · 已学 {inferred.completedCount} 课）现编全新听读
            </small>
          </h3>
        </div>

        <div className={styles.inline}>
          <select
            aria-label="泛化训练难度"
            value={activeLevel}
            disabled={busy}
            onChange={(e) =>
              save((prev) => ({ ...prev, levelOverride: e.target.value as Level }))
            }
          >
            {levels.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl} · {stages[lvl]}
                {lvl === inferred.level ? '（当前进度）' : ''}
              </option>
            ))}
          </select>

          <select
            aria-label="泛化训练类型"
            value={state.mode}
            disabled={busy}
            onChange={(e) =>
              save((prev) => ({ ...prev, mode: e.target.value as GenMode }))
            }
          >
            <option value="mixed">长听力 + 阅读理解（综合泛化）</option>
            <option value="listening">纯长听力泛化（随机真实体裁）</option>
            <option value="reading">纯阅读理解泛化（多段长文）</option>
          </select>

          <select
            aria-label="单篇题量"
            value={state.itemCount}
            disabled={busy}
            onChange={(e) =>
              save((prev) => ({
                ...prev,
                itemCount: Number(e.target.value) as 5 | 8 | 10,
              }))
            }
          >
            <option value={5}>单篇 5 题（快练）</option>
            <option value={8}>单篇 8 题（标准真题组）</option>
            <option value={10}>单篇 10 题（满配长篇）</option>
          </select>
        </div>

        <div className={styles.inline}>
          <input
            aria-label="可选话题方向"
            className={styles.tileInputFallback}
            placeholder="可选：留空 = AI 完全自由选材（推荐）；也可随手填兴趣词，如 航天 / 消费维权 / 睡眠"
            maxLength={120}
            value={state.interest}
            disabled={busy}
            onChange={(e) => save((prev) => ({ ...prev, interest: e.target.value }))}
          />
        </div>

        <div className={styles.inline}>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || !ai}
            onClick={() => runGenerate(true)}
            title={ai ? '由 AI 根据当前级别即时创作全新题材长听力和/或长阅读' : '请先在顶部切换为 AI 私教并配置模型'}
          >
            <Sparkles size={15} />
            {state.entries.length ? 'AI 再编一组全新泛化题' : 'AI 现编一组泛化题'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => runGenerate(false)}
          >
            <Shuffle size={15} /> 离线备用抽一组
          </button>
          {openArchive && (
            <button type="button" onClick={openArchive}>
              <Bookmark size={15} /> 查看本地记录
            </button>
          )}
          {printableSheet && (
            <>
              <button type="button" disabled={busy} onClick={() => exportPdf(false)}>
                <Download size={15} /> 学生卷 PDF
              </button>
              <button type="button" disabled={busy} onClick={() => exportPdf(true)}>
                <Download size={15} /> 解析 PDF
              </button>
            </>
          )}
        </div>

        <small>
          已自动记录最近 {state.avoidTopics.length} 个已练题材用于排重，保证每次生成的长听力与阅读理解都是全新内容。
          {!ai && ' 当前处于「本地带练」模式，切回右上角「AI 私教」即可启用无限自由现编。'}
        </small>

        <Pending operation={op} />
        {storageErr && <small role="alert">浏览器存储空间受限，当前练习仅在页面内有效。</small>}
        {error && (
          <p className={styles.notice} role="alert">
            {error}
          </p>
        )}
      </section>

      {state.entries.length > 0 && (
        <section className={styles.card}>
          <div className={styles.bar}>
            <h3>
              第 {state.round} 组泛化实战{' '}
              <small>
                共 {allQuestions.length} 题 ·{' '}
                {state.entries.some((e) => e.ai) ? 'AI 实时现编' : '本地随机抽取'}
              </small>
            </h3>
            {!state.submitted && (
              <button type="button" disabled={busy} onClick={() => setShowKey((v) => !v)}>
                {showKey ? '回到答题' : '查看解析与原文'}
              </button>
            )}
          </div>

          {clips.length > 0 && <ListeningTest key={code} code={code} clips={clips} />}

          {state.submitted && (
            <div className={styles.summary} role="status">
              <strong>
                本次泛化客观题答对 {correctCount} / {closed.length}（
                {closed.length ? Math.round((correctCount / closed.length) * 100) : 0}%）
              </strong>
              <p>所有长听力原文、阅读定位依据与干扰项排雷说明已全部展开。</p>
              <div className={styles.inline}>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy}
                  onClick={() => runGenerate(ai)}
                >
                  <RefreshCw size={15} /> 马上再来一组全新泛化题
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => save((prev) => ({ ...prev, answers: {}, submitted: false }))}
                >
                  重做本组
                </button>
              </div>
            </div>
          )}

          {state.entries.map((entry, eIdx) => (
            <section className={styles.part} key={`${state.round}-${eIdx}`}>
              <div className={styles.eyebrow}>
                {entry.mode === 'listening' ? <Headphones size={16} /> : <BookOpen size={16} />}
                {activeLevel} · {entry.set.genreLabel} · {entry.set.topicTitle}
              </div>
              <small>{entry.set.difficultyNote}</small>
              {entry.set.pack.task && <p className={styles.task}>{entry.set.pack.task}</p>}

              {entry.mode === 'listening' ? (
                <div className={styles.listening}>
                  {reveal ? (
                    <details open>
                      <summary>查看本段长听力完整录音稿</summary>
                      <p lang="en">{entry.set.pack.source}</p>
                    </details>
                  ) : (
                    <small>盲听作答中：请点击上方「播放听力」连续作答，交卷后自动展开录音原文。</small>
                  )}
                </div>
              ) : (
                <div className={styles.passage} lang="en">
                  {entry.set.pack.source}
                </div>
              )}

              {entry.set.pack.items.map((q, qIdx) => {
                const key = `${eIdx}-${qIdx}`;
                const n = allQuestions.findIndex((item) => item.key === key) + 1;
                const val = state.answers[key] ?? '';
                return (
                  <div className={styles.row} key={key}>
                    <p className={styles.prompt}>
                      {n}. {q.prompt}
                    </p>
                    <ResponseField
                      item={q}
                      unit={{ ...unit, level: activeLevel, skill: entry.mode }}
                      value={val}
                      change={(nextVal) =>
                        save((prev) => ({
                          ...prev,
                          answers: { ...prev.answers, [key]: nextVal },
                        }))
                      }
                      disabled={reveal || busy}
                      id={`泛化第 ${n} 题答案`}
                    />
                    {reveal && (
                      <div className={styles.explain}>
                        {state.submitted &&
                          q.kind !== 'open' &&
                          (check(q, val) ? (
                            <b className={styles.yes}>正确　</b>
                          ) : (
                            <b className={styles.no}>{val ? '答错' : '未答'}　</b>
                          ))}
                        <strong>答案　{q.answer}</strong>
                        <p>{q.why}</p>
                        <DistractorBreakdown item={q} selected={val} />
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}

          {!reveal && (
            <div className={styles.bar}>
              <small>
                已答 {answeredCount} / {allQuestions.length}
              </small>
              <button
                type="button"
                className={styles.primary}
                disabled={busy || !answeredCount}
                onClick={submitPaper}
              >
                交卷批改并展开原文解析
              </button>
            </div>
          )}

          {ai && (
            <form className={styles.ask} onSubmit={askTutorAboutSet}>
              <input
                aria-label="向 AI 外教追问本篇长难句或题目"
                placeholder="对刚才的听力/阅读有疑问？随时问外教（如：第 3 题为什么不能选 B？帮我拆解第二段最后一句）"
                maxLength={600}
                value={question}
                disabled={busy}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button type="submit" disabled={busy || !question.trim()}>
                <MessageCircle size={15} /> 问外教
              </button>
            </form>
          )}
          {state.askLog.map((t, idx) => (
            <Feedback key={idx} turn={t} />
          ))}
        </section>
      )}
    </>
  );
}
