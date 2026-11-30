'use server';

/**
 * Серверные действия интерфейса.
 *
 * Запись в Битрикс — ТОЛЬКО через Outbox (ТЗ): интерфейс пишет намерение
 * в свою базу и сразу отвечает, воркер доводит до портала с ретраями.
 * Зеркало обновляем оптимистично — Битрикс всё равно победит по
 * CHANGED_DATE при следующем инкременте синка.
 */

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { DAY_REPORT_TEXT_LIMIT, prisma, saveDayReportDraft, validDayReportDate } from '@planner/db';

import { ACTING_COOKIE, canActAs, requireRealUserId, requireUserId } from './auth.js';
import {
  opAddPlanItems,
  opCancelTaskReminder,
  opCompleteOccurrence,
  opCreateQuickEvent,
  opCreateTaskReminder,
  opDeletePlanItem,
  opMoveOccurrence,
  opSetDayIntention,
  opSkipOccurrence,
  opTogglePlanItem,
} from './planner-ops.js';
import { bitrixWeb, bitrixWebhookOwnerId } from './bitrix-web.js';
import { taskToMirrorWeb } from './task-mirror.js';
import { atLocalMinutes, nextMonthdayAt, nextWeekdayAt, TZ } from './msk.js';

/* ------------------------------------------------------------------ */
/*  Задачи                                                             */
/* ------------------------------------------------------------------ */

async function outbox(method: string, payload: object, entityType: string, entityId: string) {
  await prisma.outboxEvent.create({
    data: { method, payload: payload as object, entityType, entityId },
  });
}

/**
 * Выбор, чей планнер вести (делегирование): 'self' или id руководителя.
 * Право проверяется и здесь, и на каждом чтении cookie (auth.ts).
 */
export async function setActingAs(principalId: number | null): Promise<void> {
  const realUserId = await requireRealUserId();
  if (principalId !== null && principalId !== realUserId) {
    if (!(await canActAs(realUserId, principalId))) redirect('/day');
  }
  const store = await cookies();
  store.set(ACTING_COOKIE, principalId === null ? 'self' : String(principalId), {
    path: '/',
    maxAge: 30 * 86_400,
    httpOnly: true,
    secure: true,
    sameSite: 'none', // живём в iframe портала
    partitioned: true, // CHIPS — иначе браузеры режут cookie в iframe
  });
  redirect('/day');
}

/** Общепортальные правки задач разрешены всем (как в самом Битриксе),
 * но каждая фиксируется в журнале с НАСТОЯЩИМ автором — даже когда
 * ассистент работает от имени руководителя. */
async function audit(action: string, entityId: string): Promise<void> {
  const actorId = await requireRealUserId();
  await prisma.auditLog
    .create({ data: { actorId, action, entityType: 'task', entityId } })
    .catch(() => undefined);
}

export async function completeTask(taskId: number): Promise<void> {
  await requireUserId();
  const { opCompleteTask } = await import('./planner-ops.js');
  await opCompleteTask(taskId);
  await audit('task.complete', String(taskId));
  revalidatePath('/tasks');
  revalidatePath('/day', 'layout');
}

/** Личный план: каждый раскладывает задачи по СВОИМ дням (TaskPlan). */
export async function planTaskForDay(taskId: number, dayKey: string | null): Promise<void> {
  const ownerId = await requireUserId();
  const { opPlanTaskForDay } = await import('./planner-ops.js');
  await opPlanTaskForDay(ownerId, taskId, dayKey);
  revalidatePath('/tasks');
  revalidatePath('/day', 'layout');
}

/**
 * Создание задачи — живым вызовом, не через Outbox: пользователю нужен
 * немедленный результат с ID (карточка, зеркало), а не «когда-нибудь
 * доедет». Сбой честно показывается, повторить легко.
 */
