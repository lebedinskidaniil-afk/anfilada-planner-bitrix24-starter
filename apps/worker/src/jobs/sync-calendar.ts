

import {
  hasRecurrence,
  parseCalendarDate,
  toBool,
  toInt,
  type BitrixCalendarEvent,
} from '@planner/bitrix';
import { Prisma, prisma } from '@planner/db';

import { bitrix } from '../bitrix.js';

const WINDOW_BACK_DAYS = 60;
const WINDOW_FORWARD_DAYS = 400;

export interface SyncCalendarStats {
  sections: number;
  events: number;
  markedDeleted: number;
}

/** Максимум владельцев за тик — страховка от разрастания нагрузки. */
const MAX_OWNERS = 60;

export async function runSyncCalendarTick(now = new Date()): Promise<SyncCalendarStats> {
  // Зеркалим календари всех, кто реально пользуется планнером: токены

  const [auths, sessions] = await Promise.all([
    prisma.bitrixAuth.findMany({ select: { bitrixUserId: true } }),
    prisma.session.findMany({
      where: { expiresAt: { gt: now } },
      select: { bitrixUserId: true },
      distinct: ['bitrixUserId'],
    }),
  ]);
  let owners = [
    ...new Set([
      ...auths.map((a) => a.bitrixUserId),
      ...sessions.map((s) => s.bitrixUserId),
    ]),
  ];
  if (owners.length > MAX_OWNERS) {
    console.warn(`sync-calendar: владельцев ${owners.length}, обрезано до ${MAX_OWNERS}`);
    owners = owners.slice(0, MAX_OWNERS);
  }

  const stats: SyncCalendarStats = { sections: 0, events: 0, markedDeleted: 0 };

  const from = new Date(now.getTime() - WINDOW_BACK_DAYS * 86_400_000);
  const to = new Date(now.getTime() + WINDOW_FORWARD_DAYS * 86_400_000);

  for (const ownerId of owners) {
    // Вебхук (с ограниченными правами) может не иметь чтения чужой личной секции —
    // один запретный пользователь не должен ронять весь тик.
    try {
      await syncOwner(ownerId, from, to, now, stats);
    } catch (err) {
      await prisma.syncCursor.upsert({
        where: { entity: `calendar-owner:${ownerId}` },
        create: { entity: `calendar-owner:${ownerId}`, lastRunAt: now, lastError: (err as Error).message },
        update: { lastRunAt: now, lastError: (err as Error).message, errorCount: { increment: 1 } },
      });
    }
  }

  return stats;
}

async function syncOwner(
  ownerId: number,
  from: Date,
  to: Date,
  now: Date,
  stats: SyncCalendarStats,
): Promise<void> {
  const sections = await bitrix.calendar.getSections(ownerId);

  for (const s of sections) {
      const sectionId = toInt(s.ID);
      const data = {
        name: s.NAME,
        ownerId: toInt(s.OWNER_ID),
        calType: s.CAL_TYPE,
        color: s.COLOR ?? null,
        canWrite: Boolean(s.PERM?.add),
        isPrimary: s.CAL_TYPE === 'user' && toInt(s.OWNER_ID) === ownerId,
        lastSyncedAt: now,
      };
      await prisma.calendarSectionMirror.upsert({
        where: { bitrixId: sectionId },
        create: { bitrixId: sectionId, ...data },
        update: data,
      });
      stats.sections++;

      const events = await bitrix.calendar.getEvents({ ownerId, from, to, sectionId });
      const seen: number[] = [];
      for (const e of events) {
        await upsertEvent(e, sectionId, now);
        seen.push(toInt(e.ID));
        stats.events++;
      }

      // Событие было в окне, а теперь его нет — удалено на портале.
      const gone = await prisma.calendarEventMirror.updateMany({
        where: {
          sectionId,
          deletedAt: null,
          startAt: { gte: from, lte: to },
          bitrixId: { notIn: seen },
        },
        data: { deletedAt: now },
      });
      stats.markedDeleted += gone.count;

      await prisma.syncCursor.upsert({
        where: { entity: `calendar:${sectionId}` },
        create: {
          entity: `calendar:${sectionId}`,
          lastRunAt: now,
          lastSuccessAt: now,
          lastCount: events.length,
        },
        update: { lastRunAt: now, lastSuccessAt: now, lastCount: events.length, lastError: null },
      });
  }
}

/* ------------------------------------------------------------------ */

async function upsertEvent(
  e: BitrixCalendarEvent,
  sectionId: number,
  now: Date,
): Promise<void> {
  // Портал отдаёт DD.MM.YYYY HH:mm:ss без зоны — зона лежит рядом в TZ_FROM.
  // Если есть готовые UTC-метки, они надёжнее парсинга.
  const tz = e.TZ_FROM || 'Europe/Moscow';
  const startAt = e.DATE_FROM_TS_UTC
    ? new Date(e.DATE_FROM_TS_UTC * 1000)
    : parseCalendarDate(e.DATE_FROM, tz);
  const endAt = e.DATE_TO_TS_UTC
    ? new Date(e.DATE_TO_TS_UTC * 1000)
    : parseCalendarDate(e.DATE_TO, tz);

  const recurring = hasRecurrence(e);
  const data: Omit<Prisma.CalendarEventMirrorUncheckedCreateInput, 'bitrixId'> = {
    parentId: e.PARENT_ID ? toInt(e.PARENT_ID) : null,
    name: e.NAME,
    description: e.DESCRIPTION || null,
    startAt,
    endAt,
    isAllDay: e.SKIP_TIME === 'Y',
    timeZone: tz,
    sectionId,
    ownerId: e.OWNER_ID ? toInt(e.OWNER_ID) : null,
    location: e.LOCATION || null,
    color: e.COLOR || null,
    accessibility: e.ACCESSIBILITY ?? null,
    importance: e.IMPORTANCE ?? null,
    rruleRaw: recurring ? (e.RRULE as Prisma.InputJsonValue) : Prisma.JsonNull,
    hasRecurrence: recurring,
    attendeeIds: (e.ATTENDEE_LIST ?? []).map((a) => toInt(a.id)).filter((x) => x > 0),
    isMeeting: toBool(e.IS_MEETING),
    lastSyncedAt: now,
    deletedAt: null,
  };

  await prisma.calendarEventMirror.upsert({
    where: { bitrixId: toInt(e.ID) },
    create: { bitrixId: toInt(e.ID), ...data },
    update: data,
  });
}
