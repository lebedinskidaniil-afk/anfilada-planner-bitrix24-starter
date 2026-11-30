/** Навигация по датам: ← сегодня → и прыжок на любую дату. */

import Link from 'next/link';
import { redirect } from 'next/navigation';

export function DateNav({
  base,
  prevKey,
  nextKey,
  title,
  isToday,
  suffix = '',
  monthMode,
}: {
  /** /day, /week, /month, /tasks/calendar, … */
  base: string;
  prevKey: string;
  nextKey: string;
  title: string;
  isToday: boolean;
  /** Строка запроса (?f=…), сохраняемая при навигации. */
  suffix?: string;
  /** Ключи — месяцы YYYY-MM (по умолчанию угадывается по base='/month'). */
  monthMode?: boolean;
}) {
  const isMonth = monthMode ?? base === '/month';
  const btn =
    'brutal-press inline-flex h-9 items-center px-3 text-sm font-bold select-none';
  const btnStyle = {
    border: 'var(--border-width-thin) solid var(--color-border)',
    background: 'var(--color-surface)',
    boxShadow: 'var(--shadow-sm)',
  } as const;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <div className="flex gap-2">
        <Link className={btn} style={btnStyle} href={`${base}/${prevKey}${suffix}`} aria-label="Назад">
          ←
        </Link>
        <Link className={btn} style={btnStyle} href={`${base}${suffix}`}>
          сегодня
        </Link>
        <Link className={btn} style={btnStyle} href={`${base}/${nextKey}${suffix}`} aria-label="Вперёд">
          →
        </Link>
      </div>
      <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
        {title}
        {isToday && (
          <span
            className="brutal-caps ml-3 inline-block px-2 py-0.5 align-middle"
            style={{ background: 'var(--color-done)', color: 'var(--color-on-accent)', border: 'var(--border-width-thin) solid var(--color-border)' }}
          >
            сегодня
          </span>
        )}
      </h1>

      {/* Прыжок на дату: месяц принимает YYYY-MM, остальные — YYYY-MM-DD */}
      <form
        className="ml-auto"
        action={async (fd: FormData) => {
          'use server';
          const d = String(fd.get('d') ?? '');
          if (!/^\d{4}-\d{2}(-\d{2})?$/.test(d)) return;
          redirect(`${base}/${isMonth ? d.slice(0, 7) : d}${suffix}`);
        }}
      >
        <input type="date" name="d" aria-label="Перейти к дате" className="input-brutal" />
        <button className={`${btn} btn-brutal ml-2`} style={{ boxShadow: 'var(--shadow-sm)' }}>
          перейти
        </button>
      </form>
    </div>
  );
}