export async function createTask(input: {
  title: string;
  description?: string;
  responsibleId: number;
  deadlineDayKey?: string | null;
  /** Привязка к карточке Стратегического офиса (UF_CRM_TASK: T<hex>_<id>). */
  strategicId?: number;
  accompliceIds?: number[];
  parentId?: number;
}): Promise<number> {
  await requireUserId();
  const fields: Record<string, unknown> = {
    TITLE: input.title,
    RESPONSIBLE_ID: input.responsibleId,
  };
  if (input.description) fields.DESCRIPTION = input.description;
  if (input.deadlineDayKey) {
    fields.DEADLINE = atLocalMinutes(input.deadlineDayKey, 18 * 60, TZ).toISOString();
  }
  if (input.strategicId) {
    const { crmTaskBinding, STRATEGY_ENTITY_TYPE_ID } = await import('@planner/bitrix');
    fields.UF_CRM_TASK = [crmTaskBinding(STRATEGY_ENTITY_TYPE_ID, input.strategicId)];
  }
  if (input.accompliceIds?.length) fields.ACCOMPLICES = input.accompliceIds;
  if (input.parentId) fields.PARENT_ID = input.parentId;
  const task = await bitrixWeb().tasks.add(fields);
  const mirror = taskToMirrorWeb(task);
  await prisma.taskMirror.upsert({
    where: { bitrixId: mirror.bitrixId },
    create: mirror,
    update: mirror,
  });
  await audit('task.create', String(mirror.bitrixId));
  revalidatePath('/tasks');
  return mirror.bitrixId;
}

/**
 * Чат с секретарём: память живёт в базе (secretary_message) — переживает
 * закрытие вкладки и смену устройства. В модель уходят последние реплики
 * из БД, а не из клиента.
 */
export async function secretaryChat(question: string): Promise<string> {
  const userId = await requireUserId();
  const q = question.trim();
  if (!q) return '';

  const prior = await prisma.secretaryMessage.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  const history = prior
    .reverse()
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

  await prisma.secretaryMessage.create({ data: { ownerId: userId, role: 'user', content: q } });

  const { askAssistant } = await import('./assistant.js');
  const raw = await askAssistant(userId, q, history);
  if (/^создать задачу себе\s*:/iu.test(q)) revalidatePath('/tasks');
  revalidatePath('/week', 'layout');
  revalidatePath('/coordination');
  revalidatePath('/overdue');
  const answer = raw.replace(/\[\/?B\]/g, '').replace(/\[\/?I\]/g, '');

  await prisma.secretaryMessage.create({
    data: { ownerId: userId, role: 'assistant', content: answer },
  });

  revalidatePath('/day', 'layout');
  return answer;
}

/** Очистить историю диалога с секретарём (только свою). */
export async function clearSecretaryChat(): Promise<void> {
  const userId = await requireUserId();
  await prisma.secretaryMessage.deleteMany({ where: { ownerId: userId } });
  revalidatePath('/secretary');
}

/**
 * Секретарь внутри веба (обход мессенджера: коробка Bitrix не доставляет
 * события бота наружу). Тот же ИИ и те же инструменты, что у чат-бота;
 * в режиме ассистента действия идут от имени руководителя.
 */
export async function askSecretaryAction(
  _prev: { answer: string },
  formData: FormData,
): Promise<{ answer: string }> {
  const userId = await requireUserId();
  const text = String(formData.get('q') ?? '').trim();
  if (!text) return { answer: '' };
  const { askAssistant } = await import('./assistant.js');
  const answer = await askAssistant(userId, text);
  revalidatePath('/week', 'layout');
  revalidatePath('/coordination');
  revalidatePath('/overdue');
  revalidatePath('/day', 'layout');
  // Разметку Битрикса переводим в читаемый текст страницы.
  return { answer: answer.replace(/\[\/?B\]/g, '').replace(/\[\/?I\]/g, '') };
}

/** Вернуть завершённую задачу в работу (откат «Готово»). */
export async function reopenTask(taskId: number): Promise<void> {
  await requireUserId();
  const { opReopenTask } = await import('./planner-ops.js');
  await opReopenTask(taskId);
  await audit('task.reopen', String(taskId));
  revalidatePath('/tasks');
  revalidatePath('/day', 'layout');
}

/** Напоминание о задаче в выбранный момент (личное, получит текущий пользователь). */
export async function remindAboutTask(
  taskId: number,
  dayKey: string,
  timeHHMM: string,
): Promise<void> {
  const ownerId = await requireUserId();
  const m = /^(\d{1,2}):(\d{2})$/.exec(timeHHMM);
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return;
  const fireAt = atLocalMinutes(dayKey, Number(m[1]) * 60 + Number(m[2]), TZ);
  await opCreateTaskReminder(ownerId, taskId, fireAt);
  revalidatePath(`/tasks/${taskId}`);
}

