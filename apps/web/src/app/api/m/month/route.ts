/** Мобильное API: месяц — сетка недель + счётчики по дням (точки). */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { itemsForRange } from '../../../../lib/events.js';
import { keyToUtcEnd, keyToUtcStart, keyParts, monthMatrix, todayKey } from '../../../../lib/msk.js';
import { roleWhere } from '../../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const YM_RE = /^\d{4}-\d{2}$/;

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const raw = new URL(req.url).searchParams.get('ym') ?? '';
  const today = todayKey();
  const ym = YM_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];
  const weeks = monthMatrix(year, month).filter((w) => w.some((k) => keyParts(k).m === month));
  const flat = weeks.flat();
  const from = keyToUtcStart(flat[0]!);
  const to = keyToUtcEnd(flat[flat.length - 1]!);
  const now = new Date();

  const [items, planItems, tasks] = await Promise.all([
    itemsForRange(ctx.userId, from, to),
    prisma.dayPlanItem.findMany({
      where: { ownerId: ctx.userId, isDone: false, date: { gte: from, lte: to } },
      select: { date: true },
    }),
    prisma.taskMirror.findMany({
      where: {
        deletedAt: null,
        deadline: { gte: from, lt: to },
        ...roleWhere(ctx.userId, 'do'),
      },
      select: { deadline: true, status: true },
    }),
  ]);

  const days: Record<string, { events: number; plan: number; tasks: number; overdue: boolean }> = {};
  const day = (k: string) => (days[k] ??= { events: 0, plan: 0, tasks: 0, overdue: false });
  for (const i of items) day(i.startAt.toISOString().slice(0, 10)).events++;
  for (const p of planItems) day(p.date.toISOString().slice(0, 10)).plan++;
  for (const t of tasks) {
    const d = day(t.deadline!.toISOString().slice(0, 10));
    if (t.status !== 5) {
      d.tasks++;
      if (t.deadline! < now) d.overdue = true;
    }
  }

  return Response.json({ ym, today, weeks, days });
}
