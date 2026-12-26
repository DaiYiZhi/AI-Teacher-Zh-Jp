import type { Metadata } from 'next';
import LecturePage from '../lecture/page';

export const metadata: Metadata = { title: '统考 · 日语课堂' };

// Keep existing paper links and their unit, variant and AI cache selection.
export default function ExercisesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return LecturePage({
    searchParams: searchParams.then((params) => ({ ...params, step: params.step ?? 'exam' })),
  });
}
