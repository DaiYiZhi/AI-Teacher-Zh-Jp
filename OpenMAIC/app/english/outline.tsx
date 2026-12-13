'use client';
import { useState } from 'react';
import { ArrowRight, BookOpen, CheckCircle2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { levels, skills, stages, type Lesson, type Level } from '@/lib/english-classroom/course';
import type { Progress } from '@/lib/english-classroom/practice';
import styles from './room.module.css';

const targets: Record<Level, [string, string, string, string]> = {
  'Pre-A1': [
    '听出名字、房间号、数量和常见物品。',
    '自我介绍、介绍家人并提出简单请求。',
    '看懂颜色、物品和位置之间的对应关系。',
    '独立写出有主语和动词的短句，区分单复数。',
  ],
  A1: [
    '在短对话中抓时间、价格和对方更正的数量。',
    '描述习惯、兴趣与能力，问路、邀请朋友。',
    '读时间表、价目表和活动安排，找到对应细节。',
    '写两三句消息，交代时间地点，检查冠词和介词。',
  ],
  A2: [
    '从通知中分清原计划、实际安排和原因。',
    '叙述过去的经历，比较选择，说明理由。',
    '读条件、例外、流程和先后关系。',
    '写简短信件，说明背景、请求或建议及下一步。',
  ],
  B1: [
    '从生活对话中摘录最终确认的信息，按要求填表。',
    '回答简短访谈问题，用具体经历支撑理由。',
    '区分事实一致、明确相反和原文没有交代。',
    '写出完整论证段，连接观点、原因和实例。',
  ],
  B2: [
    '跟进独白的方位、步骤和变化，区分人物观点。',
    '用一分钟准备话题卡，再作一到两分钟连贯陈述。',
    '概括段落功能，分清标题与支持细节。',
    '约 20 分钟完成至少 150 词的图表概述或书信，逐项回应要求。',
  ],
  C1: [
    '记录多人讨论的提议、质疑、最终决定与分工。',
    '讨论社会问题，提出反例，解释观点成立的条件。',
    '区分作者的立场、引述和可以核实的事实。',
    '约 40 分钟完成至少 250 词的论证，回应反方并权衡证据。',
  ],
  C2: [
    '跟进学术独白，准确记录研究方法、限制与推论。',
    '准确复述他人的理由，有分寸地提出质疑和修正。',
    '综合多份材料，识别分母、基线及未明说的前提。',
    '按读者转换语域，在证据有限时提出有条件的建议。',
  ],
};

export function Outline({
  lessons,
  unit,
  progress,
  go,
}: {
  lessons: Lesson[];
  unit: Lesson;
  progress: Progress;
  go: (id: string) => void;
}) {
  const [level, select] = useState(unit.level);
  const [open, show] = useState(false);
  const stage = lessons.filter((l) => l.level === level);
  const groups = new Map<string, Lesson[]>();
  for (const lesson of stage) {
    if (!groups.has(lesson.module)) groups.set(lesson.module, []);
    groups.get(lesson.module)!.push(lesson);
  }
  return (
    <Dialog open={open} onOpenChange={show}>
      <button
        className={styles.outlineButton}
        onClick={() => {
          select(unit.level);
          show(true);
        }}
      >
        <BookOpen size={15} /> 查看考纲
      </button>
      <DialogContent className="max-w-[min(890px,95vw)] max-h-[88dvh] overflow-y-auto gap-4">
        <DialogTitle className="text-xl">英语课程大纲</DialogTitle>
        <DialogDescription>
          全程 {lessons.length.toLocaleString('en-US')} 课。按 CEFR 能力分级，B1
          起逐步练习雅思题型。各级课时和顺序为本站教学安排，学习进度不折算成雅思分数。
        </DialogDescription>
        <div className={styles.levels} aria-label="考纲级别">
          {levels.map((l) => (
            <button key={l} aria-pressed={level === l} onClick={() => select(l)}>
              {l}
            </button>
          ))}
        </div>
        <div className={styles.gridTitle}>
          <strong>
            {level} · {stages[level]}
          </strong>
          <span>
            {groups.size} 个单元　已学 {stage.filter((l) => progress[l.id]?.done).length} /{' '}
            {stage.length} 课
          </span>
        </div>
        <dl className={styles.goals}>
          {Object.values(skills).map((name, i) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{targets[level][i]}</dd>
            </div>
          ))}
        </dl>
        <div className={styles.units}>
          {Array.from(groups, ([name, group]) => {
            const next = group.find((l) => !progress[l.id]?.done) ?? group[0];
            const complete = group.filter((l) => progress[l.id]?.done).length;
            return (
              <button
                key={name}
                onClick={() => {
                  show(false);
                  go(next.id);
                }}
              >
                <span>
                  {String(next.moduleNumber).padStart(2, '0')}　{name}
                </span>
                <small>
                  第 {group[0].number}–{group.at(-1)!.number} 课 · 已学 {complete}/{group.length}
                </small>
                <p>{group[0].focus ?? group.map((l) => l.title).join('、')}</p>
                {complete === group.length ? <CheckCircle2 size={16} /> : <ArrowRight size={16} />}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
