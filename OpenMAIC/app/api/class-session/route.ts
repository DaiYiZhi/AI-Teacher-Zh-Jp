/**
 * POST /api/class-session
 *
 * Creates a server-backed class session for pronunciation aggregation. The
 * classroom device calls this once per class and caches the returned id.
 */
import type { NextRequest } from 'next/server';

import { createClassSession } from '@/lib/server/class-session-storage';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('ClassSession');

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as { stageId?: unknown } | null;
    const stageId = typeof body?.stageId === 'string' ? body.stageId.trim() : '';
    if (!stageId) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'stageId is required');
    }
    const session = await createClassSession(stageId);
    return apiSuccess({ sessionId: session.id });
  } catch (error) {
    log.error('Failed to create class session:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to create class session');
  }
}