export async function cancelTaskReminder(reminderId: string, taskId: number): Promise<void> {
  const ownerId = await requireUserId();
  await opCancelTaskReminder(ownerId, reminderId);
  revalidatePath(`/tasks/${taskId}`);
}

export async function setTaskStatus(taskId: number, status: number): Promise<void> {
  await requireUserId();
  const { opSetTaskStatus } = await import('./planner-ops.js');
  if (!(await opSetTaskStatus(taskId, status))) return;
  await audit('task.status', String(taskId));
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath('/tasks');
  revalidatePath('/day', 'layout');
}

/** Сменить ответственного (как в Битриксе). */
export async function setTaskResponsible(taskId: number, responsibleId: number): Promise<void> {
  await requireUserId();
  const { opSetTaskResponsible } = await import('./planner-ops.js');
  if (!(await opSetTaskResponsible(taskId, responsibleId))) return;
  await audit('task.responsible', String(taskId));
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath('/tasks');
}

/** Задать список соисполнителей (полная замена, как селект в Битриксе). */
export async function setTaskAccomplices(taskId: number, ids: number[]): Promise<void> {
  await requireUserId();
  const { opSetTaskAccomplices } = await import('./planner-ops.js');
  await opSetTaskAccomplices(taskId, ids);
  await audit('task.accomplices', String(taskId));
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath('/tasks');
}

/**
 * Сообщение в чат задачи: текст + файлы/фото. Ядро общее с мобильным
 * API — lib/task-chat.ts (файлы в Диск, легаси-комментарий, локальная копия).
 */
export async function sendTaskComment(taskId: number, fd: FormData): Promise<void> {
  await requireUserId();
  const realId = await requireRealUserId();
  const text = String(fd.get('text') ?? '').trim();
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  const { sendTaskChatMessage } = await import('./task-chat.js');
  await sendTaskChatMessage(
    realId,
    taskId,
    text,
    await Promise.all(
      files.map(async (f) => ({
        name: f.name || 'файл',
        contentType: f.type || 'application/octet-stream',
        data: Buffer.from(await f.arrayBuffer()),
      })),
    ),
  );
  await audit('task.comment', String(taskId));
  revalidatePath(`/tasks/${taskId}`);
}

/**
 * Дедлайн задачи. Изменение существующего срока — только с причиной
 * (Координация); без неё op откажет и ничего не изменится.
 */
export async function setTaskDeadline(
  taskId: number,
  deadlineIso: string | null,
  reason?: string,
): Promise<void> {
  await requireUserId();
  const realId = await requireRealUserId();
  const { opSetTaskDeadline } = await import('./planner-ops.js');
  const ok = await opSetTaskDeadline(taskId, deadlineIso ? new Date(deadlineIso) : null, {
    byUserId: realId,
    reason,
  });
  if (!ok) return;
  await audit('task.deadline', String(taskId));
  revalidatePath('/tasks');
  revalidatePath(`/tasks/${taskId}`);
}

/** Перенос пункта плана — причина обязательна (встанет комментарием). */
export async function movePlanItem(
  id: string,
  dayKey: string,
  toDayKey: string,
  reason: string,
): Promise<void> {
  const ownerId = await requireUserId();
  const realId = await requireRealUserId();
  const { opMovePlanItem } = await import('./planner-ops.js');
  await opMovePlanItem(ownerId, id, toDayKey, reason, realId);
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/overdue');
  revalidatePath('/coordination');
}

/** Отмена пункта плана — причина обязательна. */
export async function cancelPlanItem(id: string, dayKey: string, reason: string): Promise<void> {
  const ownerId = await requireUserId();
  const realId = await requireRealUserId();
  const { opCancelPlanItem } = await import('./planner-ops.js');
  await opCancelPlanItem(ownerId, id, reason, realId);
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/overdue');
  revalidatePath('/coordination');
}

/** Отчёт текстом с явными результатами по каждому пункту. */
export async function submitReportByText(dayKey: string, text: string, mood: number | null, includePlanFacts = false) {
  const ownerId = await requireUserId();
  const { intakeOwnReport } = await import('./coordination-intake.js');
  const result = await intakeOwnReport(ownerId, dayKey, text, mood, includePlanFacts);
  revalidatePath('/day', 'layout');
  revalidatePath('/coordination');
  revalidatePath('/week', 'layout');
  revalidatePath('/overdue');
  return result;
}

