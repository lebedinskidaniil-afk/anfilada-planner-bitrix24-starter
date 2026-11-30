/** Мобильное API: календарь СО — сроки карточек + дедлайны задач по дням. */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { fmtTime, keyToUtcEnd, keyToUtcStart, keyParts, monthMatrix, todayKey } from '../../../../lib/msk.js';
import { myRoleClauses } from '../../../../lib/task-filters.js';
import { stageInfo, strategyAccess, visibleCardIds } from '../../../../lib/strategy.js';

export const dynamic = 'force-dynamic';

const YM_RE = /^\d{4}-\d{2}$/;

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });
  const access = strategyAccess(ctx.userId);
  if (!access) return Response.json({ error: 'нет доступа' }, { status: 403 });

  const raw = new URL(req.url).searchParams.get('ym') ?? '';
  const today = todayKey();
  const ym = YM_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];
  const weeks = monthMatrix(year, month).filter((w) => w.some((k) => keyParts(k).m === month));
  const flat = weeks.flat();
  const from = keyToUtcStart(flat[0]!);
  const to = keyToUtcEnd(flat[flat.length - 1]!);
  const now = new Date();

  const visibleIds = await visibleCardIds(ctx.userId, access);
  const [tasks, cards] = await Promise.all([
    prisma.taskMirror.findMany({
      where: {
        deletedAt: null,
        strategicId: visibleIds !== null ? { in: visibleIds } : { not: null },
        deadline: { gte: from, lt: to },
        ...(access === 'limited' ? { OR: myRoleClauses(ctx.userId) } : {}),
      },
      orderBy: [{ deadline: 'asc' }],
      select: { bitrixId: true, title: true, status: true, deadline: true, parentId: true, responsibleId: true },
    }),
    prisma.strategyCard.findMany({
      where: {
        deletedAt: null,
        closeDate: { gte: from, lt: to },
        ...(visibleIds !== null ? { bitrixId: { in: visibleIds } } : {}),
      },
    }),
  ]);

  const days: Record<
    string,
    {
      overdue: boolean;
      cards: Array<{ id: number; title: string; color: string; late: boolean; open: number; done: number; closeDate: string | null; who: string | null }>;
      tasks: Array<{ id: number; title: string; done: boolean; copies: number; time: string; overdue: boolean }>;
    }
  > = {};
  const day = (k: string) => (days[k] ??= { overdue: false, cards: [], tasks: [] });

  for (const c of cards) {
    const k = c.closeDate!.toISOString().slice(0, 10);
    const st = stageInfo(c.stageId);
    const late = !st.closed && c.closeDate! < now;
    const d = day(k);
    if (late) d.overdue = true;
    d.cards.push({
      id: c.bitrixId,
      title: c.title,
      color: st.color,
      late,
      open: 0,
      done: 0,
      closeDate: c.closeDate!.toISOString().slice(0, 10),
      who: null,
    });
  }
  for (const g of groupDuplicates(tasks)) {
    const t = g.copies.find((c) => c.responsibleId === ctx.userId && c.status !== 5) ?? g.main;
    if (!t.deadline) continue;
    const k = t.deadline.toISOString().slice(0, 10);
    const done = g.copies.every((c) => c.status === 5);
    const overdue = !done && t.deadline < now;
    const d = day(k);
    if (overdue) d.overdue = true;
    d.tasks.push({
      id: t.bitrixId,
      title: t.title,
      done,
      copies: g.copies.length,
      time: fmtTime(t.deadline),
      overdue,
    });
  }

  return Response.json({ ym, today, weeks, days });
}
