'use client';
import { recordActivity } from '@/lib/teacher-activity';
import { useMemo, useState } from 'react';
import { Download, RefreshCw, Sparkles } from 'lucide-react';
import { z } from 'zod';
import { course, skills } from '@/lib/english-classroom/course';
import {
  check,
  localPart,
  localSheet,
  offlineAdvice,
  record,
  scopes,
  selectLessons,
  sheetId,
  storedSheet,
  type Progress,
  type Scope,
  type Sheet,
  type Turn,
} from '@/lib/english-classroom/practice';
import type { LearnProps } from './room';
import { ListeningTest } from './listening-test';
import {
  askForAdvice,
  Clock,
  Feedback,
  Listen,
  Material,
  Pending,
  newExercise,
  ResponseField,
  turnSchema,
  useOperation,
  useSaved,
} from './tools';
import styles from './room.module.css';

const schema = z.object({
  sheet: storedSheet,
  scope: z.enum(scopes),
  answers: z.record(z.string(), z.string().max(9000)),
  submitted: z.boolean(),
  feedback: z.record(z.string(), turnSchema),
  notice: z.string(),
});
function blank(sheet: Sheet, scope: Scope, notice = ''): z.infer<typeof schema> {
  return { sheet, scope, answers: {}, submitted: false, feedback: {}, notice };
}
export function Worksheet({ unit, track, progress, update, ai }: LearnProps) {
  const [state, save, storageError] = useSaved<z.infer<typeof schema>>(
    `sheet:${unit.exam ? track : 'foundation'}:${unit.id}`,
    schema,
    blank(localSheet(track, [unit], 1), 'current'),
  );
  const [scope, setScope] = useState<Scope>(state.scope);
  const [error, setError] = useState('');
  const op = useOperation();
  const { answers, sheet, feedback, submitted } = state;
  const code = useMemo(() => sheetId(sheet), [sheet]);
  const lessons = course(track);
  const selected = selectLessons(track, unit.id, scope, progress);
  const parts = sheet.parts.map((p) => ({ ...p, lesson: lessons.find((l) => l.id === p.id)! }));
  const questions = parts.flatMap((p, i) =>
    p.pack.items.map((item, j) => ({ item, key: i + '-' + j })),
  );
  const clips = parts.flatMap(({ lesson, pack }, i) => {
    if (lesson.skill !== 'listening') return [];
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
    if (!submitted && completed && !window.confirm('重新出卷会清空本卷作答，继续吗？')) return;
    const variant = (sheet.variant % 9999) + 1;
    setError('');
    void op.run('正在准备练习卷…', async (signal) => {
      let fallback = 0;
      const next: Sheet = { track, variant, parts: [] };
      for (const lesson of selected) {
        if (signal.aborted) return;
        if (useAI) {
          try {
            const pack = await newExercise(
              track,
              lesson.id,
              variant,
              progress,
              signal,
              sheet.parts.find((p) => p.id === lesson.id)?.pack,
            );
            next.parts.push({ id: lesson.id, pack, ai: true });
            continue;
          } catch {
            fallback++;
          }
        }
        next.parts.push(localPart(lesson, variant));
      }
      if (signal.aborted) return;
      save(
        blank(
          next,
          scope,
          fallback ? `有 ${fallback} 组未连接模型或未通过题型与词汇检查，已用本地题补齐。` : '',
        ),
      );
      show(false);
    });
  }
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
    // Commit every local result before starting the optional open-answer review.
    // A cancelled request or a reload must not discard a submitted paper.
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
      // Recalculate from the pre-submit snapshot so this counts as one attempt.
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
          <h3>出题范围</h3>
          <select
            aria-label="出题范围"
            value={scope}
            onChange={(e) => setScope(e.target.value as Scope)}
            disabled={busy}
          >
            <option value="current">本课专项</option>
            <option value="module">单元复习 · 各技能一课</option>
            <option value="weak">薄弱点优先</option>
            <option value="review">本课与已练前课</option>
          </select>
        </div>
        <p className={styles.meta}>
          {scope === 'weak' && !selected.some((l) => progress[l.id]?.review)
            ? '暂时没有待巩固的前课，先练本课。'
            : '下次出卷　' + selected.map((l) => l.title).join(' · ')}
        </p>
        <div className={styles.inline}>
          {ai && (
            <button className={styles.primary} onClick={() => generate(true)} disabled={busy}>
              <Sparkles size={15} />
              AI 出题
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
        </div>
        <small>
          {scope === 'module'
            ? '包含本课和本单元已练过的其他技能，每种技能取最近一课。'
            : '本地题按情境轮换。'}
          PDF 取自下方当前试卷，听力原文收在解析中。
        </small>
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
              {questions.length} 题　{parts.some((p) => p.ai) ? '含 AI 原创题' : '本地练习'}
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
              <p>开放题提供示范和自检建议，不计入客观题得分。</p>
            )}
            <p>
              未答 {questions.length - completed} 题　
              {grading ? '客观题已判分，正在整理开放题反馈。' : '已更新对应课次的复习建议。'}
            </p>
            <button disabled={busy} onClick={() => save(blank(sheet, state.scope))}>
              重做本卷
            </button>
          </div>
        )}
        {parts.map(({ lesson, pack }, i) => (
          <section className={styles.part} key={sheet.variant + '-' + lesson.id}>
            <div className={styles.eyebrow}>
              {lesson.level} · 第 {lesson.number} 课 · {skills[lesson.skill]}　{lesson.module} ·{' '}
              {lesson.title}
            </div>
            <p className={styles.task}>{pack.task ?? lesson.task}</p>
            <Material unit={lesson} source={pack.source} show={reveal} paper />
            {!reveal && <Clock unit={lesson} />}
            {pack.items.map((q, j) => {
              const key = i + '-' + j;
              const n = questions.findIndex((v) => v.key === key) + 1;
              const value = answers[key] ?? '';
              return (
                <div className={styles.row} key={key}>
                  <p className={styles.prompt}>
                    {n}. {q.prompt}
                  </p>
                  {lesson.skill === 'speaking' &&
                    (pack.source || !/\p{Script=Han}/u.test(q.prompt)) && (
                      <Listen
                        text={pack.source || q.prompt}
                        label={pack.source ? '听材料' : '听问题'}
                      />
                    )}
                  <ResponseField
                    item={q}
                    unit={lesson}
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
