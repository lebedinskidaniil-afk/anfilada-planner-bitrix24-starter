/**
 * Переиспользуемая месячная сетка (серверный компонент): шапка-инверсия,
 * затемнённые выходные, бейдж «сегодня», «+N» на переполнении. Плашки —
 * ссылки с цветовой меткой слева; подходит для календаря задач по
 * дедлайнам и календаря Стратегического офиса. Сетка дня (/month) живёт
 * отдельно — там внутри ячеек формы.
 */

import Link from 'next/link';

import { HoverCard } from './HoverCard.js';
import {
  isoWeekdayOfKey,
  keyParts,
  monthMatrix,
  todayKey,
  type DayKey,
} from '../lib/msk.js';

/** Укрупнённая карточка для всплывающего окна при наведении. */
export interface ChipPreview {
  title: string;
  rows: Array<{ label: string; value: string; alert?: boolean }>;
  /** Многострочный текст (описание), сервер сам обрезает. */
  text?: string;
}

export interface CalendarChip {
  key: string;
  label: string;
  href?: string;
  /** Цвет левой метки (CSS-значение, обычно var(--color-…)). */
  color?: string;
  /** Зачёркнуто (выполнено). */
  strike?: boolean;
  /** Жирно (вехи). */
  bold?: boolean;
  title?: string;
  /** Есть превью — при наведении всплывает окно с деталями. */
  preview?: ChipPreview;
}

export function PreviewCard({ p, href }: { p: ChipPreview; href?: string }) {
  return (
    <div className="flex flex-col gap-1.5 p-3">
      <p className="text-sm leading-snug font-bold">{p.title}</p>
      {p.rows.map((r) => (
        <p key={r.label} className="flex gap-2 text-xs">
          <span className="brutal-caps w-26 shrink-0 opacity-50">{r.label}</span>
          <span
            className="min-w-0"
            style={r.alert ? { color: 'var(--color-overdue)', fontWeight: 700 } : undefined}
          >
            {r.value}
          </span>
        </p>
      ))}
      {p.text && (
        <p
          className="line-clamp-4 text-xs whitespace-pre-wrap opacity-80"
          style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)', paddingTop: 6 }}
        >
          {p.text}
        </p>
      )}
      {href && (
        <Link href={href} className="brutal-caps mt-0.5 underline opacity-70 hover:opacity-100">
          открыть →
        </Link>
      )}
    </div>
  );
}

const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

export function MonthCalendar({
  year,
  month,
  chipsByDay,
  maxChips = 4,
  dayHref,
}: {
  year: number;
  month: number;
  chipsByDay: Map<DayKey, CalendarChip[]>;
  maxChips?: number;
  /** Ссылка с числа дня; не задана — число не кликается. */
  dayHref?: (k: DayKey) => string;
}) {
  const today = todayKey();
  const weeks = monthMatrix(year, month).filter((w) => w.some((k) => keyParts(k).m === month));

  return (
    <div className="scroll-x">
      <div className="brutal-box min-w-[58rem] overflow-hidden">
        <div className="grid grid-cols-7" style={{ background: 'var(--color-ink)', color: 'var(--color-bg)' }}>
          {WEEKDAYS.map((d) => (
            <span key={d} className="brutal-caps px-2 py-1.5">
              {d}
            </span>
          ))}
        </div>

        {weeks.map((week, wi) => (
          <div
            key={wi}
            className="grid grid-cols-7"
            style={{ borderTop: wi > 0 ? 'var(--border-width-hair) solid var(--color-grid-line)' : undefined }}
          >
            {week.map((k, di) => {
              const inMonth = keyParts(k).m === month;
              const isToday = k === today;
              const isWeekend = isoWeekdayOfKey(k) >= 5;
              const chips = chipsByDay.get(k) ?? [];
              const extra = chips.length - maxChips;
              const num = (
                <span
                  className="tabular self-start px-1 text-sm font-bold"
                  style={isToday ? { background: 'var(--color-meeting)', border: 'var(--border-width-hair) solid var(--color-border)' } : undefined}
                >
                  {Number(k.slice(8))}
                </span>
              );
              return (
                <div
                  key={k}
                  className="flex min-h-28 flex-col gap-1 p-1.5"
                  style={{
                    borderLeft: di > 0 ? 'var(--border-width-hair) solid var(--color-grid-line)' : undefined,
                    background: isWeekend ? 'var(--color-nonworking)' : 'var(--color-surface)',
                    opacity: inMonth ? 1 : 0.45,
                    ...(isToday
                      ? { outline: 'var(--border-width) solid var(--color-border)', outlineOffset: '-3px', zIndex: 1 }
                      : {}),
                  }}
                >
                  {dayHref ? (
                    <Link href={dayHref(k)} className="self-start hover:underline">
                      {num}
                    </Link>
                  ) : (
                    num
                  )}

                  {chips.slice(0, maxChips).map((c) => {
                    const inner = (
                      <>
                        <span
                          className="truncate"
                          style={c.strike ? { textDecoration: 'line-through', opacity: 0.55 } : undefined}
                        >
                          {c.strike && '✓ '}
                          {c.label}
                        </span>
                      </>
                    );
                    const style = {
                      background: 'var(--color-surface)',
                      border: 'var(--border-width-hair) solid var(--color-grid-line)',
                      borderLeft: `4px solid ${c.color ?? 'var(--color-grid-line-strong)'}`,
                      ...(c.bold ? { fontWeight: 700 } : {}),
                    } as const;
                    const cls = 'flex items-baseline gap-1 truncate px-1 py-0.5 text-[11px] leading-snug';
                    const chip = c.href ? (
                      <Link href={c.href} className={`${cls} hover:underline`} style={style} title={c.preview ? undefined : (c.title ?? c.label)}>
                        {inner}
                      </Link>
                    ) : (
                      <span className={cls} style={style} title={c.preview ? undefined : (c.title ?? c.label)}>
                        {inner}
                      </span>
                    );
                    return c.preview ? (
                      <HoverCard key={c.key} card={<PreviewCard p={c.preview} href={c.href} />}>
                        {chip}
                      </HoverCard>
                    ) : (
                      <span key={c.key} className="block min-w-0">
                        {chip}
                      </span>
                    );
                  })}
                  {extra > 0 &&
                    (dayHref ? (
                      <Link href={dayHref(k)} className="brutal-caps px-1 opacity-60 hover:opacity-100 hover:underline">
                        +{extra}
                      </Link>
                    ) : (
                      <span className="brutal-caps px-1 opacity-60">+{extra}</span>
                    ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
