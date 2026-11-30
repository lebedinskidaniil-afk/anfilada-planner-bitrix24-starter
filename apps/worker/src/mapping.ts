/**
 * Чистые преобразования между моделями БД, доменом core и ответами Битрикса.
 *
 * Вынесены отдельно от заданий, чтобы покрыть тестами без Redis и Postgres.
 */

import type { ReminderContext, ReminderRule } from '@planner/core';
import { WorkCalendar, type HolidayEntry } from '@planner/core';
import {
  STRATEGY_ENTITY_TYPE_ID,
  parseCrmBindingId,
  parseProductionObjectId,
  parseTaskDate,
  toInt,
  type BitrixTask,
} from '@planner/bitrix';
import type {
  Holiday,
  Prisma,
  SeriesReminder,
  UserSettings,
} from '@planner/db';

/* ------------------------------------------------------------------ */
/*  Напоминания                                                        */
/* ------------------------------------------------------------------ */

/** Ступень из БД → правило движка. Поля совпадают по именам и семантике. */
export function toReminderRule(step: Pick<
  SeriesReminder,
  'id' | 'offsetMinutes' | 'anchor' | 'useWorkingDays'
>): ReminderRule {
  return {
    id: step.id,
    offsetMinutes: step.offsetMinutes,
    anchor: step.anchor,
    useWorkingDays: step.useWorkingDays,
  };
}

/** Строка Holiday → запись производственного календаря. */
export function toHolidayEntry(h: Pick<Holiday, 'date' | 'name' | 'isWorkingDay'>): HolidayEntry {
  // @db.Date приходит как Date с полуночью UTC — ключ берём из UTC-компонент,
  // иначе в зоне западнее Гринвича дата уехала бы на день назад.
  const d = h.date;
  const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate(),
  ).padStart(2, '0')}`;
  return { date: key, name: h.name, isWorkingDay: h.isWorkingDay };
}

export interface RecipientProfile {
  timeZone: string;
  settings: Pick<
    UserSettings,
    | 'workDayStartMin'
    | 'workDayEndMin'
    | 'quietHoursStartMin'
    | 'quietHoursEndMin'
    | 'notifyOnWeekends'
  > | null;
}

/**
 * Контекст расчёта напоминаний.
 *
 * Важно: это настройки ЗАМЫСЛЕННОГО получателя (владельца серии), а не
 * адресата сухого прогона — редирект меняет только доставку, не математику.
 */
export function toReminderContext(
  recipient: RecipientProfile,
  calendar: WorkCalendar,
): ReminderContext {
  const s = recipient.settings;
  return {
    timeZone: recipient.timeZone,
    workDayStartMin: s?.workDayStartMin ?? 540,
    workDayEndMin: s?.workDayEndMin ?? 1080,
    quietHoursStartMin: s?.quietHoursStartMin ?? 1320,
    quietHoursEndMin: s?.quietHoursEndMin ?? 480,
    notifyOnWeekends: s?.notifyOnWeekends ?? false,
    calendar,
  };
}

/**
 * Какие PENDING-задания устарели.
 *
 * `fireAt` входит в уникальный ключ ReminderJob: пересчёт со сдвигом времени
 * создаёт НОВУЮ строку, а старая остаётся PENDING — и без отмены адресат
 * получил бы оба напоминания, старое и новое.
 */
export function staleJobIds(
  pending: ReadonlyArray<{ id: string; seriesReminderId: string | null; fireAt: Date }>,
  desired: ReadonlyArray<{ seriesReminderId: string; fireAt: Date }>,
): string[] {
  const keep = new Set(desired.map((d) => `${d.seriesReminderId}@${d.fireAt.getTime()}`));
  return pending
    .filter((p) => !keep.has(`${p.seriesReminderId ?? ''}@${p.fireAt.getTime()}`))
    .map((p) => p.id);
}

/* ------------------------------------------------------------------ */
/*  Задачи                                                             */
/* ------------------------------------------------------------------ */

/** Задача Битрикса → поля зеркала. Локальные поля планнера не трогаем. */
export function taskToMirror(t: BitrixTask): Omit<
  Prisma.TaskMirrorUncheckedCreateInput,
  'bitrixId' | 'plannedForDate' | 'isTriaged' | 'localNote'
> & { bitrixId: number } {
  return {
    bitrixId: toInt(t.id),
    title: t.title ?? '',
    description: t.description || null,
    status: toInt(t.status, 2),
    priority: toInt(t.priority, 1),
    responsibleId: t.responsibleId ? toInt(t.responsibleId) : null,
    createdById: t.createdBy ? toInt(t.createdBy) : null,
    accompliceIds: (t.accomplices ?? []).map((x) => toInt(x)),
    auditorIds: (t.auditors ?? []).map((x) => toInt(x)),
    deadline: parseTaskDate(t.deadline),
    startDatePlan: parseTaskDate(t.startDatePlan),
    endDatePlan: parseTaskDate(t.endDatePlan),
    createdDate: parseTaskDate(t.createdDate),
    closedDate: parseTaskDate(t.closedDate),
    changedDate: parseTaskDate(t.changedDate),
    groupId: t.groupId && t.groupId !== '0' ? toInt(t.groupId) : null,
    stageId: t.stageId && t.stageId !== '0' ? toInt(t.stageId) : null,
    flowId: t.flowId ? toInt(t.flowId) : null,
    parentId: t.parentId ? toInt(t.parentId) : null,
    timeEstimateSec: toInt(t.timeEstimate),
    timeSpentSec: toInt(t.timeSpentInLogs),
    commentsCount: toInt(t.commentsCount),
    newCommentsCount: toInt(t.newCommentsCount),
    isFavorite: t.favorite === 'Y',
    tags: Array.isArray(t.tags) ? t.tags : [],
    objectId: parseProductionObjectId(t.ufCrmTask),
    strategicId: parseCrmBindingId(t.ufCrmTask, STRATEGY_ENTITY_TYPE_ID),
    lastSyncedAt: new Date(),
    deletedAt: null,
  };
}

/**
 * ID пользователей, на которых у зеркала есть внешний ключ.
 *
 * Только responsibleId: в bitrix_user сеются активные сотрудники, а задачи
 * ссылаются и на уволенных — без страховочной записи upsert упал бы по FK.
 */
export function taskUserIds(t: BitrixTask): number[] {
  const id = t.responsibleId ? toInt(t.responsibleId) : 0;
  return id > 0 ? [id] : [];
}
