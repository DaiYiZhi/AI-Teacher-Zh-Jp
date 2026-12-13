import { z } from 'zod';
import { classroomMount, isSharedClassroom, classroomKey } from './classroom-path';

const answer = z
  .object({
    prompt: z.string().max(2000),
    student: z.string().max(9000),
    teacher: z.string().max(3000),
    expected: z.string().max(2000).optional(),
    correct: z.boolean().nullable(),
  })
  .strict();

export const activitySchema = z
  .object({
    id: z.string().uuid(),
    language: z.enum(['en', 'ja']),
    kind: z.enum(['visit', 'chat', 'answer', 'paper']),
    title: z.string().max(220),
    items: z.array(answer).max(100),
  })
  .strict()
  .refine((v) => (v.kind === 'visit' ? !v.items.length : v.items.length > 0));

export type Activity = z.infer<typeof activitySchema>;
export interface Learner {
  email: string;
  paused: number;
  firstSeen: number;
  lastSeen: number;
  ai: number;
  speech: number;
  visits: number;
  english: number;
  japanese: number;
  chats: number;
  papers: number;
  answers: number;
  graded: number;
  correct: number;
}
export type HistoryEntry = Activity & { time: number; seq: number };

// Send only submitted text, never audio blobs, model credentials or unsent drafts.
export function recordActivity(input: Omit<Activity, 'id'>) {
  if (!isSharedClassroom()) return;
  const data = {
    ...input,
    id: crypto.randomUUID(),
    title: input.title.slice(0, 220),
    items: input.items.map((a) => ({
      prompt: a.prompt.slice(0, 2000),
      student: a.student.slice(0, 9000),
      teacher: a.teacher.slice(0, 3000),
      expected: a.expected?.slice(0, 2000),
      correct: a.correct,
    })),
  };
  const body = JSON.stringify(data);
  const scope = classroomKey('activity');
  const send = async () => {
    const response = await fetch(classroomMount + '/api/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Teacher-Scope': scope },
      body,
      keepalive: new Blob([body]).size < 50000,
      redirect: 'error',
    });
    if (response.status === 403 || response.status === 401) {
      window.dispatchEvent(new Event('teacher-paused'));
      return true;
    }
    return response.ok;
  };
  void send()
    .catch(() => false)
    .then(async (ok) => {
      if (ok) return;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!(await send().catch(() => false))) window.dispatchEvent(new Event('teacher-log-error'));
    });
}
