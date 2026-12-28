import { InlineAnswer, type AnswerVoice, ChoiceBreakdown } from './grammar-feedback';
import type { Dispatch, SetStateAction } from 'react';
import {
  BookOpen,
  Check,
  ClipboardList,
  FilePenLine,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { JapaneseText } from '@/components/japanese-classroom/reading';
import {
  questionLabels,
  type LectureConfig,
  type LecturePaper,
  type LectureQuestion,
} from '@/lib/japanese-classroom/lecture-exercises';
import styles from './lecture.module.css';

export function LectureExam({
  voice,
  paper,
  draft,
  setDraft,
  busy,
  exporting,
  generatePaper,
  answers,
  setAnswers,
  submitted,
  keyVisible,
  setKeyVisible,
  correct,
  resetExam,
  submitExam,
  shared,
}: {
  voice: AnswerVoice;
  paper: LecturePaper;
  draft: LectureConfig;
  setDraft: (value: LectureConfig) => void;
  busy?: string;
  exporting: boolean;
  generatePaper: (engine: 'ai' | 'local', settings: LectureConfig) => Promise<void>;
  answers: Record<number, string>;
  setAnswers: Dispatch<SetStateAction<Record<number, string>>>;
  submitted: boolean;
  keyVisible: boolean;
  setKeyVisible: (show: boolean) => void;
  correct: boolean[];
  resetExam: () => void;
  submitExam: () => void;
  shared: boolean;
}) {
  const { config, questions, reviewCount, aiCount } = paper;
  const reveal = submitted || keyVisible;
  const total = questions.length;
  const score = correct.filter(Boolean).length;
  const completed = Object.values(answers).filter((s) => s.trim()).length;
  const current = (q: LectureQuestion) => q.unitId === config.unitId && q.part === config.part;

  return (
    <section className={styles.exam} aria-label="统考试卷">
      <details className={styles.box}>
        <summary>组卷设置</summary>
        <form
          className={styles.paperOptions}
          onSubmit={(e) => {
            e.preventDefault();
            void generatePaper('ai', draft);
          }}
        >
          <fieldset disabled={!!busy || !!exporting}>
            <label>
              统考范围
              <select
                value={draft.scope}
                onChange={(e) =>
                  setDraft({ ...draft, scope: e.target.value as LectureConfig['scope'] })
                }
              >
                <option value="lesson">仅本讲核心考点</option>
                <option value="cumulative">本讲 ＋ 同级前课滚动复习</option>
              </select>
            </label>
            <div className={styles.row}>
              <label>
                题量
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
              <Sparkles size={15} /> AI 出统考卷
            </button>
            <div className={styles.row}>
              <button
                type="button"
                disabled={
                  !draft.variant || draft.variant > 9999 || !Number.isInteger(draft.variant)
                }
                onClick={() => void generatePaper('local', draft)}
              >
                本地出卷
              </button>
              <button
                type="button"
                onClick={() =>
                  void generatePaper(aiCount ? 'ai' : 'local', {
                    ...config,
                    variant: (config.variant % 9999) + 1,
                  })
                }
              >
                <RefreshCw size={13} /> 换一卷
              </button>
            </div>
          </fieldset>
          {busy && (
            <p role="status">
              <Loader2 className="animate-spin" size={14} />{' '}
              {busy === 'paper-ai' ? '正在编写并校验统考新题…' : '正在组卷…'}
            </p>
          )}
        </form>
      </details>
      <nav aria-label="答题卡" className={styles.answerCard}>
        <h2>
          <ClipboardList size={16} /> 答题卡
          <span>
            {submitted ? `答对 ${score}` : `已答 ${completed}`} / {total}
          </span>
        </h2>
        <div className={styles.numbers}>
          {questions.map((_, i) => (
            <a
              href={`#q${i}`}
              key={i}
              data-state={
                submitted ? (correct[i] ? 'correct' : 'missed') : answers[i]?.trim() ? 'filled' : ''
              }
            >
              {i + 1}
            </a>
          ))}
        </div>
      </nav>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 10,
        }}
      >
        <div>
          <strong style={{ fontSize: 16 }}>
            本讲标准统考卷（第 {config.variant} 卷 · 共 {total} 题）
          </strong>
          <span style={{ color: 'var(--muted)', fontSize: 13, marginLeft: 10 }}>
            本讲 {total - reviewCount} 题{reviewCount > 0 ? ` · 前课复习 ${reviewCount} 题` : ''}
            {aiCount ? ` · AI 现编 ${aiCount} 题` : ''}
          </span>
        </div>
        <div className={styles.tabs}>
          <button type="button" aria-pressed={!keyVisible} onClick={() => setKeyVisible(false)}>
            <FilePenLine size={14} /> {submitted ? '批改结果' : '学生作答卷'}
          </button>
          <button type="button" aria-pressed={keyVisible} onClick={() => setKeyVisible(true)}>
            <BookOpen size={14} /> 参考答案与解析
          </button>
        </div>
      </div>

      <div className={styles.printOnly}>
        {keyVisible ? '参考答案与解析' : '姓名 __________________　 日期 __________________'}
      </div>

      {submitted && !keyVisible && (
        <div role="status" className={styles.result}>
          <strong>{Math.round((100 * score) / total)} 分</strong>
          <span>
            答对 {score} 题，答错 {completed - score} 题，未答 {total - completed} 题
          </span>
          <button type="button" onClick={resetExam}>
            重做本卷
          </button>
        </div>
      )}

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
                      {q.testsReading ? q.prompt.ja : <JapaneseText text={q.prompt.ja} />}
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
                            <span>
                              {q.japaneseChoices && !q.testsReading ? (
                                <JapaneseText text={choice} />
                              ) : (
                                choice
                              )}
                            </span>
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
                            placeholder={q.testsReading ? '填写假名读音' : '填写日语答案'}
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
                          {q.choices && '第 ' + (q.choices.indexOf(q.accept[0]) + 1) + ' 项'}
                        </strong>
                        <InlineAnswer item={q} voice={voice} tag={'exam-' + i} />
                        <ChoiceBreakdown
                          item={q}
                          answer={keyVisible ? undefined : value}
                          japanese={voice.teachingMode === 'ja_only'}
                          showTranslation={voice.showTranslation}
                        />
                        <small>
                          {current(q) ? '本讲考点' : `前课滚动复习 · ${q.unitId} 第 ${q.part} 讲`}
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
          <span>
            已答 {completed} / {total} 题，{shared ? '交卷后查看解析' : '交卷后错题将同步到复习池'}
          </span>
          <button
            type="button"
            className={styles.primary}
            onClick={submitExam}
            disabled={!completed || !!busy}
          >
            交卷批改
          </button>
        </footer>
      )}
    </section>
  );
}
