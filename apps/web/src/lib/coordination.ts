

import { prisma, readDayReport } from '@planner/db';

import { coordinationDayDates, isCoordinationDay, isWorkingKey, parseCoordinationDay, REPORT_LOOKBACK_DAYS, reportDueAt, reportState, type ReportState } from './coordination-calendar.js';
import { groupHanging, type HangingGroup } from './coordination-hanging.js';
import { summarizeCoordination, summaryDates } from './coordination-summary.js';
import { dateToKey, shiftKey, todayKey, type DayKey } from './msk.js';

/** Горизонт поиска висяков: только последние 30 дней, старое — архив. */
const HANGING_DAYS = 30;

export { isWorkingKey, nextWorkingKey, reportDueAt, reportState } from './coordination-calendar.js';
export type { ReportState } from './coordination-calendar.js';

/* ------------------------- производственный календарь ------------------------- */

async function holidayOverrides(fromKey: DayKey, toKey: DayKey): Promise<Map<string, boolean>> {
  const rows = await prisma.holiday.findMany({
    where: {
      date: { gte: new Date(`${fromKey}T00:00:00Z`), lte: new Date(`${toKey}T00:00:00Z`) },
    },
    select: { date: true, isWorkingDay: true },
  });
  return new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), r.isWorkingDay]));
}

/* ------------------------------- сводная таблица ------------------------------- */

export interface CoordDayCell {
  key: DayKey;
  working: boolean;
  planTotal: number;
  planDone: number;
  cancelled: number;
  /** Пункты, приехавшие переносом (carriedFrom != null). */
  carried: number;
  report: ReportState;
  reportAt: string | null;
  reportAutomatic: boolean;
}

export interface CoordPlanItem {
  id: string;
  text: string;
  done: boolean;
  cancelled: boolean;
}

export interface CoordRow {
  userId: number;
  name: string;
  dept: string;
  days: CoordDayCell[];
  doneTotal: number;
  planTotalAll: number;
  nomads: number; // пункты с moveCount>=2 за период
  /** Висяки: группы повторяющихся нерешённых пунктов (см. coordination-hanging). */
  hanging: number;
  /** Возраст старейшего висяка в днях. */
  hangingOldest: number;
  /** Содержание долгов — старейшие висяки, прямо на главный экран. */
  hangingTop: HangingGroup[];
  planToday: CoordPlanItem[];
  reportText: string | null;
  previousReportAutomatic: boolean;
  previousReportState: ReportState;
}

export interface CoordTable {
  days: DayKey[];
  rows: CoordRow[];
  planKey: DayKey;
  reportKey: DayKey | null;
  previousKey: DayKey | null;
  nextKey: DayKey | null;
}

async function coordinationDateSelection(requested: unknown, now: Date) {
  const key = parseCoordinationDay(requested) ?? dateToKey(now);
  const overrides = await holidayOverrides(shiftKey(key, -REPORT_LOOKBACK_DAYS), shiftKey(key, 2 * REPORT_LOOKBACK_DAYS));
  return { ...coordinationDayDates(key, overrides), overrides };
}

/** Отслеживаемые координатором (его список) c именами и направлениями.
 * dept — подпись строки как в их таблице: label из списка наблюдения,
 * при его отсутствии — отдел из Битрикса (bitrixDept). */
