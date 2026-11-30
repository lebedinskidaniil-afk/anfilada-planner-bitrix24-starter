/**
 * Вид «Неделя»: 7 колонок — события и личный план дня.
 *
 * Дизайн по фидбеку 23.10: плашки в едином спокойном стиле месяца (белые,
 * цветная метка слева), выполненные пункты плана свёрнуты в «сделано · N»
 * (именно они превращали колонки в кашу), сегодняшняя колонка светится
 * (.glow-today). Добавление записи: без времени — пункт плана, со
 * временем — событие в сетке часов.
 */

import Link from 'next/link';
import { prisma } from '@planner/db';

import {
  addPlanItem,
  completeOccurrence,
  skipOccurrence,
  togglePlanItem,
} from '../../../../lib/actions.js';
import { requireUserId } from '../../../../lib/auth.js';
import { itemsForRange, kindColorVar } from '../../../../lib/events.js';
import {
  dateToKey,
  fmtDayShort,
  fmtTime,
  isoWeekdayOfKey,
  keyToUtcEnd,
  keyToUtcStart,
  shiftKey,
  todayKey,
  weekdayShort,
  weekKeys,
  type DayKey,
} from '../../../../lib/msk.js';
import { DateNav } from '../../../../components/DateNav.js';
import { WeeklyEntryForms } from '../../../../components/WeeklyEntryForms.js';
import { coordinationCycle } from '../../../../lib/coordination-week.js';
import { coordinationWeeklyRows } from '../../../../lib/coordination-week-store.js';

export const dynamic = 'force-dynamic';

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;
const hairGrid = { border: 'var(--border-width-hair) solid var(--color-grid-line)' } as const;

