'use client';
import { useMemo, useState, useRef, type Dispatch, type SetStateAction } from 'react';
import dynamic from 'next/dynamic';
import { z } from 'zod';
import { classroomPath, isSharedClassroom } from '@/lib/classroom-path';
import { recordActivity } from '@/lib/teacher-activity';
import { useSettingsStore } from '@/lib/store/settings';
import { useTeacherService } from '@/lib/teacher-defaults';
import type { TTSProviderId } from '@/lib/audio/types';
import { englishKokoroVoice } from '@/lib/audio/classroom-voices';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  GraduationCap,
  Headphones,
  Lightbulb,
  MessageCircle,
  Mic,
  PenLine,
  RefreshCw,
  Settings,
  Volume2,
} from 'lucide-react';
import {
  course,
  guideSchema,
  packSchema,
  tracks,
  stages,
  skills,
  type Lesson,
  type Track,
} from '@/lib/english-classroom/course';
import {
  check,
  lessonId,
  localPart,
  missedPrompts,
  offlineAdvice,
  progressBook,
  readProgress,
  writeProgress,
  record,
  type Progress,
  type Turn,
} from '@/lib/english-classroom/practice';
import {
  askForAdvice,
  Clock,
  EnglishVoiceContext,
  Feedback,
  Listen,
  Material,
  newExercise,
  newLesson,
  Pending,
  ResponseField,
  turnSchema,
  useOperation,
  useSaved,
} from './tools';
import { Worksheet } from './worksheet';
import { Roadmap } from './roadmap';
import { LessonBar } from './lesson-bar';
import { Wordbook, WordNote, useWordbook } from './wordbook';
import {
  buildTutorial,
  phases,
  summarise,
  removeTerm,
  type Mark,
} from '@/lib/english-classroom/tutorial';
import styles from './room.module.css';

