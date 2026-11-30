

import {
  getUtcOffsetMinutes as coreUtcOffset,
  getZonedParts as coreZonedParts,
  zonedTimeToUtc as coreZonedToUtc,
} from '@planner/core';

const CALENDAR_DATE_RE =
  /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Разобрать календарную дату Битрикса в UTC-инстант.
 *
 * @param value строка вида `07.10.2026 14:00:00`
 * @param timeZone IANA-зона, в которой записано время (`TZ_FROM` события)
 */
export function parseCalendarDate(value: string, timeZone: string): Date {
  const m = CALENDAR_DATE_RE.exec(value.trim());
  if (!m) {
    throw new Error(`Не разобрана календарная дата Битрикса: "${value}"`);
  }
  const [, dd, mm, yyyy, hh = '00', min = '00', ss = '00'] = m;

  return coreZonedToUtc(
    {
      year: Number(yyyy),
      month: Number(mm),
      day: Number(dd),
      hour: Number(hh),
      minute: Number(min),
      second: Number(ss),
    },
    timeZone,
  );
}

/** Записать UTC-инстант в календарный формат Битрикса в нужной зоне. */
export function formatCalendarDate(date: Date, timeZone: string): string {
  const p = coreZonedParts(date, timeZone);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(p.day)}.${pad(p.month)}.${pad(p.year, 4)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** Формат `YYYY-MM-DD` для фильтров `calendar.event.get` (from/to). */
export function formatFilterDate(date: Date, timeZone = 'UTC'): string {
  const p = coreZonedParts(date, timeZone);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Разобрать дату задачи (ISO со смещением).
 *
 * Возвращает `null` для пустых значений — портал отдаёт `""`, `null` и
 * отсутствующее поле как взаимозаменяемые «нет даты».
 */
export function parseTaskDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('0000-00-00')) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Формат для записи даты в задачу. Битрикс принимает ISO со смещением. */
export function formatTaskDate(date: Date, timeZone: string): string {
  const p = coreZonedParts(date, timeZone);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const offset = coreUtcOffset(date, timeZone);
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}` +
    `T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/* ------------------------------------------------------------------ */
/*  Работа с зонами                                                    */
/* ------------------------------------------------------------------ */

// Сама таймзонная математика живёт в `@planner/core` — она нужна и движку
// напоминаний, и этому адаптеру. Здесь только форматы Битрикса.
export {
  getUtcOffsetMinutes,
  getZonedParts,
  zonedTimeToUtc,
} from '@planner/core';
export type { DateParts } from '@planner/core';
