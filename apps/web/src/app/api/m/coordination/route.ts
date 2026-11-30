

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { fmtAge } from '../../../../lib/coordination-hanging.js';
import { parseCoordinationDay } from '../../../../lib/coordination-calendar.js';
import { coordinationPersonDay, coordinationPersonSummary, coordinationTable } from '../../../../lib/coordination.js';
import { coordinationCycle, isCoordinationCycle } from '../../../../lib/coordination-week.js';
import { coordinationWeeklyRows } from '../../../../lib/coordination-week-store.js';
import { coordinationSheetRefreshConfig } from '../../../../lib/coordination-sheet-refresh.js';
import { fmtDayShort, fmtDayTitle, todayKey } from '../../../../lib/msk.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: ctx.userId },
    select: { canViewAllPlanners: true },
  });
  if (!me?.canViewAllPlanners) return Response.json({ error: 'нет доступа' }, { status: 403 });

  const params = new URL(req.url).searchParams;
  if (params.get('probe')) return new Response(null, { status: 204 });

  const userId = Number(params.get('u'));
  const key = parseCoordinationDay(params.get('d'));
  if (params.has('u')) {
    if (!Number.isSafeInteger(userId) || userId < 1 || !key) {
      return Response.json({ error: 'неверная дата или сотрудник' }, { status: 400 });
    }
    const watch = await prisma.coordinationWatch.findFirst({ where: { ownerId: ctx.userId, watchedId: userId }, select: { watchedId: true } });
    if (!watch) return Response.json({ error: 'сотрудник не отслеживается' }, { status: 404 });
    if (params.get('stats') === '1') {
      return Response.json({ summary: await coordinationPersonSummary(userId, key) }, { headers: { 'cache-control': 'no-store' } });
    }
    const day = await coordinationPersonDay(userId, key);
    return Response.json({
      items: day.items.map(({ id, text, done, cancelled }) => ({ id, text, done, cancelled })),
      reportText: day.report.note,
      reportAutomatic: day.report.automatic,
      reportPreview: day.report.preview,
    });
  }

  if ((params.has('d') && !key) || params.has('stats')) return Response.json({ error: 'неверная дата или сотрудник' }, { status: 400 });
  const table = await coordinationTable(ctx.userId, key);
  const last = table.days.length - 1;
  const currentWeek = coordinationCycle(todayKey()).planStart;
  const requestedWeek = params.get('w');
  const week = isCoordinationCycle(requestedWeek) && requestedWeek <= currentWeek ? requestedWeek : currentWeek;
  const weekly = await coordinationWeeklyRows(table.rows.map((row) => row.userId), week);
  const weeklyByPerson = new Map(weekly.rows.map((row) => [row.ownerId, row]));

  return Response.json({
    today: table.planKey,
    todayLabel: fmtDayShort(table.planKey),
    dayTitle: fmtDayTitle(table.planKey),
    previousKey: table.previousKey,
    nextKey: table.nextKey,
    reportKey: table.reportKey,
    reportLabel: table.reportKey ? fmtDayShort(table.reportKey) : null,
    currentWeek,
    weeklyCycle: weekly.cycle,
    sheetRefreshAvailable: Boolean(coordinationSheetRefreshConfig()),
    rows: table.rows.map((r) => {
      const t = r.days[last]!;
      const week = weeklyByPerson.get(r.userId);
      return {
        userId: r.userId,
        dept: r.dept || r.name,
        name: r.name,
        noPlanToday: t.working && t.planTotal === 0,
        reportYesterday: r.previousReportState,
        nomads: r.nomads,
        hanging: r.hanging,
        weekly: week && { plan: week.plan, report: week.report, archiveReport: week.archiveReport },
        top: r.hangingTop.map((h) => ({
          text: h.text,
          age: fmtAge(h.ageDays),
          red: h.stale || h.ageDays >= 14,
          stale: h.stale,
        })),
      };
    }),
  }, { headers: { 'cache-control': 'no-store' } });
}