export default async function WeekPage({ params }: { params: Promise<{ date?: string[] }> }) {
  const ownerId = await requireUserId();
  const { date } = await params;
  const raw = date?.[0];
  const anchor: DayKey = raw && DAY_KEY_RE.test(raw) ? raw : todayKey();
  const keys = weekKeys(anchor);
  const today = todayKey();

  const from = keyToUtcStart(keys[0]!);
  const to = keyToUtcEnd(keys[6]!);
  const cycle = coordinationCycle(anchor > today ? today : anchor);
  const [items, plans, planItems, weekly] = await Promise.all([
    itemsForRange(ownerId, from, to),
    // Личный план задач на 7 видимых дней; счёт в JS — окно крошечное.
    prisma.taskPlan.findMany({
      where: {
        ownerId,
        date: { gte: new Date(`${keys[0]}T00:00:00Z`), lte: new Date(`${keys[6]}T00:00:00Z`) },
        task: { status: { not: 5 }, deletedAt: null },
      },
      select: { date: true },
    }),
    prisma.dayPlanItem.findMany({
      where: {
        ownerId,
        date: { gte: new Date(`${keys[0]}T00:00:00Z`), lte: new Date(`${keys[6]}T00:00:00Z`) },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    coordinationWeeklyRows([ownerId], cycle.planStart),
  ]);

  const tasksByKey = new Map<string, number>();
  for (const p of plans) {
    const k = p.date.toISOString().slice(0, 10);
    tasksByKey.set(k, (tasksByKey.get(k) ?? 0) + 1);
  }
  const byDay = new Map<DayKey, typeof items>(keys.map((k) => [k, []]));
  for (const i of items) byDay.get(dateToKey(i.startAt))?.push(i);
  const planByDay = new Map<string, typeof planItems>(keys.map((k) => [k, []]));
  for (const p of planItems) planByDay.get(p.date.toISOString().slice(0, 10))?.push(p);

  return (
    <div>
      <DateNav
        base="/week"
        prevKey={shiftKey(anchor, -7)}
        nextKey={shiftKey(anchor, 7)}
        title={`Неделя ${fmtDayShort(keys[0]!)} — ${fmtDayShort(keys[6]!)}`}
        isToday={keys.includes(today)}
      />

      <WeeklyEntryForms key={`${ownerId}:${cycle.planStart}`} initial={weekly} />

      <div className="scroll-x pb-4">
        <div className="grid min-w-[62rem] grid-cols-7 gap-2">
          {keys.map((k) => {
            const isToday = k === today;
            const isWeekend = isoWeekdayOfKey(k) >= 5;
            const dayItems = byDay.get(k) ?? [];
            const dayPlan = planByDay.get(k) ?? [];
            const openPlan = dayPlan.filter((p) => !p.isDone && !p.cancelledAt);
            const donePlan = dayPlan.filter((p) => p.isDone && !p.cancelledAt);
            const nTasks = tasksByKey.get(k) ?? 0;
            return (
              <section
                key={k}
                className={`brutal-box-flat flex min-h-64 flex-col gap-1 p-2 ${isToday ? 'glow-today' : ''}`}
                style={{
                  background: isWeekend && !isToday ? 'var(--color-nonworking)' : 'var(--color-surface)',
                }}
              >
                {/* Шапка дня */}
                <Link href={`/day/${k}`} className="mb-1 flex items-baseline gap-2 hover:underline">
                  <span className="brutal-caps opacity-70">{weekdayShort(k)}</span>
                  <span
                    className="tabular px-1.5 text-lg font-bold"
                    style={isToday ? { background: 'var(--color-meeting)', ...hair } : undefined}
                  >
                    {Number(k.slice(8))}
                  </span>
                  {isToday && <span className="brutal-caps" style={{ color: 'var(--color-ink)' }}>сегодня</span>}
                  {nTasks > 0 && (
                    <span className="brutal-caps ml-auto px-1" style={{ background: 'var(--color-task)', ...hair }}>
                      {nTasks} зад
                    </span>
                  )}
                </Link>

                {/* События: белая плашка, цветная метка слева, время жирным */}
                {dayItems.map((i) => {
                  const done = i.status === 'DONE';
                  const actionable = i.source === 'series' && Boolean(i.occurrenceId) && !done;
                  return (
                    <div
                      key={i.id}
                      className="group relative px-1.5 py-1 text-xs leading-snug"
                      style={{
                        background: 'var(--color-surface)',
                        ...hairGrid,
                        borderLeft: `4px solid ${i.kind === 'EVENT' ? 'var(--color-grid-line-strong)' : kindColorVar(i.kind)}`,
                        ...(done ? { opacity: 0.5 } : {}),
                      }}
                      title={i.title}
                    >
                      {!i.isAllDay && <time className="tabular font-bold">{fmtTime(i.startAt)} </time>}
                      <span style={done ? { textDecoration: 'line-through' } : undefined}>
                        {done && '✓ '}
                        {i.title}
                      </span>
                      {actionable && (
                        <span className="hover-reveal absolute top-0.5 right-0.5 flex gap-0.5">
                          <form action={completeOccurrence.bind(null, i.occurrenceId!, k)}>
                            <button
                              title="Выполнено"
                              aria-label="Выполнено"
                              className="brutal-press flex h-4.5 w-4.5 items-center justify-center text-[10px] font-bold"
                              style={{ ...hair, background: 'var(--color-done)' }}
                            >
                              ✓
                            </button>
                          </form>
                          <form action={skipOccurrence.bind(null, i.occurrenceId!, k)}>
                            <button
                              title="Убрать из этого дня (серию не трогает)"
                              aria-label="Убрать из этого дня"
                              className="brutal-press flex h-4.5 w-4.5 items-center justify-center text-[10px] font-bold"
                              style={{ ...hair, background: 'var(--color-surface)' }}
                            >
                              ✕
                            </button>
                          </form>
                        </span>
                      )}
                    </div>
                  );
                })}

                {/* Открытые пункты плана */}
                {openPlan.length > 0 && (
                  <ul className="mt-1 flex flex-col gap-1">
                    {openPlan.map((p) => (
                      <li key={p.id} className="flex items-start gap-1.5 text-xs leading-snug">
                        <form action={togglePlanItem.bind(null, p.id, k)}>
                          <button
                            aria-label="Выполнено"
                            className="brutal-press mt-px flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                            style={{ ...hair, background: 'var(--color-surface)' }}
                          />
                        </form>
                        <span className="min-w-0 break-words">{p.text}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Выполненные — свёрнуты, чтобы не засорять колонку */}
                {donePlan.length > 0 && (
                  <details className="mt-1">
                    <summary className="brutal-caps cursor-pointer select-none opacity-50 hover:opacity-80">
                      ✓ сделано · {donePlan.length}
                    </summary>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {donePlan.map((p) => (
                        <li key={p.id} className="flex items-start gap-1.5 text-xs leading-snug opacity-50">
                          <form action={togglePlanItem.bind(null, p.id, k)}>
                            <button
                              aria-label="Вернуть"
                              title="Вернуть в работу"
                              className="brutal-press mt-px flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[9px] font-bold"
                              style={{ ...hair, background: 'var(--color-done)' }}
                            >
                              ✓
                            </button>
                          </form>
                          <span className="min-w-0 break-words line-through">{p.text}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {/* Добавление: без времени — пункт плана, со временем — событие */}
                <details className="mt-auto pt-1">
                  <summary className="brutal-caps cursor-pointer select-none opacity-40 hover:opacity-100">
                    + добавить
                  </summary>
                  <form
                    action={async (fd: FormData) => {
                      'use server';
                      const text = String(fd.get('text') ?? '').trim();
                      if (!text) return;
                      const time = String(fd.get('time') ?? '');
                      const m = /^(\d{1,2}):(\d{2})$/.exec(time);
                      await addPlanItem(k, text, m ? Number(m[1]) * 60 + Number(m[2]) : null);
                    }}
                    className="mt-1.5 flex flex-col gap-1"
                  >
                    <input
                      name="text"
                      required
                      placeholder="что сделать"
                      className="w-full px-1.5 py-1 text-xs"
                      style={{ ...hair, background: 'var(--color-surface-alt)' }}
                    />
                    <div className="flex gap-1">
                      <input type="time" name="time" className="min-w-0 flex-1 px-1 py-0.5 text-xs" style={hair} />
                      <button
                        className="brutal-press px-2 py-0.5 text-xs font-bold"
                        style={{ ...hair, background: 'var(--color-done)' }}
                      >
                        ок
                      </button>
                    </div>
                    <span className="text-[10px] opacity-50">со временем — встанет в сетку дня</span>
                  </form>
                </details>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
