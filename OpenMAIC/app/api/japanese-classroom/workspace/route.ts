import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { srsSignal } from '@/lib/japanese-classroom/lesson';
import {
  archiveLessonToWorkspace,
  loadWorkspaceCatalog,
  loadWorkspaceUnit,
} from '@/lib/japanese-classroom/workspace-bridge';

const archiveInput = z.object({
  action: z.literal('archive'),
  unitId: z.string().trim().max(40).optional(),
  lessonTitle: z.string().trim().min(1).max(200),
  decision: z.enum(['PASS', 'CONDITIONAL_PASS', 'HOLD']),
  weakPoints: z.array(z.string().max(300)).max(12).default([]),
  signals: z.array(srsSignal).max(40).default([]),
  advancePart: z.number().int().min(1).max(100).optional(),
  advanceUnit: z.string().trim().max(40).optional(),
  summaryLine: z.string().trim().max(300).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const mode = req.nextUrl.searchParams.get('mode') || 'catalog';
    if (mode === 'unit') {
      const unitId = (req.nextUrl.searchParams.get('unitId') || '').trim().toUpperCase();
      if (!unitId) return apiError('INVALID_REQUEST', 400, '缺少 unitId 参数。');
      const part = Number(req.nextUrl.searchParams.get('part') ?? 1);
      const loaded = await loadWorkspaceUnit(unitId, part);
      if (!loaded) return apiError('NOT_FOUND', 404, `未找到课程单元 ${unitId}。`);
      return apiSuccess(loaded);
    }
    const catalog = await loadWorkspaceCatalog();
    return apiSuccess(catalog);
  } catch (err) {
    return apiError(
      'INTERNAL_ERROR',
      500,
      err instanceof Error ? err.message : '无法读取工作区 JLPT 课程库。',
    );
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = archiveInput.safeParse(body);
  if (!parsed.success) {
    return apiError('INVALID_REQUEST', 400, '归档数据格式无效。');
  }
  const result = await archiveLessonToWorkspace(parsed.data);
  if (!result.ok) {
    return apiError('UPSTREAM_ERROR', 503, result.error);
  }
  return apiSuccess(result);
}
