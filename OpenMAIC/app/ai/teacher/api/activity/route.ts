import { activitySchema } from '@/lib/teacher-activity';
import { learnerScope, localTeacherRequest, verifiedLearner } from '@/lib/server/teacher-access';
import { teacherDatabase } from '@/lib/server/teacher-database';
import { sharedServices } from '@/lib/server/teacher-credentials';

export async function GET(req: Request) {
  // A heartbeat lets an open local-practice tab notice suspension without
  // inflating last-active times. Never record a loopback preview.
  const headers = { 'Cache-Control': 'private, no-store' };
  const language = new URL(req.url).searchParams.get('language') === 'en' ? 'en' : 'ja';
  if (localTeacherRequest(req.headers))
    return Response.json({ preview: true, services: sharedServices(language) }, { headers });
  const email = await verifiedLearner(req.headers);
  if (!email || !teacherDatabase().enabled(email)) return new Response(null, { status: 403 });
  return Response.json(
    { scope: learnerScope(email), services: sharedServices(language) },
    { headers },
  );
}

export async function POST(req: Request) {
  if (localTeacherRequest(req.headers)) return new Response(null, { status: 204 });
  const email = await verifiedLearner(req.headers);
  if (
    !email ||
    req.headers.get('x-teacher-scope') !== 'activity:' + learnerScope(email) ||
    !teacherDatabase().enabled(email)
  )
    return new Response(null, { status: 403 });
  if (Number(req.headers.get('content-length')) > 1_500_000)
    return new Response(null, { status: 413 });
  const event = activitySchema.safeParse(await req.json().catch(() => null));
  if (!event.success) return new Response(null, { status: 400 });
  teacherDatabase().record(email, event.data);
  return new Response(null, { status: 204 });
}
