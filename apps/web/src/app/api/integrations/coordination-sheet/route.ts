import { createHash, timingSafeEqual } from 'node:crypto';
import { automaticWeeklyReportText, includeWeeklyItems, prisma } from '@planner/db';
import { watchedPeople } from '../../../../lib/coordination.js';
import { coordinationCycle, isCoordinationCycle } from '../../../../lib/coordination-week.js';
import { shiftKey, todayKey } from '../../../../lib/msk.js';

export const dynamic = 'force-dynamic';

const date = (key: string) => new Date(key + 'T00:00:00Z');
const key = (value: Date) => value.toISOString().slice(0, 10);
const digest = (value: string) => createHash('sha256').update(value).digest();
const headers = { 'cache-control': 'private, no-store' };

export async function GET(request: Request) {
  const token = process.env.COORDINATION_SHEET_TOKEN;
  const ownerId = Number(process.env.COORDINATION_SHEET_OWNER_ID);
  const supplied = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token || token.length < 32 || !supplied || !timingSafeEqual(digest(token), digest(supplied))
      || !Number.isSafeInteger(ownerId) || ownerId < 1) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
  }

  const now = todayKey();
  const lookback = shiftKey(now, -35);
  const start = date(lookback);
  const lastPlanDay = date(shiftKey(now, 7));
  const coordinator = await prisma.bitrixUser.findUnique({ where: { bitrixId: ownerId }, select: { isActive: true, canViewAllPlanners: true } });
  if (!coordinator?.isActive || !coordinator.canViewAllPlanners) return Response.json({ error: 'Forbidden' }, { status: 403, headers });
  const watch = await watchedPeople(ownerId);
  const active = await prisma.bitrixUser.findMany({
    where: { bitrixId: { in: watch.map((p) => p.userId) }, isActive: true },
    select: { bitrixId: true },
  });
  const activeIds = new Set(active.map((user) => user.bitrixId));
  const byId = new Map(watch
    .filter(({ userId }) => activeIds.has(userId))
    .map(({ userId, dept, name }) => [userId, { userId, department: dept, name }]));
  const owner = { in: [...byId.keys()] };
  const [days, items, weeks] = await Promise.all([
    prisma.dayPlan.findMany({
      where: {
        ownerId: owner,
        date: { gte: start, lte: lastPlanDay },
      },
      select: { ownerId: true, date: true, intention: true, shutdownNote: true, reportSubmittedAt: true },
    }),
    prisma.dayPlanItem.findMany({
      where: { ownerId: owner, date: { gte: start, lte: lastPlanDay }, cancelledAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { ownerId: true, date: true, text: true, minutes: true },
    }),
    prisma.coordinationWeek.findMany({
      where: {
        ownerId: owner,
        weekStart: { gte: start, lte: lastPlanDay },
      },
      include: includeWeeklyItems,
    }),
  ]);
  const daily = new Map<string, { userId: number; department: string; name: string; from: string; plan: string[]; report: string | null }>();
  for (const row of days) {
    const from = key(row.date);
    daily.set(row.ownerId + ':' + from, {
      ...byId.get(row.ownerId)!, from,
      plan: row.intention?.trim() ? ['Главное — ' + row.intention.trim()] : [],
      report: row.reportSubmittedAt ? row.shutdownNote?.trim() || 'Отчёт сдан без текста' : null,
    });
  }
  for (const item of items) {
    const from = key(item.date);
    const index = item.ownerId + ':' + from;
    const row = daily.get(index) ?? { ...byId.get(item.ownerId)!, from, plan: [], report: null };
    const time = item.minutes === null ? '' : String(Math.floor(item.minutes / 60)).padStart(2, '0')
      + ':' + String(item.minutes % 60).padStart(2, '0') + ' ';
    row.plan.push(time + item.text);
    daily.set(index, row);
  }
  const weekly = weeks.flatMap((week) => {
    const from = key(week.weekStart);
    if (!isCoordinationCycle(from)) return [];
    const { planEnd: to } = coordinationCycle(from);
    const hasPlan = Boolean(week.planSubmittedAt || week.items.some((item) => item.carriedFromId));
    const plan = hasPlan ? week.planText : null;
    const report = to >= now ? null : week.reportSubmittedAt ? week.reportText : automaticWeeklyReportText(week, now);
    return plan || report ? [{ ...byId.get(week.ownerId)!, from, to, plan, report }] : [];
  });
  return Response.json({
    version: 1,
    conflicts: [],
    daily: [...daily.values()].map(({ plan, ...row }) => ({ ...row, plan: plan.join('\n') || null })),
    weekly,
  }, { headers });
}
