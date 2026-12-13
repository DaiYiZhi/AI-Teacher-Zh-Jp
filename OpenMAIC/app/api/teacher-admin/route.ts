import { z } from 'zod';
import { localTeacherRequest } from '@/lib/server/teacher-access';
import { teacherDatabase } from '@/lib/server/teacher-database';

const blocked = () => new Response(null, { status: 404 });
function json(data: unknown) {
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function GET(req: Request) {
  if (!localTeacherRequest(req.headers)) return blocked();
  const query = new URL(req.url).searchParams;
  const email = query.get('email');
  const before = Number(query.get('before') || Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before) || before < 1) return new Response(null, { status: 400 });
  const db = teacherDatabase();
  if (email) return json(db.history(email, before));
  return json({ learners: db.list(), host: process.env.TEACHER_PUBLIC_HOST || '' });
}

export async function PATCH(req: Request) {
  if (
    !localTeacherRequest(req.headers) ||
    req.headers.get('origin') !== 'http://' + req.headers.get('host') ||
    req.headers.get('content-type') !== 'application/json'
  )
    return blocked();
  const edit = z
    .object({ email: z.string().min(1).max(254), paused: z.boolean() })
    .strict()
    .safeParse(await req.json().catch(() => null));
  if (!edit.success) return new Response(null, { status: 400 });
  return teacherDatabase().pause(edit.data.email, edit.data.paused)
    ? json({ ok: true })
    : blocked();
}
