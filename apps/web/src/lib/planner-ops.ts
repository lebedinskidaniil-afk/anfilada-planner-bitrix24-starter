/**
 * Ядро операций планнера: чистые функции с явным ownerId.
 *
 * Три потребителя, у которых нет общего механизма авторизации:
 *  - server actions интерфейса (ownerId из cookie-сессии, см. actions.ts);
 *  - чат-бот/ИИ-секретарь (ownerId из FROM_USER_ID события);
 *  - локальное API для доверенного агента (ownerId в параметре + токен).
 * Поэтому проверка «кто» остаётся на вызывающем, а «что делаем» — здесь,
 * в одном экземпляре.
 */

import { DAY_REPORT_TEXT_LIMIT, composeDayReport, prisma, readDayReport, refreshAutomaticDayReport, storeSubmittedDayReport, validDayReportDate } from '@planner/db';
import { crmTaskBinding, STRATEGY_ENTITY_TYPE_ID } from '@planner/bitrix';

import { bitrixWeb } from './bitrix-web.js';
import { taskToMirrorWeb } from './task-mirror.js';
import { atLocalMinutes, TZ, type DayKey } from './msk.js';

export type QuickEventKind = 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK';

/**
 * Разовое событие: серия с одной явной датой — переиспользует весь движок
 * напоминаний. Вхождение создаётся сразу, напоминания допланирует воркер.
 */
export async function opCreateQuickEvent(
  ownerId: number,
  input: {
    title: string;
    dayKey: DayKey;
    minutes: number;
    durationMin: number;
    kind: QuickEventKind;
    remindBeforeMin: number | null;
  },
): Promise<{ occurrenceId: string } | null> {
  const title = input.title.trim();
  if (!title) return null;

  const startAt = atLocalMinutes(input.dayKey, input.minutes, TZ);
  const endAt = new Date(startAt.getTime() + input.durationMin * 60_000);

  const series = await prisma.series.create({
    data: {
      ownerId,
      title,
      kind: input.kind,
      dtStart: startAt,
      rdates: [startAt],
      durationMin: input.durationMin,
      timeZone: TZ,
      isActive: true,
      sortOrder: 100,
      ...(input.remindBeforeMin
        ? {
            reminders: {
              create: {
                offsetMinutes: -input.remindBeforeMin,
                anchor: 'START' as const,
                useWorkingDays: false,
                channel: 'BITRIX_BOT' as const,
                template:
                  input.remindBeforeMin >= 1440
                    ? '📅 [B]Завтра:[/B] {{title}}\n{{date}}, начало в [B]{{time}}[/B]'
                    : '⏰ [B]Скоро:[/B] {{title}}\nНачало в [B]{{time}}[/B]',
              },
            },
          }
        : {}),
    },
  });

  const occ = await prisma.occurrence.create({
    data: { seriesId: series.id, originalStartAt: startAt, startAt, endAt },
  });
  return { occurrenceId: occ.id };
}

/** Отмена вхождения владельцем: SKIPPED + отзыв ожидающих напоминаний. */
export async function opSkipOccurrence(ownerId: number, occurrenceId: string): Promise<boolean> {
  const occ = await prisma.occurrence.findUnique({
    where: { id: occurrenceId },
    select: { series: { select: { ownerId: true } } },
  });
  if (!occ || occ.series.ownerId !== ownerId) return false;
  await prisma.reminderJob.updateMany({
    where: { occurrenceId, status: 'PENDING' },
    data: { status: 'CANCELLED', lastError: 'вхождение отменено' },
  });
  await prisma.occurrence.update({
    where: { id: occurrenceId },
    data: { status: 'SKIPPED', statusNote: 'отменено' },
  });
  return true;
}

