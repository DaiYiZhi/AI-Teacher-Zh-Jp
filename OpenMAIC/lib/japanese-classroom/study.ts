import type {
  Exercise,
  Lesson,
  PronunciationRecord,
  RecordedTurn,
  Reply,
  Section,
  SessionContext,
} from './lesson';

type Progress = {
  scores: Record<string, PronunciationRecord>;
  answers: Record<string, number>;
  turns: RecordedTurn[];
  errors?: Record<string, number>;
};
export type Clock = Record<string, number>;

export function totalSeconds(clock: Clock) {
  return Object.values(clock).reduce((a, b) => a + b, 0);
}

export function exerciseKey(step: number, index: number) {
  return step + '/' + index;
}

export function checkAnswer(q: Exercise, text: string) {
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .trim()
      .replace(/[\s。！？!?]+/gu, '')
      .replace(/[ァ-ヶ]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
  return q.choices ? text === q.accept[0] : q.accept.some((x) => normalize(x) === normalize(text));
}

export interface ChoiceEvidenceItem {
  itemId: string;
  firstTryCorrect: boolean;
  hinted: boolean;
  contrastDirection?: 'target' | 'counterpart';
  readAloudCompleted?: boolean;
}

export interface GrammarFillReadiness {
  ready: boolean;
  recentCorrect: number;
  recentTotal: number;
  targetDirectionCorrect: boolean;
  counterpartDirectionCorrect: boolean;
  readAloudCount: number;
  reasonZh: string;
}

/**
 * Per-grammar gate deciding when a learner may transition from full-sentence choice
 * discrimination to unassisted progressive fill-in-the-blank.
 * Criteria: at least 4/5 (or >=80% when total available < 5 and >=3) recent unhinted
 * first-try correct choices, BOTH contrast directions passed independently,
 * and (when read-aloud tracking is active) at least one read-aloud completed.
 */
export function evaluateGrammarFillReadiness(
  itemId: string,
  history: ChoiceEvidenceItem[],
  options?: { requireReadAloud?: boolean; minSample?: number },
): GrammarFillReadiness {
  const mine = history.filter((h) => h.itemId === itemId);
  const recent = mine.slice(-5);
  const recentTotal = recent.length;
  const recentCorrect = recent.filter((h) => h.firstTryCorrect && !h.hinted).length;
  const hasDirectionalData = mine.some((h) => h.contrastDirection);
  const targetDirectionCorrect = hasDirectionalData
    ? mine.some((h) => h.contrastDirection === 'target' && h.firstTryCorrect && !h.hinted)
    : recentCorrect >= 2;
  const counterpartDirectionCorrect = hasDirectionalData
    ? mine.some((h) => h.contrastDirection === 'counterpart' && h.firstTryCorrect && !h.hinted)
    : recentCorrect >= 2;
  const readAloudCount = mine.filter((h) => h.readAloudCompleted).length;
  const readAloudOk = !options?.requireReadAloud || readAloudCount >= 1;
  const minSample = options?.minSample ?? 4;
  const accuracyOk =
    recentTotal >= 5
      ? recentCorrect >= 4
      : recentTotal >= minSample && recentCorrect / Math.max(1, recentTotal) >= 0.8;

  const ready = accuracyOk && targetDirectionCorrect && counterpartDirectionCorrect && readAloudOk;
  let reasonZh = '已达成双向辨析与朗读标准，可进入撤选项填空。';
  if (!accuracyOk) {
    reasonZh = `最近无提示整句选择答对 ${recentCorrect}/${recentTotal}，建议继续换场景选择辨析。`;
  } else if (!targetDirectionCorrect || !counterpartDirectionCorrect) {
    reasonZh = '两个易混方向尚未都独立选对，请先补做反向场景整句选择。';
  } else if (!readAloudOk) {
    reasonZh = '请先至少完整朗读一次正确句（支持无麦克风自报），再撤选项填空。';
  }
  return {
    ready,
    recentCorrect,
    recentTotal,
    targetDirectionCorrect,
    counterpartDirectionCorrect,
    readAloudCount,
    reasonZh,
  };
}

// Unseen first, then interleave errors. A correction never counts as another question.
export function nextQuestion(sec: Section, step: number, answers: Progress['answers'], after = -1) {
  const bank = sec.exercises || [];
  const order = bank.map((_, i) => (i + after + 1) % bank.length);
  return (
    order.find((i) => answers[exerciseKey(step, i)] === undefined) ??
    order.find((i) => answers[exerciseKey(step, i)] !== 1) ??
    -1
  );
}

export function required(sec: Section) {
  if (sec.exercises) return sec.exercises.length;
  if (sec.phase === 'warmup') return 2;
  if (sec.phase === 'grammar') return Math.max(8, sec.examples.length);
  return Math.max(1, sec.examples.length);
}

function doneTasks(sec: Section, step: number, record: Progress, threshold: number) {
  const done = new Set(
    record.turns.filter((t) => t.step === step && t.task !== undefined).map((t) => t.task),
  );
  if (sec.phase === 'listen' || sec.phase === 'vocab')
    sec.examples.forEach((_, i) => {
      const score = record.scores[exerciseKey(step, i)];
      if (score && (score.value >= threshold || (score.attempts ?? 0) >= 2)) done.add(i);
    });
  return done;
}

export function taskCount(sec: Section, step: number, record: Progress, threshold: number) {
  if (sec.exercises)
    return sec.exercises.filter((_, i) => record.answers[exerciseKey(step, i)] === 1).length;
  return doneTasks(sec, step, record, threshold).size;
}

export function isJapaneseOutput(text: string) {
  const clean = text.normalize('NFKC').replace(/[\s。！？!?、,.]/gu, '');
  return (
    clean.length >= 4 &&
    /[ぁ-んァ-ヶ]/u.test(clean) &&
    !/^(はい|ええ|いいえ|分かりました|わかりました|なるほど|そうです|うん+|そうですね|大丈夫です|わかりません)$/u.test(
      clean,
    )
  );
}

export function earnsTask(
  sec: Section,
  event: string,
  student: string,
  reply: Reply,
  prior: RecordedTurn[],
  step: number,
) {
  if (
    sec.exercises ||
    event !== 'student_speech' ||
    reply.masterySignal === 'not_yet' ||
    (reply.studentIntent && !['answer', 'roleplay', 'smalltalk'].includes(reply.studentIntent))
  )
    return false;
  if (
    /^(嗯+|好[吧的]?|知道了|懂了|明白了|继续|下一[题个步]|はい|うん)[。.!！]*$/u.test(
      student.trim(),
    )
  )
    return false;
  if (sec.phase === 'warmup') return true;
  if (reply.studentIntent === 'smalltalk') return false;
  if (sec.phase === 'roleplay') {
    const key = (s: string) => s.normalize('NFKC').replace(/[\s。！？!?、,.]/gu, '');
    return (
      isJapaneseOutput(student) &&
      !prior.some((t) => t.step === step && t.task !== undefined && key(t.student) === key(student))
    );
  }
  return /[ぁ-んァ-ヶ一-龥]/u.test(student);
}

const variations = [
  '换一个真实地点或时间，独立造句，不展示范句。',
  '用一个易混的错误说法让学生指出原因，再说正确句。',
  '给中文场景，请学生不看提示翻成日语。',
  '换对方的身份和礼貌度，再追问一次理由。',
  '从本节错题取一个要点，换词重测，等学生先答。',
  '给一个相反的条件，让学生自行修正原句。',
];

export function studyState(
  material: Lesson,
  record: Progress,
  step: number,
  clock: Clock,
  focused?: number,
) {
  const sec = material.sections[step];
  const phaseMinutes = sec.durationMinutes || 1;
  const phaseSeconds = clock[step] || 0;
  const elapsedSeconds = totalSeconds(clock);
  const targetMinutes = material.durationMinutes || 60;
  const completed = taskCount(sec, step, record, material.passThreshold ?? 80);
  const minimum = required(sec);
  const done = doneTasks(sec, step, record, material.passThreshold ?? 80);
  const pending = Array.from({ length: minimum }, (_, i) => i).filter((i) => !done.has(i));
  const item =
    focused !== undefined && pending.includes(focused) ? focused : (pending[0] ?? completed);
  const nextItem = pending.find((i) => i !== item) ?? Math.max(completed + 1, minimum);
  const endSeconds = material.sections
    .slice(0, step + 1)
    .reduce((n, s) => n + (s.durationMinutes ?? 0) * 60, 0);
  const ready = completed >= minimum;
  const remaining = endSeconds - elapsedSeconds;
  const extension =
    ready && remaining > 30 && !sec.exercises && sec.phase !== 'warmup' && sec.phase !== 'listen';
  const recent = record.turns.filter((t) => t.step === step).slice(-3);
  const attempted = Object.entries(record.errors ?? {}).filter(([, n]) => n > 0);
  const focusErrors = attempted
    .map(([key]) => {
      const [s, i] = key.split('/').map(Number);
      const ex = material.sections[s]?.exercises?.[i];
      return ex?.fullSentenceChoice ? ex.accept[0] : ex?.prompt.ja;
    })
    .filter(Boolean)
    .slice(-2);
  const difficultLines = Object.entries(record.scores)
    .filter(([, score]) => score.value < (material.passThreshold ?? 80))
    .map(([key]) => {
      const [s, i] = key.split('/').map(Number);
      return material.sections[s]?.examples[i]?.ja;
    })
    .filter(Boolean);
  const missedHere =
    sec.exercises?.filter((_, i) => record.answers[exerciseKey(step, i)] === 0).length || 0;
  const struggling =
    missedHere >= 2 ||
    (sec.phase === 'listen' && difficultLines.length >= 2) ||
    recent.filter(
      (t) =>
        t.teacher.masterySignal === 'not_yet' ||
        t.event === 'hint_request' ||
        t.teacher.studentIntent === 'stuck',
    ).length >= 2 ||
    (sec.phase === 'roleplay' &&
      completed < 2 &&
      Object.values(record.errors || {}).reduce((a, b) => a + b, 0) >= 3);
  const fluent =
    recent.length >= 2 &&
    recent.slice(-2).every((t) => t.task !== undefined && !t.teacher.correction && !t.selfStudy);
  const mode = struggling
    ? 'support'
    : remaining < 0
      ? 'compact'
      : extension || (fluent && remaining > 60 && !ready)
        ? 'transfer'
        : 'normal';
  const strategy = {
    support: '先用一个简单例子和半句提示，学生修正后换词重测。',
    compact: '时间偏紧，压缩重复讲解，保留每个目标和独立测验。',
    transfer: '学生进度快，少给提示，换新条件或相似结构检验迁移。',
    normal: '每次讲清一个小点，提一个问题后停下来等回答。',
  }[mode];
  function instruction(at: number): string {
    if (!sec.phase) return sec.title;
    const index = at % Math.max(1, sec.examples.length);
    const ex = sec.examples[index];
    if (sec.exercises) {
      const n =
        focused !== undefined && sec.exercises[focused]
          ? focused
          : nextQuestion(sec, step, record.answers);
      return n < 0
        ? '本组已完成，复盘易错点。'
        : '解释当前题的规则，先不透露答案。' +
            sec.exercises[n].prompt.ja +
            ' ' +
            sec.exercises[n].prompt.zh;
    }
    if (at >= minimum)
      return remaining > 30 && sec.phase !== 'listen' && sec.phase !== 'warmup'
        ? '加练 ' +
            variations[(at - minimum) % variations.length] +
            '本次围绕' +
            (sec.phase === 'roleplay' ? ex.zh : ex?.ja || sec.title)
        : '本阶段任务已完成，简短回顾，再请学生进入下一阶段。';
    if (sec.phase === 'warmup')
      return at === 0 ? sec.goal || sec.title : '换个条件，检验上一句能否独立复用。';
    if (sec.phase === 'roleplay') {
      const trap = [...focusErrors, ...difficultLines][at];
      return (
        '保持同一个场景，用日语自然接话，引导学生' +
        ex.zh +
        '。不要替学生回答。' +
        (trap ? '在新情境里暗测之前卡住的「' + trap + '」。' : '')
      );
    }
    if (sec.phase === 'listen') return '只示范并请学生原句跟读「' + ex.ja + '」。不得改写或换句。';
    if (sec.phase === 'vocab' && ex.cue?.startsWith('辨认词'))
      return '只做辨认。请学生说出「' + ex.ja + '」的意思，不要求造句。';
    const type =
      sec.phase === 'grammar'
        ? at < sec.examples.length
          ? '讲清使用场景、接续变化、易错点，再出一道小题。'
          : variations[
              Math.floor((at - sec.examples.length) / Math.max(1, sec.examples.length)) %
                variations.length
            ]
        : '教读音、核心义和常用搭配，再让学生替换或回忆。';
    return (type + '目标「' + ex.ja + '」' + ex.zh + '。' + (ex.cue || '')).slice(0, 1000);
  }
  const pacing: NonNullable<SessionContext['pacing']> = {
    elapsedSeconds,
    phaseSeconds,
    targetMinutes,
    phaseMinutes,
    completed,
    item,
    nextItem,
    required: minimum,
    extension,
    instruction: strategy + instruction(item),
    next: instruction(nextItem),
  };
  return { completed, minimum, ready, extension, mode, pacing, remaining, item, nextItem };
}

export function guidedGate(
  material: Lesson,
  record: Progress,
  rounds: number,
): import('./lesson').LessonGateEvaluation {
  const passThreshold = material.passThreshold ?? 80;
  const quiz = material.sections.flatMap((sec, step) =>
    (sec.exercises || []).map((q, i) => ({
      q,
      sec,
      right: record.answers[exerciseKey(step, i)] === 1,
    })),
  );
  const quizRight = quiz.filter((q) => q.right).length;
  const exit = quiz.filter((q) => q.sec.phase === 'exit');
  const checks = material.sections.map((s, i) => ({
    sec: s,
    done: taskCount(s, i, record, passThreshold),
    need: required(s),
  }));
  const studied = checks
    .filter((c) => ['grammar', 'vocab'].includes(c.sec.phase!))
    .every((c) => c.done >= c.need);
  const examDone = exit.length > 0 && exit.every((x) => x.right);
  const listen = material.sections.findIndex((s) => s.phase === 'listen');
  const targets = material.sections[listen].examples;
  const scores = targets.map((_, i) => record.scores[exerciseKey(listen, i)]).filter(Boolean);
  const pronPassed = scores.filter((sc) => sc.value >= passThreshold).length;
  const role = material.sections.findIndex((s) => s.phase === 'roleplay');
  const turns = record.turns.filter(
    (t) =>
      t.step === role &&
      t.event === 'student_speech' &&
      t.task !== undefined &&
      isJapaneseOutput(t.student),
  );
  const communication = new Set(turns.map((t) => t.task)).size;
  const verified = turns.some((t) => !t.selfStudy && t.teacher.masterySignal === 'passed');
  const weakPoints = [
    ...checks
      .filter((c) => c.done < c.need && c.sec.phase !== 'warmup')
      .map((c) => c.sec.title + ' ' + c.done + '/' + c.need),
    ...quiz.filter((x) => !x.right).map((x) => x.q.prompt.ja + ' ' + x.q.prompt.zh),
    ...scores.filter((sc) => sc.value < passThreshold).map((sc) => sc.hint),
    ...turns.filter((t) => t.teacher.correction).map((t) => t.teacher.correction),
  ]
    .map((w) => w.slice(0, 250))
    .slice(0, 10);
  const comprehension =
    studied && examDone && quizRight === quiz.length
      ? 'pass'
      : studied && quizRight >= Math.ceil(quiz.length * 0.7)
        ? 'borderline'
        : 'fail';
  const pronunciation =
    pronPassed >= Math.min(4, targets.length) && scores.length >= targets.length
      ? 'pass'
      : scores.length && !pronPassed
        ? 'fail'
        : 'borderline';
  const spoken =
    communication >= 6 && verified ? 'pass' : communication >= 3 ? 'borderline' : 'fail';
  const complete = checks.every((c) => c.sec.phase === 'warmup' || c.done >= c.need);
  const pass =
    complete && comprehension === 'pass' && spoken === 'pass' && pronunciation !== 'fail';
  const partial =
    !pass &&
    comprehension !== 'fail' &&
    spoken !== 'fail' &&
    (rounds >= 2 || complete) &&
    exit.some((q) => q.right);
  if (!verified) weakPoints.push('还需老师确认一次独立情景表达。');
  if (!scores.length) weakPoints.push('未采集语音，文字复述不产生音素分。');
  return {
    passThreshold,
    decision: pass ? 'PASS' : partial ? 'CONDITIONAL_PASS' : 'HOLD',
    unlockExercises: pass || partial,
    recommendedTier: pass
      ? 'standard_and_extension'
      : partial
        ? 'foundation_only'
        : 'remediation_first',
    dimensions: { comprehension, pronunciation, communication: spoken },
    metrics: {
      quizRight,
      quizTotal: quiz.length,
      pronPassed,
      pronAttempted: scores.length,
      pronTotal: targets.length,
      turnsCount: communication,
      teacherPassedSteps: checks.filter((c) => c.done >= c.need).length,
    },
    weakPoints,
    summary: pass
      ? '本课核心任务已完成。可归档并继续下一课。'
      : partial
        ? '本课可以先做基础巩固，保留当前进度，稍后复测薄弱项。'
        : '已保留学习进度。请从未完成的任务继续，最后再做独立检验。',
  };
}
