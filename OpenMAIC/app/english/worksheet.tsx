'use client';
import { recordActivity } from '@/lib/teacher-activity';
import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Download, RefreshCw, Sparkles } from 'lucide-react';
import { z } from 'zod';
import { course, skills } from '@/lib/english-classroom/course';
import {
  createArchiveSessionId,
  getRecentArchivedSources,
  saveArchiveRecord,
} from '@/lib/english-classroom/archive';
import {
  check,
  examBlueprints,
  examTargetCounts,
  localPart,
  localSheet,
  offlineAdvice,
  record,
  scopes,
  selectLessons,
  sheetId,
  storedSheet,
  type ExamBlueprint,
  type ExamTargetCount,
  type Progress,
  type Scope,
  type Sheet,
  type Turn,
} from '@/lib/english-classroom/practice';
import type { LearnProps } from './room';
import { ListeningTest } from './listening-test';
import { useExercisePicker } from './exercise-picker';
import type { Comprehension } from '@/lib/english-classroom/ielts';
import {
  askForAdvice,
  Clock,
  DistractorBreakdown,
  Feedback,
  Listen,
  Material,
  Pending,
  newExercise,
  ResponseField,
  MatchingOptions,
  turnSchema,
  useOperation,
  useSaved,
} from './tools';
import styles from './room.module.css';

const schema = z.object({
  sessionId: z.string().max(120).optional(),
  sheet: storedSheet,
  scope: z.enum(scopes),
  blueprint: z.enum(examBlueprints).default('default'),
  targetCount: z
    .union([z.literal(8), z.literal(16), z.literal(24)])
    .optional(),
  answers: z.record(z.string(), z.string().max(9000)),
  submitted: z.boolean(),
  feedback: z.record(z.string(), turnSchema),
  notice: z.string(),
});

function blank(
  sheet: Sheet,
  scope: Scope,
  blueprint: ExamBlueprint = 'default',
  targetCount?: ExamTargetCount,
  notice = '',
  sessionId?: string,
): z.infer<typeof schema> {
  return {
    sessionId,
    sheet,
    scope,
    blueprint,
    targetCount,
    answers: {},
    submitted: false,
    feedback: {},
    notice,
  };
}

