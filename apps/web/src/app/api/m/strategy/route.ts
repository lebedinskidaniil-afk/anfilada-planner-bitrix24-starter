/** Мобильное API: канбан Стратегического офиса (ролевой доступ как в вебе). */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { OPEN_STATUSES, myRoleClauses } from '../../../../lib/task-filters.js';
import { STRATEGY_STAGES, strategyAccess, visibleCardIds } from '../../../../lib/strategy.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });
  const access = strategyAccess(ctx.userId);
  if (!access) return Response.json({ error: 'нет доступа' }, { status: 403 });

  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  const visibleIds = await visibleCardIds(ctx.userId, access);
  const taskWhere = {
    deletedAt: null,
    strategicId: { not: null },
    ...(access === 'limited' ? { OR: myRoleClauses(ctx.userId) } : {}),
  };

  const [cards, taskStats, overdueRows, people] = await Promise.all([
    prisma.strategyCard.findMany({
      where: {
        deletedAt: null,
        ...(visibleIds !== null ? { bitrixId: { in: visibleIds } } : {}),
        ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ closeDate: { sort: 'asc', nulls: 'last' } }, { bitrixId: 'asc' }],
    }),
    prisma.taskMirror.groupBy({ by: ['strategicId', 'status'], where: taskWhere, _count: true }),
    prisma.taskMirror.groupBy({
      by: ['strategicId'],
      where: { ...taskWhere, status: { in: OPEN_STATUSES }, deadline: { lt: new Date() } },
      _count: true,
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);

  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const now = new Date();
  const stats = new Map<number, { open: number; done: number; overdue: number }>();
  for (const g of taskStats) {
    if (g.strategicId === null) continue;
    const s = stats.get(g.strategicId) ?? { open: 0, done: 0, overdue: 0 };
    if (g.status === 5) s.done += g._count;
    else if (OPEN_STATUSES.includes(g.status)) s.open += g._count;
    stats.set(g.strategicId, s);
  }
  for (const g of overdueRows) {
    if (g.strategicId === null) continue;
    const s = stats.get(g.strategicId) ?? { open: 0, done: 0, overdue: 0 };
    s.overdue = g._count;
    stats.set(g.strategicId, s);
  }

  const columns = STRATEGY_STAGES.map((stage) => ({
    id: stage.id,
    label: stage.label,
    color: stage.color,
    closed: Boolean(stage.closed),
    cards: cards
      .filter((c) => c.stageId === stage.id)
      .map((c) => {
        const s = stats.get(c.bitrixId) ?? { open: 0, done: 0, overdue: 0 };
        const late = !stage.closed && c.closeDate !== null && c.closeDate < now;
        return {
          id: c.bitrixId,
          title: c.title,
          closeDate: c.closeDate?.toISOString().slice(0, 10) ?? null,
          late,
          who: c.assignedById ? (personName.get(c.assignedById) ?? null) : null,
          open: s.open,
          done: s.done,
          overdue: s.overdue,
        };
      }),
  }));

  return Response.json({ access, columns });
}
