/**
 * GET /api/class-session/[id]/summary
 *
 * Server-computed per-student aggregation of a class session's pronunciation
 * attempts. The TA console reads this so the summary is produced by the backend
 * (and survives a reload) rather than only in the classroom browser.
 */
import type { NextRequest } from 'next/server';

import { isValidClassSessionId, readClassSession } from '@/lib/server/class-session-storage';
import { summarizePronunciationAttempts } from '@/lib/pronunciation/summary';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('ClassSessionSummary');

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!isValidClassSessionId(id)) {
    return apiError('INVALID_REQUEST', 400, 'Invalid class-session id');
  }
  try {
    const session = await readClassSession(id);
    if (!session) {
      return apiError('NOT_FOUND', 404, 'Class session not found');
    }
    const summary = summarizePronunciationAttempts(session.attempts);
    return apiSuccess({ sessionId: session.id, stageId: session.stageId, summary });
  } catch (error) {
    log.error('Failed to build class-session summary:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to build class-session summary');
  }
}
