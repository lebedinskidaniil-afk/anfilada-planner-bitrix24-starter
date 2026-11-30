import { groupHanging, hangingKey } from './coordination-hanging.js';
import { shiftKey, type DayKey } from './msk.js';

export const PLAN_OVERDUE_DAYS = 30;

export interface OverduePlanItem {
  id: string;
  text: string;
  day: DayKey;
  daysLate: number;
}

export interface PlanOverdueSource {
  id: string;
  text: string;
  date: Date;
  isDone: boolean;
  cancelledAt: Date | null;
  carriedFrom: Date | null;
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
// bfc… — строки переноса старой таблицы, в которой отсутствие отметки
// в одной ячейке само по себе ещё не доказывает долг.
const isImportedHistory = (item: PlanOverdueSource) => item.id.startsWith('bfc') && !item.carriedFrom;

export function collectOverduePlanItems(items: PlanOverdueSource[], today: DayKey): OverduePlanItem[] {
  const cutoff = shiftKey(today, -PLAN_OVERDUE_DAYS);
  const recent = items
    .map((item) => ({ item, day: dayOf(item.date) }))
    .filter(({ day }) => day >= cutoff && day <= today);
  const current = recent
    .filter(({ item, day }) => day < today && !item.isDone && !item.cancelledAt && !isImportedHistory(item));
  const open = new Map(current.map(({ item, day }) => [item.id, { item, day }]));

  if (recent.some(({ item }) => isImportedHistory(item))) {
    const latest = new Map<string, (typeof recent)[number]>();
    for (const row of recent) {
      const key = hangingKey(row.item.text);
      const previous = latest.get(key);
      if (!previous || previous.day <= row.day) latest.set(key, row);
    }
    const history = groupHanging(
      recent.map(({ item, day }) => ({
        text: item.text,
        date: day,
        done: item.isDone,
        cancelled: item.cancelledAt !== null,
      })),
      today,
    );
    for (const entry of history) {
      const row = latest.get(hangingKey(entry.text));
      if (row && entry.stale && isImportedHistory(row.item)) open.set(row.item.id, row);
    }
  }

  const todayMs = Date.parse(today + 'T00:00:00Z');
  return [...open.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ item, day }) => ({
      id: item.id,
      text: item.text,
      day,
      daysLate: Math.round((todayMs - item.date.getTime()) / 86_400_000),
    }));
}
