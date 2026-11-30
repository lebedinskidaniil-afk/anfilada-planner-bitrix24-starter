import { isWorkingKey, reportDueAt } from './coordination-calendar.js';
import { dateToKey, shiftKey, type DayKey } from './msk.js';

export interface SummaryInput {
  plans: { key: DayKey; intention: string | null; reportAt: Date | null; reportText: string | null; automatic?: boolean }[];
  items: { key: DayKey; original: DayKey | null; done: boolean; cancelled: boolean }[];
  holidays: Map<DayKey, boolean>;
}

export function summarizeCoordination(from: DayKey, through: DayKey, input: SummaryInput, now: Date) {
  const plans = new Map(input.plans.map((plan) => [plan.key, plan]));
  const planned = new Set(input.plans.filter((plan) => plan.intention?.trim()).map((plan) => plan.key));
  const open = new Set<DayKey>();
  let tasks = 0;
  let done = 0;
  let moved = 0;
  for (const item of input.items) {
    if (item.original && item.original >= from && item.original <= through) {
      planned.add(item.original);
      if (item.original !== item.key) moved++;
    }
    if (item.key < from || item.key > through) continue;
    planned.add(item.key);
    if (item.cancelled) continue;
    tasks++;
    if (item.done) done++;
    else open.add(item.key);
  }

  let workdays = 0;
  let daysWithPlan = 0;
  let due = 0;
  let submitted = 0;
  let onTime = 0;
  let complete = 0;
  let automatic = 0;
  for (let key = from; key <= through; key = shiftKey(key, 1)) {
    if (!isWorkingKey(key, input.holidays)) continue;
    workdays++;
    if (planned.has(key)) daysWithPlan++;
    const deadline = reportDueAt(key, input.holidays);
    if (now < deadline) continue;
    due++;
    const plan = plans.get(key);
    if (!plan?.reportAt) continue;
    submitted++;
    if (plan.automatic) automatic++;
    if (plan.reportAt <= deadline) onTime++;
    if (planned.has(key) && plan.reportText?.trim() && !open.has(key)) complete++;
  }
  return { from, through, daysWithPlan, workdays, done, tasks, moved, onTime, due, submitted, complete, automatic };
}

export function summaryDates(anchor: DayKey, now: Date) {
  const today = dateToKey(now);
  const through = anchor < today ? anchor : shiftKey(today, -1);
  return { from: shiftKey(through, -6), through };
}

export type PersonCoordinationSummary = ReturnType<typeof summarizeCoordination>;