/* ------------------------------------------------------------------ */
/*  Правила (серии)                                                    */
/* ------------------------------------------------------------------ */

export interface ActivateRuleInput {
  seriesId: string;
  /** weekly: 0=пн…6=вс; monthly: день месяца 1–28. */
  mode: 'weekly' | 'monthly';
  weekday?: number;
  monthday?: number;
  /** Время в минутах от полуночи МСК. */
  minutes: number;
  durationMin: number;
}

const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];


export async function activateRule(input: ActivateRuleInput): Promise<void> {
  await requireUserId();

  let rrule: string;
  let dtStart: Date;
  if (input.mode === 'weekly') {
    const wd = input.weekday ?? 0;
    rrule = `FREQ=WEEKLY;BYDAY=${BYDAY[wd]}`;
    dtStart = nextWeekdayAt(wd, input.minutes);
  } else {
    const dom = Math.min(Math.max(input.monthday ?? 1, 1), 28);
    rrule = `FREQ=MONTHLY;BYMONTHDAY=${dom}`;
    dtStart = nextMonthdayAt(dom, input.minutes);
  }

  // updateMany с ownerId: чужое правило тронуть нельзя (count=0 — тихий выход).
  const ownerId = await requireUserId();
  await prisma.series.updateMany({
    where: { id: input.seriesId, ownerId },
    data: {
      rrule,
      dtStart,
      durationMin: input.durationMin,
      isActive: true,
      setupHint: null,
    },
  });
  revalidatePath('/rules');
}

export async function deactivateRule(seriesId: string): Promise<void> {
  const ownerId = await requireUserId();
  await prisma.series.updateMany({
    where: { id: seriesId, ownerId },
    data: { isActive: false, setupHint: 'Выключено вручную из интерфейса.' },
  });
  revalidatePath('/rules');
}

/** Собственное регулярное правило любого сотрудника. */
export async function createRule(input: {
  title: string;
  kind: 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK';
  mode: 'weekly' | 'monthly';
  weekday?: number;
  monthday?: number;
  minutes: number;
  durationMin: number;
  remindMorningOf: boolean;
  remindBeforeMin: number | null;
}): Promise<void> {
  const ownerId = await requireUserId();
  const title = input.title.trim();
  if (!title) return;

  let rrule: string;
  let dtStart: Date;
  if (input.mode === 'weekly') {
    const wd = input.weekday ?? 0;
    rrule = `FREQ=WEEKLY;BYDAY=${BYDAY[wd]}`;
    dtStart = nextWeekdayAt(wd, input.minutes);
  } else {
    const dom = Math.min(Math.max(input.monthday ?? 1, 1), 28);
    rrule = `FREQ=MONTHLY;BYMONTHDAY=${dom}`;
    dtStart = nextMonthdayAt(dom, input.minutes);
  }

  const reminders: Array<{
    offsetMinutes: number;
    anchor: 'DAY_START' | 'START';
    useWorkingDays: boolean;
    channel: 'BITRIX_BOT';
    template: string;
  }> = [];
  if (input.remindMorningOf) {
    reminders.push({
      offsetMinutes: 0,
      anchor: 'DAY_START',
      useWorkingDays: false,
      channel: 'BITRIX_BOT',
      template: '📅 [B]Сегодня:[/B] {{title}}\nНачало в [B]{{time}}[/B]',
    });
  }
  if (input.remindBeforeMin) {
    reminders.push({
      offsetMinutes: -input.remindBeforeMin,
      anchor: 'START',
      useWorkingDays: false,
      channel: 'BITRIX_BOT',
      template: '⏰ [B]Скоро:[/B] {{title}}\nНачало в [B]{{time}}[/B]',
    });
  }

  await prisma.series.create({
    data: {
      ownerId,
      title,
      kind: input.kind,
      rrule,
      dtStart,
      durationMin: input.durationMin,
      timeZone: TZ,
      isActive: true,
      sortOrder: 50,
      ...(reminders.length ? { reminders: { create: reminders } } : {}),
    },
  });
  revalidatePath('/rules');
}

/* ------------------------------------------------------------------ */
/*  Свои события (разовые, из сетки дня)                                */
/* ------------------------------------------------------------------ */

/**
 * Разовое событие планнера: серия с одной явной датой. Переиспользует весь
 * движок — напоминание считается и уходит тем же конвейером, что и у
 * регулярных правил. Вхождение создаётся сразу (не ждём тика воркера),
 * напоминания допланирует воркер идемпотентно.
 */
