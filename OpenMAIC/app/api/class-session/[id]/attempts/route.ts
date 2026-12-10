/**
 * POST /api/class-session/[id]/attempts
 *
 * Replaces the stored attempt set for a class session (last-write-wins). The
 * single classroom device posts its full current set after every new attempt.
 */
import type { NextRequest } from 'next/server';

import {
  isValidClassSessionId,
  replaceClassSessionAttempts,
} from '@/lib/server/class-session-storage';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('ClassSessionAttempts');

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!isValidClassSessionId(id)) {
    return apiError('INVALID_REQUEST', 400, 'Invalid class-session id');
  }
  try {
    const body = (await req.json().catch(() => null)) as { attempts?: unknown } | null;
    const attempts = Array.isArray(body?.attempts) ? body.attempts : [];
    const updated = await replaceClassSessionAttempts(id, attempts);
    if (!updated) {
      return apiError('NOT_FOUND', 404, 'Class session not found');
    }
    return apiSuccess({ updatedAt: updated.updatedAt, count: updated.attempts.length });
  } catch (error) {
    log.error('Failed to store class-session attempts:', error);
    return apiError('INTERNAL_ERROR', 500, 'Failed to store class-session attempts');
  }
}
