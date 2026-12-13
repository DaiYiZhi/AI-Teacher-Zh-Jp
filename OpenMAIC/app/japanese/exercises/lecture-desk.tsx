'use client';
import { classroomMount } from '@/lib/classroom-path';
import { recordActivity } from '@/lib/teacher-activity';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  FilePenLine,
  Loader2,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { askTeacher } from '@/lib/japanese-classroom/client';
import {
  questionLabels,
  type LectureConfig,
  type LecturePaper,
  type LectureQuestion,
} from '@/lib/japanese-classroom/lecture-exercises';
import { checkAnswer } from '@/lib/japanese-classroom/study';
import type { Edition } from '@/lib/japanese-classroom/lecture-pdf';
import styles from './lecture.module.css';

type Unit = { id: string; level: string; title: string; parts: number };
type Engine = 'ai' | 'local';
type Generated = { paper: LecturePaper; notice: string };

export function LectureDesk({
  shared = false,
  initial,
  units,
  initialNotice,
}: {
  initial: LecturePaper;
  shared?: boolean;
  units: Unit[];
  initialNotice: string;
}) {
  const [draft, setDraft] = useState(initial.config);
  const [paper, setPaper] = useState(initial);
  const [busy, setBusy] = useState<Engine>();
  const [exporting, setExporting] = useState<Edition>();
  const [pdfError, setPdfError] = useState('');
  const [notice, setNotice] = useState(initialNotice);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const sheet = useRef<HTMLElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const unit = units.find((u) => u.id === draft.unitId)!;
  const { config, questions, reviewCount, aiCount } = paper;
  const total = questions.length;
  const completed = Object.values(answers).filter((s) => s.trim()).length;
  const correct = questions.map((q, i) => checkAnswer(q, answers[i] ?? ''));
  const score = correct.filter(Boolean).length;
  const reveal = submitted || keyVisible;
  const current = (q: LectureQuestion) => q.unitId === config.unitId && q.part === config.part;

  function reset() {
    setAnswers({});
    setSubmitted(false);
    setKeyVisible(false);
  }

  async function download(edition: Edition) {
    setExporting(edition);
    setPdfError('');
    try {
      const { downloadLecture } = await import('./lecture-download');
      await downloadLecture(paper, edition);
    } catch (error) {
      setPdfError(
        error instanceof Error && /[\u4e00-\u9fff]/u.test(error.message)
          ? error.message
          : 'PDF 导出失败，请重试或使用浏览器打印。',
      );
    } finally {
      setExporting(undefined);
    }
  }

  async function generate(engine: Engine, settings: LectureConfig) {
    if (pending.current) return;
    if (completed && !submitted && !window.confirm('重新出卷会清空本卷作答，继续吗？')) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy(engine);
    setNotice('');
    setPdfError('');
    try {
      const result = await askTeacher<Generated>(
        'lecture',
        { ...settings, engine },
        AbortSignal.any([ctl.signal, AbortSignal.timeout(120000)]),
      );
      if (ctl.signal.aborted) return;
      setPaper(result.paper);
      setDraft(settings);
      setNotice(result.notice);
      const query = new URLSearchParams({
        unitId: settings.unitId,
        part: String(settings.part),
        scope: settings.scope,
        count: String(settings.count),
        variant: String(settings.variant),
        engine: result.paper.aiCount ? 'ai' : 'local',
      });
      window.history.replaceState(null, '', '?' + query.toString());
      reset();
      sheet.current?.scrollIntoView({ block: 'start' });
    } catch (err) {
      if (!ctl.signal.aborted) setNotice(err instanceof Error ? err.message : '组卷失败，请重试。');
    } finally {
      pending.current = null;
      setBusy(undefined);
    }
  }

  function submit() {
    if (!submitted)
      recordActivity({
        language: 'ja',
        kind: 'paper',
        title: config.unitId + ' · 第 ' + config.part + ' 课 · 大课习题',
        items: questions.map((q, i) => ({
          prompt: [q.prompt.ja, q.prompt.zh].join(' '),
          student: answers[i] ?? '',
          expected: q.accept.join(' / '),
          correct: correct[i],
          teacher: q.explanation,
        })),
      });
    setSubmitted(true);
    sheet.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <div className={styles.room} lang="zh-CN" data-key={keyVisible}>
      <header className={styles.header}>
        <div>
          <Link href={(shared ? classroomMount : '') + '/japanese'} prefetch={false}>
            <ArrowLeft size={16} /> 日语课堂
          </Link>
          <h1>大课习题</h1>
          <div className={styles.downloads} aria-busy={!!exporting}>
            <button
              className={styles.primary}
              disabled={!!busy || !!exporting}
              onClick={() => void download('student')}
              title="下载 A4 空白学生卷，末页附答题卡"
            >
              {exporting === 'student' ? (
                <Loader2 className="animate-spin" size={16} />
              ) : (
                <Download size={16} />
              )}{' '}
              学生卷 PDF
            </button>
            <button
              disabled={!!busy || !!exporting}
              onClick={() => void download('teacher')}
              title="下载对应题号的参考答案与解析"
            >
              {exporting === 'teacher' ? (
                <Loader2 className="animate-spin" size={16} />
              ) : (
                <Download size={16} />
              )}{' '}
              解析 PDF
            </button>
            <button onClick={() => window.print()} title="使用浏览器打印当前页面">
              <Printer size={16} /> 打印{keyVisible ? '解析' : '学生卷'}
            </button>
          </div>
        </div>
        {pdfError && (
          <p className={styles.note} role="alert">
            {pdfError}
          </p>
        )}
      </header>

      <main className={styles.layout}>
        <aside className={styles.side}>
          <form
            className={styles.box}
            onSubmit={(e) => {
              e.preventDefault();
              void generate('ai', draft);
            }}
          >
            <h2>
              <SlidersHorizontal size={16} /> 出卷设置
            </h2>
            <fieldset disabled={!!busy || !!exporting}>
              <div className={styles.row}>
                <label>
                  级别
                  <select
                    value={unit.level}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        unitId: units.find((u) => u.level === e.target.value)!.id,
                        part: 1,
                      })
                    }
                  >
                    {[...new Set(units.map((u) => u.level))].map((level) => (
                      <option key={level}>{level}</option>
                    ))}
                  </select>
                </label>
                <label>
                  教学进度
                  <select
                    value={draft.part}
                    onChange={(e) => setDraft({ ...draft, part: Number(e.target.value) })}
                  >
                    {Array.from({ length: unit.parts }, (_, i) => (
                      <option key={i} value={i + 1}>
                        第 {i + 1} 课
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                单元
                <select
                  value={draft.unitId}
                  onChange={(e) => setDraft({ ...draft, unitId: e.target.value, part: 1 })}
                >
                  {units
                    .filter((u) => u.level === unit.level)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.id} · {u.title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                出题范围
                <select
                  value={draft.scope}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      scope: e.target.value as LectureConfig['scope'],
                    })
                  }
                >
                  <option value="lesson">仅本课</option>
                  <option value="cumulative">本课 ＋ 同级前课复习</option>
                </select>
              </label>
              <div className={styles.row}>
                <label>
                  目标题量
                  <select
                    value={draft.count}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        count: Number(e.target.value) as LectureConfig['count'],
                      })
                    }
                  >
                    {[10, 20, 30].map((n) => (
                      <option key={n} value={n}>
                        {n} 题
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  卷号
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    required
                    value={draft.variant || ''}
                    onChange={(e) => setDraft({ ...draft, variant: Number(e.target.value) })}
                  />
                </label>
              </div>
              <button className={styles.primary} type="submit">
                <Sparkles size={16} /> AI 出题
              </button>
              <div className={styles.row}>
                <button
                  type="button"
                  disabled={
                    !draft.variant || draft.variant > 9999 || !Number.isInteger(draft.variant)
                  }
                  onClick={() => void generate('local', draft)}
                >
                  本地出题
                </button>
                <button
                  type="button"
                  title={aiCount ? '用 AI 出下一卷' : '生成下一份本地卷'}
                  onClick={() =>
                    void generate(aiCount ? 'ai' : 'local', {
                      ...config,
                      variant: (config.variant % 9999) + 1,
                    })
                  }
                >
                  <RefreshCw size={14} /> 换一卷
                </button>
              </div>
            </fieldset>
            {busy ? (
              <p role="status">
                <Loader2 className="animate-spin" size={14} />{' '}
                {busy === 'ai' ? '正在生成并检查新题…' : '正在组卷…'}
                <button type="button" onClick={() => pending.current?.abort()}>
                  取消
                </button>
              </p>
            ) : (
              <p>AI 按进度编写新情境。同一服务器上，相同设置和卷号可再次取用同一套题。</p>
            )}
          </form>
          <nav aria-label="答题卡" className={styles.box}>
            <h2>
              <ClipboardList size={17} /> 答题卡{' '}
              <span>
                {submitted ? `答对 ${score}` : `已答 ${completed}`} / {total}
              </span>
            </h2>
            <div className={styles.numbers}>
              {questions.map((q, i) => (
                <a
                  href={`#q${i}`}
                  key={i}
                  data-state={
                    submitted
                      ? correct[i]
                        ? 'correct'
                        : 'missed'
                      : answers[i]?.trim()
                        ? 'filled'
                        : ''
                  }
                  aria-label={`第 ${i + 1} 题，${submitted ? (correct[i] ? '正确' : '需复习') : answers[i]?.trim() ? '已答' : '未答'}`}
                >
                  {i + 1}
                </a>
              ))}
            </div>
            {!reveal && (
              <button className={styles.primary} onClick={submit} disabled={!completed || !!busy}>
                交卷批改
              </button>
            )}
            {submitted && <button onClick={reset}>重做本卷</button>}
          </nav>
        </aside>

        <article className={styles.sheet} ref={sheet} aria-busy={!!busy}>
          <header className={styles.cover}>
            <div className={styles.meta}>
              <span>
                {config.unitId} · 第 {config.part} 课
              </span>
              <span>第 {config.variant} 卷</span>
              <span>{aiCount ? `AI 编写 ${aiCount} 题` : '本地卷'}</span>
            </div>
            <h2>{paper.theme}</h2>
            <p>
              共 {total} 题　·　本课 {total - reviewCount} 题
              {reviewCount > 0 && `　·　前课复习 ${reviewCount} 题`}
            </p>
            <div className={styles.printOnly}>
              {keyVisible ? '参考答案与解析' : '姓名 __________________　 日期 __________________'}
            </div>
            <div className={styles.tabs}>
              <button aria-pressed={!keyVisible} onClick={() => setKeyVisible(false)}>
                <FilePenLine size={15} /> {submitted ? '批改结果' : '学生卷'}
              </button>
              <button aria-pressed={keyVisible} onClick={() => setKeyVisible(true)}>
                <BookOpen size={15} /> 答案与解析
              </button>
            </div>
          </header>

          {notice && (
            <p className={styles.note} role="status">
              {notice}
            </p>
          )}
          {total < config.count && (
            <p className={styles.note}>
              当前范围可用 {total} 题，未引入后续课次。可选同级前课复习或用 AI 扩充。
            </p>
          )}
          {config.scope === 'cumulative' && !reviewCount && (
            <p className={styles.note}>当前进度暂无可加入的前课复习题。</p>
          )}
          {submitted && !keyVisible && (
            <div role="status" className={styles.result}>
              <strong>{Math.round((100 * score) / total)} 分</strong>
              答对 {score} 题，答错 {completed - score} 题，未答 {total - completed} 题
              <button onClick={reset}>重做本卷</button>
            </div>
          )}
          <details
            className={styles.examples}
            key={`${config.unitId}/${config.part}/${config.variant}/${aiCount}`}
          >
            <summary>
              <BookOpen size={17} /> 本课例句精讲 <span>{paper.examples.length} 组</span>
              <ChevronDown size={16} />
            </summary>
            {paper.examples.map((example, i) => (
              <section key={i}>
                <h3>
                  {example.title}　<small>{example.structure}</small>
                </h3>
                <div lang="ja">{example.ja}</div>
                <p>{example.zh}</p>
                <p>{example.explanation}</p>
                <p>易错点　{example.tip}</p>
              </section>
            ))}
          </details>

          {(Object.keys(questionLabels) as LectureQuestion['kind'][]).map((kind) => {
            const rows = questions.map((q, i) => ({ q, i })).filter(({ q }) => q.kind === kind);
            if (!rows.length) return null;
            return (
              <section key={kind} className={styles.group}>
                <h3>
                  {questionLabels[kind]} <span>{rows.length} 题</span>
                </h3>
                {rows.map(({ q, i }) => {
                  const value = answers[i] ?? '';
                  const change = (v: string) => setAnswers({ ...answers, [i]: v });
                  return (
                    <section
                      id={`q${i}`}
                      key={i}
                      className={styles.question}
                      aria-labelledby={`stem${i}`}
                    >
                      <div className={styles.number}>{String(i + 1).padStart(2, '0')}</div>
                      <div>
                        <h4 lang="ja" id={`stem${i}`}>
                          {q.prompt.ja}
                        </h4>
                        <p>{q.prompt.zh}</p>
                        {q.choices ? (
                          <div
                            className={styles.choices}
                            role="radiogroup"
                            aria-label={`第 ${i + 1} 题`}
                          >
                            {q.choices.map((choice, j) => (
                              <label
                                key={choice}
                                data-checked={!keyVisible && value === choice}
                                data-solution={reveal && q.accept[0] === choice}
                              >
                                <input
                                  type="radio"
                                  name={`choice${i}`}
                                  value={choice}
                                  checked={!keyVisible && value === choice}
                                  disabled={reveal || !!busy}
                                  onChange={() => change(choice)}
                                />
                                <b>{j + 1}</b>
                                {choice}
                              </label>
                            ))}
                          </div>
                        ) : (
                          <>
                            {!keyVisible && (
                              <input
                                className={styles.fill}
                                aria-label={`第 ${i + 1} 题答案`}
                                lang="ja"
                                maxLength={100}
                                placeholder={q.testsReading ? '填写假名' : '填写日语答案'}
                                autoComplete="off"
                                spellCheck={false}
                                disabled={submitted || !!busy}
                                value={value}
                                onChange={(e) => change(e.target.value)}
                              />
                            )}
                            {!keyVisible && (
                              <div className={styles.printOnly}>___________________________</div>
                            )}
                          </>
                        )}
                        {reveal && (
                          <div
                            className={styles.feedback}
                            data-error={submitted && !keyVisible && !correct[i]}
                          >
                            <strong>
                              {submitted &&
                                !keyVisible &&
                                (correct[i] ? <Check size={16} /> : <X size={16} />)}
                              {submitted &&
                                !keyVisible &&
                                !correct[i] &&
                                (value.trim() ? '答错　' : '未答　')}
                              {q.choices && q.choices.indexOf(q.accept[0]) + 1 + ' · '}
                              {q.accept.join(' / ')}
                            </strong>
                            <p>{q.explanation}</p>
                            <small>
                              {current(q) ? '本课' : `复习 · ${q.unitId} 第 ${q.part} 课`}
                              {q.ai && ' · AI 编写'}
                            </small>
                          </div>
                        )}
                      </div>
                    </section>
                  );
                })}
              </section>
            );
          })}
          {!reveal && (
            <footer>
              已答 {completed} / {total} 题，未答题计零分
              <button className={styles.primary} onClick={submit} disabled={!completed || !!busy}>
                交卷批改
              </button>
            </footer>
          )}
        </article>
      </main>
    </div>
  );
}
