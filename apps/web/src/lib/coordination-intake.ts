/** Внесение планов и отчётов из текста в личный Планнер. */

import { prisma } from '@planner/db';

import { nextWorkingKey } from './coordination-calendar.js';
import { explicitReportMatches, splitPlanText } from './coordination-parse.js';
import { opAddPlanItems, opMovePlanItem, opSubmitReport } from './planner-ops.js';
import { shiftKey, type DayKey } from './msk.js';

export { splitPlanText } from './coordination-parse.js';

export async function intakePlan(
  targetId: number,
  dayKey: DayKey,
  text: string,
  actorId: number,
): Promise<number> {
  const items = splitPlanText(text);
  if (items.length === 0) return 0;
  const n = await opAddPlanItems(targetId, dayKey, items.map((t) => ({ text: t, minutes: null })));
  await prisma.auditLog
    .create({
      data: { actorId, action: 'coordination.intake-plan', entityType: 'user', entityId: String(targetId) },
    })
    .catch(() => undefined);
  return n;
}

/* ------------------------------- отчёт ------------------------------- */

export interface IntakeReportResult {
  matchedDone: number;
  matchedPartial: number;
  unresolved: number;
  via: 'heuristic';
}

export async function intakeReport(
  targetId: number,
  dayKey: DayKey,
  text: string,
  actorId: number,
): Promise<IntakeReportResult> {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  const items = await prisma.dayPlanItem.findMany({
    where: { ownerId: targetId, date, cancelledAt: null },
    select: { id: true, text: true },
  });

  const matches = explicitReportMatches(items, text);

  let matchedDone = 0;
  let matchedPartial = 0;
  for (const m of matches) {
    if (m.status === 'done') {
      const result = await prisma.dayPlanItem.updateMany({ where: { id: m.id, ownerId: targetId, date, cancelledAt: null, isDone: false }, data: { isDone: true } });
      matchedDone += result.count;
    } else if (m.status === 'partial') {
      matchedPartial++;
      if (m.note) {
        await prisma.comment.create({
          data: { authorId: actorId, target: 'DAY_PLAN', targetId: m.id, body: `частично: ${m.note}` },
        });
      }
    }
  }

  await opSubmitReport(targetId, dayKey, text, null);
  await prisma.auditLog
    .create({
      data: { actorId, action: 'coordination.intake-report', entityType: 'user', entityId: String(targetId) },
    })
    .catch(() => undefined);

  const unresolved = await prisma.dayPlanItem.count({
    where: { ownerId: targetId, date, cancelledAt: null, isDone: false },
  });
  return { matchedDone, matchedPartial, unresolved, via: 'heuristic' };
}

/* --------------------------- отчёт за СВОЙ день --------------------------- */

export interface OwnReportResult {
  done: number;
  moved: number;
  submitted: boolean;
  openCount: number;
  openTitles?: string[];
  processingFailed?: boolean;
  error?: string;
}

async function workingOverrides(fromKey: DayKey): Promise<Map<string, boolean>> {
  const rows = await prisma.holiday.findMany({
    where: {
      date: { gte: new Date(`${fromKey}T00:00:00Z`), lte: new Date(`${shiftKey(fromKey, 14)}T00:00:00Z`) },
    },
    select: { date: true, isWorkingDay: true },
  });
  return new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), r.isWorkingDay]));
}

export async function intakeOwnReport(
  ownerId: number,
  dayKey: DayKey,
  text: string,
  mood: number | null,
  includePlanFacts = false,
): Promise<OwnReportResult> {
  const submitted = await opSubmitReport(ownerId, dayKey, text, mood, includePlanFacts);
  if (!submitted.ok || !text.trim() || includePlanFacts) {
    return { done: 0, moved: 0, submitted: submitted.ok, openCount: submitted.openCount, error: submitted.error };
  }
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  let done = 0;
  let moved = 0;
  try {
    const items = await prisma.dayPlanItem.findMany({
      where: { ownerId, date, cancelledAt: null },
      select: { id: true, text: true, isDone: true },
    });
    const openIds = new Set(items.filter((item) => !item.isDone).map((item) => item.id));
    const matches = explicitReportMatches(items, text).filter((match) => openIds.has(match.id));
    const doneIds = matches.filter((match) => match.status === 'done').map((match) => match.id);
    if (doneIds.length) {
      done = (await prisma.dayPlanItem.updateMany({
        where: { id: { in: doneIds }, ownerId, date, cancelledAt: null, isDone: false },
        data: { isDone: true },
      })).count;
    }
    const transfers = matches.filter((match) => match.status === 'none' && match.note);
    if (transfers.length) {
      const toKey = nextWorkingKey(dayKey, await workingOverrides(dayKey));
      for (const match of transfers) {
        if (await opMovePlanItem(ownerId, match.id, toKey, match.note!, ownerId, dayKey)) moved++;
      }
    }
    const open = await prisma.dayPlanItem.findMany({
      where: { ownerId, date, cancelledAt: null, isDone: false }, select: { text: true }, orderBy: { sortOrder: 'asc' },
    });
    return { done, moved, submitted: true, openCount: open.length, openTitles: open.slice(0, 4).map((item) => item.text) };
  } catch (error) {
    console.error('Не удалось разнести отметки сохранённого дневного отчёта', error instanceof Error ? error.name : 'UnknownError');
    return { done, moved, submitted: true, openCount: submitted.openCount, processingFailed: true };
  }
}
