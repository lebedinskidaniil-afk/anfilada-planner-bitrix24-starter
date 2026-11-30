import {
  composeWeeklyReport, formatWeeklyReportFacts, includeWeeklyItems, prisma,
  refreshAutomaticWeeklyReport, weeklyPlanItems, weeklyPlanLines, withWeeklyOwner,
  type CoordinationWeekItem, type FullWeek, type Prisma,
} from '@planner/db';
import { coordinationCycle, isCoordinationCycle, shiftCoordinationCycle, weeklyStatus, WEEKLY_TEXT_LIMIT } from './coordination-week.js';
import { dateToKey, type DayKey } from './msk.js';

const MAX_ITEMS = 65;
const MAX_REASON = 300;
const MAX_REPORT_IN_SHEET = 49000;

const storedDate = (key: DayKey) => new Date(key + 'T00:00:00Z');
const storedKey = (date: Date) => date.toISOString().slice(0, 10);
const periodWhere = (ownerId: number, week: DayKey) => ({ ownerId, weekStart: storedDate(week) });
const success = { error: null };
const invalidCycle = { error: 'Выберите начавшийся недельный цикл.' };
const invalidReport = { error: 'Сначала добавьте пункты плана или текст отчёта.' };
const planLimit = { error: `В недельном плане помещается до ${MAX_ITEMS} пунктов и ${WEEKLY_TEXT_LIMIT} символов.` };
const cleanItemText = (text: unknown) => typeof text === 'string' ? text.trim().replace(/\s+/gu, ' ') : '';
const itemKey = (text: string) => cleanItemText(text).toLocaleLowerCase('ru');

const clientItem = ({ id, text, status, reason, movedTo, carriedFrom }: CoordinationWeekItem) => ({
  id, text, status, reason, movedTo: movedTo ? storedKey(movedTo) : null, carriedFrom: carriedFrom ? storedKey(carriedFrom) : null,
});

export async function coordinationWeeklyRows(ownerIds: number[], cycleKey: DayKey, now = new Date()) {
  const cycle = coordinationCycle(cycleKey);
  const nextPlanStart = shiftCoordinationCycle(cycle.planStart, 1);
  const dates = [cycle.planStart, cycle.reportStart, nextPlanStart];
  const entries = ownerIds.length ? await prisma.coordinationWeek.findMany({
    where: { ownerId: { in: ownerIds }, weekStart: { in: dates.map(storedDate) } },
    include: includeWeeklyItems,
  }) : [];
  const byOwnerAndDay = new Map(entries.map((entry) => [`${entry.ownerId}:${storedKey(entry.weekStart)}`, entry]));
  const cell = (text?: string | null, submitted?: Date | null, automatic = false) => ({
    text: submitted ? text ?? null : null,
    submittedAt: submitted?.toISOString() ?? null,
    state: weeklyStatus(cycle.planStart, submitted ?? null, now),
    automatic: Boolean(submitted && automatic),
  });
  const rows = ownerIds.map((ownerId) => {
    const read = (date: DayKey) => byOwnerAndDay.get(`${ownerId}:${date}`);
    const plan = read(cycle.planStart);
    const report = read(cycle.reportStart);
    const next = read(nextPlanStart);
    const planItems = plan ? weeklyPlanItems(plan) : [];
    const reportItems = report ? weeklyPlanItems(report) : [];
    return {
      ownerId,
      plan: cell(plan?.planText, plan?.planSubmittedAt),
      report: cell(report?.reportText, report?.reportSubmittedAt, report?.reportAutomatic),
      archiveReport: null as string | null,
      planItems: planItems.map(clientItem),
      reportItems: reportItems.map(clientItem),
      nextPlanItems: next ? weeklyPlanItems(next).map(clientItem) : [],
      generatedReport: formatWeeklyReportFacts(reportItems),
      reportSupplement: report?.reportSupplement ?? null,
      reportAutomatic: report?.reportAutomatic ?? false,
      currentGeneratedReport: formatWeeklyReportFacts(planItems),
      currentReportSupplement: plan?.reportSupplement ?? null,
    };
  });
  return {
    cycle: {
      ...cycle, nextPlanStart, structuredPlan: true, structuredReport: true,
    },
    rows,
  };
}

export type WeeklyCell = Awaited<ReturnType<typeof coordinationWeeklyRows>>['rows'][number]['plan'];
export type WeeklyPlanItem = ReturnType<typeof clientItem>;
export type WeeklyOverview = Awaited<ReturnType<typeof coordinationWeeklyRows>>;

