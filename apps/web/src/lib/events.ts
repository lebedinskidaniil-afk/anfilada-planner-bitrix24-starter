/**
 * Единая лента событий дня/недели ДЛЯ КОНКРЕТНОГО ПОЛЬЗОВАТЕЛЯ:
 * вхождения его правил + зеркало его календаря (владелец или участник)
 * + его задачи с привязкой к дню.
 *
 * Скоупинг обязателен: планнер персональный, у каждого из 56 сотрудников
 * свои события, и чужие он видеть не должен.
 *
 * Дедупликация: встречи собственников существуют и как события календаря
 * (302–330, их завели вручную), и как вхождения серии №1 (rdates сняты с
 * тех же событий). Совпадение по точному startAt + секции считаем одним
 * и тем же — показываем вхождение (у него смысловой тип и напоминания).
 */

import { prisma } from '@planner/db';

import { keyToUtcEnd, keyToUtcStart, type DayKey } from './msk.js';

export type ItemKind = 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK' | 'EVENT';

export interface AgendaItem {
  id: string;
  kind: ItemKind;
  title: string;
  startAt: Date;
  endAt: Date;
  isAllDay: boolean;
  location: string | null;
  /** 'series' — наше правило, 'bitrix' — зеркало календаря. */
  source: 'series' | 'bitrix';
  /** Статус вхождения правила; у событий календаря отсутствует. */
  status?: 'PLANNED' | 'MOVED' | 'DONE' | 'SKIPPED';
  occurrenceId?: string;
  seriesId?: string;
  bitrixEventId?: number;
}

import { dedupeEventCopies, groupDuplicates } from './dedup.js';

export { dedupeEventCopies };

export async function itemsForRange(
  ownerId: number,
  from: Date,
  to: Date,
): Promise<AgendaItem[]> {
  const [occurrences, events] = await Promise.all([
    prisma.occurrence.findMany({
      where: {
        startAt: { gte: from, lt: to },
        status: { in: ['PLANNED', 'MOVED', 'DONE'] },
        series: { ownerId },
      },
      include: {
        series: { select: { id: true, title: true, kind: true, location: true, bitrixSectionId: true } },
      },
      orderBy: { startAt: 'asc' },
    }),
    prisma.calendarEventMirror.findMany({
      where: {
        startAt: { gte: from, lt: to },
        deletedAt: null,
        OR: [{ ownerId }, { attendeeIds: { has: ownerId } }],
      },
      orderBy: { startAt: 'asc' },
    }),
  ]);

  const occupied = new Set(
    occurrences.map((o) => `${o.series.bitrixSectionId ?? ''}@${o.startAt.getTime()}`),
  );

  const items: AgendaItem[] = occurrences.map((o) => ({
    id: `occ-${o.id}`,
    kind: o.series.kind,
    title: o.titleOverride ?? o.series.title,
    startAt: o.startAt,
    endAt: o.endAt,
    isAllDay: false,
    location: o.series.location,
    source: 'series',
    status: o.status as AgendaItem['status'],
    occurrenceId: o.id,
    seriesId: o.series.id,
  }));

  for (const e of dedupeEventCopies(events, ownerId)) {
    if (occupied.has(`${e.sectionId}@${e.startAt.getTime()}`)) continue;
    items.push({
      id: `ev-${e.bitrixId}`,
      kind: 'EVENT',
      title: e.name,
      startAt: e.startAt,
      endAt: e.endAt,
      isAllDay: e.isAllDay,
      location: e.location,
      source: 'bitrix',
      bitrixEventId: e.bitrixId,
    });
  }

  return items.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

export async function itemsForDay(ownerId: number, key: DayKey): Promise<AgendaItem[]> {
  return itemsForRange(ownerId, keyToUtcStart(key), keyToUtcEnd(key));
}

/**
 * Задачи дня пользователя: запланированные им на день (TaskPlan) +
 * его задачи с дедлайном в этот день. Дедуп по id, запланированные первыми.
 */
export async function tasksForDay(ownerId: number, key: DayKey) {
  const from = keyToUtcStart(key);
  const to = keyToUtcEnd(key);
  const date = new Date(`${key}T00:00:00.000Z`);

  const [planned, byDeadline] = await Promise.all([
    prisma.taskPlan.findMany({
      where: { ownerId, date, task: { deletedAt: null } },
      orderBy: { sortOrder: 'asc' },
      include: { task: true },
    }),
    prisma.taskMirror.findMany({
      where: {
        deletedAt: null,
        deadline: { gte: from, lt: to },
        OR: [{ responsibleId: ownerId }, { accompliceIds: { has: ownerId } }],
      },
      orderBy: [{ status: 'asc' }, { deadline: 'asc' }],
    }),
  ]);

  const seen = new Set<number>();
  const result = [];
  for (const p of planned) {
    seen.add(p.task.bitrixId);
    result.push(p.task);
  }
  for (const t of byDeadline) {
    if (!seen.has(t.bitrixId)) result.push(t);
  }

  // Задача-«рассылка» (копии на нескольких людей) — одной строкой:
  // предпочитаем копию самого пользователя, чтобы галочка закрывала её.
  return groupDuplicates(result).map((g) => {
    const own = g.copies.find((c) => c.responsibleId === ownerId && c.status !== 5);
    return Object.assign(own ?? g.main, { duplicatesCount: g.copies.length });
  });
}

/** Напоминания пользователя, запланированные на день. */
export async function remindersForDay(ownerId: number, key: DayKey) {
  return prisma.reminderJob.findMany({
    where: {
      recipientId: ownerId,
      fireAt: { gte: keyToUtcStart(key), lt: keyToUtcEnd(key) },
      status: { in: ['PENDING', 'SENT', 'ACKED'] },
    },
    orderBy: { fireAt: 'asc' },
  });
}

/** Счистить разметку Битрикса из текста напоминания для показа в вебе. */
export function stripBitrixMarkup(s: string): string {
  return s
    .replace(/\[\/?(B|I|U)\]/gi, '')
    .replace(/\[URL=[^\]]*\]/gi, '')
    .replace(/\[\/URL\]/gi, '')
    .replace(/\n+/g, ' · ');
}

/** Цвет-токен по смыслу события — одна точка маппинга. */
export function kindColorVar(kind: ItemKind): string {
  switch (kind) {
    case 'MEETING':
      return 'var(--color-meeting)';
    case 'REPORT':
      return 'var(--color-report)';
    case 'RITUAL':
      return 'var(--color-ritual)';
    case 'CHECK':
      return 'var(--color-ritual)';
    case 'EVENT':
      return 'var(--color-surface-alt)';
  }
}

export const KIND_LABEL: Record<ItemKind, string> = {
  MEETING: 'встреча',
  REPORT: 'отчёт',
  RITUAL: 'ритуал',
  CHECK: 'контроль',
  EVENT: 'календарь',
};
