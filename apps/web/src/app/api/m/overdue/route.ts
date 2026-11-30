import { mobileContext } from '../../../../lib/auth.js';
import { planOverdueView } from '../../../../lib/plan-overdue.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'Нужен вход через Битрикс24' }, { status: 401 });
  const params = new URL(req.url).searchParams;
  const view = await planOverdueView(ctx.realUserId, ctx.userId, {
    team: params.get('team') === '1',
    rawId: params.get('u'),
  });
  if (!view) return Response.json({ error: 'Этот планнер недоступен' }, { status: 403 });
  return Response.json(view, { headers: { 'cache-control': 'no-store' } });
}
