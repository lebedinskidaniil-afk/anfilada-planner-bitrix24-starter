

import { prisma, runAutomaticDayReports, runAutomaticWeeklyReports } from '@planner/db';

import { plannerLink } from '../planner-link.js';

export interface CoordinationStats {
  nagged: number;
  digests: number;
}

const MSK_OFFSET_MS = 3 * 3600_000;

function mskParts(now: Date): { dayKey: string; minutes: number; weekday: number } {
  const msk = new Date(now.getTime() + MSK_OFFSET_MS);
  const dayKey = msk.toISOString().slice(0, 10);
  const minutes = msk.getUTCHours() * 60 + msk.getUTCMinutes();
  const wd = (msk.getUTCDay() + 6) % 7; // 0=пн … 6=вс
  return { dayKey, minutes, weekday: wd };
}

function shiftDay(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function isWorking(dayKey: string): Promise<boolean> {
  const row = await prisma.holiday.findFirst({
    where: { date: new Date(`${dayKey}T00:00:00Z`) },
    select: { isWorkingDay: true },
  });
  if (row) return row.isWorkingDay;
  const wd = (new Date(`${dayKey}T00:00:00Z`).getUTCDay() + 6) % 7;
  return wd < 5;
}

async function prevWorkingDay(dayKey: string): Promise<string> {
  let k = shiftDay(dayKey, -1);
  for (let i = 0; i < 7; i++) {
    if (await isWorking(k)) return k;
    k = shiftDay(k, -1);
  }
  return shiftDay(dayKey, -1);
}

async function onceMarker(entity: string, now: Date): Promise<boolean> {
  const existing = await prisma.syncCursor.findUnique({ where: { entity } });
  if (existing) return false;
  await prisma.syncCursor.create({ data: { entity, lastRunAt: now, lastSuccessAt: now } });
  return true;
}

export async function runCoordinationTick(now = new Date()): Promise<CoordinationStats> {
  const stats: CoordinationStats = { nagged: 0, digests: 0 };
  const { dayKey, minutes } = mskParts(now);
  if (minutes % 5 === 0) {
    const reports = await Promise.allSettled([
      runAutomaticDayReports(prisma, dayKey, now),
      runAutomaticWeeklyReports(prisma, { todayKey: dayKey, now }),
    ]);
    for (const [index, result] of reports.entries()) {
      const period = index === 0 ? 'день' : 'неделя';
      if (result.status === 'rejected') {
        console.error(`coordination: ошибка автоотчётов (${period})`, result.reason instanceof Error ? result.reason.name : 'UnknownError');
      } else if (result.value) {
        console.log(`coordination: обновлено автоотчётов (${period}) — ${result.value}`);
      }
    }
  }
  if (!(await isWorking(dayKey))) return stats;

  const watch = await prisma.coordinationWatch.findMany();
  if (watch.length === 0) return stats;
  const watchedIds = [...new Set(watch.map((w) => w.watchedId))];
  const yesterday = await prevWorkingDay(dayKey);

  /* ---- 9:00 — напоминание несдавшим ---- */
  if (minutes >= 9 * 60 && minutes < 9 * 60 + 30) {
    if (await onceMarker(`coord:nag:${dayKey}`, now)) {
      const plans = await prisma.dayPlan.findMany({
        where: { ownerId: { in: watchedIds }, date: new Date(`${yesterday}T00:00:00Z`) },
        select: { ownerId: true, reportSubmittedAt: true },
      });
      const submitted = new Set(plans.filter((p) => p.reportSubmittedAt).map((p) => p.ownerId));
      const dd = yesterday.split('-').reverse().slice(0, 2).join('.');
      for (const uid of watchedIds) {
        if (submitted.has(uid)) continue;
        await prisma.reminderJob.create({
          data: {
            sourceType: 'COORDINATION',
            sourceId: `nag:${yesterday}`,
            recipientId: uid,
            fireAt: now,
            channel: 'BITRIX_BOT',
            message:
              `⏰ [B]Отчёт за ${dd}[/B]\nСдайте отчёт по плану дня до [B]9:30[/B] — сводка нужна перед совещанием.\n` +
              `[URL=${await plannerLink(`/day/${yesterday}`)}]Открыть день и сдать →[/URL]`,
          },
        });
        stats.nagged++;
      }
    }
  }

  /* ---- 9:10 — дайджест координаторам ---- */
  if (minutes >= 9 * 60 + 10 && minutes < 10 * 60) {
    if (await onceMarker(`coord:digest:${dayKey}`, now)) {
      const [users, planToday, plansYesterday] = await Promise.all([
        prisma.bitrixUser.findMany({
          where: { bitrixId: { in: watchedIds } },
          select: { bitrixId: true, name: true, lastName: true },
        }),
        prisma.dayPlanItem.groupBy({
          by: ['ownerId'],
          where: { ownerId: { in: watchedIds }, date: new Date(`${dayKey}T00:00:00Z`), cancelledAt: null },
          _count: true,
        }),
        prisma.dayPlan.findMany({
          where: { ownerId: { in: watchedIds }, date: new Date(`${yesterday}T00:00:00Z`) },
          select: { ownerId: true, reportSubmittedAt: true, reportAutomatic: true },
        }),
      ]);
      const nameOf = new Map(users.map((u) => [u.bitrixId, `${u.lastName} ${u.name}`.trim()]));
      const planMap = new Map(planToday.map((p) => [p.ownerId, p._count]));
      const repMap = new Map(plansYesterday.filter((p) => p.reportSubmittedAt).map((p) => [p.ownerId, p]));

      const coordinators = [...new Set(watch.map((w) => w.ownerId))];
      for (const coordId of coordinators) {
        const mine = watch.filter((w) => w.ownerId === coordId).map((w) => w.watchedId);
        const noReport = mine.filter((id) => !repMap.get(id));
        const noPlan = mine.filter((id) => !planMap.get(id));
        const okReport = mine.length - noReport.length;
        const automatic = mine.filter((id) => repMap.get(id)?.reportAutomatic).length;
        const dd = yesterday.split('-').reverse().slice(0, 2).join('.');
        const lines = [
          `🎯 [B]Координация на ${dayKey.split('-').reverse().slice(0, 2).join('.')}[/B]`,
          `Отчёты за ${dd}: [B]${okReport}/${mine.length}[/B]` + (automatic ? ` · автоотчёты: ${automatic}` : '') +
            (noReport.length ? `\n— нет: ${noReport.map((id) => nameOf.get(id) ?? `#${id}`).join(', ')}` : ''),
          `Планы на сегодня: [B]${mine.length - noPlan.length}/${mine.length}[/B]` +
            (noPlan.length ? `\n— нет: ${noPlan.map((id) => nameOf.get(id) ?? `#${id}`).join(', ')}` : ''),
          `[URL=${await plannerLink('/coordination')}]Открыть Координацию →[/URL]`,
        ];
        await prisma.reminderJob.create({
          data: {
            sourceType: 'COORDINATION',
            sourceId: `digest:${dayKey}`,
            recipientId: coordId,
            fireAt: now,
            channel: 'BITRIX_BOT',
            message: lines.join('\n\n'),
          },
        });
        stats.digests++;
      }
    }
  }

  return stats;
}