/** Обёртки над ядром lib/planner-ops.ts: сессия → ownerId → операция. */
export async function createQuickEvent(input: {
  title: string;
  dayKey: string;
  minutes: number;
  durationMin: number;
  kind: 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK';
  remindBeforeMin: number | null;
}): Promise<void> {
  const ownerId = await requireUserId();
  await opCreateQuickEvent(ownerId, input);
  revalidatePath(`/day/${input.dayKey}`);
  revalidatePath('/week', 'layout');
  revalidatePath('/month', 'layout');
}

export async function skipOccurrence(occurrenceId: string, dayKey: string): Promise<void> {
  const ownerId = await requireUserId();
  await opSkipOccurrence(ownerId, occurrenceId);
  revalidatePath(`/day/${dayKey}`);
  revalidatePath('/week', 'layout');
  revalidatePath('/month', 'layout');
}

/** Галочка на плашке события: выполнено (этот день, не вся серия). */
export async function completeOccurrence(occurrenceId: string, dayKey: string): Promise<void> {
  const ownerId = await requireUserId();
  await opCompleteOccurrence(ownerId, occurrenceId);
  revalidatePath(`/day/${dayKey}`);
  revalidatePath('/week', 'layout');
  revalidatePath('/month', 'layout');
}

export async function moveOccurrence(
  occurrenceId: string,
  dayKey: string,
  minutes: number,
): Promise<void> {
  const ownerId = await requireUserId();
  await opMoveOccurrence(ownerId, occurrenceId, dayKey, minutes);
  revalidatePath('/day', 'layout');
}

/* ------------------------------------------------------------------ */
/*  План дня (утренний ритуал / вечерний разбор)                        */
/* ------------------------------------------------------------------ */

export async function saveDayIntention(dayKey: string, intention: string): Promise<void> {
  const ownerId = await requireUserId();
  await opSetDayIntention(ownerId, dayKey, intention);
  revalidatePath('/day', 'layout');
}

/* --- План на день списком --- */

export async function addPlanItem(dayKey: string, text: string, minutes: number | null): Promise<void> {
  const ownerId = await requireUserId();
  if (minutes !== null) {
    // Со временем — сразу в сетку часов, а не в тесный список.
    await opCreateQuickEvent(ownerId, {
      title: text,
      dayKey,
      minutes,
      durationMin: 60,
      kind: 'RITUAL',
      remindBeforeMin: null,
    });
  } else {
    await opAddPlanItems(ownerId, dayKey, [{ text, minutes: null }]);
  }
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/month', 'layout');
}

export async function togglePlanItem(id: string, _dayKey: string): Promise<void> {
  const ownerId = await requireUserId();
  await opTogglePlanItem(ownerId, id);
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/overdue');
}

export async function deletePlanItem(id: string, _dayKey: string): Promise<void> {
  const ownerId = await requireUserId();
  await opDeletePlanItem(ownerId, id);
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/overdue');
}

export async function saveShutdown(dayKey: string, note: string, mood: number | null) {
  const ownerId = await requireUserId();
  if (!validDayReportDate(dayKey)) return { error: 'Укажите сегодняшнюю или прошедшую дату.' };
  if (note.trim().length > DAY_REPORT_TEXT_LIMIT) return { error: 'Сократите текст черновика.' };
  await saveDayReportDraft(prisma, ownerId, dayKey, note, mood);
  revalidatePath('/day', 'layout');
  return { error: null };
}

/* ------------------------------------------------------------------ */
/*  Координация                                                         */
/* ------------------------------------------------------------------ */


async function requireCoordinator(): Promise<{ coordId: number; realId: number }> {
  const coordId = await requireUserId();
  const realId = await requireRealUserId();
  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: coordId },
    select: { canViewAllPlanners: true },
  });
  if (!me?.canViewAllPlanners) redirect('/day');
  return { coordId, realId };
}

