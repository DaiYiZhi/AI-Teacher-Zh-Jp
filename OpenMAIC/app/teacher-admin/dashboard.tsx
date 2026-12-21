'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Users,
  MessagesSquare,
  ClipboardCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  ArrowUpRight,
  Copy,
  ChartNoAxesCombined,
  Pause,
  Play,
  KeyRound,
  Volume2,
} from 'lucide-react';
import { TeacherKeys } from './teacher-keys';
import type { HistoryEntry, Learner } from '@/lib/teacher-activity';
import s from './dashboard.module.css';

const endpoint = '/api/teacher-admin';
const labels = { visit: '进入课堂', chat: '私教对话', answer: '随堂作答', paper: '提交试卷' };
const date = (t: number) =>
  new Date(t).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const percent = (correct: number, graded: number) =>
  graded ? Math.round((100 * correct) / graded) + '%' : '—';

function Entry({ event }: { event: HistoryEntry }) {
  const items = event.items;
  const graded = items.filter((a) => a.correct !== null);
  const head = (
    <div className={s.entryHead}>
      <span className={s.tag}>{event.language === 'en' ? '英语' : '日语'}</span>
      <b>{labels[event.kind]}</b>
      <span>{event.title}</span>
      {!!graded.length && (
        <strong>
          {graded.filter((a) => a.correct).length} / {graded.length} 正确
        </strong>
      )}
      <time>{date(event.time)}</time>
    </div>
  );
  if (!items.length) return <div className={s.entry}>{head}</div>;
  return (
    <details className={s.entry} open={event.kind !== 'paper'}>
      <summary>{head}</summary>
      {items.map((a, i) => (
        <section className={s.question} key={i}>
          <div>
            <b>
              {items.length > 1 ? '第 ' + (i + 1) + ' 题　' : ''}
              {a.prompt}
            </b>
          </div>
          <p>
            <span data-mark={a.correct === null ? 'open' : String(a.correct)}>
              {a.correct === null ? '学员' : a.correct ? '答对' : '需复习'}
            </span>
            {a.student || '未作答'}
          </p>
          {a.expected && a.correct !== true && (
            <p>
              <span>参考</span>
              {a.expected}
            </p>
          )}
          {a.teacher && (
            <p>
              <span>老师</span>
              {a.teacher}
            </p>
          )}
        </section>
      ))}
    </details>
  );
}

function History({ email, version }: { email: string; version: number }) {
  const [data, setData] = useState<HistoryEntry[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const current = useRef<AbortController | null>(null);
  const load = useCallback(
    async (before?: number) => {
      current.current?.abort();
      const controller = new AbortController();
      current.current = controller;
      setBusy(true);
      setError(false);
      try {
        const params = new URLSearchParams({ email });
        if (before) params.set('before', String(before));
        const res = await fetch(endpoint + '?' + params, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const rows: HistoryEntry[] = await res.json();
        if (controller.signal.aborted) return;
        setData((old) => (before ? [...old, ...rows] : rows));
        setMore(rows.length === 20);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    },
    [email],
  );
  useEffect(() => {
    void load();
    return () => current.current?.abort();
  }, [load, version]);
  const show = data.filter(
    (v) =>
      filter === 'all' ||
      (filter === 'missed' ? v.items.some((a) => a.correct === false) : filter === v.kind),
  );
  return (
    <>
      <div className={s.filters}>
        {Object.entries({
          all: '全部',
          chat: '对话',
          answer: '随堂作答',
          paper: '试卷',
          missed: '含错题',
        }).map(([key, name]) => (
          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {name}
          </button>
        ))}
      </div>
      {show.map((event) => (
        <Entry event={event} key={event.id} />
      ))}
      <div className={s.foot}>
        {error
          ? '加载失败，请刷新重试。'
          : busy
            ? '正在读取…'
            : !show.length
              ? more
                ? '已加载的记录中没有匹配项。'
                : '还没有这类记录。'
              : ''}
        {!busy && more && <button onClick={() => load(data.at(-1)?.seq)}>加载更早的记录</button>}
      </div>
    </>
  );
}

function Share({ host }: { host: string }) {
  const [copied, setCopied] = useState('');
  return (
    <section className={s.share}>
      <h2>分享课堂</h2>
      <p>
        先把朋友的邮箱加入 Cloudflare Access
        的允许名单，再把链接发给对方。首次登录后，这里就会显示学习记录。
      </p>
      {host &&
        ['english', 'japanese'].map((lang) => {
          const link = 'https://' + host + '/ai/teacher/' + lang;
          return (
            <div key={lang} className={s.link}>
              <a href={link} target="_blank" rel="noreferrer">
                {lang === 'english' ? '英语私教' : '日语课堂'} <ArrowUpRight size={15} />
              </a>
              <span>{link}</span>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(lang);
                  } catch {
                    setCopied('error');
                  }
                }}
              >
                <Copy size={14} />
                {copied === lang ? '已复制' : '复制链接'}
              </button>
            </div>
          );
        })}
      {copied === 'error' && <p role="alert">无法访问剪贴板，请选中链接复制。</p>}
    </section>
  );
}