const SettingsDialog = dynamic(
  () => import('@/components/settings').then((m) => m.SettingsDialog),
  { ssr: false },
);
const icons = { listening: Headphones, reading: BookOpen, speaking: Mic, writing: PenLine };
const sessionSchema = z.object({
  variant: z.number().int().min(0).max(9999),
  custom: packSchema.optional(),
  guide: guideSchema.optional(),
  step: z.number().int().min(0).max(120),
  marks: z
    .array(z.enum(['correct', 'missed', 'self', 'review', 'legacy']))
    .max(120)
    .optional(),
  slip: z.boolean().optional(),
  dialogue: z.array(z.string().max(1500)).max(5).optional(),
  outline: z.string().max(9000).optional(),
  draft: z.string().max(9000),
  turns: z.array(turnSchema).max(6),
  review: z.boolean(),
  missed: missedPrompts.optional(),
  finished: z.boolean(),
});
const initial = { variant: 0, step: 0, draft: '', turns: [], review: false, finished: false };
export type LearnProps = {
  unit: Lesson;
  track: Track;
  progress: Progress;
  update: Dispatch<SetStateAction<Progress>>;
  ai: boolean;
};
function Tutor({
  unit,
  track,
  progress,
  update,
  ai,
  next,
  practice,
}: LearnProps & { next?: () => void; practice: () => void }) {
  const [s, save, err] = useSaved<z.infer<typeof sessionSchema>>(
    `tutor:${unit.exam ? track : 'foundation'}:${unit.id}`,
    sessionSchema,
    initial,
  );
  const book = useWordbook(unit.exam ? track : 'foundation');
  const panel = useRef<HTMLElement>(null);
  const [hint, setHint] = useState(false);
  const [question, setQuestion] = useState('');
  const [message, setMessage] = useState('');
  const op = useOperation();
  const plan = useMemo(
    () => buildTutorial(unit, track, s.variant, s.custom, s.guide),
    [unit, track, s.variant, s.custom, s.guide],
  );
  const marks = s.marks ?? Array<Mark>(s.step).fill('legacy');
  const score = summarise(plan, marks);
  const tasks = [...plan.steps, ...score.retry];
  const at = Math.min(s.step, tasks.length - 1);
  const exercise = tasks[at];
  const { pack, index: step, mode, phase, word } = exercise;
  const independent = phase >= 6;
  const isCore = mode === 'core';
  const currentUnit: Lesson = isCore
    ? unit
    : {
        ...unit,
        id: 'activity',
        exam: undefined,
        minWords: undefined,
        skill:
          mode === 'listen'
            ? 'listening'
            : mode === 'speak'
              ? 'speaking'
              : mode === 'read'
                ? 'reading'
                : 'writing',
      };
  const slow = ['Pre-A1', 'A1'].includes(unit.level);
  const count = tasks.filter((t) => t.phase === phase).length;
  const inPhase = tasks.slice(0, at + 1).filter((t) => t.phase === phase).length;
  const originalFinished = s.finished && !s.marks;
  const guide = s.guide ?? unit;
  const item = pack.items[step];
  const objective = item.kind !== 'open';
  const last = s.turns.filter((t) => !t.ask).at(-1);
  const checked = last?.student === s.draft.trim();
  const result = checked ? check(item, s.draft) : undefined;
  const pendingReview =
    (s.slip || result === false || (!objective && last?.advice.review)) && phase < 7;
  const final = at === tasks.length - 1 && !pendingReview;
  const nextTask = tasks[at + 1];
  function resetStep() {
    setHint(false);
    setQuestion('');
    setMessage('');
  }
  function respond(ask: boolean) {
    const student = (ask ? question : s.draft).trim();
    if (!student || op.pending) return;
    setMessage('');
    function finish(advice: Turn['advice'], model: boolean) {
      const turn: Turn = { student, ask, ai: model, advice };
      recordActivity({
        language: 'en',
        kind: ask ? 'chat' : 'answer',
        title: [unit.level, unit.module, unit.title, phases[phase]].join(' · '),
        items: [
          {
            prompt: item.prompt,
            student,
            correct: ask ? null : check(item, student),
            teacher: [advice.tip, advice.example, advice.followUp].filter(Boolean).join('\n'),
            expected: ask ? undefined : item.answer,
          },
        ],
      });
      const wrong = !ask && check(item, student) === false;
      if (wrong && word) book.change(word, 'miss');
      save((prev) => {
        const turns = [...prev.turns, turn];
        const recent = turns.slice(-6);
        if (ask && last && !recent.some((t) => !t.ask)) recent[0] = last;
        return { ...prev, turns: recent, slip: prev.slip || wrong };
      });
      if (ask) setQuestion('');
    }
    const local = () => finish(offlineAdvice(currentUnit, item, student, ask), false);
    if (!ai || (objective && !ask)) return local();
    void op.run(ask ? '私教正在回答追问…' : '私教正在看你的回答…', async (signal) => {
      try {
        const advice = await askForAdvice(
          {
            track,
            id: unit.id,
            variant: (s.variant % 9999) + 1,
            pack,
            index: step,
            answer: student,
            activity: mode,
            previousRounds: phase === 4 ? s.dialogue?.slice(-4) : undefined,
            ask,
            history: s.turns.filter((t) => !objective || t.ask).slice(-4),
          },
          signal,
        );
        if (!signal.aborted) finish(advice, true);
      } catch {
        if (signal.aborted) return;
        setMessage('未连接到对话模型，本轮使用本地示范。可以在模型设置里配置私教。');
        local();
      }
    });
  }
  function advance(review: boolean) {
    if (!last || !checked || op.pending) return;
    const mark: Mark = objective
      ? review || (phase < 7 && s.slip)
        ? 'missed'
        : 'correct'
      : review || last.advice.review
        ? 'review'
        : 'self';
    const updated = [...marks, mark];
    const report = summarise(plan, updated);
    const finished = updated.length >= plan.steps.length + report.retry.length;
    const dialogue =
      phase === 4 ? [...(s.dialogue ?? []), last.student.slice(0, 1500)].slice(-5) : s.dialogue;
    const outstanding = report.missed.map((t) => t.pack.items[t.index].prompt);
    const missed = [...(s.missed ?? []), ...outstanding].slice(-5);
    if (word && phase === 7 && mark === 'correct' && !report.missed.some((t) => t.word === word))
      book.change(word, 'clear');
    save({
      ...initial,
      variant: s.variant,
      custom: s.custom,
      guide: s.guide,
      step: updated.length,
      marks: updated,
      dialogue,
      outline: finished ? undefined : unit.minWords && phase === 0 ? last.student : s.outline,
      review: s.review,
      missed: s.missed,
      finished,
    });
    if (finished) update((old) => record(old, unit.id, s.review || !!missed.length, true, missed));
    resetStep();
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }));
  }
  function generateLesson() {
    if (
      !s.finished &&
      (s.step || s.draft.trim() || s.turns.length) &&
      !window.confirm('新课生成成功后将替换这轮练习和草稿，保留学习进度。继续吗？')
    )
      return;
    const variant = (s.variant + 1) % 9999;
    setMessage('');
    void op.run('正在生成讲解、例句和配套练习…', async (signal) => {
      try {
        const result = await newLesson(
          track,
          unit.id,
          variant + 1,
          progress,
          signal,
          s.custom ?? localPart(unit, s.variant).pack,
        );
        if (signal.aborted) return;
        resetStep();
        save({ ...initial, variant, guide: result.guide, custom: result.pack });
      } catch {
        if (!signal.aborted)
          setMessage('模型未连接或新课未通过检查，已保留原课与作答。可检查模型设置后重试。');
      }
    });
  }
  function retry() {
    const variant = (s.variant + 1) % 9999;
    resetStep();
    if (!ai) {
      save({ ...initial, variant });
      return;
    }
    void op.run('正在根据本课作答设计新情境…', async (signal) => {
      try {
        const custom = await newExercise(
          track,
          unit.id,
          variant + 1,
          progress,
          signal,
          s.custom ?? localPart(unit, s.variant).pack,
        );
        if (!signal.aborted) save({ ...initial, variant, custom });
      } catch {
        if (signal.aborted) return;
        setMessage('本轮未能生成合适的新题，已切换到本地情境。');
        save({ ...initial, variant });
      }
    });
  }
  const start = (
    <div className={styles.bar}>
      {phase !== 1 || s.finished ? (
        <Wordbook lines={plan.lines} book={book} slow={slow} review={s.finished} />
      ) : (
        <strong>词汇训练 · {plan.lines.length} 项</strong>
      )}
      {ai && (
        <button
          type="button"
          disabled={!!op.pending}
          onClick={generateLesson}
          title="按本课重点重新生成讲解、热身题和情境任务"
        >
          <RefreshCw size={14} /> AI 生成本课
        </button>
      )}
    </div>
  );
  const instruction = (
    <section className={styles.lesson}>
      <div className={styles.eyebrow}>
        <GraduationCap size={18} /> {s.guide ? 'AI 精讲' : '私教讲解'}
      </div>
      <p>{guide.method}</p>
      {unit.minWords && phase === 0 && (
        <p className={styles.task}>
          本课写作目标为至少 {unit.minWords} 词。先列提纲，第六阶段有 {plan.times[5]}{' '}
          分钟用于写作和检查。
        </p>
      )}
      <div className={styles.tags}>
        {unit.words.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      {(
        [
          ['示范', guide.demo, guide.meaning],
          ['对照', guide.contrast, guide.note],
        ] as const
      ).map(([name, text, details]) => (
        <div className={styles.example} key={name}>
          <div>
            <p lang="en">{text}</p>
            <p>{details}</p>
          </div>
          <Listen text={text} label={'听' + name} slow={slow} />
        </div>
      ))}
      <div className={styles.method}>
        <b>练习方法</b>
        <p>{plan.strategy}</p>
      </div>
    </section>
  );
  const bar = !originalFinished && (
    <LessonBar
      key={s.variant}
      plan={plan}
      tasks={tasks}
      step={s.step}
      finished={s.finished}
      storage={`${unit.exam ? track : 'foundation'}:${unit.id}:${s.variant}`}
    />
  );
  const progressNote = (
    <>
      <Pending operation={op} />
      {message && (
        <p className={styles.notice} role="status">
          {message}
        </p>
      )}
      {err && <small role="alert">浏览器无法保存进度，本次练习仅在当前页面有效。</small>}
    </>
  );
  if (s.finished)
    return (
      <>
        {bar}
        <section className={styles.complete} ref={panel}>
          <CheckCircle2 size={34} />
          <h2>{originalFinished ? '之前的短课已完成' : '本课复盘'}</h2>
          {originalFinished ? (
            <p>已保留之前的进度。现在可以继续上完整课，练习词汇、综合听读和多轮表达。</p>
          ) : (
            <>
              <div className={styles.metrics}>
                <div>
                  <strong>
                    {score.correct} / {score.objective}
                  </strong>
                  <small>客观题首次答对</small>
                </div>
                <div>
                  <strong>{score.open} 次</strong>
                  <small>独立表达与改写</small>
                </div>
                <div>
                  <strong>
                    {score.retry.length ? score.recovered + ' / ' + score.retry.length : '无需回练'}
                  </strong>
                  <small>{score.retry.length ? '回练后已掌握' : '本次没有待巩固项'}</small>
                </div>
              </div>
              {s.dialogue && s.dialogue.length > 0 && (
                <details>
                  <summary>回顾五轮表达</summary>
                  {s.dialogue.map((response, i) => (
                    <div key={i} className={styles.context}>
                      <small>{plan.steps.find((t) => t.round === i)?.pack.items[0].prompt}</small>
                      <p lang="en">{response}</p>
                    </div>
                  ))}
                </details>
              )}
              <p>
                {score.missed.length
                  ? '这些题已标为待复习。可在「习题与试卷」选薄弱点优先，错词可在单词本继续练。'
                  : '已完成全部阶段。试着不看例句，用今天学的短语再说一次。'}
              </p>
              {score.retry.length > 0 && (
                <details>
                  <summary>查看本课回练记录（{score.retry.length}）</summary>
                  {score.retry.map((t) => (
                    <p key={t.retryOf}>
                      <b>{score.missed.includes(t) ? '待复习' : '已巩固'}</b>　
                      {t.word?.[1] ?? t.pack.items[t.index].prompt}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
          <div className={styles.inline}>
            {originalFinished && (
              <button
                className={styles.primary}
                onClick={() => {
                  save({ ...initial, variant: s.variant, custom: s.custom, guide: s.guide });
                  resetStep();
                }}
              >
                开始完整课
              </button>
            )}
            {next && (
              <button className={styles.primary} onClick={next}>
                继续下一课 <ArrowRight size={15} />
              </button>
            )}
            <button onClick={practice}>生成练习卷</button>
            <button onClick={retry} disabled={!!op.pending}>
              <RefreshCw size={15} />
              {ai ? 'AI 换情境再练' : '换情境再练'}
            </button>
          </div>
          {start}
          {progressNote}
        </section>
      </>
    );
  const nextLabel = final
    ? '完成本课'
    : nextTask?.phase === phase
      ? '下一题'
      : '进入' + phases[nextTask?.phase ?? 7];
  const mayAsk = !independent || !!checked;
  return (
    <>
      {bar}
      {!independent && start}
      {phase === 0
        ? instruction
        : !independent && (
            <details className={styles.fold}>
              <summary>回看讲解与例句</summary>
              {instruction}
            </details>
          )}
      <section className={styles.card} ref={panel}>
        <div className={styles.bar}>
          <h3>
            {phases[phase]}{' '}
            <small>
              {inPhase} / {count} · {exercise.title}
              {s.custom && (phase === 0 || (unit.minWords && phase === 5)) ? ' · AI 新情境' : ''}
            </small>
          </h3>
          {!independent && (
            <button onClick={() => setHint(!hint)} aria-expanded={hint}>
              <Lightbulb size={15} />
              {hint ? '收起提示' : '给点提示'}
            </button>
          )}
        </div>
        {phase === 1 && (
          <div className={styles.method}>
            <strong>本课 {plan.lines.length} 个单词与短语</strong>
            <p>可以先打开单词本听词和例句。做完这组练习，后面还会换成听写和实际表达。</p>
            <Wordbook lines={plan.lines} book={book} slow={slow} />
          </div>
        )}
        {phase === 2 && (
          <div className={styles.method}>
            <strong>先拆句，再替换</strong>
            <p>{guide.method}</p>
            <p>{plan.criteria}</p>
            {(inPhase > 1 || checked) && (
              <>
                <p lang="en">{plan.model}</p>
                <p>{plan.reason}</p>
              </>
            )}
          </div>
        )}
        {phase === 3 && mode !== 'listen' && (
          <Listen text={plan.hearing} slow={slow} label="重听前一段录音" />
        )}
        {phase === 4 && !!s.dialogue?.length && (
          <div className={styles.context}>
            <small>上一轮你说</small>
            <p lang="en">{s.dialogue.at(-1)}</p>
            {s.dialogue.length > 1 && (
              <details>
                <summary>回看更早的表达</summary>
                {s.dialogue.slice(0, -1).map((v, i) => (
                  <p key={i}>{v}</p>
                ))}
              </details>
            )}
          </div>
        )}
        {phase === 5 && s.outline && (
          <details className={styles.fold}>
            <summary>查看热身时写的提纲</summary>
            <p>{s.outline}</p>
          </details>
        )}
        {phase === 6 && inPhase === 1 && (
          <small>最后六项独立完成。暂时收起词卡与提示，错题会在测验后再练。</small>
        )}
        {phase === 7 && (
          <small>
            这是本课第 {(exercise.retryOf ?? 0) + 1} 项的回练。仍有困难的内容会带入后续复习。
          </small>
        )}
        <p className={styles.task}>{pack.task ?? unit.task}</p>
        <Material
          key={'source-' + pack.source}
          unit={currentUnit}
          source={pack.source}
          independent={!checked && (independent || !isCore)}
        />
        <p className={styles.prompt} lang={/\p{Script=Han}/u.test(item.prompt) ? 'zh-CN' : 'en'}>
          {item.prompt}
        </p>
        {currentUnit.skill === 'speaking' &&
          isCore &&
          (pack.source || !/\p{Script=Han}/u.test(item.prompt)) && (
            <Listen
              text={pack.source || item.prompt}
              label={pack.source ? '听材料' : '听问题'}
              slow={slow}
            />
          )}
        {isCore && <Clock key={'timer-' + at} unit={unit} />}
        {hint && !independent && (
          <div className={styles.hint}>
            {word
              ? '联系例句　' +
                removeTerm(word) +
                '　' +
                (item.kind === 'gap' ? '首字母 ' + word[1][0] : '想想整句在说什么。')
              : item.kind === 'open' && ['Pre-A1', 'A1', 'A2'].includes(unit.level)
                ? '试着从「' + item.answer.split(' ').slice(0, 2).join(' ') + ' …」开始。'
                : currentUnit.skill === 'listening'
                  ? '再听一次，先抓题干对应的信息，留意说话人有没有改口。'
                  : plan.strategy}
          </div>
        )}
        <ResponseField
          key={'response-' + at}
          item={item}
          unit={currentUnit}
          value={s.draft}
          id="本题回答"
          change={(draft) => save({ ...s, draft })}
          disabled={!!op.pending}
        />
        <div className={styles.inline}>
          <button
            className={styles.primary}
            disabled={!s.draft.trim() || !!op.pending || (objective && checked)}
            onClick={() => respond(false)}
          >
            {objective ? '核对答案' : last ? '再练一次' : ai ? '提交给私教' : '检查回答'}{' '}
            <ArrowRight size={15} />
          </button>
          {checked && result !== null && (
            <b role="status" className={result ? styles.yes : styles.no}>
              {result ? '回答正确' : `参考答案　${item.answer}`}
            </b>
          )}
          {objective && !checked && <small>本地即时判分，忽略大小写和首尾空格。</small>}
        </div>
        {progressNote}
        {s.turns.length > 1 && (
          <details>
            <summary>前面的对话（{s.turns.length - 1}）</summary>
            {s.turns.slice(0, -1).map((turn, i) => (
              <Feedback turn={turn} key={i} />
            ))}
          </details>
        )}
        {s.turns.length > 0 && <Feedback turn={s.turns.at(-1)!} />}
        {checked && word && <WordNote line={word} book={book} />}
        {last && checked && (
          <>
            {pendingReview && <small>已安排课末回练。先继续，稍后再独立试一次。</small>}
            <div className={styles.inline}>
              {result === null && (
                <small>
                  请对照反馈自评。{last.advice.review ? '建议修改后再提交，或留到回练。' : ''}
                </small>
              )}
              <button
                className={styles.primary}
                disabled={!!op.pending || (result === null && !/[a-z]/i.test(last.student))}
                onClick={() => advance(result === false)}
              >
                {result === null && !last.advice.review ? '已掌握，' : ''}
                {nextLabel}
                <Check size={15} />
              </button>
              {result === null && (
                <button disabled={!!op.pending} onClick={() => advance(true)}>
                  还需巩固
                </button>
              )}
            </div>
          </>
        )}
        {ai && mayAsk && (
          <form
            className={styles.ask}
            onSubmit={(e) => {
              e.preventDefault();
              respond(true);
            }}
          >
            <input
              aria-label="向私教提问"
              placeholder="可以用中文问老师，或用英语回应追问…"
              maxLength={1000}
              value={question}
              disabled={!!op.pending}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button disabled={!!op.pending || !question.trim()}>
              <MessageCircle size={16} />
              追问
            </button>
          </form>
        )}
      </section>
    </>
  );
}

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
  const [paper, setPaper] = useSaved('paper', z.boolean(), false);
  const current = lessons.findIndex((l) => l.id === id);
  const unit = lessons[current];
  const Icon = icons[unit.skill];
  const props = { unit, track, progress, update, ai };
  function choose(id: string) {
    select(id);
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
            <button aria-pressed={!paper} onClick={() => setPaper(false)}>
              <GraduationCap size={17} />
              一对一私教
            </button>
            <button aria-pressed={paper} onClick={() => setPaper(true)}>
              <ClipboardList size={16} />
              习题与试卷
            </button>
          </div>
        </header>
        {paper ? (
          <Worksheet key={track + id} {...props} />
        ) : (
          <Tutor
            key={track + id}
            {...props}
            practice={() => setPaper(true)}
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
  const providerId = useSettingsStore((s) => s.ttsProviderId);
  const config = useSettingsStore((s) => s.ttsProvidersConfig[s.ttsProviderId]);
  const selectedVoice = useSettingsStore((s) => s.ttsVoice);
  const localConfig = useSettingsStore((s) => s.ttsProvidersConfig['lemonade-tts']);
  const localVoice = englishKokoroVoice(
    providerId === 'lemonade-tts' ? selectedVoice : localConfig?.preferredVoice,
  );
  const voice = providerId === 'lemonade-tts' ? localVoice : selectedVoice;
  const speed = useSettingsStore((s) => s.ttsSpeed);
  const sharedVoice = useTeacherService('tts');
  const speech = useMemo(
    () =>
      sharedVoice
        ? {
            shared: true,
            providerId: sharedVoice.provider as TTSProviderId,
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
              voice: localVoice,
              speed,
              offlineVoice: localVoice,
            },
    [useProvider, providerId, config, voice, speed, sharedVoice, localVoice, localConfig],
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
          classroomTTS={{ language: 'en', active: useProvider, onChange: setUseProvider }}
          onOpenChange={(open) => {
            if (!open) setSettings(null);
          }}
        />
      )}
    </div>
  );
}