/** Выполнено: DONE + отзыв ожидающих напоминаний (напоминать больше не о чем). */
export async function opCompleteOccurrence(
  ownerId: number,
  occurrenceId: string,
): Promise<boolean> {
  const occ = await prisma.occurrence.findUnique({
    where: { id: occurrenceId },
    select: { status: true, series: { select: { ownerId: true } } },
  });
  if (!occ || occ.series.ownerId !== ownerId) return false;
  await prisma.reminderJob.updateMany({
    where: { occurrenceId, status: 'PENDING' },
    data: { status: 'CANCELLED', lastError: 'вхождение выполнено' },
  });
  await prisma.occurrence.update({
    where: { id: occurrenceId },
    data: { status: 'DONE', completedAt: new Date(), statusNote: 'выполнено' },
  });
  return true;
}

/** Перенос вхождения владельцем; напоминания пересчитает воркер. */
export async function opMoveOccurrence(
  ownerId: number,
  occurrenceId: string,
  dayKey: DayKey,
  minutes: number,
): Promise<boolean> {
  const occ = await prisma.occurrence.findUnique({
    where: { id: occurrenceId },
    include: { series: { select: { durationMin: true, ownerId: true } } },
  });
  if (!occ || occ.series.ownerId !== ownerId) return false;
  const startAt = atLocalMinutes(dayKey, minutes, TZ);
  const endAt = new Date(startAt.getTime() + occ.series.durationMin * 60_000);

  await prisma.reminderJob.updateMany({
    where: { occurrenceId, status: 'PENDING' },
    data: { status: 'CANCELLED', lastError: 'вхождение перенесено' },
  });
  await prisma.occurrence.update({
    where: { id: occurrenceId },
    data: { startAt, endAt, status: 'MOVED', statusNote: 'перенесено' },
  });
  return true;
}

/* ------------------------------------------------------------------ */
/*  План на день списком                                               */
/* ------------------------------------------------------------------ */