async function prepareWeek(tx: Prisma.TransactionClient, ownerId: number, key: DayKey): Promise<FullWeek> {
  const where = periodWhere(ownerId, key);
  await tx.coordinationWeek.createMany({ data: [where], skipDuplicates: true });
  const week = await tx.coordinationWeek.findUniqueOrThrow({ where: { ownerId_weekStart: where }, include: includeWeeklyItems });
  if (week.itemsReady) return week;
  const items = weeklyPlanItems(week);
  if (items.length) await tx.coordinationWeekItem.createMany({ data: items, skipDuplicates: true });
  return tx.coordinationWeek.update({
    where: { ownerId_weekStart: where },
    data: { itemsReady: true },
    include: includeWeeklyItems,
  });
}

const planTextFor = (items: { text: string }[]) => items.map((item) => item.text).join('\n');
const fitsPlan = (items: { text: string }[]) => items.length <= MAX_ITEMS && planTextFor(items).length <= WEEKLY_TEXT_LIMIT;
const nextPosition = (items: CoordinationWeekItem[]) => items.length ? items[items.length - 1]!.position + 1 : 0;

async function rewritePlanText(tx: Prisma.TransactionClient, ownerId: number, key: DayKey, now: Date, publishAt?: Date) {
  const where = periodWhere(ownerId, key);
  const week = await tx.coordinationWeek.findUniqueOrThrow({ where: { ownerId_weekStart: where }, include: includeWeeklyItems });
  const updated = await tx.coordinationWeek.update({
    where: { ownerId_weekStart: where },
    data: { planText: planTextFor(week.items) || null, ...(publishAt && !week.planSubmittedAt ? { planSubmittedAt: publishAt } : {}) },
    include: includeWeeklyItems,
  });
  await refreshAutomaticWeeklyReport(tx, updated, dateToKey(now), now);
}

export async function saveCoordinationWeeklyEntry(ownerId: number, cycle: unknown, kind: unknown, body: unknown, now = new Date()) {
  const today = dateToKey(now);
  const current = coordinationCycle(today);
  if (!isCoordinationCycle(cycle) || cycle > current.planStart || (kind !== 'plan' && kind !== 'report')) return invalidCycle;
  if (typeof body !== 'string' || !body.trim() || body.trim().length > WEEKLY_TEXT_LIMIT) {
    return { error: `Введите текст до ${WEEKLY_TEXT_LIMIT} символов.` };
  }
  const text = body.trim();
  const destination = kind === 'plan' ? cycle : coordinationCycle(cycle).reportStart;
  const where = periodWhere(ownerId, destination);
  return withWeeklyOwner(prisma, ownerId, async (tx) => {
    if (kind === 'report') {
      const previous = await tx.coordinationWeek.findUnique({ where: { ownerId_weekStart: where } });
      const reportSubmittedAt = previous?.reportSubmittedAt && !previous.reportAutomatic ? previous.reportSubmittedAt : now;
      const report = { reportText: text, reportSubmittedAt, reportAutomatic: false };
      await tx.coordinationWeek.upsert({ where: { ownerId_weekStart: where }, create: { ...where, ...report }, update: report });
      return success;
    }

    const plan = await prepareWeek(tx, ownerId, destination);
    const parsed = weeklyPlanLines(text);
    if (!parsed.length) return planLimit;
    const available = new Map(plan.items.map((item) => [itemKey(item.text), item]));
    const seen = new Set<string>();
    const next = parsed.flatMap((title) => {
      const identity = itemKey(title);
      if (seen.has(identity)) return [];
      seen.add(identity);
      return [{ text: title, item: available.get(identity) }];
    });
    const matched = new Set(next.flatMap(({ item }) => item ? [item.id] : []));
    const retained = plan.items.filter((item) => !matched.has(item.id) && (item.status !== 'PENDING' || item.carriedFromId));
    const resultingItems = [...next, ...retained.map((item) => ({ text: item.text, item }))];
    if (!fitsPlan(resultingItems)) return planLimit;
    const removed = plan.items.filter((item) => !matched.has(item.id) && !retained.includes(item));
    if (removed.length) await tx.coordinationWeekItem.deleteMany({ where: { id: { in: removed.map((item) => item.id) } } });
    for (const [position, { text: title, item }] of resultingItems.entries()) {
      if (item) {
        if (item.text !== title || item.position !== position) {
          await tx.coordinationWeekItem.update({ where: { id: item.id }, data: { text: title, position } });
        }
      } else {
        await tx.coordinationWeekItem.create({ data: { ...where, text: title, position } });
      }
    }
    const preserveFormatting = retained.length === 0 && next.length === text.split(/\r?\n/u).filter((line) => line.trim()).length;
    const updated = await tx.coordinationWeek.update({
      where: { ownerId_weekStart: where },
      data: { planText: preserveFormatting ? text : planTextFor(resultingItems), planSubmittedAt: plan.planSubmittedAt ?? now },
      include: includeWeeklyItems,
    });
    await refreshAutomaticWeeklyReport(tx, updated, today, now);
    return success;
  });
}

