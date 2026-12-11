'use client';

import Dexie, { liveQuery, type Table } from 'dexie';
import { demoLessons, demoPlan } from './demo';
import type { ClassTurn, Lesson, Plan, PronunciationRecord } from './lesson';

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
  turns: (ClassTurn & { step: number })[];
  unlockedSteps?: Record<string, boolean>;
  remediationRounds?: number;
  archivedAt?: string;
  materialRev?: number;
}

export interface Classroom {
  course: Course;
  record: ClassRecord;
}

const demoId = 'campus-ja-zh-1';
const initialId = demoId + '/0';
let connection: Dexie | undefined;

function db() {
  if (!connection) {
    connection = new Dexie('OpenMAIC-Japanese-Classroom');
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
      await store.lessons.bulkAdd(demoLessons.map((v, i) => fresh(demoId, i, v)));
    }
    if (!(await store.position.get('current')))
      await store.position.put({ id: 'current', lessonId: initialId });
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
      await store.lessons.add(fresh(courseId, index, material));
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
  const courseId = `jlpt-${input.unitId}`;
  const lessonId = `${courseId}/0`;
  const courseObj: Course = {
    id: courseId,
    file: `${input.unitId}.json`,
    source: input.outlineText,
    plan: {
      title: `JLPT ${input.unitId} · ${input.title}`,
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
    } else if (input.replaceMaterial) {
      await store.lessons.put({
        ...fresh(courseId, 0, input.material),
        materialRev: (existing.materialRev ?? 0) + 1,
      });
    }
    await store.position.put({ id: 'current', lessonId });
  });
}

export async function updateLesson(id: string, update: (record: ClassRecord) => void) {
  const changed = await db().lessons.where('id').equals(id).modify(update);
  if (!changed) throw new Error('课程记录已不可用。');
}