export async function watchedPeople(ownerId: number) {
  const watch = await prisma.coordinationWatch.findMany({
    where: { ownerId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  if (watch.length === 0) return [];
  const [users, depts] = await Promise.all([
    prisma.bitrixUser.findMany({
      where: { bitrixId: { in: watch.map((w) => w.watchedId) } },
      select: { bitrixId: true, name: true, lastName: true, departmentIds: true },
    }),
    prisma.department.findMany({ select: { bitrixId: true, name: true } }),
  ]);
  const deptName = new Map(depts.map((d) => [d.bitrixId, d.name]));
  const byId = new Map(users.map((u) => [u.bitrixId, u]));
  return watch
    .map((w) => {
      const u = byId.get(w.watchedId);
      if (!u) return null;
      const bitrixDept = u.departmentIds.map((d) => deptName.get(d)).filter(Boolean).join(', ');
      return {
        userId: u.bitrixId,
        name: `${u.lastName} ${u.name}`.trim(),
        dept: w.label ?? bitrixDept,
        label: w.label ?? null,
        bitrixDept,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function coordinationTable(ownerId: number, requested?: string | null): Promise<CoordTable> {
  const now = new Date();
  const { overrides, ...selection } = await coordinationDateSelection(requested, now);
  const { planKey: today, reportKey } = selection;
  const days = Array.from({ length: 7 }, (_, index) => shiftKey(today, index - 6))
    .filter((key) => key === today || isCoordinationDay(key, overrides));
  const from = days[0]!;

  const people = await watchedPeople(ownerId);
  if (people.length === 0) return { ...selection, days, rows: [] };
  const ids = people.map((p) => p.userId);

  const [items, plans, hangRows, todayItems] = await Promise.all([
    prisma.dayPlanItem.findMany({
      where: {
        ownerId: { in: ids },
        date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${today}T00:00:00Z`) },
      },
      select: { ownerId: true, date: true, isDone: true, cancelledAt: true, carriedFrom: true, moveCount: true },
    }),
    prisma.dayPlan.findMany({
      where: {
        ownerId: { in: ids },
        date: { gte: new Date(`${reportKey && reportKey < from ? reportKey : from}T00:00:00Z`), lte: new Date(`${today}T00:00:00Z`) },
      },
      select: { ownerId: true, date: true, reportSubmittedAt: true, shutdownNote: true, reportAutomatic: true },
    }),
    prisma.dayPlanItem.findMany({
      where: {
        ownerId: { in: ids },
        date: { gte: new Date(`${shiftKey(today, -HANGING_DAYS)}T00:00:00Z`), lte: new Date(`${today}T00:00:00Z`) },
      },
      select: { ownerId: true, text: true, date: true, isDone: true, cancelledAt: true },
    }),
    prisma.dayPlanItem.findMany({
      where: { ownerId: { in: ids }, date: new Date(`${today}T00:00:00Z`) },
      orderBy: [{ isDone: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { ownerId: true, id: true, text: true, isDone: true, cancelledAt: true },
    }),
  ]);

  const planByOwner = new Map<number, CoordPlanItem[]>();
  for (const item of todayItems) {
    const list = planByOwner.get(item.ownerId) ?? [];
    list.push({ id: item.id, text: item.text, done: item.isDone, cancelled: item.cancelledAt !== null });
    planByOwner.set(item.ownerId, list);
  }

  const hangByOwner = new Map<number, HangingGroup[]>();
  {
    const srcByOwner = new Map<number, { text: string; date: string; done: boolean; cancelled: boolean }[]>();
    for (const r of hangRows) {
      const list = srcByOwner.get(r.ownerId) ?? [];
      list.push({ text: r.text, date: r.date.toISOString().slice(0, 10), done: r.isDone, cancelled: r.cancelledAt !== null });
      srcByOwner.set(r.ownerId, list);
    }
    for (const [uid, src] of srcByOwner) hangByOwner.set(uid, groupHanging(src, today));
  }

  const reportMap = new Map(
    plans.map((p) => [`${p.ownerId}|${p.date.toISOString().slice(0, 10)}`, p]),
  );
  const previousReports = new Map(plans.filter((p) => p.date.toISOString().slice(0, 10) === reportKey).map((p) => [p.ownerId, p]));

  const cellMap = new Map<string, CoordDayCell>();
  const cellOf = (uid: number, key: DayKey): CoordDayCell => {
    const k = `${uid}|${key}`;
    let c = cellMap.get(k);
    if (!c) {
      c = {
        key,
        working: isCoordinationDay(key, overrides),
        planTotal: 0,
        planDone: 0,
        cancelled: 0,
        carried: 0,
        report: 'pending',
        reportAt: null,
        reportAutomatic: false,
      };
      cellMap.set(k, c);
    }
    return c;
  };
  const nomads = new Map<number, number>();
  for (const it of items) {
    const key = it.date.toISOString().slice(0, 10) as DayKey;
    const c = cellOf(it.ownerId, key);
    if (it.cancelledAt) c.cancelled++;
    else {
      c.planTotal++;
      if (it.isDone) c.planDone++;
      if (it.carriedFrom) c.carried++;
    }
    if (it.moveCount >= 2) nomads.set(it.ownerId, (nomads.get(it.ownerId) ?? 0) + 1);
  }

  const rows: CoordRow[] = people.map((p) => {
    let doneTotal = 0;
    let planTotalAll = 0;
    const cells = days.map((key) => {
      const c = cellOf(p.userId, key);
      const report = reportMap.get(`${p.userId}|${key}`);
      const submitted = report?.reportSubmittedAt ?? null;
      if (c.working) {
        c.report = reportState(key, submitted, overrides, now);
      } else {
        c.report = submitted ? reportState(key, submitted, overrides, now) : 'pending';
      }
      c.reportAt = submitted ? submitted.toISOString() : null;
      c.reportAutomatic = Boolean(submitted && report?.reportAutomatic);
      doneTotal += c.planDone;
      planTotalAll += c.planTotal;
      return c;
    });
    const hang = hangByOwner.get(p.userId) ?? [];
    const previousReport = previousReports.get(p.userId);
    return {
      userId: p.userId,
      name: p.name,
      dept: p.dept,
      days: cells,
      doneTotal,
      planTotalAll,
      nomads: nomads.get(p.userId) ?? 0,
      hanging: hang.length,
      hangingOldest: hang[0]?.ageDays ?? 0,
      hangingTop: hang.slice(0, 5),
      planToday: planByOwner.get(p.userId) ?? [],
      reportText: previousReport?.reportSubmittedAt ? previousReport.shutdownNote : null,
      previousReportAutomatic: Boolean(previousReport?.reportSubmittedAt && previousReport.reportAutomatic),
      previousReportState: reportKey ? reportState(reportKey, previousReport?.reportSubmittedAt ?? null, overrides, now) : 'pending',
    };
  });

  return { ...selection, days, rows };
}

/** Снимок планов и сданных отчётов по списку наблюдения для утреннего PDF. */
export async function coordinationPrintData(ownerId: number, requested?: string | null, now = new Date()) {
  const [people, { planKey, reportKey, overrides }] = await Promise.all([
    watchedPeople(ownerId),
    coordinationDateSelection(requested, now),
  ]);
  const planDate = new Date(`${planKey}T00:00:00Z`);
  const dates = reportKey ? [planDate, new Date(`${reportKey}T00:00:00Z`)] : [planDate];
  const ownerFilter = { in: people.map((person) => person.userId) };
  const [items, plans] = await Promise.all([
    prisma.dayPlanItem.findMany({
      where: { ownerId: ownerFilter, date: planDate },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { ownerId: true, text: true, minutes: true, isDone: true, cancelledAt: true, cancelReason: true },
    }),
    prisma.dayPlan.findMany({
      where: { ownerId: ownerFilter, date: { in: dates } },
      select: { ownerId: true, date: true, intention: true, shutdownNote: true, reportSubmittedAt: true },
    }),
  ]);
  const byPerson = new Map<number, typeof items>();
  for (const item of items) {
    const list = byPerson.get(item.ownerId) ?? [];
    list.push(item);
    byPerson.set(item.ownerId, list);
  }
  const byDay = new Map(plans.map((plan) => [`${plan.ownerId}|${plan.date.toISOString().slice(0, 10)}`, plan]));
  const rows = people.map(({ userId, name, dept }) => {
    const report = reportKey ? byDay.get(`${userId}|${reportKey}`) : undefined;
    const submittedAt = report?.reportSubmittedAt ?? null;
    return {
      name,
      dept,
      intention: byDay.get(`${userId}|${planKey}`)?.intention ?? null,
      items: byPerson.get(userId) ?? [],
      report: {
        submittedAt,
        state: reportKey ? reportState(reportKey, submittedAt, overrides, now) : 'pending' as const,
        text: submittedAt ? report?.shutdownNote ?? null : null,
      },
    };
  });
  return { planKey, reportKey, rows };
}

/* ------------------------------- разбор дня человека ------------------------------- */

export async function coordinationPersonSummary(userId: number, anchor: DayKey, now = new Date()) {
  const { from, through } = summaryDates(anchor, now);
  const range = { gte: new Date(from + 'T00:00:00Z'), lte: new Date(through + 'T00:00:00Z') };
  const [plans, items, holidays] = await Promise.all([
    prisma.dayPlan.findMany({
      where: { ownerId: userId, date: range },
      select: { date: true, intention: true, reportSubmittedAt: true, shutdownNote: true, reportAutomatic: true },
    }),
    prisma.dayPlanItem.findMany({
      where: { ownerId: userId, OR: [{ date: range }, { carriedFrom: range }] },
      select: { date: true, carriedFrom: true, isDone: true, cancelledAt: true },
    }),
    holidayOverrides(from, shiftKey(through, 14)),
  ]);
  return summarizeCoordination(from, through, {
    holidays,
    plans: plans.map((plan) => ({
      key: plan.date.toISOString().slice(0, 10), intention: plan.intention,
      reportAt: plan.reportSubmittedAt, reportText: plan.shutdownNote, automatic: plan.reportAutomatic,
    })),
    items: items.map((item) => ({
      key: item.date.toISOString().slice(0, 10), original: item.carriedFrom?.toISOString().slice(0, 10) ?? null,
      done: item.isDone, cancelled: Boolean(item.cancelledAt),
    })),
  }, now);
}

export async function coordinationPersonDay(userId: number, key: DayKey) {
  const date = new Date(`${key}T00:00:00.000Z`);
  const today = todayKey();
  const overrides = await holidayOverrides(key, shiftKey(key, 14));
  const [user, items, plan, hangRows] = await Promise.all([
    prisma.bitrixUser.findUnique({
      where: { bitrixId: userId },
      select: { name: true, lastName: true },
    }),
    prisma.dayPlanItem.findMany({
      where: { ownerId: userId, date },
      orderBy: [{ cancelledAt: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.dayPlan.findUnique({ where: { ownerId_date: { ownerId: userId, date } } }),
    // Висяки считаются от СЕГОДНЯ, какой бы день ни был открыт.
    prisma.dayPlanItem.findMany({
      where: {
        ownerId: userId,
        date: { gte: new Date(`${shiftKey(today, -HANGING_DAYS)}T00:00:00Z`), lte: new Date(`${today}T00:00:00Z`) },
      },
      select: { text: true, date: true, isDone: true, cancelledAt: true },
    }),
  ]);

  const comments = await prisma.comment.findMany({
    where: { target: 'DAY_PLAN', targetId: { in: items.map((i) => i.id) }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    include: { author: { select: { name: true, lastName: true } } },
  });
  const byItem = new Map<string, typeof comments>();
  for (const c of comments) {
    const list = byItem.get(c.targetId) ?? [];
    list.push(c);
    byItem.set(c.targetId, list);
  }

  const reportPreview = !plan?.reportSubmittedAt && key <= today
    ? (await readDayReport(prisma, userId, key, plan)).facts
    : '';

  return {
    user: user ? `${user.name} ${user.lastName}` : `#${userId}`,
    key,
    items: items.map((i) => ({
      id: i.id,
      text: i.text,
      done: i.isDone,
      cancelled: i.cancelledAt !== null,
      cancelReason: i.cancelReason,
      carriedFrom: i.carriedFrom?.toISOString().slice(0, 10) ?? null,
      moveCount: i.moveCount,
      comments: (byItem.get(i.id) ?? []).map((c) => ({
        author: c.author ? `${c.author.name} ${c.author.lastName}` : `#${c.authorId}`,
        body: c.body,
        at: c.createdAt.toISOString(),
      })),
    })),
    report: {
      note: plan?.reportSubmittedAt ? plan.shutdownNote : null,
      preview: reportPreview,
      automatic: plan?.reportAutomatic ?? false,
      submittedAt: plan?.reportSubmittedAt?.toISOString() ?? null,
      state: reportState(key, plan?.reportSubmittedAt ?? null, overrides),
      dueAt: reportDueAt(key, overrides).toISOString(),
    },
    hanging: groupHanging(
      hangRows.map((r) => ({
        text: r.text,
        date: r.date.toISOString().slice(0, 10),
        done: r.isDone,
        cancelled: r.cancelledAt !== null,
      })),
      today,
    ),
  };
}

/* ------------------------------- виджет «сегодня» ------------------------------- */

export interface WidgetRow {
  userId: number;
  name: string;
  dept: string;
  planToday: number;
  reportYesterday: ReportState;
}

export async function coordinationWidget(ownerId: number): Promise<{
  rows: WidgetRow[];
  planCount: number;
  reportCount: number;
} | null> {
  const people = await watchedPeople(ownerId);
  if (people.length === 0) return null;
  const today = todayKey();
  const overrides = await holidayOverrides(shiftKey(today, -5), shiftKey(today, 14));
  // «Вчера» = предыдущий РАБОЧИЙ день.
  let yesterday = shiftKey(today, -1);
  for (let i = 0; i < 7 && !isWorkingKey(yesterday, overrides); i++) yesterday = shiftKey(yesterday, -1);

  const ids = people.map((p) => p.userId);
  const [planCounts, plans] = await Promise.all([
    prisma.dayPlanItem.groupBy({
      by: ['ownerId'],
      where: { ownerId: { in: ids }, date: new Date(`${today}T00:00:00Z`), cancelledAt: null },
      _count: true,
    }),
    prisma.dayPlan.findMany({
      where: { ownerId: { in: ids }, date: new Date(`${yesterday}T00:00:00Z`) },
      select: { ownerId: true, reportSubmittedAt: true },
    }),
  ]);
  const planMap = new Map(planCounts.map((p) => [p.ownerId, p._count]));
  const repMap = new Map(plans.map((p) => [p.ownerId, p.reportSubmittedAt]));

  const rows = people.map((p) => ({
    userId: p.userId,
    name: p.name,
    dept: p.dept,
    planToday: planMap.get(p.userId) ?? 0,
    reportYesterday: reportState(yesterday, repMap.get(p.userId) ?? null, overrides),
  }));
  return {
    rows,
    planCount: rows.filter((r) => r.planToday > 0).length,
    reportCount: rows.filter((r) => r.reportYesterday === 'ontime' || r.reportYesterday === 'late').length,
  };
}
