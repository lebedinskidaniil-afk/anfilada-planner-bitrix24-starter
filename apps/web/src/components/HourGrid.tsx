/**
 * Почасовая сетка дня (серверный компонент — чистая разметка).
 *
 * Позиционирование абсолютное: минуты от полуночи × (--hour-height / 60).
 * Пересекающиеся события делят ширину колонками. На плашках своих событий
 * (source 'series') при наведении — ✓ «выполнено» и ✕ «убрать этот день»
 * (на тач-экранах видны всегда, см. .hover-reveal в globals.css).
 */

import { completeOccurrence, skipOccurrence } from '../lib/actions.js';
import { kindColorVar, type AgendaItem } from '../lib/events.js';
import { fmtTime, minutesOfDay } from '../lib/msk.js';
import type { DayKey } from '../lib/msk.js';

const DAY_START_H = 7;
const DAY_END_H = 22;

interface Placed {
  item: AgendaItem;
  top: number;
  height: number;
  col: number;
  cols: number;
}

function layout(items: AgendaItem[]): Placed[] {
  const timed = items
    .filter((i) => !i.isAllDay)
    .map((i) => {
      const startMin = Math.max(minutesOfDay(i.startAt), DAY_START_H * 60);
      const rawEnd = minutesOfDay(i.endAt);
      const endMin = Math.min(rawEnd <= startMin ? startMin + 30 : rawEnd, DAY_END_H * 60);
      return { i, startMin, endMin };
    })
    .filter((x) => x.endMin > DAY_START_H * 60 && x.startMin < DAY_END_H * 60)
    .sort((a, b) => a.startMin - b.startMin);

  // Жадная раскладка по колонкам внутри кластера пересечений.
  const placed: Placed[] = [];
  let cluster: Array<{ i: AgendaItem; startMin: number; endMin: number; col: number }> = [];
  let clusterEnd = -1;

  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) {
      placed.push({
        item: c.i,
        top: ((c.startMin - DAY_START_H * 60) / 60),
        height: (c.endMin - c.startMin) / 60,
        col: c.col,
        cols,
      });
    }
    cluster = [];
  };

  for (const x of timed) {
    if (cluster.length > 0 && x.startMin >= clusterEnd) flush();
    const busy = new Set(
      cluster.filter((c) => c.endMin > x.startMin).map((c) => c.col),
    );
    let col = 0;
    while (busy.has(col)) col++;
    cluster.push({ ...x, col });
    clusterEnd = Math.max(clusterEnd, x.endMin);
  }
  flush();
  return placed;
}

export function HourGrid({
  items,
  showNow,
  dayKey,
}: {
  items: AgendaItem[];
  showNow: boolean;
  /** Для ✓/✕ на плашках; без него кнопки не рендерятся. */
  dayKey?: DayKey;
}) {
  const hours = Array.from({ length: DAY_END_H - DAY_START_H }, (_, i) => DAY_START_H + i);
  const placed = layout(items);
  const nowMin = minutesOfDay(new Date());
  const nowVisible = showNow && nowMin >= DAY_START_H * 60 && nowMin <= DAY_END_H * 60;

  return (
    <div className="relative" style={{ height: `calc(var(--hour-height) * ${hours.length})` }}>
      {/* линии часов */}
      {hours.map((h, idx) => (
        <div
          key={h}
          className="absolute right-0 left-0 flex"
          style={{
            top: `calc(var(--hour-height) * ${idx})`,
            height: 'var(--hour-height)',
            borderTop: `var(--border-width-hair) solid var(--color-grid-line)`,
          }}
        >
          <time className="w-12 shrink-0 pt-0.5 pl-1 text-xs opacity-60">
            {String(h).padStart(2, '0')}:00
          </time>
        </div>
      ))}

      {/* линия «сейчас» */}
      {nowVisible && (
        <div
          className="pointer-events-none absolute right-0 left-10 z-20"
          style={{
            top: `calc(var(--hour-height) * ${(nowMin - DAY_START_H * 60) / 60})`,
            borderTop: '2px solid var(--color-now-line)',
          }}
        >
          <span
            className="tabular absolute -top-2.5 -left-1 px-1 text-xs font-bold"
            style={{ background: 'var(--color-now-line)', color: '#fff' }}
          >
            {fmtTime(new Date())}
          </span>
        </div>
      )}

      {/* события */}
      {placed.map(({ item, top, height, col, cols }) => {
        const done = item.status === 'DONE';
        const actionable = Boolean(dayKey && item.source === 'series' && item.occurrenceId);
        return (
          <div
            key={item.id}
            className="group absolute z-10 overflow-hidden px-2 py-1"
            style={{
              top: `calc(var(--hour-height) * ${top})`,
              height: `max(calc(var(--hour-height) * ${height} - 2px), 22px)`,
              left: `calc(3rem + (100% - 3rem) * ${col / cols})`,
              width: `calc((100% - 3rem) * ${1 / cols} - 4px)`,
              background: kindColorVar(item.kind),
              color: 'var(--color-on-accent)',
              border: 'var(--border-width-thin) solid var(--color-border)',
              boxShadow: 'var(--shadow-sm)',
              ...(done ? { opacity: 0.55 } : {}),
            }}
            title={item.title}
          >
            <div
              className="truncate pr-10 text-sm leading-tight font-bold"
              style={done ? { textDecoration: 'line-through' } : undefined}
            >
              {done && '✓ '}
              {item.title}
            </div>
            <time className="text-xs opacity-80">
              {fmtTime(item.startAt)}–{fmtTime(item.endAt)}
            </time>
            {item.location && <span className="ml-2 text-xs opacity-70">{item.location}</span>}

            {actionable && !done && (
              <div className="hover-reveal absolute top-0.5 right-0.5 flex gap-0.5">
                <form action={completeOccurrence.bind(null, item.occurrenceId!, dayKey!)}>
                  <button
                    title="Выполнено"
                    aria-label="Выполнено"
                    className="brutal-press flex h-5 w-5 items-center justify-center text-xs font-bold"
                    style={{
                      border: 'var(--border-width-thin) solid var(--color-border)',
                      background: 'var(--color-done)',
                    }}
                  >
                    ✓
                  </button>
                </form>
                <form action={skipOccurrence.bind(null, item.occurrenceId!, dayKey!)}>
                  <button
                    title="Убрать из этого дня (серию не трогает)"
                    aria-label="Убрать из этого дня"
                    className="brutal-press flex h-5 w-5 items-center justify-center text-xs font-bold"
                    style={{
                      border: 'var(--border-width-thin) solid var(--color-border)',
                      background: 'var(--color-surface)',
                    }}
                  >
                    ✕
                  </button>
                </form>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
