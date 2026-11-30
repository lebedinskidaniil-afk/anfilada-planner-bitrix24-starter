/**
 * Математика Ганта — чистые функции без Prisma и React (покрыты тестами).
 *
 * Реальность данных портала: лишь у четверти открытых задач есть обе
 * плановые даты, зато у части задач есть дедлайн или родитель. Поэтому бар
 * синтезируется каскадом: плановые даты → от дедлайна → «без сроков».
 * В датах встречается заглушка 9999-12-30 — клампится в null до любой
 * математики, иначе ось растягивается на тысячелетия.
 */

import { dateToKey, keyParts, shiftKey, weekStartKey, type DayKey } from './msk.js';

export interface GanttTaskLike {
  startDatePlan: Date | null;
  endDatePlan: Date | null;
  deadline: Date | null;
  createdDate: Date | null;
}

export interface GanttBar {
  start: DayKey;
  end: DayKey;
  /** Бар восстановлен от дедлайна, а не из плановых дат. */
  synthesized: boolean;
  /** Ромб-веха на дедлайне. */
  milestone?: DayKey;
}

/** Заглушки Битрикса «без даты» (9999-12-30 и подобные) → null. */
export function clampSentinel(d: Date | null): Date | null {
  if (!d) return null;
  return d.getUTCFullYear() >= 2100 ? null : d;
}

const DAY_MS = 86_400_000;

function daysBetween(a: DayKey, b: DayKey): number {
  const pa = keyParts(a);
  const pb = keyParts(b);
  return Math.round(
    (Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY_MS,
  );
}

export function synthesizeBar(t: GanttTaskLike, today: DayKey): GanttBar | null {
  const start = clampSentinel(t.startDatePlan);
  const end = clampSentinel(t.endDatePlan);
  const deadline = clampSentinel(t.deadline);
  const created = clampSentinel(t.createdDate);

  if (start && end && end >= start) {
    return {
      start: dateToKey(start),
      end: dateToKey(end),
      synthesized: false,
      ...(deadline ? { milestone: dateToKey(deadline) } : {}),
    };
  }

  if (deadline) {
    const endKey = dateToKey(deadline);
    const earliest = shiftKey(endKey, -30);
    let startKey = created ? dateToKey(created) : shiftKey(endKey, -14);
    if (daysBetween(earliest, startKey) < 0) startKey = earliest;
    if (daysBetween(startKey, endKey) < 0) startKey = endKey;
    return { start: startKey, end: endKey, synthesized: true, milestone: endKey };
  }

  return null;
}

export interface GanttWindow {
  from: DayKey;
  to: DayKey;
  days: number;
}

/**
 * Окно оси: охватывает бары, но не раздувается — максимум месяц назад и
 * три вперёд; начало прижато к понедельнику, чтобы полосы выходных в
 * repeating-gradient легли точно.
 */
export function ganttWindow(bars: readonly GanttBar[], today: DayKey): GanttWindow {
  let minStart = today;
  let maxEnd = today;
  for (const b of bars) {
    if (daysBetween(b.start, minStart) > 0) minStart = b.start;
    if (daysBetween(maxEnd, b.end) > 0) maxEnd = b.end;
  }
  let from = daysBetween(minStart, shiftKey(today, -7)) > 0 ? minStart : shiftKey(today, -7);
  const earliest = shiftKey(today, -30);
  if (daysBetween(earliest, from) < 0) from = earliest;
  from = weekStartKey(from);

  let to = daysBetween(shiftKey(today, 60), maxEnd) > 0 ? maxEnd : shiftKey(today, 60);
  const latest = shiftKey(today, 90);
  if (daysBetween(to, latest) < 0) to = latest; // to > latest? кламп
  if (daysBetween(latest, to) > 0) to = latest;

  return { from, to, days: daysBetween(from, to) + 1 };
}

/** Индекс дня в окне (0-based); за границами — кламп в края. */
export function dayIndex(window: GanttWindow, key: DayKey): number {
  const i = daysBetween(window.from, key);
  return Math.max(0, Math.min(window.days - 1, i));
}

export interface GanttNode<T> {
  task: T;
  children: T[];
}

/**
 * Иерархия по parentId внутри отфильтрованного набора: задача с родителем
 * вне набора считается корневой (иначе потерялась бы).
 */
export function buildTree<T extends { bitrixId: number; parentId: number | null }>(
  tasks: readonly T[],
): GanttNode<T>[] {
  const byId = new Set(tasks.map((t) => t.bitrixId));
  const childrenOf = new Map<number, T[]>();
  const roots: T[] = [];
  for (const t of tasks) {
    if (t.parentId && byId.has(t.parentId)) {
      if (!childrenOf.has(t.parentId)) childrenOf.set(t.parentId, []);
      childrenOf.get(t.parentId)!.push(t);
    } else {
      roots.push(t);
    }
  }
  return roots.map((task) => ({ task, children: childrenOf.get(task.bitrixId) ?? [] }));
}

/** Пролёт родителя без собственных дат — по крайним датам детей. */
export function parentSpan(childBars: readonly GanttBar[]): GanttBar | null {
  if (childBars.length === 0) return null;
  let start = childBars[0]!.start;
  let end = childBars[0]!.end;
  for (const b of childBars) {
    if (daysBetween(b.start, start) > 0) start = b.start;
    if (daysBetween(end, b.end) > 0) end = b.end;
  }
  return { start, end, synthesized: true };
}
