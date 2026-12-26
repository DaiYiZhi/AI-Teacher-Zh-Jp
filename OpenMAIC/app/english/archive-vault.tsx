'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  GraduationCap,
  Headphones,
  Play,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  course,
  dataTable,
  packSchema,
  skills,
  type Track,
} from '@/lib/english-classroom/course';
import { check, type Sheet } from '@/lib/english-classroom/practice';
import { selectedLetters, letters } from '@/lib/english-classroom/ielts';
import {
  ARCHIVE_UPDATED_EVENT,
  deleteArchiveRecord,
  exportArchiveJson,
  formatRecordMarkdown,
  importArchiveJson,
  listArchiveRecords,
  toggleStarArchiveRecord,
  type ArchiveKind,
  type ArchiveSkill,
  type ArchivedEnglishRecord,
} from '@/lib/english-classroom/archive';
import { DistractorBreakdown, Listen, Pending, useOperation } from './tools';
import styles from './room.module.css';

type TypeFilter = 'all' | ArchiveKind | 'starred';
type SkillFilter = 'all' | ArchiveSkill;

const KIND_LABELS: Record<ArchiveKind, string> = {
  live_lesson: '一对一 AI 课',
  generalize: 'AI 泛化精练',
  worksheet: 'AI 习题套卷',
};

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ArchiveVaultProps {
  track: Track;
  onReplayLiveLesson: (record: ArchivedEnglishRecord) => void;
  onGoToTutor: () => void;
  onGoToGeneralize: () => void;
}

