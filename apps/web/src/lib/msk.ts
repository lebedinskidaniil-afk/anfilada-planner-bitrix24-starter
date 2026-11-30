

import {
  atLocalMinutes,
  getZonedParts,
  startOfLocalDay,
  toLocalDateKey,
  zonedTimeToUtc,
} from '@planner/core/timezone';

export const TZ = 'Europe/Moscow';

export type DayKey = string; // YYYY-MM-DD

export function todayKey(): DayKey {
  return toLocalDateKey(new Date(), TZ);
}

export function keyToUtcStart(key: DayKey): Date {
  return atLocalMinutes(key, 0, TZ);
}

export function keyToUtcEnd(key: DayKey): Date {
  // Начало следующего дня: конец суток с учётом возможного перевода часов.
  return shiftKeyToUtcStart(key, 1);
}

export function shiftKey(key: DayKey, days: number): DayKey {
  const [y, m, d] = key.split('-').map(Number);
  const noonUtc = new Date(Date.UTC(y!, m! - 1, d!, 12));
  noonUtc.setUTCDate(noonUtc.getUTCDate() + days);
  return toLocalDateKey(noonUtc, 'UTC');
}

function shiftKeyToUtcStart(key: DayKey, days: number): Date {
  return keyToUtcStart(shiftKey(key, days));
}

export function dateToKey(d: Date): DayKey {
  return toLocalDateKey(d, TZ);
}

/** Минуты от полуночи МСК — для позиционирования в сетке часов. */
export function minutesOfDay(d: Date): number {
  const p = getZonedParts(d, TZ);
  return p.hour * 60 + p.minute;
}

export function fmtTime(d: Date): string {
  const p = getZonedParts(d, TZ);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

const WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
export const MONTHS_NOM = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
];

/** 0 = понедельник … 6 = воскресенье. */
export function isoWeekdayOfKey(key: DayKey): number {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0=вс
  return (wd + 6) % 7;
}

export function keyParts(key: DayKey): { y: number; m: number; d: number } {
  const [y, m, d] = key.split('-').map(Number);
  return { y: y!, m: m!, d: d! };
}

/** «пятница, 16 октября» */
export function fmtDayTitle(key: DayKey): string {
  const { m, d } = keyParts(key);
  return `${WEEKDAYS_FULL[isoWeekdayOfKey(key)]}, ${d} ${MONTHS_GEN[m - 1]}`;
}

/** «16 окт» — короткая подпись. */
export function fmtDayShort(key: DayKey): string {
  const { m, d } = keyParts(key);
  return `${d} ${MONTHS_GEN[m - 1]!.slice(0, 3)}`;
}

export function weekdayShort(key: DayKey): string {
  return WEEKDAYS_SHORT[isoWeekdayOfKey(key)]!;
}

/** Понедельник недели, в которую входит день. */
export function weekStartKey(key: DayKey): DayKey {
  return shiftKey(key, -isoWeekdayOfKey(key));
}

/** Семь ключей недели, начиная с понедельника. */
export function weekKeys(anchor: DayKey): DayKey[] {
  const start = weekStartKey(anchor);
  return Array.from({ length: 7 }, (_, i) => shiftKey(start, i));
}

/** Матрица месяца: недели × 7 дней (с хвостами соседних месяцев). */
export function monthMatrix(year: number, month: number): DayKey[][] {
  const firstKey = `${year}-${String(month).padStart(2, '0')}-01`;
  let cursor = weekStartKey(firstKey);
  const weeks: DayKey[][] = [];
  do {
    const week = Array.from({ length: 7 }, (_, i) => shiftKey(cursor, i));
    weeks.push(week);
    cursor = shiftKey(cursor, 7);
  } while (keyParts(cursor).m === month && weeks.length < 6);
  return weeks;
}

/** Следующий UTC-инстант «день недели N в HH:MM МСК», строго в будущем. */
export function nextWeekdayAt(isoWeekday: number, minutes: number, from = new Date()): Date {
  let key = dateToKey(from);
  for (let i = 0; i < 8; i++) {
    if (isoWeekdayOfKey(key) === isoWeekday) {
      const at = atLocalMinutes(key, minutes, TZ);
      if (at > from) return at;
    }
    key = shiftKey(key, 1);
  }
  return atLocalMinutes(key, minutes, TZ);
}

/** Следующий UTC-инстант «N-е число в HH:MM МСК», строго в будущем. */
export function nextMonthdayAt(dayOfMonth: number, minutes: number, from = new Date()): Date {
  const p = getZonedParts(from, TZ);
  for (let add = 0; add < 3; add++) {
    const m0 = p.month - 1 + add;
    const y = p.year + Math.floor(m0 / 12);
    const m = (m0 % 12) + 1;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = Math.min(dayOfMonth, lastDay);
    const at = zonedTimeToUtc(
      { year: y, month: m, day: d, hour: Math.floor(minutes / 60), minute: minutes % 60, second: 0 },
      TZ,
    );
    if (at > from) return at;
  }
  return from;
}

export { atLocalMinutes, startOfLocalDay };
