import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { localTeacherRequest } from '@/lib/server/teacher-access';
import { Dashboard } from './dashboard';

export const metadata = { title: '课堂管理 · 学习记录', robots: { index: false, follow: false } };

export default async function TeacherAdmin() {
  if (!localTeacherRequest(await headers())) notFound();
  return <Dashboard />;
}