export async function mutateCoordinationWeekly(ownerId: number, cycle: unknown, input: unknown, now = new Date()) {
  const today = dateToKey(now);
  const current = coordinationCycle(today).planStart;
  if (!isCoordinationCycle(cycle) || cycle > current) return invalidCycle;
  if (!input || typeof input !== 'object') return { error: 'Неизвестное действие с недельным планом.' };
  const request = input as { action?: unknown; target?: unknown; itemId?: unknown; text?: unknown; status?: unknown; reason?: unknown };
  const actualCycle = coordinationCycle(cycle);
  if (typeof request.action !== 'string' || !['add-item', 'item-text', 'remove-item', 'item-status', 'submit-plan', 'report-supplement', 'submit-generated-report'].includes(request.action)) {
    return { error: 'Неизвестное действие с недельным планом.' };
  }
  const action = request.action;
  if (request.target !== undefined && request.target !== 'plan' && request.target !== 'report' && request.target !== 'next') {
    return { error: 'Выберите план или отчёт подходящей недели.' };
  }
  const previous = request.target === 'report' || request.action === 'submit-generated-report';
  const next = request.target === 'next';
  const key = previous ? actualCycle.reportStart : next ? shiftCoordinationCycle(cycle, 1) : actualCycle.planStart;
  if ((next && ['item-status', 'submit-plan', 'report-supplement', 'submit-generated-report'].includes(action))
      || (previous && ['add-item', 'item-text', 'remove-item', 'submit-plan'].includes(action))) {
    return { error: 'Выберите план или отчёт подходящей недели.' };
  }
  const where = periodWhere(ownerId, key);
  return withWeeklyOwner(prisma, ownerId, async (tx) => {
    const week = await prepareWeek(tx, ownerId, key);
    if (action === 'report-supplement') {
      if (typeof request.text !== 'string' || request.text.trim().length > WEEKLY_TEXT_LIMIT) {
        return { error: `Введите дополнение до ${WEEKLY_TEXT_LIMIT} символов.` };
      }
      const reportSupplement = request.text.trim() || null;
      if (composeWeeklyReport(formatWeeklyReportFacts(week.items), reportSupplement).length > MAX_REPORT_IN_SHEET) {
        return { error: 'Сократите дополнение, чтобы отчёт поместился в таблице.' };
      }
      const updated = await tx.coordinationWeek.update({
        where: { ownerId_weekStart: where }, data: { reportSupplement }, include: includeWeeklyItems,
      });
      await refreshAutomaticWeeklyReport(tx, updated, today, now);
      return success;
    }
    if (action === 'submit-generated-report') {
      const facts = formatWeeklyReportFacts(week.items);
      const previousWritten = week.reportSubmittedAt && !week.reportAutomatic ? week.reportText?.trim() : null;
      const storedExtra = week.reportSupplement?.trim();
      const reportSupplement = [...new Set([previousWritten, storedExtra].filter(Boolean))].join('\n\n') || null;
      const reportText = composeWeeklyReport(facts, reportSupplement);
      if (!reportText) return invalidReport;
      if (reportText.length > MAX_REPORT_IN_SHEET) return { error: 'Сократите ручное дополнение, чтобы отчёт поместился в таблице.' };
      await tx.coordinationWeek.update({ where: { ownerId_weekStart: where }, data: {
        reportText, reportSupplement, reportAutomatic: true, reportSubmittedAt: week.reportSubmittedAt ?? now,
      } });
      return success;
    }
    if (action === 'submit-plan') {
      if (!week.items.length) return { error: 'Добавьте хотя бы один пункт плана.' };
      if (week.planSubmittedAt) return success;
      const updated = await tx.coordinationWeek.update({
        where: { ownerId_weekStart: where }, data: { planSubmittedAt: now, planText: week.planText ?? planTextFor(week.items) },
        include: includeWeeklyItems,
      });
      await refreshAutomaticWeeklyReport(tx, updated, today, now);
      return success;
    }
    if (action === 'add-item') {
      const text = cleanItemText(request.text);
      if (!text) return { error: 'Введите название пункта.' };
      if (week.items.some((item) => itemKey(item.text) === itemKey(text))) return success;
      if (!fitsPlan([...week.items, { text }])) return planLimit;
      await tx.coordinationWeekItem.create({ data: { ...where, text, position: nextPosition(week.items) } });
      await rewritePlanText(tx, ownerId, key, now);
      return success;
    }

    const item = week.items.find((entry) => entry.id === request.itemId);
    if (!item) return { error: 'Пункт не найден в выбранной неделе. Обновите план.' };
    if (action === 'item-text' || action === 'remove-item') {
      if (item.status !== 'PENDING') return { error: 'Сначала снимите отметку результата с пункта.' };
      if (action === 'remove-item') {
        if (item.carriedFromId) return { error: 'Для перенесённого пункта укажите результат в этой неделе.' };
        await tx.coordinationWeekItem.delete({ where: { id: item.id } });
      } else {
        const text = cleanItemText(request.text);
        if (!text) return { error: 'Введите название пункта.' };
        if (week.items.some((entry) => entry.id !== item.id && itemKey(entry.text) === itemKey(text))) {
          return { error: 'В этом плане уже есть такой пункт.' };
        }
        if (!fitsPlan(week.items.map((entry) => entry.id === item.id ? { text } : entry))) return planLimit;
        await tx.coordinationWeekItem.update({ where: { id: item.id }, data: { text } });
      }
      await rewritePlanText(tx, ownerId, key, now);
      return success;
    }

    const status = request.status;
    if (status !== 'DONE' && status !== 'NOT_DONE' && status !== 'PENDING' && status !== 'MOVED') {
      return { error: 'Выберите результат пункта.' };
    }
    if (item.status === 'MOVED') return status === 'MOVED' ? success : { error: 'Пункт уже перенесён. Отметьте результат в следующей неделе.' };
    const reason = status === 'PENDING' ? null : cleanItemText(request.reason) || null;
    if (((status === 'NOT_DONE' || status === 'MOVED') && !reason) || (reason && reason.length > MAX_REASON)) {
      return { error: `Укажите причину до ${MAX_REASON} символов.` };
    }
    const nextKey = status === 'MOVED' ? shiftCoordinationCycle(key, 1) : null;
    const movedTo = nextKey ? storedDate(nextKey) : null;
    const projected = week.items.map<CoordinationWeekItem>((entry) => entry.id === item.id ? { ...entry, status, reason, movedTo } : entry);
    if (composeWeeklyReport(formatWeeklyReportFacts(projected), week.reportSupplement).length > MAX_REPORT_IN_SHEET) {
      return { error: 'Сократите дополнение, чтобы отчёт поместился в таблице.' };
    }
    if (nextKey) {
      const destination = await prepareWeek(tx, ownerId, nextKey);
      const destinationHas = destination.items.find((entry) => itemKey(entry.text) === itemKey(item.text));
      if (destinationHas && destinationHas.status !== 'PENDING') {
        return { error: 'В следующей неделе уже есть такой пункт с отметкой результата.' };
      }
      if (destinationHas) {
        if (!destinationHas.carriedFromId) await tx.coordinationWeekItem.update({
          where: { id: destinationHas.id }, data: { carriedFrom: where.weekStart, carriedFromId: item.id },
        });
      } else {
        if (!fitsPlan([...destination.items, item])) return planLimit;
        await tx.coordinationWeekItem.create({ data: {
          ...periodWhere(ownerId, nextKey), text: item.text, position: nextPosition(destination.items),
          carriedFrom: where.weekStart, carriedFromId: item.id,
        } });
      }
      await rewritePlanText(tx, ownerId, nextKey, now, nextKey <= current ? now : undefined);
    }
    await tx.coordinationWeekItem.update({ where: { id: item.id }, data: { status, reason, movedTo } });
    const updated = await tx.coordinationWeek.findUniqueOrThrow({ where: { ownerId_weekStart: where }, include: includeWeeklyItems });
    await refreshAutomaticWeeklyReport(tx, updated, today, now);
    return success;
  });
}