/** Включить/выключить человека в списке отслеживаемых (новый — в конец). */
export async function toggleCoordinationWatch(watchedId: number, on: boolean): Promise<void> {
  const { coordId } = await requireCoordinator();
  if (!Number.isInteger(watchedId) || watchedId <= 0) return;
  if (on) {
    const max = await prisma.coordinationWatch.aggregate({
      where: { ownerId: coordId },
      _max: { sortOrder: true },
    });
    await prisma.coordinationWatch.upsert({
      where: { ownerId_watchedId: { ownerId: coordId, watchedId } },
      create: { ownerId: coordId, watchedId, sortOrder: (max._max.sortOrder ?? -1) + 1 },
      update: {},
    });
  } else {
    await prisma.coordinationWatch.deleteMany({ where: { ownerId: coordId, watchedId } });
  }
  revalidatePath('/coordination');
  revalidatePath('/day', 'layout');
}

/** Подпись направления строки — как в их таблице («ПТО», «Зеленое направление»). */
export async function setCoordinationLabel(watchedId: number, label: string): Promise<void> {
  const { coordId } = await requireCoordinator();
  const trimmed = label.trim().slice(0, 60);
  await prisma.coordinationWatch.updateMany({
    where: { ownerId: coordId, watchedId },
    data: { label: trimmed || null },
  });
  revalidatePath('/coordination');
  revalidatePath('/day', 'layout');
}

/** Сдвинуть строку наблюдения вверх/вниз — порядок как в их таблице. */
export async function moveCoordinationWatch(watchedId: number, dir: number): Promise<void> {
  const { coordId } = await requireCoordinator();
  const list = await prisma.coordinationWatch.findMany({
    where: { ownerId: coordId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, watchedId: true },
  });
  const idx = list.findIndex((w) => w.watchedId === watchedId);
  const j = idx + (dir < 0 ? -1 : 1);
  if (idx < 0 || j < 0 || j >= list.length) return;
  const tmp = list[idx]!;
  list[idx] = list[j]!;
  list[j] = tmp;
  await prisma.$transaction(
    list.map((w, i) =>
      prisma.coordinationWatch.update({ where: { id: w.id }, data: { sortOrder: i } }),
    ),
  );
  revalidatePath('/coordination');
  revalidatePath('/day', 'layout');
}

/** Переходный режим: внести ПЛАН сотрудника текстом (помощница). */
export async function coordIntakePlan(targetId: number, dayKey: string, text: string): Promise<void> {
  const { realId } = await requireCoordinator();
  const { intakePlan } = await import('./coordination-intake.js');
  await intakePlan(targetId, dayKey, text, realId);
  revalidatePath('/coordination');
}

/** Переходный режим: внести ОТЧЁТ сотрудника текстом. */
export async function coordIntakeReport(targetId: number, dayKey: string, text: string): Promise<void> {
  const { realId } = await requireCoordinator();
  const { intakeReport } = await import('./coordination-intake.js');
  await intakeReport(targetId, dayKey, text, realId);
  revalidatePath('/coordination');
}

/** Комментарий координатора к пункту плана сотрудника. */
export async function coordCommentPlanItem(itemId: string, text: string): Promise<void> {
  const { realId } = await requireCoordinator();
  const body = text.trim();
  if (!body) return;
  const item = await prisma.dayPlanItem.findUnique({ where: { id: itemId }, select: { id: true } });
  if (!item) return;
  await prisma.comment.create({
    data: { authorId: realId, target: 'DAY_PLAN', targetId: itemId, body },
  });
  revalidatePath('/coordination');
  revalidatePath('/day', 'layout');
}

/** Перенос/отмена пункта ЧУЖОГО плана координатором (с причиной). */
export async function coordMovePlanItem(
  targetId: number,
  itemId: string,
  toDayKey: string,
  reason: string,
): Promise<void> {
  const { realId } = await requireCoordinator();
  const { opMovePlanItem } = await import('./planner-ops.js');
  await opMovePlanItem(targetId, itemId, toDayKey, reason, realId);
  revalidatePath('/coordination');
  revalidatePath('/overdue');
}

export async function coordCancelPlanItem(targetId: number, itemId: string, reason: string): Promise<void> {
  const { realId } = await requireCoordinator();
  const { opCancelPlanItem } = await import('./planner-ops.js');
  await opCancelPlanItem(targetId, itemId, reason, realId);
  revalidatePath('/coordination');
  revalidatePath('/overdue');
}

/* ------------------------------------------------------------------ */
/*  Стратегический офис                                                 */
/* ------------------------------------------------------------------ */

/**
 * Новая карточка СО — живым вызовом (нужен ID для перехода), как createTask.
 * Только участники с полным доступом.
 */
