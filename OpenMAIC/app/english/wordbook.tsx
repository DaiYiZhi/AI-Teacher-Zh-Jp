'use client';
import { useState } from 'react';
import { z } from 'zod';
import { Bookmark, BookOpen, Check, RotateCcw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { answerKey } from '@/lib/english-classroom/course';
import { exampleParts, removeTerm } from '@/lib/english-classroom/tutorial';
import type { Line } from '@/lib/english-classroom/themes';
import { Listen, useSaved } from './tools';
import styles from './room.module.css';

const stored = z.record(
  z.string(),
  z.object({
    line: z.tuple([z.string(), z.string(), z.string(), z.string()]),
    saved: z.boolean(),
    missed: z.boolean(),
  }),
);
function key(line: Line) {
  return JSON.stringify([answerKey(line[1]), line[2]]);
}
export function useWordbook(scope: string) {
  const [entries, save, err] = useSaved('wordbook:' + scope, stored, {});
  function change(line: Line, mode: 'save' | 'miss' | 'clear') {
    save((old) => {
      const id = key(line);
      const previous = old[id];
      const saved = mode === 'save' ? !previous?.saved : !!previous?.saved;
      const missed = mode === 'miss' || (mode === 'save' && !!previous?.missed);
      if (!missed && !saved && !previous) return old;
      const next = { ...old };
      if (missed || saved) next[id] = { line, saved, missed };
      else delete next[id];
      return next;
    });
  }
  return { entries, change, err };
}

type Book = ReturnType<typeof useWordbook>;
function Example({ line }: { line: Line }) {
  const [before, word, after] = exampleParts(line);
  return (
    <span lang="en">
      {before}
      <mark>{word}</mark>
      {after}
    </span>
  );
}

function Word({ line, book, slow }: { line: Line; book: Book; slow: boolean }) {
  const [sentence, term, gloss, translation] = line;
  const state = book.entries[key(line)];
  return (
    <div className={styles.word}>
      <div className={styles.bar}>
        <strong lang="en">{term}</strong>
        <button
          aria-pressed={!!state?.saved}
          onClick={() => book.change(line, 'save')}
          aria-label={(state?.saved ? '取消收藏 ' : '收藏 ') + term}
        >
          <Bookmark size={15} fill={state?.saved ? 'currentColor' : 'none'} />
          {state?.saved ? '已收藏' : '收藏'}
        </button>
      </div>
      <div>
        {gloss} {state?.missed && <small className={styles.no}>待复习</small>}
      </div>
      <p>
        <Example line={line} />
      </p>
      <small>{translation}</small>
      <div className={styles.inline}>
        <Listen label="听词" text={term} slow={slow} />
        <Listen label="听例句" text={sentence} slow={slow} />
      </div>
    </div>
  );
}

function Drill({ line, book, next }: { line: Line; book: Book; next: () => void }) {
  const [draft, write] = useState('');
  const [checked, check] = useState(false);
  const correct = answerKey(draft) === answerKey(line[1]);
  return (
    <div className={styles.drill}>
      <div className={styles.bar}>
        <strong>语境拼写</strong>
        <Listen text={line[1]} label="听词" />
      </div>
      <p>{line[3]}</p>
      <p lang="en">{removeTerm(line)}</p>
      <form
        className={styles.inline}
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          if (checked && correct) {
            book.change(line, 'clear');
            next();
            return;
          }
          check(true);
          if (!correct) book.change(line, 'miss');
        }}
      >
        <input
          aria-label="单词本拼写"
          placeholder="补出缺少的表达"
          value={draft}
          onChange={(e) => {
            write(e.target.value);
            check(false);
          }}
        />
        <button className={styles.primary} disabled={!draft.trim()}>
          {checked && correct ? '记住了，下一词' : '核对拼写'}
        </button>
      </form>
      {checked && (
        <p role="status">
          {correct ? '正确。读一遍完整句子再继续。' : '参考写法　' + line[1] + '。改完再核对一次。'}
        </p>
      )}
    </div>
  );
}

export function Wordbook({
  lines,
  book,
  slow,
  review = false,
}: {
  lines: Line[];
  book: Book;
  slow: boolean;
  review?: boolean;
}) {
  const [open, show] = useState(false);
  const [view, filter] = useState<'lesson' | 'saved' | 'missed'>(review ? 'missed' : 'lesson');
  const [queue, setQueue] = useState<Line[] | null>(null);
  const [query, search] = useState('');
  const saved = Object.values(book.entries);
  const missed = saved.filter((v) => v.missed).length;
  const display = (
    view === 'lesson' ? lines : saved.filter((v) => v[view]).map((v) => v.line)
  ).filter((line) => line.join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  function close() {
    show(false);
    setQueue(null);
    search('');
  }
  return (
    <>
      <button
        className={styles.wordsButton}
        onClick={() => {
          filter(review && missed ? 'missed' : 'lesson');
          show(true);
        }}
      >
        <BookOpen size={15} /> 单词本 · {lines.length} 词 {missed > 0 && <span>待练 {missed}</span>}
      </button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) close();
        }}
      >
        <DialogContent className="max-w-[min(780px,96vw)] max-h-[90dvh] overflow-y-auto block bg-white text-slate-900">
          <div lang="zh-CN" className={styles.book}>
            <DialogTitle>我的单词本</DialogTitle>
            <DialogDescription>
              听词、跟读整句，再遮住原词练拼写。错词自动进入待复习，收藏会保留。
            </DialogDescription>
            {queue ? (
              <>
                <div className={styles.bar}>
                  <span>剩余 {queue.length} 词</span>
                  <button onClick={() => setQueue(null)}>返回词卡</button>
                </div>
                {queue[0] ? (
                  <Drill
                    key={key(queue[0])}
                    line={queue[0]}
                    book={book}
                    next={() => setQueue(queue.slice(1))}
                  />
                ) : (
                  <p role="status">这组词已经练完。</p>
                )}
              </>
            ) : (
              <>
                <div className={styles.inline}>
                  {(
                    [
                      ['lesson', '本课'],
                      ['saved', '已收藏'],
                      ['missed', '待复习'],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      aria-pressed={view === v}
                      onClick={() => {
                        filter(v);
                        search('');
                      }}
                    >
                      {label} {v === 'lesson' ? lines.length : saved.filter((e) => e[v]).length}
                    </button>
                  ))}
                </div>
                <div className={styles.inline}>
                  <input
                    aria-label="搜索单词本"
                    type="search"
                    placeholder="搜单词、短语或中文"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <button
                    className={styles.primary}
                    disabled={!display.length}
                    onClick={() => setQueue(display)}
                  >
                    <RotateCcw size={14} />
                    拼写练习
                  </button>
                </div>
                <div className={styles.wordList}>
                  {display.map((line) => (
                    <Word key={key(line)} line={line} book={book} slow={slow} />
                  ))}
                </div>
                {!display.length && <p>这里还没有匹配的词。</p>}
              </>
            )}
            {book.err && <p role="alert">单词本暂时无法保存，请检查浏览器存储空间。</p>}
            <button onClick={close}>
              <Check size={14} />
              返回课堂
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function WordNote({ line, book }: { line: Line; book: Book }) {
  return (
    <div className={styles.wordNote}>
      <Example line={line} />
      <Listen text={line[0]} label="听完整句" />
      <button onClick={() => book.change(line, 'save')}>
        <Bookmark size={14} />
        {book.entries[key(line)]?.saved ? '已收藏' : '收藏这个词'}
      </button>
    </div>
  );
}
