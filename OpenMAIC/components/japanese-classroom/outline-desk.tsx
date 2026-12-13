'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, FileUp, Loader2, Sparkles, Zap } from 'lucide-react';
import { classroomPath } from '@/lib/classroom-path';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { partCount, pacePreparedLesson } from '@/lib/japanese-classroom/hour-lesson';
import { MAX_OUTLINE, type Lesson, type Plan } from '@/lib/japanese-classroom/lesson';
import {
  askTeacher,
  fetchWorkspaceCatalog,
  fetchWorkspaceUnit,
  type WorkspaceCatalog,
} from '@/lib/japanese-classroom/client';
import {
  addCourse,
  getLesson,
  listCourses,
  openLesson,
  openWorkspaceUnitLesson,
  type Classroom,
  type Course,
} from '@/lib/japanese-classroom/notebook';
import { readOutlineFile } from '@/lib/japanese-classroom/outline-file';

const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;

export function OutlineDesk({
  current,
  close,
  settings,
}: {
  current: Classroom;
  close: () => void;
  settings: () => void;
}) {
  const [tab, setTab] = useState<'jlpt' | 'custom'>('jlpt');
  const [catalog, setCatalog] = useState<WorkspaceCatalog | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<string>('N4');
  const [selectedUnitId, setSelectedUnitId] = useState<string>('N4-01');
  const [part, setPart] = useState(1);
  const [query, setQuery] = useState('');

  const [library, setLibrary] = useState<Course[]>([current.course]);
  const [chosen, setChosen] = useState<Course | null>(current.course);
  const [index, setIndex] = useState(current.record.index);
  const [name, setName] = useState(current.course.file);
  const [source, setSource] = useState(current.course.source);
  const [prepared, setPrepared] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const ctl = new AbortController();
    void fetchWorkspaceCatalog(ctl.signal)
      .then((data) => {
        if (!live) return;
        setCatalog(data);
        if (!data.available) {
          setTab('custom');
        } else {
          const cur = current.record.material.unitId || data.currentUnit || 'N4-01';
          const lvl = cur.split('-')[0] || 'N4';
          setSelectedLevel(lvl);
          setSelectedUnitId(cur);
          setPart(cur === data.currentUnit ? data.currentPart ?? 1 : current.record.material.part ?? 1);
        }
      })
      .catch(() => {
        if (live) {
          setCatalog({ available: false });
          setTab('custom');
        }
      });

    listCourses()
      .then((all) => {
        if (live) setLibrary(all);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
      ctl.abort();
      pending.current?.abort();
    };
  }, [current.record.material.unitId, current.record.material.part]);

  useEffect(() => {
    let live = true;
    setPrepared(false);
    if (chosen) {
      void getLesson(chosen.id, index)
        .then((r) => {
          if (live) setPrepared(Boolean(r));
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    }
    return () => {
      live = false;
    };
  }, [chosen, index]);

  const filteredUnits = useMemo(() => {
    if (!catalog?.units) return [];
    const q = query.trim().toLowerCase();
    return catalog.units.filter((u) => {
      if (u.unit_id === 'N5-00') return false;
      if (u.level !== selectedLevel) return false;
      if (!q) return true;
      return (
        u.unit_id.toLowerCase().includes(q) ||
        u.title.toLowerCase().includes(q) ||
        u.theme.toLowerCase().includes(q)
      );
    });
  }, [catalog, selectedLevel, query]);

  useEffect(() => {
    if (filteredUnits.length > 0 && !filteredUnits.some((u) => u.unit_id === selectedUnitId)) {
      setSelectedUnitId(filteredUnits[0].unit_id);
      setPart(1);
    }
  }, [filteredUnits, selectedUnitId]);

  function select(course: Course) {
    setChosen(course);
    setName(course.file);
    setSource(course.source);
    setIndex(0);
    setError('');
  }

  async function work(label: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy(label);
    setError('');
    try {
      await fn(ctl.signal);
    } catch (e) {
      if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!ctl.signal.aborted) setBusy('');
      pending.current = null;
    }
  }

  function startUnit(unitId: string, withAiRewrite: boolean, lessonPart = part) {
    void work(
      withAiRewrite ? `AI 结合到期复习重编 ${unitId}` : `正在打开 ${unitId}`,
      async (signal) => {
        const loaded = await fetchWorkspaceUnit(unitId, signal, lessonPart);
        signal.throwIfAborted();
        let material: Lesson = loaded.instantLesson;
        if (withAiRewrite) {
          material = await askTeacher<Lesson>(
            'lesson',
            {
              course: `JLPT ${loaded.unit.unit_id} ${loaded.unit.title}`,
              selected: {
                title: loaded.unit.title,
                focus: `${loaded.unit.level} 主题「${loaded.unit.theme}」，兼顾到期复习与放行检验`,
                anchor: loaded.unit.unit_id,
              },
              outline: loaded.outlineText,
              unitId: loaded.unit.unit_id,
              level: loaded.unit.level,
              dueReviews: loaded.dueReviews,
            },
            signal,
          );
          material = pacePreparedLesson(material, loaded.instantLesson);
        }
        signal.throwIfAborted();
        await openWorkspaceUnitLesson({
          unitId: loaded.unit.unit_id,
          title: loaded.unit.title,
          outlineText: loaded.outlineText,
          material,
          replaceMaterial: withAiRewrite,
        });
        close();
      },
    );
  }

  function read(file: File | undefined) {
    if (!file) return;
    void work('解析文件', async (signal) => {
      const parsed = await readOutlineFile(file);
      signal.throwIfAborted();
      setName(file.name);
      setSource(parsed);
      setChosen(null);
      setIndex(0);
    });
  }

  function analyze() {
    void work('AI 正在读取大纲', async (signal) => {
      const original = source.trim();
      const result = await askTeacher<Plan>('plan', { outline: original }, signal);
      signal.throwIfAborted();
      const saved: Course = { id: crypto.randomUUID(), file: name, source: original, plan: result };
      await addCourse(saved);
      signal.throwIfAborted();
      setLibrary((previous) => [...previous, saved]);
      select(saved);
    });
  }

  function enter() {
    if (!chosen) return;
    void work(prepared ? '打开课堂' : 'AI 正在编写本课讲义', async (signal) => {
      const existing = await getLesson(chosen.id, index);
      signal.throwIfAborted();
      const material = existing
        ? undefined
        : await askTeacher<Lesson>(
            'lesson',
            {
              course: chosen.plan.title,
              selected: chosen.plan.lessons[index],
              outline: chosen.source,
              dueReviews: catalog?.due ?? [],
            },
            signal,
          );
      signal.throwIfAborted();
      await openLesson(chosen.id, index, material);
      close();
    });
  }

  const activeUnitObj = filteredUnits.find((u) => u.unit_id === selectedUnitId);

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle>课程与艾宾浩斯复习台</DialogTitle>
        <DialogDescription>
          直接从工作区 JLPT N5–N1 主题单元库开课，或导入自定义 Markdown / Word 大纲。
        </DialogDescription>

        <div className="flex gap-2 border-b pb-2 text-sm">
          {catalog?.available && (
            <button
              type="button"
              onClick={() => setTab('jlpt')}
              className={`rounded-md px-3 py-1.5 font-medium ${
                tab === 'jlpt'
                  ? 'bg-emerald-900 text-white'
                  : 'border bg-background hover:bg-muted'
              }`}
            >
              <BookOpenCheck className="mr-1.5 inline h-4 w-4" />
              JLPT 体系课库（{catalog.totalUnits ? catalog.totalUnits - 1 : 260} 单元）
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('custom')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              tab === 'custom'
                ? 'bg-emerald-900 text-white'
                : 'border bg-background hover:bg-muted'
            }`}
          >
            <FileUp className="mr-1.5 inline h-4 w-4" />
            导入自定义大纲（.md / .docx）
          </button>
        </div>

        {tab === 'jlpt' && catalog?.available ? (
          <div className="space-y-4 text-sm">
            {/* SRS Briefing Card */}
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-emerald-950">
                    当前主线：{catalog.currentUnit || 'N4-01'}（N5 查漏池已就绪）
                  </p>
                  <p className="text-xs text-emerald-900/80">
                    累计完课 {catalog.progress?.lessons_completed ?? 0} 节 · 已追踪{' '}
                    {catalog.progress?.total_tracked_items ?? 0} 项 · 今日待夹带复习{' '}
                    {catalog.due?.length ?? 0} 项 · 活跃薄弱点 {catalog.weakCount ?? 0} 项
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => startUnit(catalog.currentUnit || 'N4-01', false, catalog.currentPart ?? 1)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-950 disabled:opacity-50"
                >
                  <Zap size={14} />
                  继续主线 {catalog.currentUnit || 'N4-01'} · 第 {catalog.currentPart ?? 1} 课
                </button>
              </div>
              {catalog.due && catalog.due.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {catalog.due.map((item) => (
                    <span
                      key={item.id}
                      className={`rounded px-2 py-0.5 text-xs ${
                        item.weak
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-white text-emerald-900 border border-emerald-200'
                      }`}
                      title={item.note || item.meaningZh}
                    >
                      {item.weak ? '[薄弱] ' : ''}
                      {item.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Level Filter + Search */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={!!busy}
                    onClick={() => setSelectedLevel(lvl)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                      selectedLevel === lvl
                        ? 'border-emerald-800 bg-emerald-100 text-emerald-950'
                        : 'bg-background hover:bg-muted'
                    }`}
                  >
                    {lvl}
                    {lvl === 'N5' ? ' 查漏' : lvl === 'N4' ? ' 主线' : ''}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选单元号或主题…"
                className="w-44 rounded border bg-background px-2.5 py-1 text-xs"
              />
            </div>

            {/* Unit Selector */}
            <label className="block">
              选择主题单元（{selectedLevel} 共 {filteredUnits.length} 组）
              <select
                className="mt-1 w-full rounded border bg-background p-2"
                disabled={!!busy}
                value={selectedUnitId}
                onChange={(e) => { setSelectedUnitId(e.target.value); setPart(1); }}
              >
                {filteredUnits.map((u) => (
                  <option key={u.unit_id} value={u.unit_id}>
                    {u.unit_id} · {u.title}（{u.counts.grammar} 语法 / {u.counts.vocab} 词）
                    {u.lesson_guide ? ' ★精编' : ''}
                  </option>
                ))}
              </select>
            </label>

            {activeUnitObj && (
              <label className="flex items-center gap-2 text-sm">
                第几课
                <select value={part} onChange={e => setPart(Number(e.target.value))} disabled={!!busy}
                  className="rounded border bg-background px-3 py-2">
                  {Array.from({ length: partCount(activeUnitObj.counts) }, (_, i) =>
                    <option value={i + 1} key={i}>第 {i + 1} 课 · {i ? '复测与进阶' : '基础与新授'}</option>)}
                </select>
                共 {partCount(activeUnitObj.counts)} 课 · 每课 60 分钟
              </label>
            )}
            {activeUnitObj && (
              <div className="rounded border bg-muted/40 p-3 text-xs leading-6">
                <p className="font-medium text-foreground">
                  {activeUnitObj.unit_id} · {activeUnitObj.title}
                </p>
                <p className="text-muted-foreground">
                  主题：{activeUnitObj.theme} · 语法 {activeUnitObj.counts.grammar} 个 · 词汇{' '}
                  {activeUnitObj.counts.vocab} 个 · 汉字 {activeUnitObj.counts.kanji} 个
                  {activeUnitObj.lesson_guide ? ' · 含精编教案与 6 句促音/拨音跟读' : ''}
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!!busy || !selectedUnitId}
                onClick={() => startUnit(selectedUnitId, false)}
                className="inline-flex items-center gap-1.5 rounded bg-emerald-900 px-4 py-2 text-white hover:bg-emerald-950 disabled:opacity-50"
              >
                <Zap size={15} />
                直接开课（秒开互动课堂）
              </button>
              <button
                type="button"
                disabled={!!busy || !selectedUnitId}
                onClick={() => startUnit(selectedUnitId, true)}
                className="inline-flex items-center gap-1.5 rounded border px-4 py-2 hover:bg-muted disabled:opacity-50"
              >
                <Sparkles size={15} />
                让 AI 结合到期复习重编讲义
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <label className="block">
              已保存的课程
              <select
                className="mt-1 w-full rounded border bg-background p-2"
                disabled={!!busy}
                value={chosen?.id ?? ''}
                onChange={(e) => {
                  const c = library.find((item) => item.id === e.target.value);
                  if (c) select(c);
                }}
              >
                {!chosen && <option value="">待解析的大纲</option>}
                {library.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.plan.title}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-4 hover:bg-muted"
              disabled={!!busy}
              onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!busy) read(e.dataTransfer.files[0]);
              }}
            >
              <FileUp size={18} /> 选择或拖入大纲文件（支持含 YAML 头的 N5/N4 教案 .md 或 .docx）
            </button>
            <input
              ref={input}
              type="file"
              className="sr-only"
              aria-label="大纲文件"
              disabled={!!busy}
              accept=".md,.markdown,.txt,.docx"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                read(f);
              }}
            />
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span>可编辑示例</span>
              <a className="underline" href={classroomPath('/course-outlines/campus.md')} download="校园里的日语.md">
                Markdown 大纲
              </a>
              <a
                className="underline"
                href={classroomPath('/course-outlines/campus.docx')}
                download="校园里的日语.docx"
              >
                Word 大纲
              </a>
            </div>
            <details key={chosen?.id ?? 'new'} open={!chosen || undefined}>
              <summary className="cursor-pointer font-medium">大纲原文 · {name}</summary>
              <textarea
                aria-label="大纲原文"
                disabled={!!busy}
                value={source}
                rows={7}
                className="mt-2 block w-full rounded border bg-background p-3 font-mono text-xs leading-5"
                onChange={(e) => {
                  setSource(e.target.value);
                  setChosen(null);
                  setIndex(0);
                  setError('');
                }}
              />
            </details>
            {!chosen && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  {source.length.toLocaleString()} 字。点击后将预览文字发送给所选模型。
                  {source.length > MAX_OUTLINE ? '请将原文缩短至 60,000 字以内。' : ''}
                </p>
                <button
                  type="button"
                  className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
                  disabled={!!busy || !source.trim() || source.length > MAX_OUTLINE}
                  onClick={analyze}
                >
                  让 AI 读取大纲
                </button>
              </div>
            )}
            {chosen && (
              <>
                <label className="block">
                  选择课次
                  <select
                    className="mt-1 w-full rounded border bg-background p-2"
                    disabled={!!busy}
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {chosen.plan.lessons.map((s, i) => (
                      <option key={i} value={i}>
                        第 {i + 1} 课 · {s.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1 rounded border bg-muted/40 p-3">
                  <p>{chosen.plan.lessons[index]?.focus}</p>
                  <p className="text-xs text-muted-foreground">
                    大纲原句 · {chosen.plan.lessons[index]?.anchor}
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
                  disabled={!!busy}
                  onClick={enter}
                >
                  {prepared ? '进入这节课' : '按大纲备课并进入课堂'}
                </button>
              </>
            )}
          </div>
        )}

        {busy && (
          <p role="status" className="inline-flex items-center gap-2 text-sm">
            <Loader2 size={15} className="animate-spin" />
            {busy}…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}{' '}
            <button type="button" className="underline" onClick={settings}>
              模型设置
            </button>
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
