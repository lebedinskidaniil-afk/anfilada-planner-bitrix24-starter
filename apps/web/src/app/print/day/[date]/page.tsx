/**
 * Печатная форма дня (A4) — то, что раньше Насте приходилось собирать руками.
 *
 * Структура: главное на день → ПЛАН СПИСКОМ (чекбоксы под ручку; время
 * только у пунктов, где оно есть) → события по времени → задачи → линейки
 * для заметок. Печать: Ctrl+P из браузера, стили print.css.
 */

import { notFound } from 'next/navigation';
import { prisma } from '@planner/db';

import { requireUserId } from '../../../../lib/auth.js';
import { itemsForDay, tasksForDay, KIND_LABEL } from '../../../../lib/events.js';
import { fmtDayTitle, fmtTime } from '../../../../lib/msk.js';
import { opListPlanItems } from '../../../../lib/planner-ops.js';

export const dynamic = 'force-dynamic';

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const mm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export default async function PrintDay({ params }: { params: Promise<{ date: string }> }) {
  const ownerId = await requireUserId();
  const { date } = await params;
  if (!DAY_KEY_RE.test(date)) notFound();

  const [items, tasks, planItems, dayPlan, owner] = await Promise.all([
    itemsForDay(ownerId, date),
    tasksForDay(ownerId, date),
    opListPlanItems(ownerId, date),
    prisma.dayPlan.findUnique({
      where: { ownerId_date: { ownerId, date: new Date(`${date}T00:00:00.000Z`) } },
    }),
    prisma.bitrixUser.findUnique({
      where: { bitrixId: ownerId },
      select: { name: true, lastName: true },
    }),
  ]);

  const checkbox = (
    <span
      className="print-checkbox inline-block h-4 w-4 shrink-0"
      style={{ border: '2px solid var(--color-border)' }}
    />
  );

  return (
    <main className="print-sheet mx-auto max-w-2xl p-8">
      <header className="mb-5" style={{ borderBottom: 'var(--border-width) solid var(--color-border)' }}>
        <div className="flex items-baseline justify-between">
          <p className="brutal-caps">План на день</p>
          <p className="brutal-caps opacity-60">
            {owner ? `${owner.name} ${owner.lastName}` : ''}
          </p>
        </div>
        <h1 className="pb-2 text-2xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          {fmtDayTitle(date)}
        </h1>
      </header>

      {/* Главное на день */}
      <section className="print-block mb-5">
        <h2 className="brutal-caps mb-1">Главное на день</h2>
        {dayPlan?.intention ? (
          <p className="text-base font-semibold">{dayPlan.intention}</p>
        ) : (
          <div style={{ borderBottom: '1px solid var(--color-grid-line)', height: '1.6rem' }} />
        )}
      </section>

      {/* План списком — ядро формы */}
      <section className="print-block mb-5">
        <h2 className="brutal-caps mb-2">План</h2>
        <ul className="flex flex-col gap-2 text-sm">
          {planItems.map((p) => (
            <li key={p.id} className="task-row flex items-baseline gap-2">
              {checkbox}
              {p.minutes !== null && <time className="tabular font-bold">{mm(p.minutes)}</time>}
              <span className={p.isDone ? 'line-through opacity-60' : ''}>{p.text}</span>
            </li>
          ))}
          {/* Пустые строки — дописать ручкой */}
          {Array.from({ length: Math.max(0, 8 - planItems.length) }).map((_, i) => (
            <li key={`empty-${i}`} className="flex items-baseline gap-2">
              {checkbox}
              <span className="flex-1" style={{ borderBottom: '1px solid var(--color-grid-line)', height: '1.3rem' }} />
            </li>
          ))}
        </ul>
      </section>

      {/* События по времени */}
      <section className="print-block mb-5">
        <h2 className="brutal-caps mb-2">События по времени</h2>
        {items.length === 0 && <p className="text-sm opacity-60">Нет событий.</p>}
        <table className="w-full border-collapse text-sm">
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="event-card" data-kind={i.kind.toLowerCase()}>
                <td className="tabular w-24 py-1 align-top font-bold" style={{ borderBottom: '1px solid var(--color-grid-line)' }}>
                  {i.isAllDay ? 'весь день' : `${fmtTime(i.startAt)}–${fmtTime(i.endAt)}`}
                </td>
                <td className="py-1 align-top" style={{ borderBottom: '1px solid var(--color-grid-line)' }}>
                  <strong>{i.title}</strong>
                  <span className="ml-2 text-xs opacity-60">{KIND_LABEL[i.kind]}</span>
                  {i.location && <span className="ml-2 text-xs">{i.location}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Задачи дня */}
      <section className="print-block mb-5">
        <h2 className="brutal-caps mb-2">Задачи</h2>
        {tasks.length === 0 && <p className="text-sm opacity-60">Нет задач на день.</p>}
        <ul className="flex flex-col gap-1.5 text-sm">
          {tasks.map((t) => (
            <li key={t.bitrixId} className="task-row flex items-baseline gap-2">
              {checkbox}
              <span>{t.title}</span>
              {t.deadline && <time className="tabular text-xs opacity-70">до {fmtTime(t.deadline)}</time>}
            </li>
          ))}
        </ul>
      </section>

      {/* Заметки */}
      <section className="print-block">
        <h2 className="brutal-caps mb-2">Заметки</h2>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} style={{ borderBottom: '1px solid var(--color-grid-line)', height: '1.8rem' }} />
        ))}
      </section>
    </main>
  );
}