export function ArchiveVault({
  track,
  onReplayLiveLesson,
  onGoToTutor,
  onGoToGeneralize,
}: ArchiveVaultProps) {
  const [records, setRecords] = useState<ArchivedEnglishRecord[]>([]);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [skillFilter, setSkillFilter] = useState<SkillFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const op = useOperation();

  const refresh = useCallback(async () => {
    const list = await listArchiveRecords();
    setRecords(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listArchiveRecords().then((list) => {
      if (!cancelled) setRecords(list);
    });
    const handler = () => {
      void refresh();
    };
    window.addEventListener(ARCHIVE_UPDATED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(ARCHIVE_UPDATED_EVENT, handler);
    };
  }, [refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((r) => {
      if (typeFilter === 'starred' && !r.starred) return false;
      if (typeFilter !== 'all' && typeFilter !== 'starred' && r.kind !== typeFilter) return false;
      if (skillFilter !== 'all' && r.skill !== skillFilter) return false;
      if (!q) return true;
      const haystack = [
        r.topicTitle,
        r.unitTitle,
        r.genreLabel,
        r.level,
        ...r.packs.map((p) => p.source),
        ...r.packs.flatMap((p) => p.items.map((it) => it.prompt)),
      ]
        .join('\n')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [query, records, skillFilter, typeFilter]);

  async function handleExportJson() {
    const json = await exportArchiveJson();
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(`english-ai-archive-${date}.json`, json, 'application/json;charset=utf-8');
    setNotice(`已导出全部 ${records.length} 条本地课程与题库记录（.json）。`);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const count = await importArchiveJson(raw);
      await refresh();
      setNotice(`成功导入并合并 ${count} 条课程与题库记录。`);
    } catch {
      setNotice('导入失败：请确认选择的是本系统导出的 .json 档案文件。');
    }
  }

  function handleExportMarkdown(record: ArchivedEnglishRecord) {
    const md = formatRecordMarkdown(record);
    const safeName = record.topicTitle.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40) || 'lesson';
    downloadTextFile(`${record.level}-${safeName}.md`, md, 'text/markdown;charset=utf-8');
  }

  function handleExportPdf(record: ArchivedEnglishRecord, teacher: boolean) {
    const all = course(record.track);
    const fallbackLesson =
      all.find((l) => l.id === record.unitId) ??
      all.find((l) => l.level === record.level) ??
      course(track)[0]!;
    const sheet: Sheet = {
      track: record.track,
      variant: Math.max(1, record.createdAt % 9999),
      parts: record.packs.slice(0, 8).map((p) => ({
        id:
          (p.exercise &&
            all.find((l) => l.level === record.level && l.skill === p.exercise?.mode)?.id) ||
          fallbackLesson.id,
        pack: packSchema.parse({
          ...p,
          task: p.task ?? `【${record.topicTitle}】完成以下练习。`,
        }),
        ai: record.aiGenerated,
      })),
    };
    void op.run('正在生成 A4 存档试卷 PDF…', async (signal) => {
      try {
        const { downloadSheet } = await import('./pdf');
        await downloadSheet(sheet, teacher, signal);
      } catch {
        if (!signal.aborted) setNotice('导出 PDF 失败，请稍后重试。');
      }
    });
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.bar}>
          <h3>
            <Archive size={18} /> 本地课程与题库档案库{' '}
            <small>
              共保存 {records.length} 份 AI 现做课程/听读语篇（自动保存于浏览器
              IndexedDB，随时回看或导出文件）
            </small>
          </h3>
          <div className={styles.inline}>
            <button
              type="button"
              disabled={!records.length}
              onClick={() => void handleExportJson()}
              title="将所有 AI 现做过的课程、文章、听力稿与作答打包存为本地 .json 文件"
            >
              <Download size={15} /> 备份全部到本地 (.json)
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="从本地 .json 备份文件恢复或合并记录"
            >
              <Upload size={15} /> 导入本地备份
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportFile(e)}
            />
          </div>
        </div>

        <div className={styles.inline}>
          <select
            aria-label="按记录类型筛选"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
          >
            <option value="all">全部记录 ({records.length})</option>
            <option value="live_lesson">
              一对一 AI 课 ({records.filter((r) => r.kind === 'live_lesson').length})
            </option>
            <option value="generalize">
              AI 泛化精练 ({records.filter((r) => r.kind === 'generalize').length})
            </option>
            <option value="worksheet">
              AI 习题套卷 ({records.filter((r) => r.kind === 'worksheet').length})
            </option>
            <option value="starred">
              仅看星标收藏 ({records.filter((r) => r.starred).length})
            </option>
          </select>

          <select
            aria-label="按技能筛选"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value as SkillFilter)}
          >
            <option value="all">全部技能</option>
            <option value="listening">听力</option>
            <option value="reading">阅读</option>
            <option value="speaking">口语</option>
            <option value="writing">写作</option>
            <option value="mixed">综合</option>
          </select>

          <div className={styles.inline} style={{ flex: '1 1 240px' }}>
            <Search size={15} />
            <input
              aria-label="搜索历史课程与题库"
              className={styles.tileInputFallback}
              placeholder="搜索题材标题、英文语篇关键词、课题名或体裁…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <Pending operation={op} />
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}
      </section>

      {filtered.length === 0 ? (
        <section className={styles.card}>
          <h3>{records.length === 0 ? '还没有保存的课程记录' : '没有匹配当前筛选条件的记录'}</h3>
          <p>
            {records.length === 0
              ? '生成的课程和练习会自动保存到这里，方便复习、重听音频或导出笔记。'
              : '试试清空搜索词或切换上方筛选条件。'}
          </p>
          {records.length === 0 && (
            <div className={styles.inline}>
              <button type="button" className={styles.primary} onClick={onGoToTutor}>
                <GraduationCap size={15} /> 去上一节 AI 现做私教课
              </button>
              <button type="button" onClick={onGoToGeneralize}>
                <Sparkles size={15} /> 去现编一组泛化听读
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className={styles.archiveList}>
          {filtered.map((record) => {
            const isOpen = expandedId === record.id;
            const totalQuestions = record.packs.reduce((sum, p) => sum + p.items.length, 0);
            const slow = ['Pre-A1', 'A1'].includes(record.level);

            return (
              <article className={styles.card} key={record.id}>
                <div className={styles.bar}>
                  <div>
                    <div className={styles.eyebrow}>
                      <span>{KIND_LABELS[record.kind]}</span>
                      {' · '}
                      <span>
                        {record.level} · {record.skill === 'mixed' ? '综合' : skills[record.skill]}{' '}
                        · {record.genreLabel}
                      </span>
                      {' · '}
                      <small>{new Date(record.updatedAt).toLocaleString('zh-CN')}</small>
                    </div>
                    <h3>{record.topicTitle}</h3>
                    <small>
                      {record.unitTitle} · 共 {record.packs.length} 段材料 / {totalQuestions} 道题
                      {record.scoreSummary
                        ? ` · 成绩 ${record.scoreSummary.correct}/${record.scoreSummary.total}${record.scoreSummary.gate ? ` (${record.scoreSummary.gate})` : ''}`
                        : record.status === 'completed'
                          ? ' · 已完成'
                          : ' · 进行中'}
                    </small>
                  </div>

                  <div className={styles.inline}>
                    <button
                      type="button"
                      aria-pressed={record.starred}
                      onClick={() => void toggleStarArchiveRecord(record.id)}
                      title={record.starred ? '取消星标收藏' : '加入星标收藏'}
                    >
                      <Star size={15} fill={record.starred ? 'currentColor' : 'none'} />
                      {record.starred ? '已收藏' : '收藏'}
                    </button>

                    {record.kind === 'live_lesson' && (
                      <button
                        type="button"
                        onClick={() => onReplayLiveLesson(record)}
                        title="把这节已保存的 AI 课程重新载入一对一教室再练一遍"
                      >
                        <Play size={14} /> 载入课堂重练
                      </button>
                    )}

                    <button
                      type="button"
                      className={styles.primary}
                      onClick={() => setExpandedId(isOpen ? null : record.id)}
                    >
                      {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      {isOpen ? '收起详情' : '查看全文与解析'}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className={styles.archiveBody}>
                    <div className={styles.inline}>
                      <button type="button" onClick={() => handleExportMarkdown(record)}>
                        <FileText size={14} /> 导出 Markdown 笔记 (.md)
                      </button>
                      <button
                        type="button"
                        disabled={!!op.pending}
                        onClick={() => handleExportPdf(record, false)}
                      >
                        <Download size={14} /> 导出学生卷 PDF
                      </button>
                      <button
                        type="button"
                        disabled={!!op.pending}
                        onClick={() => handleExportPdf(record, true)}
                      >
                        <Download size={14} /> 导出含答案解析 PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`确定从本地记录中删除「${record.topicTitle}」吗？`)) {
                            void deleteArchiveRecord(record.id);
                          }
                        }}
                      >
                        <Trash2 size={14} /> 删除此条记录
                      </button>
                    </div>

                    {record.packs.map((pack, pIdx) => {
                      const isAudio =
                        Boolean(pack.source.trim()) &&
                        (pack.exercise
                          ? pack.exercise.mode === 'listening'
                          : record.skill === 'listening' || /^A:/m.test(pack.source));
                      const table = pack.source ? dataTable(pack.source) : undefined;

                      return (
                        <section className={styles.part} key={`${record.id}-p-${pIdx}`}>
                          {pack.task && <p className={styles.task}>{pack.task}</p>}

                          {pack.source.trim() &&
                            (isAudio ? (
                              <div className={styles.listening}>
                                <div className={styles.bar}>
                                  <strong>
                                    <Headphones size={15} /> 听力音频与完整录音稿
                                  </strong>
                                  <Listen
                                    text={pack.source}
                                    label="重听本段录音"
                                    purpose="listening"
                                    slow={slow}
                                  />
                                </div>
                                <p lang="en">{pack.source}</p>
                              </div>
                            ) : table ? (
                              <div className={styles.passage}>
                                <strong lang="en">{table.title}</strong>
                                <table lang="en">
                                  <tbody>
                                    {table.rows.map((row, rIdx) => (
                                      <tr key={rIdx}>
                                        {row.map((cell, cIdx) => (
                                          <td key={cIdx}>{cell}</td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className={styles.passage}>
                                <div className={styles.eyebrow}>
                                  <BookOpen size={14} /> 阅读原文语篇
                                </div>
                                <div lang="en">{pack.source}</div>
                              </div>
                            ))}

                          {pack.items.map((q, qIdx) => {
                            const ansKey = `${pIdx}-${qIdx}`;
                            const studentAns = record.answers[ansKey]?.trim() ?? '';
                            const verdict = studentAns ? check(q, studentAns) : null;

                            return (
                              <div className={styles.row} key={ansKey}>
                                <p className={styles.prompt}>
                                  {qIdx + 1}. {q.prompt}
                                </p>

                                {q.choices && (
                                  <ul className={styles.trapList}>
                                    {q.choices.map((c, cIdx) => {
                                      const isRight =
                                        q.kind === 'multi'
                                          ? selectedLetters(q.answer).includes(letters[cIdx])
                                          : check(q, c) === true;
                                      const isPicked =
                                        Boolean(studentAns) &&
                                        (q.kind === 'multi'
                                          ? selectedLetters(studentAns).includes(letters[cIdx])
                                          : c.trim().toLowerCase() === studentAns.toLowerCase());
                                      return (
                                        <li
                                          key={c}
                                          data-picked={(!isRight && isPicked) || undefined}
                                        >
                                          <b>
                                            {String.fromCharCode(65 + cIdx)}. {c}
                                            {isRight ? '  ✓ [正确答案]' : ''}
                                            {!isRight && isPicked ? '  ✗ [当时误选]' : ''}
                                          </b>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                )}

                                <div className={styles.explain}>
                                  {studentAns && (
                                    <div>
                                      {verdict === true ? (
                                        <b className={styles.yes}>当时答对　</b>
                                      ) : verdict === false ? (
                                        <b className={styles.no}>当时答错　</b>
                                      ) : (
                                        <b>当时提交　</b>
                                      )}
                                      <span>你的作答：{studentAns}</span>
                                    </div>
                                  )}
                                  <strong>
                                    {q.kind === 'open' ? '高分示范' : '标准答案'}　{q.answer}
                                  </strong>
                                  <p>{q.why}</p>
                                  <DistractorBreakdown item={q} selected={studentAns} />
                                </div>
                              </div>
                            );
                          })}
                        </section>
                      );
                    })}

                    {record.roleplayLog && record.roleplayLog.length > 0 && (
                      <section className={styles.part}>
                        <h4>一对一情景连麦对话实录（{record.roleplayLog.length} 轮）</h4>
                        <div className={styles.dialogueThread}>
                          {record.roleplayLog.map((turn, idx) => (
                            <div className={styles.dialoguePair} key={idx}>
                              <div className={styles.partnerBubble} lang="en">
                                <b>外教 / 考官：</b> {turn.partner}
                              </div>
                              <div className={styles.studentBubble} lang="en">
                                <b>你：</b> {turn.student}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {record.tutorHistory &&
                      record.tutorHistory.some(
                        (h) => h.teacher.correction || h.teacher.nativeUpgrade,
                      ) && (
                        <section className={styles.part}>
                          <h4>外教随堂纠错与地道升级笔记</h4>
                          {record.tutorHistory
                            .filter((h) => h.teacher.correction || h.teacher.nativeUpgrade)
                            .map((h, idx) => (
                              <div className={styles.explain} key={idx}>
                                <small>你的原句：{h.student}</small>
                                {h.teacher.correction && <p>纠错：{h.teacher.correction}</p>}
                                {h.teacher.nativeUpgrade && (
                                  <p lang="en">地道升级：{h.teacher.nativeUpgrade}</p>
                                )}
                              </div>
                            ))}
                        </section>
                      )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
