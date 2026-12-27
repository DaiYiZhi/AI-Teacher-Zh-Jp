import { NextRequest, NextResponse } from 'next/server';

import { classroomMount, isSharedClassroom } from '@/lib/classroom-path';
import { isAgentRuntimeConfigured, isProWorkbenchEnabled } from '@/lib/config/feature-flags';
import { verifyAccessTokenEdge } from '@/lib/server/access-token-edge';
import { localTeacherRequest, verifiedLearner, learnerScope } from '@/lib/server/teacher-access';
import { teacherDatabase } from '@/lib/server/teacher-database';

function denied(reason: string, status = 403) {
  return new NextResponse(reason, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleShared(request: NextRequest, pathname: string) {
  if (!process.env.TEACHER_PUBLIC_HOST) return denied('未启用课堂分享。', 404);
  if (pathname.startsWith('/_next/static/') || pathname.startsWith('/logos/'))
    return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set('x-teacher-shared', '1');
  const result = NextResponse.next({ request: { headers } });
  result.headers.set('Cache-Control', 'private, no-store');
  if (localTeacherRequest(request.headers)) return result;
  const email = await verifiedLearner(request.headers);
  if (!email) return denied('请通过 Cloudflare Access 重新登录课堂。', 401);
  const db = teacherDatabase();
  const metric =
    request.method !== 'POST'
      ? null
      : /^\/api\/(generate\/tts|pronunciation\/local\/(reference|assess)|transcription|japanese-classroom\/qwen-realtime-tts)$/.test(
            pathname,
          )
        ? 'speech'
        : /^\/api\/(english-classroom|japanese-classroom\/(turn|plan|lesson)|pronunciation\/feedback)$/.test(
              pathname,
            ) ||
            ([
              '/api/japanese-classroom/lecture',
              '/api/japanese-classroom/lecture-script',
              '/api/japanese-classroom/lecture-ask',
            ].includes(pathname) &&
              request.headers.get('x-teacher-engine') === 'ai')
          ? 'ai'
          : null;
  const active =
    pathname === '/api/activity' && request.method === 'GET'
      ? db.enabled(email)
      : db.visit(email, metric);
  if (!active) return denied('课堂访问已暂停，请联系老师。');
  const scope = learnerScope(email);
  if (request.cookies.get('teacher_scope')?.value !== scope && !pathname.startsWith('/api/')) {
    result.cookies.set('teacher_scope', scope, {
      path: classroomMount,
      secure: true,
      sameSite: 'lax',
    });
  }
  return result;
}

export async function middleware(request: NextRequest) {
  // Middleware runs before rewrites. Apply the same access-code checks to aliases.
  const path = request.nextUrl.pathname;
  const shared = isSharedClassroom(path);
  const pathname = shared ? path.slice(classroomMount.length) : path;
  if (!shared && request.headers.has('x-teacher-shared')) return denied('Not found', 404);
  if (
    !shared &&
    (path === '/teacher-admin' ||
      path === '/api/teacher-admin' ||
      path.startsWith('/api/teacher-admin/'))
  ) {
    return localTeacherRequest(request.headers) ? NextResponse.next() : denied('Not found', 404);
  }
  if (
    !shared &&
    process.env.TEACHER_PUBLIC_HOST &&
    request.headers.get('host')?.split(':')[0] === process.env.TEACHER_PUBLIC_HOST
  ) {
    return denied('Not found', 404);
  }

  // Return an actual server-side 404 when either half of the workbench is off.
  // Edge middleware cannot reliably inspect server-only deployment variables,
  // so it enforces the public gate and leaves the complete runtime/database
  // check to Node. A Node-hosted middleware uses the same gate as startup.
  const canInspectServerRuntime = process.env.NEXT_RUNTIME !== 'edge';
  const workbenchEnabled =
    isProWorkbenchEnabled() && (!canInspectServerRuntime || isAgentRuntimeConfigured());
  if (!workbenchEnabled && (pathname === '/workbench' || pathname.startsWith('/workbench/'))) {
    return new NextResponse('Not found', { status: 404 });
  }

  const accessCode = process.env.ACCESS_CODE;
  if (
    accessCode &&
    pathname.startsWith('/api/') &&
    !pathname.startsWith('/api/access-code/') &&
    pathname !== '/api/health'
  ) {
    const cookie = request.cookies.get('openmaic_access');
    if (!cookie?.value || !(await verifyAccessTokenEdge(cookie.value, accessCode))) {
      return NextResponse.json(
        { success: false, errorCode: 'INVALID_REQUEST', error: 'Access code required' },
        { status: 401 },
      );
    }
  }

  return shared ? handleShared(request, pathname) : NextResponse.next();
}

export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logos/).*)'],
};
