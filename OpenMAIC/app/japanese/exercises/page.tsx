import Link from 'next/link';
import { headers } from 'next/headers';
import { classroomMount } from '@/lib/classroom-path';
import type { Metadata } from 'next';
import { partCount } from '@/lib/japanese-classroom/hour-lesson';
import { lectureConfig } from '@/lib/japanese-classroom/lecture-exercises';
import { planLectureAI } from '@/lib/japanese-classroom/lecture-ai';
import {
  lectureCache,
  lectureCatalog,
  lectureStart,
  loadLecture,
} from '@/lib/japanese-classroom/lecture-workspace';
import { LectureDesk } from './lecture-desk';

export const metadata: Metadata = { title: '大课习题 · 日语课堂' };

export default async function LecturePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const shared = (await headers()).get('x-teacher-shared') === '1';
  const catalog = await lectureCatalog();
  if (!catalog?.units.length) {
    return (
      <main className="mx-auto max-w-xl p-10">
        <p>未找到 JLPT 正课单元，请检查工作区的 curriculum 目录。</p>
        <Link className="underline" href={(shared ? classroomMount : '') + '/japanese'}>
          返回日语课堂
        </Link>
      </main>
    );
  }
  const unitId =
    shared && !catalog.units.some((u) => u.unit_id === query.unitId)
      ? catalog.units[0].unit_id
      : query.unitId;
  const start = await lectureStart(catalog, unitId, Number(query.part));
  const parsed = lectureConfig.safeParse({
    ...start,
    count: Number(query.count ?? start.count),
    variant: Number(query.variant ?? start.variant),
    scope: query.scope ?? start.scope,
  });
  const config = parsed.success ? parsed.data : start;
  const { paper, units: files } = await loadLecture(catalog.root, catalog.units, config);
  // Opening a class link may restore an existing AI paper, but never incurs a model call.
  const saved =
    query.engine === 'ai'
      ? await lectureCache(paper, planLectureAI(paper, catalog.units, files)).read()
      : null;
  const units = catalog.units.map((u) => ({
    id: u.unit_id,
    level: u.level,
    title: u.title,
    parts: partCount(u.counts),
  }));
  return (
    <LectureDesk
      shared={shared}
      key={JSON.stringify([config, !!saved])}
      initial={saved ?? paper}
      units={units}
      initialNotice={
        query.engine === 'ai' && !saved ? '本机未找到这份 AI 卷，当前显示同进度的本地卷。' : ''
      }
    />
  );
}
