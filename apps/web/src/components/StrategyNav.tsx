/**
 * Шапка раздела «Стратегический офис» с внутренним меню: Доска, Календарь
 * (нарочно заметный — заказчик просил, чтобы его было легко нажать), Гант.
 * Используется на всех страницах раздела.
 */

import Link from 'next/link';

import { BoardIcon, CalendarIcon, GanttIcon } from './icons.js';

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;

export function StrategyNav({ active }: { active: 'board' | 'calendar' | 'card' }) {
  const tab = (isActive: boolean, accent?: string) =>
    ({
      ...thin,
      background: isActive ? 'var(--color-ink)' : (accent ?? 'var(--color-surface)'),
      color: isActive ? 'var(--color-bg)' : 'var(--color-ink)',
      boxShadow: 'var(--shadow-sm)',
    }) as const;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Link href="/strategy" className="flex items-baseline gap-2">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          🧭 Стратегический офис
        </h1>
      </Link>

      <nav className="flex flex-wrap items-center gap-2">
        <Link
          href="/strategy"
          className="brutal-press flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold"
          style={tab(active === 'board')}
        >
          <BoardIcon /> доска
        </Link>
        <Link
          href="/strategy/calendar"
          className="brutal-press flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-bold"
          style={tab(active === 'calendar', 'var(--color-meeting)')}
        >
          <CalendarIcon size={18} /> календарь
        </Link>
        <Link
          href="/tasks/gantt?f=strategy"
          className="brutal-press flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold"
          style={tab(false)}
        >
          <GanttIcon /> Гант
        </Link>
      </nav>
    </div>
  );
}
