import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Metadata } from 'next';
import { JapaneseClassroom } from '@/components/japanese-classroom/classroom';
import './classroom.css';

export const metadata: Metadata = { title: '中日双语课堂 · OpenMAIC' };
export default async function JapaneseClassroomPage() {
  const sample = await readFile(
    path.join(process.cwd(), 'public/course-outlines/campus.md'),
    'utf-8',
  );
  return <JapaneseClassroom sample={sample} />;
}
