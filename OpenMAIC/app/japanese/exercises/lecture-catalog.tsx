import { useMemo, useState } from 'react';
import { Check, Layers } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { LectureCourse, LectureStepId } from '@/lib/japanese-classroom/lecture-course';
import type { WorkspaceModuleSummary } from '@/lib/japanese-classroom/workspace-bridge';
import styles from './lecture.module.css';

export type Unit = {
  id: string;
  level: string;
  order?: number;
  moduleId?: string;
  moduleOrder?: number;
  moduleTitle?: string;
  featuredGrammar?: string[];
  theme?: string;
  title: string;
  parts: number;
};

export interface LessonProgressEntry {
  visitedSteps: LectureStepId[];
  drillsCorrect: number;
  drillsChecked: number;
  bestExamScore?: number;
  completed?: boolean;
  watched?: boolean;
  practiced?: boolean;
  mastered?: boolean;
  answered?: number;
  updatedAt: string;
}

export type LectureProgressBook = Record<string, LessonProgressEntry>;

const LEVELS = ['N0', 'N5', 'N4', 'N3', 'N2', 'N1'] as const;

export function LectureCatalog({
  course,
  units,
  modules,
  progressBook,
  busy,
  choose,
  close,
}: {
  course: LectureCourse;
  units: Unit[];
  modules: Record<string, WorkspaceModuleSummary[]>;
  progressBook: LectureProgressBook;
  busy: boolean;
  choose: (unit: string, part: number) => void;
  close: () => void;
}) {
  const [browseLevel, setBrowseLevel] = useState<string>(course.level);
  // Group units by modular chapters for the selected browseLevel
  const levelChapters = useMemo(() => {
    const levelUnits = units.filter((u) => u.level === browseLevel);
    const configured = modules[browseLevel] ?? [];
    if (configured.length) {
      return configured.map((m) => ({
        id: m.module_id,
        title: m.title,
        overview: m.overview_zh,
        units: levelUnits.filter((u) => u.moduleId === m.module_id || m.unit_ids.includes(u.id)),
      }));
    }
    const fallbackMap = new Map<string, Unit[]>();
    for (const u of levelUnits) {
      const key = u.moduleTitle || `${u.level} 课程单元`;
      fallbackMap.set(key, [...(fallbackMap.get(key) ?? []), u]);
    }
    return [...fallbackMap.entries()].map(([title, list], idx) => ({
      id: `${browseLevel}-ch-${idx}`,
      title,
      overview: '',
      units: list,
    }));
  }, [browseLevel, modules, units]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className={styles.room + ' ' + styles.catalog} aria-describedby={undefined}>
        <DialogTitle className={styles.catalogTitle}>
          <Layers size={18} />
          课程目录
        </DialogTitle>
        <div className={styles.levelTabs} role="group" aria-label="JLPT 级别切换">
          {LEVELS.map((lvl) => (
            <button
              key={lvl}
              type="button"
              aria-pressed={browseLevel === lvl}
              onClick={() => setBrowseLevel(lvl)}
            >
              {lvl === 'N0' ? 'N0 入门' : lvl}
            </button>
          ))}
        </div>

        <div className={styles.chapterList}>
          {levelChapters.map((ch) => {
            const containsCurrent = ch.units.some((u) => u.id === course.unitId);
            const totalPartsInCh = ch.units.reduce((acc, u) => acc + u.parts, 0);
            const donePartsInCh = ch.units.reduce(
              (acc, u) =>
                acc +
                Array.from({ length: u.parts }, (_, i) => i + 1).filter(
                  (pNum) => progressBook[`${u.id}:${pNum}`]?.mastered,
                ).length,
              0,
            );
            return (
              <details
                key={ch.id}
                className={styles.chapterItem}
                open={containsCurrent || (browseLevel !== course.level && ch === levelChapters[0])}
              >
                <summary title={ch.overview}>
                  <span>{ch.title}</span>
                  <small>
                    {donePartsInCh}/{totalPartsInCh}讲
                  </small>
                </summary>
                <div className={styles.unitList}>
                  {ch.units.map((u) => {
                    const isCurrentUnit = u.id === course.unitId;
                    return (
                      <div key={u.id} className={styles.unitNode} data-active={isCurrentUnit}>
                        <div className={styles.unitNodeTitle}>
                          {u.id} · {u.title}
                        </div>
                        <div className={styles.partPills}>
                          {Array.from({ length: u.parts }, (_, idx) => {
                            const pNum = idx + 1;
                            const pKey = `${u.id}:${pNum}`;
                            const rec = progressBook[pKey];
                            const isCurr = isCurrentUnit && course.part === pNum;
                            return (
                              <button
                                key={pNum}
                                type="button"
                                disabled={!!busy}
                                data-current={isCurr}
                                data-done={Boolean(rec?.mastered)}
                                onClick={() => choose(u.id, pNum)}
                              >
                                {rec?.mastered && <Check size={11} />}第 {pNum} 讲
                                <span aria-hidden="true">
                                  {rec?.mastered
                                    ? ' · 客观达标'
                                    : rec?.practiced
                                      ? ' · 已练完'
                                      : rec?.watched
                                        ? ' · 已浏览'
                                        : rec?.answered
                                          ? ' · 已答 ' + rec.answered
                                          : rec?.completed
                                            ? ' · 历史记录'
                                            : ''}
                                </span>
                                {rec?.bestExamScore !== undefined && ` · ${rec.bestExamScore}分`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
