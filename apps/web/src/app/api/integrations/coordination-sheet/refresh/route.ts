import { canViewAll, getSessionContextOrNull, mobileContext } from '../../../../../lib/auth.js';
import { coordinationSheetRefreshConfig, refreshCoordinationSheet } from '../../../../../lib/coordination-sheet-refresh.js';

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'private, no-store' };

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('x-planner-action') !== 'coordination-sheet-refresh') {
    return Response.json({ error: 'Откройте обновление из Планнера.' }, { status: 403, headers });
  }
  const userId = new URL(request.url).searchParams.get('mobile') === '1'
    ? (await mobileContext(request))?.userId
    : (await getSessionContextOrNull())?.effectiveUserId;
  if (!userId) return Response.json({ error: 'Войдите через Битрикс24.' }, { status: 401, headers });
  if (!(await canViewAll(userId))) return Response.json({ error: 'Нет доступа к координации.' }, { status: 403, headers });

  const config = coordinationSheetRefreshConfig();
  if (!config) return Response.json({ error: 'Ручное обновление пока недоступно.' }, { status: 503, headers });
  try {
    const result = await refreshCoordinationSheet(config);
    if (!result) return Response.json({ error: 'Таблица уже обновляется. Проверьте её через несколько секунд.' }, { status: 409, headers });
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: 'Google не подтвердил обновление. Попробуйте ещё раз.' }, { status: 502, headers });
  }
}
