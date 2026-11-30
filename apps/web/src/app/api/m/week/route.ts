/** Мобильное API: неделя — по дню: события, план, счётчики. */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { itemsForRange } from '../../../../lib/events.js';
import {
  dateToKey,
  fmtTime,
  isoWeekdayOfKey,
  keyToUtcEnd,
  keyToUtcStart,
  todayKey,
  weekdayShort,
  weekKeys,
  type DayKey,
} from '../../../../lib/msk.js';

export const dynamic = 'force-dynamic';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const raw = new URL(req.url).searchParams.get('anchor') ?? '';
  const anchor: DayKey = DAY_RE.test(raw) ? raw : todayKey();
  const keys = weekKeys(anchor);
  const today = todayKey();

  const [items, planItems, taskPlans] = await Promise.all([
    itemsForRange(ctx.userId, keyToUtcStart(keys[0]!), keyToUtcEnd(keys[6]!)),
    prisma.dayPlanItem.findMany({
      where: {
        ownerId: ctx.userId,
        cancelledAt: null,
        date: { gte: new Date(`${keys[0]}T00:00:00Z`), lte: new Date(`${keys[6]}T00:00:00Z`) },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.taskPlan.findMany({
      where: {
        ownerId: ctx.userId,
        date: { gte: new Date(`${keys[0]}T00:00:00Z`), lte: new Date(`${keys[6]}T00:00:00Z`) },
        task: { status: { not: 5 }, deletedAt: null },
      },
      select: { date: true },
    }),
  ]);

  const byDay = new Map<string, typeof items>(keys.map((k) => [k, []]));
  for (const i of items) byDay.get(dateToKey(i.startAt))?.push(i);
  const planByDay = new Map<string, typeof planItems>(keys.map((k) => [k, []]));
  for (const p of planItems) planByDay.get(p.date.toISOString().slice(0, 10))?.push(p);
  const taskCount = new Map<string, number>();
  for (const p of taskPlans) {
    const k = p.date.toISOString().slice(0, 10);
    taskCount.set(k, (taskCount.get(k) ?? 0) + 1);
  }

  return Response.json({
    anchor,
    days: keys.map((k) => ({
      key: k,
      label: `${weekdayShort(k)} ${Number(k.slice(8))}`,
      isToday: k === today,
      isWeekend: isoWeekdayOfKey(k) >= 5,
      events: (byDay.get(k) ?? []).map((i) => ({
        id: i.id,
        title: i.title,
        time: i.isAllDay ? null : fmtTime(i.startAt),
        kind: i.kind,
        status: i.status ?? null,
        occurrenceId: i.occurrenceId ?? null,
        source: i.source,
      })),
      plan: (planByDay.get(k) ?? []).map((p) => ({ id: p.id, text: p.text, done: p.isDone })),
      taskCount: taskCount.get(k) ?? 0,
    })),
  });
}
