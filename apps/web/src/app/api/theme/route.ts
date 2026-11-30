import { prisma } from '@planner/db';
import { userIdFromRequest } from '../../../lib/auth.js';
import { DEFAULT_THEME, isPlannerTheme } from '../../../lib/theme.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const userId = await userIdFromRequest(req);
  if (!userId) return Response.json({ error: 'Нужен вход через Битрикс24' }, { status: 401 });
  const settings = await prisma.userSettings.findUnique({ where: { bitrixUserId: userId }, select: { theme: true } });
  const theme = settings?.theme;
  return Response.json({ theme: isPlannerTheme(theme) ? theme : DEFAULT_THEME }, { headers: { 'cache-control': 'no-store' } });
}

export async function PUT(req: Request): Promise<Response> {
  const userId = await userIdFromRequest(req);
  if (!userId) return Response.json({ error: 'Нужен вход через Битрикс24' }, { status: 401 });
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') ?? '')) {
    return Response.json({ error: 'Нужен JSON' }, { status: 415 });
  }
  const body = await req.json().catch(() => null) as { theme?: unknown } | null;
  const theme = body?.theme;
  if (!isPlannerTheme(theme)) return Response.json({ error: 'Неизвестная тема' }, { status: 400 });
  const preference = { theme, themeFollowSystem: false };
  await prisma.userSettings.upsert({
    where: { bitrixUserId: userId },
    create: { bitrixUserId: userId, ...preference },
    update: preference,
  });
  return Response.json({ theme }, { headers: { 'cache-control': 'no-store' } });
}
