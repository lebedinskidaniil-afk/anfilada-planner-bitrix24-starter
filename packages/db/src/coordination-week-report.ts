import { createHash } from 'node:crypto';
import type { CoordinationWeek, CoordinationWeekItem, Prisma, PrismaClient } from '../generated/client/index.js';

const DAY = 86400000;
const AUTO_REPORT_TITLE = 'Автоотчёт по отметкам недельного плана';

type StoredPlan = Pick<CoordinationWeek, 'ownerId' | 'weekStart' | 'planText' | 'itemsReady'> & {
  items: CoordinationWeekItem[];
};
export type WeeklyReportSource = StoredPlan & Pick<CoordinationWeek, 'planSubmittedAt' | 'reportSupplement'>;
export type FullWeek = CoordinationWeek & { items: CoordinationWeekItem[] };
export const weeklyItemsOrder = [{ position: 'asc' }, { id: 'asc' }] satisfies Prisma.CoordinationWeekItemOrderByWithRelationInput[];
export const includeWeeklyItems = { items: { orderBy: weeklyItemsOrder } } as const;

const dateOf = (key: string) => new Date(key + 'T00:00:00Z');
const keyOf = (date: Date) => date.toISOString().slice(0, 10);

export function weeklyPlanLines(text: string): string[] {
  const lines = text.split(/\r?\n/u)
    .map((line) => line.trim().replace(/^(?:[-–—•‣▪]\s+|\d{1,3}[.)]\s+)/u, ''))
    .filter(Boolean);
  return [...new Set(lines)];
}

export function weeklyPlanItems(week: StoredPlan): CoordinationWeekItem[] {
  if (week.itemsReady) return week.items;
  return weeklyPlanLines(week.planText ?? '').map((text, position) => {
    const id = 'w_' + createHash('sha256')
      .update(JSON.stringify([week.ownerId, keyOf(week.weekStart), position, text])).digest('hex');
    return {
      id, ownerId: week.ownerId, weekStart: week.weekStart, text, position,
      status: 'PENDING', reason: null, movedTo: null, carriedFrom: null, carriedFromId: null,
    };
  });
}

export function formatWeeklyReportFacts(items: CoordinationWeekItem[]): string {
  return items.map((item, index) => {
    let outcome: string;
    switch (item.status) {
      case 'DONE': outcome = 'выполнено'; break;
      case 'NOT_DONE': outcome = 'не выполнено'; break;
      case 'MOVED': {
        const date = item.movedTo && keyOf(item.movedTo).slice(5).split('-').reverse().join('.');
        outcome = date ? 'перенесено на ' + date : 'перенесено';
        break;
      }
      case 'PENDING': outcome = 'без отметки'; break;
    }
    const reason = item.reason?.trim();
    return `${index + 1}. ${item.text} — ${outcome}${reason ? ': ' + reason : ''}`;
  }).join('\n');
}

export function composeWeeklyReport(facts: string, supplemental: string | null): string {
  const extras = supplemental?.trim();
  return [facts ? `${AUTO_REPORT_TITLE}\n${facts}` : '', extras ? `Дополнение сотрудника\n${extras}` : '']
    .filter(Boolean).join('\n\n');
}

export function automaticWeeklyReportText(week: WeeklyReportSource, todayKey: string): string | null {
  const last = keyOf(new Date(week.weekStart.getTime() + DAY * 6));
  if (last >= todayKey) return null;
  const items = weeklyPlanItems(week);
  if (!week.planSubmittedAt && !items.some((item) => item.status !== 'PENDING')) return null;
  return composeWeeklyReport(formatWeeklyReportFacts(items), week.reportSupplement) || null;
}

// One owner lock covers both the current and destination cycle during a transfer.
export async function withWeeklyOwner<T>(db: PrismaClient, ownerId: number, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261127, ${ownerId}::int)::text AS locked`;
    return operation(tx);
  }, { timeout: 12000 });
}

export async function refreshAutomaticWeeklyReport(db: Prisma.TransactionClient, week: FullWeek, todayKey: string, now: Date) {
  if (week.reportSubmittedAt && !week.reportAutomatic) return 0;
  const reportText = automaticWeeklyReportText(week, todayKey);
  if (!reportText || (week.reportSubmittedAt && week.reportText === reportText)) return 0;
  const saved = await db.coordinationWeek.updateMany({
    where: { ownerId: week.ownerId, weekStart: week.weekStart, OR: [{ reportSubmittedAt: null }, { reportAutomatic: true }] },
    data: { reportText, reportAutomatic: true, reportSubmittedAt: week.reportSubmittedAt ?? now },
  });
  return saved.count;
}

export async function runAutomaticWeeklyReports(db: PrismaClient, { todayKey, now }: { todayKey: string; now: Date }) {
  const today = dateOf(todayKey);
  const earliest = keyOf(new Date(today.getTime() - 35 * DAY));
  const first = dateOf(earliest);

  const [queued, candidates] = await Promise.all([
    db.coordinationWeek.findMany({
      where: {
        weekStart: { gte: first, lte: today }, planText: { not: null }, planSubmittedAt: null,
        items: { some: { carriedFromId: { not: null } } }, owner: { isActive: true },
      },
      select: { ownerId: true, weekStart: true },
    }),
    db.coordinationWeek.findMany({
      where: {
        weekStart: { gte: first, lte: new Date(today.getTime() - 6 * DAY) }, reportSubmittedAt: null,
        OR: [{ planSubmittedAt: { not: null } }, { items: { some: { status: { not: 'PENDING' } } } }],
        owner: { isActive: true },
      },
      select: { ownerId: true, weekStart: true },
    }),
  ]);
  for (const where of queued) {
    await withWeeklyOwner(db, where.ownerId, async (tx) => {
      await tx.coordinationWeek.updateMany({
        where: { ...where, planSubmittedAt: null, items: { some: { carriedFromId: { not: null } } } },
        data: { planSubmittedAt: now },
      });
    });
  }
  let saved = 0;
  for (const where of candidates) {
    saved += await withWeeklyOwner(db, where.ownerId, async (tx) => {
      const week = await tx.coordinationWeek.findUnique({ where: { ownerId_weekStart: where }, include: includeWeeklyItems });
      return week ? refreshAutomaticWeeklyReport(tx, week, todayKey, now) : 0;
    });
  }
  return saved;
}
