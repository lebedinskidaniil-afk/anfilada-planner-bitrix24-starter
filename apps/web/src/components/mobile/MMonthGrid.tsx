'use client';

/**
 * Мобильная месячная сетка: 7×N, число + точки, листание месяцев,
 * выбранный день подсвечен. Содержимое выбранного дня рендерит родитель.
 */

import type { ReactNode } from 'react';

import { Icons, line } from './ui.js';

export interface MonthMeta {
  ym: string;
  today: string;
  weeks: string[][];
}

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

export function shiftYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export function MMonthGrid({
  meta,
  selected,
  onSelect,
  onYm,
  dots,
}: {
  meta: MonthMeta;
  selected: string | null;
  onSelect: (key: string) => void;
  onYm: (ym: string) => void;
  /** Точки дня: вернуть до 3 маленьких ReactNode (цветные квадратики). */
  dots: (key: string) => ReactNode;
}) {
  const [, monthNum] = meta.ym.split('-').map(Number) as [number, number];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" aria-label="Пред. месяц" onClick={() => onYm(shiftYm(meta.ym, -1))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.back()}
        </button>
        <span style={{ flex: 1, textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700 }}>
          {MONTHS[monthNum - 1]} {meta.ym.slice(0, 4)}
        </span>
        <button type="button" aria-label="След. месяц" onClick={() => onYm(shiftYm(meta.ym, 1))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.fwd()}
        </button>
      </div>

      <div style={{ border: '2px solid var(--color-border)', background: 'var(--color-surface)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', background: 'var(--color-ink)' }}>
          {WD.map((d) => (
            <span key={d} style={{ textAlign: 'center', fontSize: 9, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-bg)', padding: '4px 0' }}>
              {d}
            </span>
          ))}
        </div>
        {meta.weeks.map((week, wi) => (
          <div key={wi} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderTop: wi > 0 ? '1px solid var(--color-grid-line)' : undefined }}>
            {week.map((k, di) => {
              const inMonth = Number(k.slice(5, 7)) === monthNum;
              const isToday = k === meta.today;
              const isSel = k === selected;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => onSelect(k)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 2,
                    padding: '5px 0 6px 0',
                    minHeight: 46,
                    border: 0,
                    borderLeft: di > 0 ? '1px solid var(--color-grid-line)' : undefined,
                    background: isSel ? 'var(--color-task)' : di >= 5 ? 'var(--color-nonworking)' : 'transparent',
                    opacity: inMonth ? 1 : 0.4,
                    fontFamily: 'inherit',
                    ...(isSel ? { outline: '2px solid var(--color-border)', outlineOffset: -2 } : {}),
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums', ...(isToday ? { background: 'var(--color-meeting)', border: '1px solid var(--color-border)', padding: '0 4px' } : {}) }}>
                    {Number(k.slice(8))}
                  </span>
                  <span style={{ display: 'flex', gap: 2, height: 6 }}>{dots(k)}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Dot({ color }: { color: string }) {
  return <span style={{ width: 6, height: 6, background: color, border: '1px solid var(--color-border)', display: 'inline-block' }} />;
}
