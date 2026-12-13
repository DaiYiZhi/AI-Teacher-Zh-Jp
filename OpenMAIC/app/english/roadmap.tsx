'use client';
import { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Headphones,
  Mic,
  PenLine,
  Search,
} from 'lucide-react';
import { levels, stages, skills, aims, type Lesson } from '@/lib/english-classroom/course';
import type { Progress } from '@/lib/english-classroom/practice';
import styles from './room.module.css';
import { Outline } from './outline';

const icons = { listening: Headphones, reading: BookOpen, speaking: Mic, writing: PenLine };
export function Roadmap({
  lessons,
  unit,
  choose,
  progress,
}: {
  lessons: Lesson[];
  unit: Lesson;
  choose: (id: string) => void;
  progress: Progress;
}) {
  const [query, search] = useState('');
  const [skill, filterSkill] = useState('');
  const [status, filterStatus] = useState('');
  const [expanded, expand] = useState(false);
  const stage = lessons.filter((l) => l.level === unit.level);
  const modules = Array.from(new Set(stage.map((l) => l.module)));
  const done = stage.filter((l) => progress[l.id]?.done).length;
  const keyword = query.trim().toLowerCase();
  const filtering = !!(keyword || skill || status);
  const matches = stage.filter(
    (l) =>
      (!skill || l.skill === skill) &&
      (!status ||
        (status === 'review'
          ? progress[l.id]?.review
          : status === 'done'
            ? progress[l.id]?.done
            : !progress[l.id]?.done)) &&
      (!keyword ||
        [l.number, l.module, l.title, l.exam, skills[l.skill], l.method, ...l.words]
          .join(' ')
          .toLowerCase()
          .includes(keyword)),
  );
  const list = filtering ? matches : stage.filter((l) => l.moduleNumber === unit.moduleNumber);
  function clear() {
    search('');
    filterSkill('');
    filterStatus('');
  }
  function jump(pool: Lesson[]) {
    clear();
    choose((pool.find((l) => !progress[l.id]?.done) ?? pool[0]).id);
  }
  return (
    <aside className={styles.side}>
      <div className={styles.bar}>
        <h3>学习路线</h3>
        <Outline
          lessons={lessons}
          unit={unit}
          progress={progress}
          go={(id) => {
            clear();
            expand(false);
            choose(id);
          }}
        />
      </div>
      <small className={styles.stageCount}>
        本级已学 {done} / {stage.length} 课
      </small>
      <progress aria-label="本级进度" value={done} max={stage.length} />
      <div className={styles.selectors}>
        <select
          aria-label="课程级别"
          value={unit.level}
          onChange={(e) => jump(lessons.filter((l) => l.level === e.target.value))}
        >
          {levels.map((level) => (
            <option key={level} value={level}>
              {level}　{stages[level]} · {lessons.filter((l) => l.level === level).length} 课
            </option>
          ))}
        </select>
        <select
          aria-label="主题单元"
          value={unit.module}
          onChange={(e) => jump(stage.filter((l) => l.module === e.target.value))}
        >
          {modules.map((m, i) => (
            <option key={m} value={m}>
              {String(i + 1).padStart(2, '0')}　{m}
            </option>
          ))}
        </select>
      </div>
      <p className={styles.aim}>{aims[unit.level]}</p>
      <button className={styles.expand} aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? '收起目录' : '选课与搜索'} <ChevronDown size={15} />
      </button>
      <div className={styles.catalog} data-expanded={expanded}>
        <div className={styles.search}>
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            aria-label="搜索本级课程"
            placeholder="搜本级课名、词汇、考点"
          />
        </div>
        <div className={styles.filters}>
          <select
            aria-label="按技能筛选"
            value={skill}
            onChange={(e) => filterSkill(e.target.value)}
          >
            <option value="">全部技能</option>
            {Object.entries(skills).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="按进度筛选"
            value={status}
            onChange={(e) => filterStatus(e.target.value)}
          >
            <option value="">全部进度</option>
            <option value="todo">未完成</option>
            <option value="review">待复习</option>
            <option value="done">已完成</option>
          </select>
        </div>
        <div className={styles.bar}>
          <small>
            {filtering ? '本级匹配' : '本单元'} · {list.length} 课
          </small>
          {filtering && (
            <button className={styles.clear} onClick={clear}>
              清除筛选
            </button>
          )}
        </div>
        <nav aria-label="本级课程" className={styles.list}>
          {!list.length && (
            <p className={styles.meta}>本级没有符合条件的课。试试其他关键词或清除筛选。</p>
          )}
          {list.map((l) => {
            const Icon = icons[l.skill];
            return (
              <button
                key={l.id}
                aria-current={unit.id === l.id ? 'step' : undefined}
                onClick={() => {
                  choose(l.id);
                  expand(false);
                }}
              >
                <Icon size={16} />
                <span>
                  第 {l.number} 课 · {skills[l.skill]}
                  {filtering ? ' · ' + l.module : ''}
                  <b>{l.title}</b>
                </span>
                {progress[l.id]?.review ? (
                  <small>复习</small>
                ) : (
                  progress[l.id]?.done && <CheckCircle2 aria-label="已完成" size={15} />
                )}
              </button>
            );
          })}
        </nav>
        <small>
          全程 {lessons.length.toLocaleString('en-US')} 课 · 本级 {modules.length}{' '}
          个单元。进度保存在当前浏览器。{unit.exam ? 'A 类与 G 类分别记录。' : '基础课共用进度。'}
        </small>
      </div>
    </aside>
  );
}