/** Пункты плана дня: без времени по умолчанию, со временем — если указано. */
export async function opListPlanItems(ownerId: number, dayKey: DayKey) {
  return prisma.dayPlanItem.findMany({
    where: { ownerId, date: new Date(`${dayKey}T00:00:00.000Z`), cancelledAt: null },
    // Сначала по порядку добавления; время влияет только на подпись.
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
}

const PLAN_DELETE_WINDOW = 15 * 60_000;

export function canDeleteNewPlanItem(item: { createdAt: Date; isDone: boolean; cancelledAt: Date | null; carriedFrom: Date | null }, now = Date.now()) {
  return !item.isDone && !item.cancelledAt && !item.carriedFrom && item.createdAt.getTime() > now - PLAN_DELETE_WINDOW;
}

export async function opAddPlanItems(
  ownerId: number,
  dayKey: DayKey,
  items: Array<{ text: string; minutes?: number | null }>,
  skipExisting = false,
): Promise<number> {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  const clean = items
    .map((item) => ({ text: item.text.trim(), minutes: item.minutes ?? null }))
    .filter((item) => item.text.length > 0);
  const save = async (dayPlanItem: typeof prisma.dayPlanItem, pending: typeof clean) => {
    if (pending.length === 0) return 0;
    const last = await dayPlanItem.findFirst({
      where: { ownerId, date },
      orderBy: [{ sortOrder: 'desc' }, { createdAt: 'desc' }],
      select: { sortOrder: true },
    });
    const start = (last?.sortOrder ?? 0) + 1;
    const result = await dayPlanItem.createMany({
      data: pending.map((item, index) => ({ ownerId, date, ...item, sortOrder: start + index })),
    });
    return result.count;
  };
  if (!clean.length) return 0;
  return prisma.$transaction(async (tx) => {
    let pending = clean;
    if (skipExisting) {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('planner-secretary-day-plan'), hashtext(${ownerId + ':' + dayKey}))`;
      const existing = await tx.dayPlanItem.findMany({
        where: { ownerId, date, cancelledAt: null }, select: { text: true },
      });
      const normalize = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
      const known = new Set(existing.map((item) => normalize(item.text)));
      pending = clean.filter((item) => {
        const key = normalize(item.text);
        if (known.has(key)) return false;
        known.add(key);
        return true;
      });
    }
    const count = await save(tx.dayPlanItem, pending);
    if (count) await refreshAutomaticDayReport(tx, ownerId, dayKey);
    return count;
  });
}

/**
 * Перенос пункта плана на другой день — ТОЛЬКО с причиной (Координация).
 * Причина ложится комментарием (target DAY_PLAN) рядом с пунктом; authorId —
 * кто переносит (владелец или координатор от его имени).
 */
export async function opMovePlanItem(
  ownerId: number,
  id: string,
  toDayKey: DayKey,
  reason: string,
  authorId = ownerId,
  fromDayKey?: DayKey,
): Promise<boolean> {
  const why = reason.trim();
  if (!why || !/^\d{4}-\d{2}-\d{2}$/.test(toDayKey)) return false;
  const targetDate = new Date(`${toDayKey}T00:00:00.000Z`);
  if (Number.isNaN(targetDate.getTime()) || targetDate.toISOString().slice(0, 10) !== toDayKey) return false;

  return prisma.$transaction(async (tx) => {
    const where = { id, ownerId, cancelledAt: null, isDone: false };
    const item = await tx.dayPlanItem.findFirst({ where, select: { date: true, carriedFrom: true, text: true } });
    if (!item || item.date.getTime() === targetDate.getTime() || (fromDayKey && item.date.toISOString().slice(0, 10) !== fromDayKey)) return false;
    const moved = await tx.dayPlanItem.updateMany({
      where: { ...where, date: item.date },
      data: { date: targetDate, carriedFrom: item.carriedFrom ?? item.date, moveCount: { increment: 1 } },
    });
    if (!moved.count) return false;
    const fromKey = item.date.toISOString().slice(0, 10);
    await tx.comment.create({
      data: {
        authorId,
        target: 'DAY_PLAN',
        targetId: id,
        body: `→ перенесён с ${fromKey.split('-').reverse().slice(0, 2).join('.')} на ${toDayKey.split('-').reverse().slice(0, 2).join('.')}: ${why}`,
      },
    });
    await tx.dayPlanMove.create({
      data: { ownerId, itemId: id, sourceDate: item.date, destinationDate: targetDate, title: item.text, reason: why },
    });
    await tx.dayPlan.upsert({
      where: { ownerId_date: { ownerId, date: item.date } },
      create: { ownerId, date: item.date },
      update: {},
    });
    for (const key of [fromKey, toDayKey].sort()) await refreshAutomaticDayReport(tx, ownerId, key);
    return true;
  });
}

/** Отмена пункта плана — тоже только с причиной. */
export async function opCancelPlanItem(
  ownerId: number,
  id: string,
  reason: string,
  authorId = ownerId,
  fromDayKey?: DayKey,
): Promise<boolean> {
  const why = reason.trim();
  if (!why) return false;
  return prisma.$transaction(async (tx) => {
    const where = { id, ownerId, cancelledAt: null, isDone: false,
      ...(fromDayKey && { date: new Date(`${fromDayKey}T00:00:00Z`) }),
    };
    const item = await tx.dayPlanItem.findFirst({ where, select: { date: true } });
    if (!item) return false;
    const res = await tx.dayPlanItem.updateMany({
      where: { ...where, date: item.date },
      data: { cancelledAt: new Date(), cancelReason: why },
    });
    if (!res.count) return false;
    await tx.comment.create({
      data: { authorId, target: 'DAY_PLAN', targetId: id, body: `✕ отменён: ${why}` },
    });
    await refreshAutomaticDayReport(tx, ownerId, item.date.toISOString().slice(0, 10));
    return true;
  });
}

export async function opSubmitReport(
  ownerId: number,
  dayKey: DayKey,
  note: string,
  mood: number | null,
  includePlanFacts = false,
): Promise<{ ok: boolean; openCount: number; error?: string }> {
  if (!validDayReportDate(dayKey)) return { ok: false, openCount: 0, error: 'Укажите сегодняшнюю или прошедшую дату.' };
  if (note.trim().length > DAY_REPORT_TEXT_LIMIT) {
    return { ok: false, openCount: 0, error: `Отчёт должен быть короче ${DAY_REPORT_TEXT_LIMIT} символов.` };
  }
  return prisma.$transaction(async (tx) => {
    const report = await readDayReport(tx, ownerId, dayKey);
    const text = includePlanFacts ? composeDayReport(report.facts, note) : note.trim() || report.facts;
    if (!text) return { ok: false, openCount: report.openCount, error: 'Добавьте пункт в план или напишите итог дня.' };
    await storeSubmittedDayReport(tx, ownerId, dayKey, text, mood, new Date(), includePlanFacts ? note.trim() : null);
    return { ok: true, openCount: report.openCount };
  });
}

export async function opTogglePlanItem(ownerId: number, id: string, target?: { day: DayKey; done: boolean }): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const where = { id, ownerId, cancelledAt: null, ...(target && { date: new Date(`${target.day}T00:00:00Z`) }) };
    const item = await tx.dayPlanItem.findFirst({ where, select: { date: true, isDone: true } });
    if (!item) return false;
    const done = target?.done ?? !item.isDone;
    if (done === item.isDone) return true;
    const updated = await tx.dayPlanItem.updateMany({
      where: { ...where, date: item.date, isDone: item.isDone }, data: { isDone: done },
    });
    if (updated.count) await refreshAutomaticDayReport(tx, ownerId, item.date.toISOString().slice(0, 10));
    return updated.count > 0 || Boolean(await tx.dayPlanItem.findFirst({ where: { ...where, date: item.date, isDone: done }, select: { id: true } }));
  });
}

export async function opEditPlanItem(ownerId: number, id: string, dayKey: DayKey, previousText: string, text: string): Promise<boolean> {
  const title = text.trim();
  if (!title) return false;
  return prisma.$transaction(async (tx) => {
    const where = { id, ownerId, cancelledAt: null, date: new Date(`${dayKey}T00:00:00Z`) };
    const updated = await tx.dayPlanItem.updateMany({ where: { ...where, text: previousText }, data: { text: title } });
    if (updated.count) {
      await refreshAutomaticDayReport(tx, ownerId, dayKey);
      return true;
    }
    return Boolean(await tx.dayPlanItem.findFirst({ where: { ...where, text: title }, select: { id: true } }));
  });
}

export async function opDeletePlanItem(ownerId: number, id: string, fromDayKey?: DayKey): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const where = { id, ownerId, cancelledAt: null, isDone: false, carriedFrom: null,
      createdAt: { gt: new Date(Date.now() - PLAN_DELETE_WINDOW) },
      ...(fromDayKey && { date: new Date(`${fromDayKey}T00:00:00Z`) }),
    };
    const item = await tx.dayPlanItem.findFirst({ where, select: { date: true } });
    if (!item) return false;
    const deleted = await tx.dayPlanItem.deleteMany({ where: { ...where, date: item.date } });
    if (deleted.count) await refreshAutomaticDayReport(tx, ownerId, item.date.toISOString().slice(0, 10));
    return deleted.count > 0;
  });
}

/* ------------------------------------------------------------------ */
/*  Напоминания к задачам                                              */
/* ------------------------------------------------------------------ */

/**
 * Разовое напоминание о задаче в выбранный момент. Доставит тот же
 * конвейер, что и правила: бот с кнопкой «Готово» (или колокольчик).
 */
export async function opCreateTaskReminder(
  ownerId: number,
  taskId: number,
  fireAt: Date,
  note?: string,
): Promise<boolean> {
  if (fireAt.getTime() < Date.now() - 60_000) return false; // прошлое — нет смысла

  const task = await prisma.taskMirror.findUnique({
    where: { bitrixId: taskId },
    select: { title: true },
  });
  if (!task) return false;

  // Дубликат на ту же минуту тому же человеку не плодим.
  const dup = await prisma.reminderJob.findFirst({
    where: {
      sourceType: 'TASK',
      sourceId: String(taskId),
      recipientId: ownerId,
      fireAt,
      status: 'PENDING',
    },
  });
  if (dup) return true;

  await prisma.reminderJob.create({
    data: {
      sourceType: 'TASK',
      sourceId: String(taskId),
      recipientId: ownerId,
      fireAt,
      channel: 'BITRIX_BOT',
      message:
        `⏰ [B]Напоминание о задаче[/B]\n«${task.title}»` +
        (note ? `\n${note}` : '') +
        `\n[URL=${process.env.APP_URL ?? 'https://planner.example.com'}/tasks/${taskId}]Открыть задачу →[/URL]`,
    },
  });
  return true;
}

/** Напоминания пользователя по задаче (ожидающие). */
export async function opListTaskReminders(ownerId: number, taskId: number) {
  return prisma.reminderJob.findMany({
    where: {
      sourceType: 'TASK',
      sourceId: String(taskId),
      recipientId: ownerId,
      status: 'PENDING',
    },
    orderBy: { fireAt: 'asc' },
  });
}

export async function opCancelTaskReminder(ownerId: number, reminderId: string): Promise<void> {
  await prisma.reminderJob.updateMany({
    where: { id: reminderId, recipientId: ownerId, sourceType: 'TASK', status: 'PENDING' },
    data: { status: 'CANCELLED', lastError: 'отменено пользователем' },
  });
}

/* ------------------------------------------------------------------ */
/*  Операции над задачами Битрикса (общие для веба и мобильного API)    */
/* ------------------------------------------------------------------ */

async function outboxEvent(method: string, payload: object, entityId: string): Promise<void> {
  await prisma.outboxEvent.create({
    data: { method, payload: payload as object, entityType: 'task', entityId },
  });
}

export async function opCompleteTask(taskId: number): Promise<void> {
  await outboxEvent('tasks.task.complete', { taskId }, String(taskId));
  await prisma.taskMirror.update({
    where: { bitrixId: taskId },
    data: { status: 5, closedDate: new Date() },
  });
}

export async function opReopenTask(taskId: number): Promise<void> {
  await outboxEvent('tasks.task.renew', { taskId }, String(taskId));
  await prisma.taskMirror.update({
    where: { bitrixId: taskId },
    data: { status: 2, closedDate: null },
  });
}

/** Статусы, которые можно выставить руками (как селект в Битриксе). */
export const SETTABLE_TASK_STATUSES = [2, 3, 4, 5, 6];

export async function opSetTaskStatus(taskId: number, status: number): Promise<boolean> {
  if (!SETTABLE_TASK_STATUSES.includes(status)) return false;
  await outboxEvent('tasks.task.update', { taskId, fields: { STATUS: status } }, String(taskId));
  await prisma.taskMirror.update({
    where: { bitrixId: taskId },
    data: { status, closedDate: status === 5 ? new Date() : null },
  });
  return true;
}

/**
 * Дедлайн задачи. Координация: ИЗМЕНИТЬ существующий дедлайн можно только
 * с причиной (журнал deadline_shift); первый дедлайн ставится свободно.
 */
export async function opSetTaskDeadline(
  taskId: number,
  deadline: Date | null,
  opts: { byUserId?: number | null; reason?: string } = {},
): Promise<boolean> {
  const current = await prisma.taskMirror.findUnique({
    where: { bitrixId: taskId },
    select: { deadline: true },
  });
  if (!current) return false;
  const old = current.deadline;
  const changed = (old?.getTime() ?? null) !== (deadline?.getTime() ?? null);
  if (!changed) return true;

  const isShift = old !== null; // был срок — это перенос (или снятие)
  const reason = (opts.reason ?? '').trim();
  if (isShift && !reason) return false;

  await outboxEvent(
    'tasks.task.update',
    { taskId, fields: { DEADLINE: deadline ? deadline.toISOString() : '' } },
    String(taskId),
  );
  await prisma.taskMirror.update({ where: { bitrixId: taskId }, data: { deadline } });
  if (isShift) {
    await prisma.deadlineShift.create({
      data: {
        bitrixTaskId: taskId,
        byUserId: opts.byUserId ?? null,
        oldDeadline: old,
        newDeadline: deadline,
        reason,
        source: 'PLANNER',
      },
    });
  }
  return true;
}

export async function opSetTaskResponsible(taskId: number, responsibleId: number): Promise<boolean> {
  if (!Number.isInteger(responsibleId) || responsibleId <= 0) return false;
  const exists = await prisma.bitrixUser.findUnique({
    where: { bitrixId: responsibleId },
    select: { bitrixId: true },
  });
  if (!exists) return false;
  await outboxEvent(
    'tasks.task.update',
    { taskId, fields: { RESPONSIBLE_ID: responsibleId } },
    String(taskId),
  );
  await prisma.taskMirror.update({ where: { bitrixId: taskId }, data: { responsibleId } });
  return true;
}

export async function opSetTaskAccomplices(taskId: number, ids: number[]): Promise<number[]> {
  const clean = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 20);
  await outboxEvent(
    'tasks.task.update',
    { taskId, fields: { ACCOMPLICES: clean } },
    String(taskId),
  );
  await prisma.taskMirror.update({
    where: { bitrixId: taskId },
    data: { accompliceIds: clean },
  });
  return clean;
}

/** Личный план: задача на день (или снять с плана при dayKey=null). */
export async function opPlanTaskForDay(
  ownerId: number,
  taskId: number,
  dayKey: DayKey | null,
): Promise<void> {
  if (!dayKey) {
    await prisma.taskPlan.deleteMany({ where: { ownerId, bitrixTaskId: taskId } });
    return;
  }
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  await prisma.taskPlan.upsert({
    where: { ownerId_bitrixTaskId: { ownerId, bitrixTaskId: taskId } },
    create: { ownerId, bitrixTaskId: taskId, date },
    update: { date },
  });
}

/**
 * Задача в Битриксе от имени автора (секретарь или серверная интеграция): живой вызов
 * (нужен ID), зеркало обновляется сразу. CREATED_BY — настоящий автор,
 * чтобы фильтр «поручил» работал честно.
 */
export async function opCreateBitrixTask(
  authorId: number,
  input: {
    title: string;
    description?: string;
    responsibleId: number;
    accompliceIds?: number[];
    /** Дедлайн: день + минуты от полуночи МСК (по умолчанию 18:00). */
    deadlineDayKey?: string | null;
    deadlineMinutes?: number;
    strategicId?: number;
  },
): Promise<number> {
  const fields: Record<string, unknown> = {
    TITLE: input.title,
    RESPONSIBLE_ID: input.responsibleId,
    CREATED_BY: authorId,
  };
  if (input.description) fields.DESCRIPTION = input.description;
  if (input.accompliceIds?.length) {
    fields.ACCOMPLICES = [...new Set(input.accompliceIds.filter((x) => x > 0))].slice(0, 20);
  }
  if (input.deadlineDayKey) {
    fields.DEADLINE = atLocalMinutes(
      input.deadlineDayKey,
      input.deadlineMinutes ?? 18 * 60,
      TZ,
    ).toISOString();
  }
  if (input.strategicId) {
    fields.UF_CRM_TASK = [crmTaskBinding(STRATEGY_ENTITY_TYPE_ID, input.strategicId)];
  }
  const task = await bitrixWeb().tasks.add(fields);
  const mirror = taskToMirrorWeb(task);
  await prisma.taskMirror.upsert({
    where: { bitrixId: mirror.bitrixId },
    create: mirror,
    update: mirror,
  });
  return mirror.bitrixId;
}

/** «Главное на день» (утренний ритуал). */
export async function opSetDayIntention(
  ownerId: number,
  dayKey: DayKey,
  intention: string,
): Promise<void> {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  await prisma.dayPlan.upsert({
    where: { ownerId_date: { ownerId, date } },
    create: { ownerId, date, intention: intention || null, status: 'COMMITTED' },
    update: { intention: intention || null },
  });
}
