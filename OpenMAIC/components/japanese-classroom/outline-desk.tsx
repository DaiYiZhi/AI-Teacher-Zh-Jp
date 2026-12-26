'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, FileUp, GraduationCap, Loader2, Sparkles, Zap } from 'lucide-react';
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
import { curriculumImport } from '@/lib/japanese-classroom/curriculum-import';
import { applyGuide, parseCurriculumGuide } from '@/lib/japanese-classroom/curriculum-guide';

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
  const [imported, setImported] = useState<{ file: string; id?: string; titles?: string[] }>();

  const [library, setLibrary] = useState<Course[]>([current.course]);
  const [chosen, setChosen] = useState<Course | null>(current.course);
  const [index, setIndex] = useState(current.record.index);
  const [name, setName] = useState(current.course.file);
  const [source, setSource] = useState(current.course.source);
  const [prepared, setPrepared] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const pickedFile = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const ctl = new AbortController();
    void fetchWorkspaceCatalog(ctl.signal)
      .then((data) => {
        if (!live) return;
        setCatalog(data);
        if (pickedFile.current) return;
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
        u.theme.toLowerCase().includes(q) ||
        (u.module_title || '').toLowerCase().includes(q)
      );
    });
  }, [catalog, selectedLevel, query]);

  const groupedUnits = useMemo(() => {
    const map = new Map<string, typeof filteredUnits>();
    for (const u of filteredUnits) {
      const groupTitle = u.module_title || `${u.level} 课程单元`;
      map.set(groupTitle, [...(map.get(groupTitle) ?? []), u]);
    }
    return [...map.entries()];
  }, [filteredUnits]);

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
              course: loaded.instantLesson.title,
              selected: {
                title: loaded.instantLesson.title,
                focus: loaded.instantLesson.goals[0],
                anchor: loaded.unit.unit_id,
              },
              outline: loaded.outlineText,
              unitId: loaded.unit.unit_id,
              part: lessonPart,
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
    pickedFile.current = true;
    void work('解析文件', async (signal) => {
      const parsed = await readOutlineFile(file);
      const identified = await curriculumImport(file.name, parsed, (unitId) =>
        fetchWorkspaceUnit(unitId, signal),
      );
      signal.throwIfAborted();
      if (identified.kind === 'unit' || identified.kind === 'catalog') {
        const currentCatalog = catalog ?? await fetchWorkspaceCatalog(signal);
        signal.throwIfAborted();
        if (!currentCatalog.available) throw new Error('未找到工作区课库，请检查 curriculum 目录。');
        const unit = identified.kind === 'unit' ? identified.loaded.unit : undefined;
        const id = unit?.unit_id ?? currentCatalog.currentUnit ?? 'N4-01';
        setCatalog(currentCatalog);
        setQuery('');
        setSelectedLevel(id.slice(0, 2));
        setSelectedUnitId(id);
        setPart(id === currentCatalog.currentUnit ? currentCatalog.currentPart ?? 1 : 1);
        setImported({ file: file.name, id, titles: identified.kind === 'unit' ? identified.loaded.partTitles : undefined });
        setTab('jlpt');
        return;
      }
      if (identified.source.length > MAX_OUTLINE) throw new Error('大纲超过 60,000 字，请按单元拆分。');
      if (identified.kind === 'guide') {
        await savePlan(file.name, identified.source, identified.plan, signal);
        return;
      }
      signal.throwIfAborted();
      setName(file.name);
      setSource(identified.source);
      setChosen(null);
      setIndex(0);
    });
  }

  async function savePlan(file: string, original: string, result: Plan, signal: AbortSignal) {
    const saved: Course = { id: crypto.randomUUID(), file, source: original, plan: result };
    await addCourse(saved);
    signal.throwIfAborted();
    setLibrary((previous) => [...previous, saved]);
    select(saved);
  }

  function analyze() {
    void work('AI 正在读取大纲', async (signal) => {
      const original = source.trim();
      const result = parseCurriculumGuide(original)?.plan ?? await askTeacher<Plan>('plan', { outline: original }, signal);
      signal.throwIfAborted();
      await savePlan(name, original, result, signal);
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
      const guide = material && parseCurriculumGuide(chosen.source);
      const preparedLesson = material && guide
        ? applyGuide(pacePreparedLesson(material), guide, index + 1)
        : material;
      await openLesson(chosen.id, index, preparedLesson);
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
          可直接选课，也可导入课库单元、精编教案或自定义大纲。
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
            导入课程（.json / .md / .docx）
          </button>
        </div>

        {tab === 'jlpt' && catalog?.available ? (
          <div className="space-y-4 text-sm">
            {imported?.id === selectedUnitId && (
              <p role="status" className="rounded border border-emerald-200 bg-emerald-50 p-3 text-emerald-950">
                已识别 {imported.file}。请选择课次直接开课，沿用课库学习进度，无需 AI 解析。
              </p>
            )}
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

            {/* Unit Selector grouped by Modular Chapters */}
            <label className="block">
              选择章节与主题单元（{selectedLevel} 共 {groupedUnits.length} 章 · {filteredUnits.length} 单元）
              <select
                className="mt-1 w-full rounded border bg-background p-2"
                disabled={!!busy}
                value={selectedUnitId}
                onChange={(e) => { setSelectedUnitId(e.target.value); setPart(1); }}
              >
                {groupedUnits.map(([chapterTitle, list]) => (
                  <optgroup key={chapterTitle} label={chapterTitle}>
                    {list.map((u) => (
                      <option key={u.unit_id} value={u.unit_id}>
                        {u.unit_id} · {u.title}（{u.counts.grammar} 语法 / {u.counts.vocab} 词）
                        {u.lesson_guide ? ' ★精编' : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            {activeUnitObj && (
              <label className="flex items-center gap-2 text-sm">
                第几课
                <select value={part} onChange={e => setPart(Number(e.target.value))} disabled={!!busy}
                  className="rounded border bg-background px-3 py-2">
                  {Array.from({ length: partCount(activeUnitObj.counts) }, (_, i) =>
                    <option value={i + 1} key={i}>第 {i + 1} 课 · {(imported?.id === selectedUnitId && imported.titles?.[i]) || (i ? '复测与进阶' : '基础与新授')}</option>)}
                </select>
                共 {partCount(activeUnitObj.counts)} 课 · 每课 60 分钟
              </label>
            )}
            {activeUnitObj && (
              <div className="rounded border bg-muted/40 p-3 text-xs leading-6">
                {activeUnitObj.module_title && (
                  <p className="text-emerald-800 font-semibold">{activeUnitObj.module_title}</p>
                )}
                <p className="font-medium text-foreground">
                  {activeUnitObj.unit_id} · {activeUnitObj.title}
                </p>
                <p className="text-muted-foreground">
                  主题：{activeUnitObj.theme} · 语法 {activeUnitObj.counts.grammar} 个 · 词汇{' '}
                  {activeUnitObj.counts.vocab} 个 · 汉字 {activeUnitObj.counts.kanji} 个
                  {activeUnitObj.lesson_guide ? ' · 含精编教案与 6 句促音/拨音跟读' : ''}
                </p>
                <p>建议先在「大课讲堂」系统学透四词类接续、基本功与双人课文，再来一对一私教开口实战。</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!!busy || !activeUnitObj}
                onClick={() => startUnit(selectedUnitId, false)}
                className="inline-flex items-center gap-1.5 rounded bg-emerald-900 px-4 py-2 text-white hover:bg-emerald-950 disabled:opacity-50"
              >
                <Zap size={15} />
                开启一对一私教（本单元）
              </button>
              <Link
                prefetch={false}
                onClick={() => close()}
                href={{
                  pathname: classroomPath('/japanese/lecture'),
                  query: { unitId: selectedUnitId, part },
                }}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-800 bg-emerald-50 px-4 py-2 text-emerald-950 hover:bg-emerald-100"
              >
                <GraduationCap size={15} />
                去大课讲堂学本讲
              </Link>
              <button
                type="button"
                disabled={!!busy || !activeUnitObj}
                onClick={() => startUnit(selectedUnitId, true)}
                className="inline-flex items-center gap-1.5 rounded border px-4 py-2 hover:bg-muted disabled:opacity-50"
              >
                <Sparkles size={15} />
                AI 重编一对一讲义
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
              <FileUp size={18} /> 选择或拖入单元 JSON、精编教案、Markdown、TXT 或 Word
            </button>
            <input
              ref={input}
              type="file"
              className="sr-only"
              aria-label="大纲文件"
              disabled={!!busy}
              accept=".json,.md,.markdown,.txt,.docx"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                read(f);
              }}
            />
            <p className="text-xs text-muted-foreground">课库原文件自动匹配单元与课次。N5-00 是基础查漏资料，通用协议会自动加载。</p>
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