export function Worksheet({
  unit,
  track,
  progress,
  update,
  ai,
  openArchive,
}: LearnProps & { openArchive?: () => void }) {
  const [state, save, storageError] = useSaved<z.infer<typeof schema>>(
    `sheet-v2:${unit.exam ? track : 'foundation'}:${unit.id}`,
    schema,
    blank(localSheet(track, [unit], 1), 'current'),
  );
  const [scope, setScope] = useState<Scope>(state.scope);
  const [blueprint, setBlueprint] = useState<ExamBlueprint>(state.blueprint ?? 'default');
  const [targetCount, setTargetCount] = useState<ExamTargetCount | undefined>(
    state.targetCount,
  );
  const [error, setError] = useState('');
  const op = useOperation();
  const picker = useExercisePicker('paper');
  const { answers, sheet, feedback, submitted } = state;
  const code = useMemo(() => sheetId(sheet), [sheet]);
  const lessons = course(track);
  const selected = selectLessons(track, unit.id, scope, progress, blueprint, targetCount);
  const parts = sheet.parts.map((p) => ({ ...p, lesson: lessons.find((l) => l.id === p.id)! }));
  const questions = parts.flatMap((p, i) =>
    p.pack.items.map((item, j) => ({ item, key: i + '-' + j })),
  );
  const clips = parts.flatMap(({ lesson, pack }, i) => {
    const isListeningPack =
      (pack.exercise?.mode ?? lesson.skill) === 'listening' && Boolean(pack.source.trim());
    if (!isListeningPack) return [];
    const first = questions.findIndex((q) => q.key === i + '-0') + 1;
    return [
      {
        text: pack.source,
        slow: ['Pre-A1', 'A1'].includes(lesson.level),
        questions:
          pack.items.length === 1 ? String(first) : `${first}–${first + pack.items.length - 1}`,
      },
    ];
  });
  const closed = questions.filter((q) => q.item.kind !== 'open');
  const correct = closed.filter(({ item, key }) => check(item, answers[key] ?? '')).length;
  const completed = questions.filter(({ key }) => answers[key]?.trim()).length;
  const [showKey, show] = useState(false);
  const grading = op.pending === '正在批改开放题…';
  const reveal = submitted || showKey;
  const busy = !!op.pending;

  function generate(useAI: boolean) {
    if (
      !submitted &&
      completed &&
      !window.confirm('现编新卷会开启新记录（当前试卷已自动保存在「本地记录」中），继续吗？')
    )
      return;
    const variant = (sheet.variant % 9999) + 1;
    const newSessionId = createArchiveSessionId(`sheet-${unit.id}`);
    setError('');

    if (!useAI) {
      const nextLocal = localSheet(track, selected, variant);
      save(blank(nextLocal, scope, blueprint, targetCount, '', newSessionId));
      show(false);
      return;
    }

    void op.run('AI 正在按所选题型组卷…', async (signal) => {
      let fallback = 0;
      const generated: Comprehension[] = [];
      const next: Sheet = { track, variant, parts: [] };
      const archivedSources = await getRecentArchivedSources(undefined, 4);
      const usedSources: string[] = [...archivedSources];
      const perPartTarget = targetCount
        ? Math.max(4, Math.min(10, Math.ceil(targetCount / Math.max(1, selected.length))))
        : 6;

      for (const [idx, lesson] of selected.entries()) {
        if (signal.aborted) return;
        const previousPack = sheet.parts.find((p) => p.id === lesson.id)?.pack;
        if (previousPack?.source) usedSources.push(previousPack.source);
        const mode =
          blueprint === 'long_reading'
            ? 'reading'
            : blueprint === 'long_listening'
              ? 'listening'
              : blueprint === 'use_of_english'
                ? 'writing'
                : lesson.skill;
        const exercise =
          mode === 'reading' || mode === 'listening'
            ? picker.next(mode, generated.filter((skill) => skill === mode).length)
            : undefined;
        try {
          const pack = await newExercise(
            track,
            lesson.id,
            ((variant + idx - 1) % 9999) + 1,
            progress,
            signal,
            previousPack,
            {
              freeExam: true,
              blueprint,
              exercise,
              itemCount: lesson.minWords && blueprint === 'default' ? undefined : perPartTarget,
              avoidSources: usedSources,
            },
          );
          if (pack.source) usedSources.push(pack.source);
          if (exercise) generated.push(exercise.mode);
          next.parts.push({ id: lesson.id, pack, ai: true });
          continue;
        } catch {
          fallback++;
        }
        const localFallback = localPart(lesson, variant + idx);
        if (localFallback.pack.source) usedSources.push(localFallback.pack.source);
        next.parts.push(localFallback);
      }
      if (signal.aborted) return;
      picker.advance(generated);
      save(
        blank(
          next,
          scope,
          blueprint,
          targetCount,
          fallback
            ? `有 ${fallback} 个题组未连通模型或未通过真题质检，已用离线备用题补齐，备用题不限定题型。`
            : '',
          newSessionId,
        ),
      );
      show(false);
    });
  }

  // Auto-save AI-generated or attempted sheets to persistent Local Archive!
  useEffect(() => {
    if (!sheet.parts.some((p) => p.ai) && completed === 0 && !submitted) return;
    const sid = state.sessionId ?? `sheet-${unit.id}-${code}`;
    void saveArchiveRecord({
      id: sid,
      kind: 'worksheet',
      track,
      level: unit.level,
      skill: sheet.parts.length > 1 ? 'mixed' : (sheet.parts[0].pack.exercise?.mode ?? unit.skill),
      unitId: unit.id,
      unitTitle: `${unit.module} · ${unit.title}`,
      topicTitle: `${unit.title} · 套卷 #${code}`,
      genreLabel: sheet.parts.some((p) => p.ai) ? 'AI 实时现编套卷' : '离线备用套卷',
      aiGenerated: sheet.parts.some((p) => p.ai),
      status: submitted ? 'completed' : 'in_progress',
      scoreSummary: submitted ? { correct, total: closed.length } : undefined,
      packs: sheet.parts.map((p) => p.pack),
      answers,
    });
  }, [
    answers,
    closed.length,
    code,
    completed,
    correct,
    sheet.parts,
    state.sessionId,
    submitted,
    track,
    unit.id,
    unit.level,
    unit.module,
    unit.skill,
    unit.title,
  ]);

  function submit() {
    if (submitted || busy) return;
    setError('');
    const local: Record<string, Turn> = {};
    const open = parts.flatMap(({ lesson, pack }, i) =>
      pack.items.flatMap((item, j) => {
        const key = i + '-' + j;
        const student = answers[key]?.trim();
        if (!student || item.kind !== 'open') return [];
        local[key] = {
          student,
          advice: offlineAdvice(lesson, item, student),
          ai: false,
          ask: false,
        };
        return [{ key, id: lesson.id, pack, index: j, answer: student }];
      }),
    );
    function graded(result: Record<string, Turn>) {
      let next: Progress = progress;
      for (const [i, p] of parts.entries()) {
        const missed = p.pack.items
          .filter((item, j) => {
            const key = i + '-' + j;
            const student = answers[key]?.trim();
            return (
              !student ||
              (item.kind === 'open' ? result[key]?.advice.review : !check(item, student))
            );
          })
          .map((item) => item.prompt);
        next = record(next, p.id, !!missed.length, false, missed);
      }
      return next;
    }
    function log(result: Record<string, Turn>) {
      recordActivity({
        language: 'en',
        kind: 'paper',
        title: [unit.module, unit.title, code].join(' · '),
        items: questions.map(({ item, key }) => {
          const student = answers[key]?.trim() ?? '';
          const advice = result[key]?.advice;
          return {
            prompt: item.prompt,
            student,
            expected: item.answer,
            correct: check(item, student),
            teacher: advice
              ? [advice.tip, advice.example, advice.followUp].filter(Boolean).join('\n')
              : item.why,
          };
        }),
      });
    }
    update(graded(local));
    save({ ...state, submitted: true, feedback: local });
    if (!ai || !open.length) return log(local);
    void op.run('正在批改开放题…', async (signal) => {
      const result = { ...local };
      let offline = false;
      for (const { key, ...data } of open) {
        try {
          const advice = await askForAdvice(
            {
              ...data,
              track,
              variant: sheet.variant,
              ask: false,
              history: [],
            },
            signal,
          );
          result[key] = { ...local[key], ai: true, advice };
        } catch {
          offline = true;
        }
        if (signal.aborted) return log(local);
      }
      update(graded(result));
      save((prev) => ({
        ...prev,
        feedback: result,
        notice: offline ? '部分开放题采用本地自检。未给出雅思分数。' : prev.notice,
      }));
      log(result);
    });
  }

  function pdf(teacher: boolean) {
    setError('');
    void op.run('正在导出 A4 试卷…', async (signal) => {
      try {
        const { downloadSheet } = await import('./pdf');
        await downloadSheet(sheet, teacher, signal);
      } catch {
        if (!signal.aborted) setError('未能导出 PDF，请检查字体资源后再试。');
      }
    });
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.bar}>
          <h3>真题组卷与自由出题</h3>
          <div className={styles.inline}>
            <select
              aria-label="出题范围"
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
              disabled={busy}
            >
              <option value="current">本课专项</option>
              <option value="module">单元综合 · 各技能一课</option>
              <option value="weak">薄弱点优先</option>
              <option value="review">本课与已练前课</option>
            </select>
            <select
              aria-label="题型卷面"
              value={blueprint}
              onChange={(e) => setBlueprint(e.target.value as ExamBlueprint)}
              disabled={busy}
            >
              <option value="default">跟随课型配置</option>
              <option value="exam_mix">听读综合卷（加量可含其他技能）</option>
              <option value="long_reading">阅读理解长文专项（多段多题）</option>
              <option value="long_listening">长听力多题专项（独立音频不复用）</option>
              <option value="use_of_english">高混淆完形与句法专项</option>
            </select>
            <select
              aria-label="目标题量"
              value={targetCount ?? ''}
              onChange={(e) =>
                setTargetCount(
                  e.target.value ? (Number(e.target.value) as ExamTargetCount) : undefined,
                )
              }
              disabled={busy}
            >
              <option value="">标准组（单篇 4–6 题）</option>
              {examTargetCounts.map((cnt) => (
                <option key={cnt} value={cnt}>
                  {cnt === 8
                    ? '精练卷（约 8 题）'
                    : cnt === 16
                      ? '进阶卷（约 16 题）'
                      : '模考大卷（约 24+ 题）'}
                </option>
              ))}
            </select>
          </div>
        </div>
        {ai &&
          blueprint !== 'use_of_english' &&
          (['listening', 'reading'] as const)
            .filter((mode) => selected.some((l) => l.skill === mode))
            .map((mode) => picker.controls(mode, busy))}
        <p className={styles.meta}>
          {scope === 'weak' && !selected.some((l) => progress[l.id]?.review)
            ? '暂时没有待巩固的前课，先围绕当前单元组卷。'
            : '下次组卷覆盖　' + selected.map((l) => l.title).join(' · ')}
        </p>
        <div className={styles.inline}>
          {ai && (
            <button className={styles.primary} onClick={() => generate(true)} disabled={busy}>
              <Sparkles size={15} />
              AI 自由出真题
            </button>
          )}
          <button onClick={() => generate(false)} disabled={busy}>
            <RefreshCw size={15} />
            本地换卷
          </button>
          <button disabled={busy} onClick={() => pdf(false)}>
            <Download size={15} />
            学生卷 PDF
          </button>
          <button disabled={busy} onClick={() => pdf(true)}>
            <Download size={15} />
            解析 PDF
          </button>
          {openArchive && (
            <button type="button" onClick={openArchive}>
              <Bookmark size={15} />
              查看本地记录
            </button>
          )}
        </div>
        <small>材料和题型在下一次 AI 组卷时生效。可导出学生卷、解析卷和整卷听力 WAV。</small>
        <Pending operation={op} />
        {storageError && <p role="alert">当前浏览器无法保存答卷。</p>}
        {error && <p role="alert">{error}</p>}
        {state.notice && (
          <p className={styles.notice} role="status">
            {state.notice}
          </p>
        )}
      </section>
      <section className={styles.card}>
        <div className={styles.bar}>
          <h3>
            第 {sheet.variant} 卷{' '}
            <small>
              {questions.length} 题　
              {parts.some((p) => p.ai) ? 'AI 原创真题卷' : '本地高混淆真题卷'}
            </small>
          </h3>
          {!submitted && (
            <button disabled={busy} onClick={() => show((v) => !v)}>
              {showKey ? '回到答题' : '查看解析'}
            </button>
          )}
        </div>
        {clips.length > 0 && <ListeningTest key={code} code={code} clips={clips} />}
        {submitted && (
          <div className={styles.summary} role="status">
            {closed.length > 0 && (
              <strong>
                客观题答对 {correct} / {closed.length}
              </strong>
            )}
            {closed.length < questions.length && (
              <p>开放题提供示范和私教批改建议，不计入客观题得分。</p>
            )}
            <p>
              未答 {questions.length - completed} 题　
              {grading ? '客观题已判分，正在整理开放题反馈。' : '已更新对应课次的复习建议。'}
            </p>
            <button
              disabled={busy}
              onClick={() => save(blank(sheet, state.scope, state.blueprint, state.targetCount))}
            >
              重做本卷
            </button>
          </div>
        )}
        {parts.map(({ lesson, pack }, i) => {
          const effectiveUnit = pack.exercise
            ? { ...lesson, skill: pack.exercise.mode, exam: undefined, minWords: undefined }
            : lesson;
          return (
            <section className={styles.part} key={sheet.variant + '-' + lesson.id + '-' + i}>
              <div className={styles.eyebrow}>
                {effectiveUnit.level} · 第 {effectiveUnit.number} 课 · {skills[effectiveUnit.skill]}
                　{effectiveUnit.module} · {effectiveUnit.title}
              </div>
              <p className={styles.task}>{pack.task ?? effectiveUnit.task}</p>
              <Material
                unit={effectiveUnit}
                source={pack.source}
                show={reveal}
                paper
                useLessonInstruction={!pack.exercise}
              />
              {!reveal && <Clock unit={effectiveUnit} />}
              <MatchingOptions item={pack.items[0]} />
              {pack.items.map((q, j) => {
                const key = i + '-' + j;
                const n = questions.findIndex((v) => v.key === key) + 1;
                const value = answers[key] ?? '';
                return (
                  <div className={styles.row} key={key}>
                    <p className={styles.prompt}>
                      {n}. {q.prompt}
                    </p>
                    {effectiveUnit.skill === 'speaking' &&
                      (pack.source || !/\p{Script=Han}/u.test(q.prompt)) && (
                        <Listen
                          text={pack.source || q.prompt}
                          label={pack.source ? '听材料' : '听问题'}
                        />
                      )}
                    <ResponseField
                      item={q}
                      unit={effectiveUnit}
                      value={value}
                      change={(s) => save({ ...state, answers: { ...answers, [key]: s } })}
                      disabled={reveal || busy}
                      id={`第 ${n} 题答案`}
                    />
                    {reveal && (
                      <div className={styles.explain}>
                        {submitted &&
                          q.kind !== 'open' &&
                          (check(q, value) ? (
                            <b className={styles.yes}>正确　</b>
                          ) : (
                            <b className={styles.no}>{value ? '答错' : '未答'}　</b>
                          ))}
                        <strong>
                          {q.kind === 'open' ? '参考思路' : '答案'}　{q.answer}
                        </strong>
                        {feedback[key] ? <Feedback turn={feedback[key]} /> : <p>{q.why}</p>}
                        <DistractorBreakdown item={q} selected={value} />
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
        {!reveal && (
          <div className={styles.bar}>
            <small>
              已答 {completed} / {questions.length}　未答题将标为待复习
            </small>
            <button className={styles.primary} disabled={busy || !completed} onClick={submit}>
              交卷批改
            </button>
          </div>
        )}
      </section>
    </>
  );
}
