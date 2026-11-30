/** Мобильное API: день — события, план списком, задачи дня, «главное». */

import { prisma, readDayReport } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { itemsForDay, tasksForDay } from '../../../../lib/events.js';
import { fmtTime, todayKey, type DayKey } from '../../../../lib/msk.js';
import { canDeleteNewPlanItem, opListPlanItems } from '../../../../lib/planner-ops.js';

export const dynamic = 'force-dynamic';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const raw = new URL(req.url).searchParams.get('d') ?? '';
  const date = DAY_RE.test(raw) ? new Date(raw + 'T00:00:00Z') : null;
  const key: DayKey = date && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : todayKey();
  const now = new Date();

  const [me, items, tasks, plan, report] = await Promise.all([
    prisma.bitrixUser.findUnique({
      where: { bitrixId: ctx.userId },
      select: { name: true, lastName: true },
    }),
    itemsForDay(ctx.userId, key),
    tasksForDay(ctx.userId, key),
    opListPlanItems(ctx.userId, key),
    readDayReport(prisma, ctx.userId, key),
  ]);

  return Response.json({
    key,
    today: todayKey(),
    me: { id: ctx.userId, realId: ctx.realUserId, name: me ? `${me.name} ${me.lastName}` : '' },
    intention: report.intention,
    report: { ...report, note: report.published ?? report.draft },
    events: items.map((i) => ({
      id: i.id,
      title: i.title,
      time: i.isAllDay ? null : fmtTime(i.startAt),
      end: i.isAllDay ? null : fmtTime(i.endAt),
      kind: i.kind,
      status: i.status ?? null,
      occurrenceId: i.occurrenceId ?? null,
      source: i.source,
    })),
    plan: plan.map((p) => ({ id: p.id, text: p.text, done: p.isDone, canDelete: canDeleteNewPlanItem(p, now.getTime()) })),
    tasks: tasks.map((t) => ({
      id: t.bitrixId,
      title: t.title,
      done: t.status === 5,
      deadline: t.deadline?.toISOString() ?? null,
      time: t.deadline ? fmtTime(t.deadline) : null,
      overdue: t.status !== 5 && t.deadline !== null && t.deadline < now,
      copies: (t as { duplicatesCount?: number }).duplicatesCount ?? 1,
    })),
  });
}