export function Dashboard() {
  const [users, setUsers] = useState<Learner[]>([]);
  const [host, setHost] = useState('');
  const [email, select] = useState('');
  const [search, find] = useState('');
  const [version, refresh] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [share, toggleShare] = useState(false);
  const [keys, showKeys] = useState<'all' | 'tts' | null>();
  useEffect(() => {
    const openPanel = () => {
      const hash = window.location.hash;
      showKeys(hash === '#shared-keys' ? 'all' : hash === '#shared-tts' ? 'tts' : null);
    };
    queueMicrotask(openPanel);
    window.addEventListener('hashchange', openPanel);
    return () => window.removeEventListener('hashchange', openPanel);
  }, []);
  function panel(next: 'all' | 'tts' | null) {
    const hash = next === 'tts' ? '#shared-tts' : next === 'all' ? '#shared-keys' : '';
    window.history.replaceState(null, '', window.location.pathname + window.location.search + hash);
    showKeys(next);
  }
  const [time, setTime] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    const load = async () => {
      try {
        const res = await fetch(endpoint, { cache: 'no-store', signal: ctl.signal });
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (ctl.signal.aborted) return;
        setUsers(result.learners);
        setHost(result.host);
        setTime(Date.now());
        setReady(true);
        setError('');
      } catch {
        if (!ctl.signal.aborted) setError('无法读取本机记录，请检查课堂服务。');
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      ctl.abort();
      clearInterval(timer);
    };
  }, [version]);
  const matches = users.filter((u) => u.email.includes(search.trim().toLowerCase()));
  const selected = matches.find((u) => u.email === email) ?? matches[0];
  const count = (key: 'visits' | 'answers' | 'correct' | 'graded') =>
    users.reduce((n, u) => n + u[key], 0);
  async function toggle(user: Learner) {
    if (!user.paused && !confirm('暂停 ' + user.email + ' 的英、日语课堂访问？学习记录会保留。'))
      return;
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, paused: !user.paused }),
      });
      if (!res.ok) throw new Error();
      refresh((n) => n + 1);
    } catch {
      setError('未能更新访问状态，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={s.room} lang="zh-CN">
      <header>
        <div className={s.wrap}>
          <b>
            <BookOpen size={21} />
            语言课堂
          </b>
          <span>
            <ShieldCheck size={15} />
            仅本机管理
          </span>
          <a href="/english">英语私教</a>
          <a href="/japanese">日语课堂</a>
        </div>
      </header>
      <div className={s.wrap}>
        <div className={s.heading}>
          <div>
            <h1>课堂管理</h1>
            <p>{time ? '名单更新于 ' + date(time) + ' · 每 30 秒自动更新' : '正在连接本机课堂…'}</p>
          </div>
          <button
            disabled={keys === undefined}
            onClick={() => panel(keys === 'tts' ? null : 'tts')}
            aria-expanded={keys === 'tts'}
            aria-controls="shared-keys"
          >
            <Volume2 size={15} />
            共享 TTS 音色
          </button>
          <button
            disabled={keys === undefined}
            onClick={() => panel(keys === 'all' ? null : 'all')}
            aria-expanded={keys === 'all'}
            aria-controls="shared-keys"
          >
            <KeyRound size={15} />
            共享 API 设置
          </button>
          <button onClick={() => refresh((n) => n + 1)}>
            <RefreshCw size={15} />
            刷新记录
          </button>
          {users.length > 0 && (
            <button className={s.primary} onClick={() => toggleShare(!share)}>
              分享课堂
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {keys && (
          <TeacherKeys sharing={!!host} voicesOnly={keys === 'tts'} close={() => panel(null)} />
        )}
        <div className={s.stats}>
          {(
            [
              [Users, '学员人数', users.length],
              [MessagesSquare, '进入课堂', count('visits')],
              [ClipboardCheck, '作答题数', count('answers')],
              [ChartNoAxesCombined, '客观题正确率', percent(count('correct'), count('graded'))],
            ] as const
          ).map(([Icon, title, value]) => (
            <div key={title}>
              <Icon size={19} />
              <p>{title}</p>
              <strong>{ready ? value : '—'}</strong>
            </div>
          ))}
        </div>
        {host && (share || (!users.length && ready)) && <Share host={host} />}
        <div className={s.grid}>
          <aside>
            <h2>
              学员 <small>{matches.length}</small>
            </h2>
            <label>
              <Search size={16} />
              <input
                aria-label="查找邮箱"
                value={search}
                onChange={(e) => find(e.target.value)}
                placeholder="查找邮箱"
              />
            </label>
            {matches.map((user) => (
              <button
                key={user.email}
                aria-pressed={selected === user}
                onClick={() => select(user.email)}
              >
                <b>{user.email}</b>
                <p>
                  {user.paused ? '已暂停' : date(user.lastSeen)}　·　{user.answers} 题
                </p>
              </button>
            ))}
            {!matches.length && <p>{search ? '没有匹配的邮箱' : '等待首次登录'}</p>}
          </aside>
          <article>
            {!selected ? (
              <div className={s.empty}>
                <BookOpen size={36} />
                <h2>学习记录</h2>
                <p>选中学员后，可以查看私教对话、随堂练习、试卷和逐题批改。</p>
              </div>
            ) : (
              <>
                <div className={s.head}>
                  <div>
                    <h2>{selected.email}</h2>
                    <p>
                      {selected.paused ? '已暂停' : '访问正常'}　·　最近使用{' '}
                      {date(selected.lastSeen)}
                    </p>
                  </div>
                  <button onClick={() => toggle(selected)} disabled={busy}>
                    {selected.paused ? <Play size={14} /> : <Pause size={14} />}
                    {selected.paused ? '恢复访问' : '暂停访问'}
                  </button>
                </div>
                <div className={s.summary}>
                  <span>
                    英语 <b>{selected.english}</b> 次
                  </span>
                  <span>
                    日语 <b>{selected.japanese}</b> 次
                  </span>
                  <span>
                    交卷 <b>{selected.papers}</b> 份
                  </span>
                  <span>
                    客观题{' '}
                    <b>
                      {selected.correct} / {selected.graded}
                    </b>{' '}
                    正确
                  </span>
                  <span>
                    AI 请求 <b>{selected.ai}</b>
                  </span>
                  <span>
                    语音请求 <b>{selected.speech}</b>
                  </span>
                </div>
                <History key={selected.email} email={selected.email} version={version} />
              </>
            )}
          </article>
        </div>
        <p className={s.note}>
          作答题数只统计已填写的题。客观题正确率包含未答题，开放题单独展示。后台不保存录音。请求次数包含失败和重试，不能用来计算费用。
        </p>
      </div>
    </main>
  );
}
