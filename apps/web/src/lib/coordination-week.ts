import { fmtDayShort, isoWeekdayOfKey, keyToUtcEnd, shiftKey, type DayKey } from './msk.js';
import type { ReportState } from './coordination-calendar.js';

export const WEEKLY_TEXT_LIMIT = 12000;
export type WeeklyKind = 'plan' | 'report';

export function shiftCoordinationCycle(start: DayKey, step: -1 | 1): DayKey {
  return shiftKey(start, step * 7);
}

export function coordinationCycle(day: DayKey) {
  const planStart = shiftKey(day, -((isoWeekdayOfKey(day) + 5) % 7));
  return {
    planStart,
    planEnd: shiftKey(planStart, 6),
    reportStart: shiftKey(planStart, -7),
    reportEnd: shiftKey(planStart, -1),
  };
}

export function isCoordinationCycle(value: unknown): value is DayKey {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && isoWeekdayOfKey(value) === 2;
}

export function weeklyRange(from: DayKey, to: DayKey): string {
  return `${fmtDayShort(from)} — ${fmtDayShort(to)}`;
}

export function weeklyStatus(cycle: DayKey, submitted: Date | null, now: Date): ReportState {
  const deadline = keyToUtcEnd(cycle);
  if (submitted) return submitted < deadline ? 'ontime' : 'late';
  return now < deadline ? 'pending' : 'none';
}

export const WEEKLY_STATUS_LABEL: Record<ReportState, string> = {
  ontime: 'Сдано вовремя',
  late: 'Сдано с опозданием',
  none: 'Не сдано',
  pending: 'Срок до конца среды',
};