export async function createStrategyCard(input: {
  title: string;
  stageId?: string;
  closeDayKey?: string | null;
}): Promise<number> {
  const userId = await requireUserId();
  const { strategyAccess, STRATEGY_STAGES } = await import('./strategy.js');
  if (strategyAccess(userId) !== 'full') redirect('/day');

  const { STRATEGY_ENTITY_TYPE_ID } = await import('@planner/bitrix');
  const fields: Record<string, unknown> = { title: input.title };
  if (input.stageId && STRATEGY_STAGES.some((s) => s.id === input.stageId)) {
    fields.stageId = input.stageId;
  }
  if (input.closeDayKey) fields.closedate = `${input.closeDayKey}T18:00:00+03:00`;

  const item = await bitrixWeb().crm.addItem(STRATEGY_ENTITY_TYPE_ID, fields);
  const bitrixId = Number(item.id);
  await prisma.strategyCard.upsert({
    where: { bitrixId },
    create: {
      bitrixId,
      title: input.title,
      stageId: (item.stageId as string) ?? input.stageId ?? null,
      assignedById: item.assignedById ? Number(item.assignedById) : userId,
      createdById: userId,
      closeDate: input.closeDayKey ? new Date(`${input.closeDayKey}T15:00:00.000Z`) : null,
    },
    update: {},
  });
  await audit('strategy.card.create', String(bitrixId));
  revalidatePath('/strategy');
  return bitrixId;
}

/** Смена стадии карточки (full-доступ). */
export async function setStrategyCardStage(cardId: number, stageId: string): Promise<void> {
  const userId = await requireUserId();
  const { strategyAccess, STRATEGY_STAGES } = await import('./strategy.js');
  if (strategyAccess(userId) !== 'full') redirect('/day');
  if (!STRATEGY_STAGES.some((s) => s.id === stageId)) return;

  const { STRATEGY_ENTITY_TYPE_ID } = await import('@planner/bitrix');
  await bitrixWeb().crm.updateItem(STRATEGY_ENTITY_TYPE_ID, cardId, { stageId });
  await prisma.strategyCard.updateMany({ where: { bitrixId: cardId }, data: { stageId } });
  await audit('strategy.card.stage', String(cardId));
  revalidatePath('/strategy');
  revalidatePath(`/strategy/${cardId}`);
}

/**
 * Комментарий в чат карточки (таймлайн CRM). Вебхук пишет от имени
 * владельца токена, поэтому автора подписываем в тексте.
 */
export async function addStrategyCardComment(cardId: number, text: string): Promise<void> {
  const userId = await requireUserId();
  const { strategyAccess } = await import('./strategy.js');
  if (strategyAccess(userId) === null) redirect('/day');
  const trimmed = text.trim();
  if (!trimmed) return;

  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: userId },
    select: { name: true, lastName: true },
  });
  const signed = me && userId !== bitrixWebhookOwnerId() ? `[B]${me.name} ${me.lastName}:[/B]\n${trimmed}` : trimmed;

  const { STRATEGY_ENTITY_TYPE_ID } = await import('@planner/bitrix');
  await bitrixWeb().crm.addTimelineComment(STRATEGY_ENTITY_TYPE_ID, cardId, signed);
  await audit('strategy.card.comment', String(cardId));
  revalidatePath(`/strategy/${cardId}`);
}

/* ------------------------------------------------------------------ */
/*  Блокнот                                                            */
/* ------------------------------------------------------------------ */

export async function saveNote(
  id: string | null,
  title: string,
  bodyMarkdown: string,
  bitrixTaskId?: number,
): Promise<string> {
  const ownerId = await requireUserId();
  if (id) {
    // updateMany + ownerId: чужую заметку перезаписать нельзя.
    await prisma.note.updateMany({ where: { id, ownerId }, data: { title, bodyMarkdown } });
    revalidatePath('/notes');
    return id;
  }
  const note = await prisma.note.create({
    data: {
      ownerId,
      title: title || 'Без названия',
      bodyMarkdown,
      ...(bitrixTaskId ? { bitrixTaskId } : {}),
    },
  });
  revalidatePath('/notes');
  return note.id;
}

export async function archiveNote(id: string): Promise<void> {
  const ownerId = await requireUserId();
  await prisma.note.updateMany({ where: { id, ownerId }, data: { archivedAt: new Date() } });
  revalidatePath('/notes');
}
