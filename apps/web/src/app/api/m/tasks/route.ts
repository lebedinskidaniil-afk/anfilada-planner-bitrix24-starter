/** Мобильное API: список задач с фильтрами, дубли схлопнуты. */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { strategyAccess } from '../../../../lib/strategy.js';
import {
  buildTaskWhere,
  taskCounters,
  type MyRole,
  type TaskFilterId,
} from '../../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const FILTERS: Record<string, { f: TaskFilterId; role: MyRole }> = {
  mine: { f: 'mine', role: 'do' },
  today: { f: 'today', role: 'do' },
  overdue: { f: 'overdue', role: 'do' },
  wait: { f: 'mine', role: 'wait' },
  all: { f: 'all', role: 'do' },
};

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const url = new URL(req.url);
  const q = (url.searchParams.get('q') ?? '').trim();
  const cardId = Number(url.searchParams.get('card') ?? '');
  const pick = FILTERS[url.searchParams.get('f') ?? 'mine'] ?? FILTERS.mine!;

  let where;
  if (Number.isInteger(cardId) && cardId > 0) {
    const access = strategyAccess(ctx.userId);
    if (!access) return Response.json({ error: 'нет доступа к СО' }, { status: 403 });
    where = await buildTaskWhere('strategy', ctx.userId, {
      strategicId: cardId,
      participantOnly: access === 'limited',
    });
  } else {
    where = await buildTaskWhere(pick.f, ctx.userId, { role: pick.role });
  }
  if (q) where.title = { contains: q, mode: 'insensitive' };

  const [tasks, counters, people] = await Promise.all([
    prisma.taskMirror.findMany({
      where,
      orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }, { changedDate: 'desc' }],
      take: 120,
      select: {
        bitrixId: true,
        title: true,
        status: true,
        deadline: true,
        parentId: true,
        responsibleId: true,
      },
    }),
    taskCounters(ctx.userId, pick.role),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.lastName} ${p.name}`]));
  const now = new Date();

  const rows = groupDuplicates(tasks).map((g) => {
    const own = g.copies.find((c) => c.responsibleId === ctx.userId && c.status !== 5);
    const t = own ?? g.main;
    const done = g.copies.every((c) => c.status === 5);
    const responsibles = [
      ...new Set(
        g.copies.map((c) =>
          c.responsibleId ? (personName.get(c.responsibleId) ?? `#${c.responsibleId}`) : '—',
        ),
      ),
    ];
    return {
      id: t.bitrixId,
      title: t.title,
      done,
      copies: g.copies.length,
      deadline: t.deadline?.toISOString() ?? null,
      overdue: !done && t.deadline !== null && t.deadline < now,
      who: responsibles.slice(0, 2).join(', ') + (responsibles.length > 2 ? ` +${responsibles.length - 2}` : ''),
    };
  });

  return Response.json({ rows, counters });
}
