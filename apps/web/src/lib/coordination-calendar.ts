/** Чистая логика календаря отчётов (без БД — покрыта тестами):
 * рабочие дни, дедлайн сдачи 9:30 следующего рабочего, статусы. */

import { atLocalMinutes, isoWeekdayOfKey, shiftKey, TZ, type DayKey } from './msk.js';

const REPORT_DUE_MIN = 9 * 60 + 30; // 9:30 МСК

export function isWorkingKey(key: DayKey, overrides: Map<string, boolean>): boolean {
  const o = overrides.get(key);
  if (o !== undefined) return o;
  return isoWeekdayOfKey(key) < 5;
}

export const REPORT_LOOKBACK_DAYS = 31;

export function parseCoordinationDay(value: unknown): DayKey | null {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value >= '9999-11-01') return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function isCoordinationDay(key: DayKey, overrides: Map<string, boolean>): boolean {
  return isoWeekdayOfKey(key) < 5 && isWorkingKey(key, overrides);
}

export function coordinationWorkday(key: DayKey, direction: -1 | 1, overrides: Map<string, boolean>): DayKey | null {
  for (let offset = 1; offset <= REPORT_LOOKBACK_DAYS; offset++) {
    const candidate = shiftKey(key, direction * offset);
    if (isCoordinationDay(candidate, overrides)) return candidate;
  }
  return null;
}

export function coordinationDayDates(key: DayKey, overrides: Map<string, boolean>) {
  const planKey = isCoordinationDay(key, overrides) ? key
    : coordinationWorkday(key, 1, overrides) ?? shiftKey(key, 7 - isoWeekdayOfKey(key));
  const previousKey = coordinationWorkday(planKey, -1, overrides);
  return { planKey, reportKey: previousKey, previousKey, nextKey: coordinationWorkday(planKey, 1, overrides) };
}

export function previousWorkingKey(key: DayKey, overrides: Map<string, boolean>): DayKey | null {
  for (let i = 1; i <= REPORT_LOOKBACK_DAYS; i++) {
    const candidate = shiftKey(key, -i);
    if (isWorkingKey(candidate, overrides)) return candidate;
  }
  return null;
}

/** Следующий рабочий день после key (максимум +14, дальше сдаёмся на +1). */
export function nextWorkingKey(key: DayKey, overrides: Map<string, boolean>): DayKey {
  let k = shiftKey(key, 1);
  for (let i = 0; i < 14; i++) {
    if (isWorkingKey(k, overrides)) return k;
    k = shiftKey(k, 1);
  }
  return shiftKey(key, 1);
}

/** Дедлайн сдачи отчёта за день key. */
export function reportDueAt(key: DayKey, overrides: Map<string, boolean>): Date {
  return atLocalMinutes(nextWorkingKey(key, overrides), REPORT_DUE_MIN, TZ);
}

export type ReportState = 'none' | 'ontime' | 'late' | 'pending';

/** Состояние отчёта за день: pending — дедлайн ещё не наступил. */
export function reportState(
  key: DayKey,
  submittedAt: Date | null,
  overrides: Map<string, boolean>,
  now = new Date(),
): ReportState {
  const due = reportDueAt(key, overrides);
  if (submittedAt) return submittedAt <= due ? 'ontime' : 'late';
  return now > due ? 'none' : 'pending';
}
