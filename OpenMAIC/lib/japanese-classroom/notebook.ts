'use client';

import Dexie, { liveQuery, type Table } from 'dexie';
import { classroomKey } from '@/lib/classroom-path';
import { demoLessons, demoPlan } from './demo';
import { pacePreparedLesson } from './hour-lesson';
import type { RecordedTurn, Lesson, Plan, PronunciationRecord } from './lesson';

export interface Course {
  id: string;
  file: string;
  source: string;
  plan: Plan;
}

export interface ClassRecord {
  id: string;
  courseId: string;
  index: number;
  material: Lesson;
  step: number;
  finished: boolean;
  answers: Record<string, number>;
  scores: Record<string, PronunciationRecord>;
  turns: RecordedTurn[];
  clock?: Record<string, number>;
  errors?: Record<string, number>;
  unlockedSteps?: Record<string, boolean>;
  remediationRounds?: number;
  archivedAt?: string;
  materialRev?: number;
}

export interface Classroom {
  course: Course;
  record: ClassRecord;
}

const demoId = 'campus-ja-zh-hour';
const initialId = demoId + '/0';
let connection: Dexie | undefined;

function db() {
  if (!connection) {
    connection = new Dexie(classroomKey('OpenMAIC-Japanese-Classroom'));
    connection.version(1).stores({ courses: 'id', lessons: 'id,courseId', position: 'id' });
  }
  return connection as Dexie & {
    courses: Table<Course, string>;
    lessons: Table<ClassRecord, string>;
    position: Table<{ id: string; lessonId: string }, string>;
  };
}

function fresh(courseId: string, index: number, material: Lesson): ClassRecord {
  return {
    id: courseId + '/' + index,
    courseId,
    index,
    material,
    step: 0,
    finished: false,
    answers: {},
    scores: {},
    turns: [],
    unlockedSteps: {},
    remediationRounds: 0,
  };
}

export async function seedClassroom(source: string) {
  const store = db();
  await store.transaction('rw', store.courses, store.lessons, store.position, async () => {
    if (!(await store.courses.get(demoId))) {
      await store.courses.add({ id: demoId, file: '校园里的日语.md', source, plan: demoPlan });
      await store.lessons.bulkAdd(demoLessons.map((v, i) => fresh(demoId, i, pacePreparedLesson(v))));
    }
    const position = await store.position.get('current');
    if (!position) await store.position.put({ id: 'current', lessonId: initialId });
    else if (/^campus-ja-zh-1\/[01]$/.test(position.lessonId)) {
      const old = await store.lessons.get(position.lessonId);
      if (!old?.turns.length && !old?.finished && !Object.keys(old?.scores || {}).length &&
          !Object.keys(old?.answers || {}).length) {
        await store.position.put({ id: 'current', lessonId: demoId + '/' + (old?.index ?? 0) });
      }
    }
  });
}

export function observeClassroom(
  next: (value: Classroom) => void,
  error: (cause: unknown) => void,
) {
  return liveQuery(async () => {
    const store = db();
    return await store.transaction('r', store.courses, store.lessons, store.position, async () => {
      const active = await store.position.get('current');
      const record = await store.lessons.get(active?.lessonId || initialId);
      const course = record && (await store.courses.get(record.courseId));
      if (!record || !course) throw new Error('无法读取已保存的课程记录。');
      return { course, record };
    });
  }).subscribe({ next, error });
}

export const listCourses = () => db().courses.toArray();
export const addCourse = (course: Course) => db().courses.add(course);
export const getLesson = (courseId: string, index: number) =>
  db().lessons.get(courseId + '/' + index);

export async function openLesson(courseId: string, index: number, material?: Lesson) {
  const store = db();
  const id = courseId + '/' + index;
  await store.transaction('rw', store.lessons, store.position, async () => {
    if (!(await store.lessons.get(id))) {
      if (!material) throw new Error('本课尚未备课。');
      await store.lessons.add(fresh(courseId, index, pacePreparedLesson(material)));
    }
    await store.position.put({ id: 'current', lessonId: id });
  });
}

/**
 * Open or refresh a JLPT curriculum unit course inside Dexie so learners can switch
 * between N5-N1 units seamlessly while keeping progress & turns persisted.
 */
export async function openWorkspaceUnitLesson(input: {
  unitId: string;
  title: string;
  outlineText: string;
  material: Lesson;
  replaceMaterial?: boolean;
}) {
  const store = db();
  const part = input.material.part ?? 1;
  const courseId = `hour-${input.unitId}-${part}`;
  const lessonId = `${courseId}/0`;
  const courseObj: Course = {
    id: courseId,
    file: `${input.unitId}.json`,
    source: input.outlineText,
    plan: {
      title: `JLPT ${input.unitId} · 第 ${part} 课 · ${input.title}`,
      lessons: [
        {
          title: input.material.title,
          focus: input.material.goals[0] || input.title,
          anchor: input.unitId,
        },
      ],
    },
  };
  await store.transaction('rw', store.courses, store.lessons, store.position, async () => {
    await store.courses.put(courseObj);
    const existing = await store.lessons.get(lessonId);
    if (!existing) {
      await store.lessons.add(fresh(courseId, 0, input.material));
    } else if (input.replaceMaterial || (!existing.step && !existing.finished && !existing.archivedAt &&
        !existing.turns.length && !Object.keys(existing.answers).length &&
        !Object.keys(existing.scores).length && !existing.materialRev)) {
      await store.lessons.put({
        ...fresh(courseId, 0, input.material),
        materialRev: (existing.materialRev ?? 0) + 1,
      });
    } else {
      // Refresh guidance without invalidating saved scores or exercise indexes.
      const prior = existing.material;
      if (prior.sections.every((s, i) => s.phase === input.material.sections[i]?.phase)) {
        await store.lessons.put({
          ...existing,
          material: {
            ...prior,
            title: input.material.title,
            goals: input.material.goals,
            guardrails: input.material.guardrails,
            dueReviews: input.material.dueReviews,
            sections: prior.sections.map((s, i) => ({ ...s, goal: input.material.sections[i].goal })),
          },
        });
      }
    }
    await store.position.put({ id: 'current', lessonId });
  });
}

export async function updateLesson(id: string, update: (record: ClassRecord) => void) {
  const changed = await db().lessons.where('id').equals(id).modify(update);
  if (!changed) throw new Error('课程记录已不可用。');
}
