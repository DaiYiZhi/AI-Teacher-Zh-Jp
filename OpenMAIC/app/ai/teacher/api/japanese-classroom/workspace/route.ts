import type { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import {
  loadWorkspaceUnit,
  readWorkspaceIndex,
  resolveCurriculumWorkspaceRoot,
} from '@/lib/japanese-classroom/workspace-bridge';

// A separate GET-only route keeps both the host's progress and archive action private.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (q.get('mode') === 'unit') {
    const unit = await loadWorkspaceUnit(
      (q.get('unitId') || '').toUpperCase(),
      Number(q.get('part') || 1),
      'shared',
    );
    return unit ? apiSuccess(unit) : apiError('NOT_FOUND', 404, '未找到此课程。');
  }
  const root = resolveCurriculumWorkspaceRoot();
  if (!root) return apiSuccess({ available: false });
  const index = await readWorkspaceIndex(root);
  return apiSuccess({
    available: true,
    units: index.units,
    modules: index.modules ?? {},
    summary: index.summary,
    totalUnits: index.total_units,
    currentUnit: 'N5-01',
    currentPart: 1,
    due: [],
    progress: null,
    weakCount: 0,
    weakPreview: [],
  });
}
