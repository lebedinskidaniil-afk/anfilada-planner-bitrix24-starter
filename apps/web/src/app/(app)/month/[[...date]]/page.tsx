/**
 * Вид «Месяц».
 *
 * Дизайн: события — белые полоски с толстой цветовой меткой слева
 * (смысловой цвет из токенов), а не сплошные плашки: месяц читается как
 * карта загрузки, не превращаясь в светофор. Выходные затемнены токеном
 * nonworking, сегодняшний день — жёлтый бейдж числа и жирная рамка.
 *
 * Ячейка — div (ссылка на день висит на числе): внутри живут формы —
 * добавление записи и ✓/✕ на своих событиях.
 */

import Link from 'next/link';

import { addPlanItem, completeOccurrence, skipOccurrence } from '../../../../lib/actions.js';
import { requireUserId } from '../../../../lib/auth.js';
import { itemsForRange, kindColorVar } from '../../../../lib/events.js';
import {
  dateToKey,
  fmtTime,
  isoWeekdayOfKey,
  keyParts,
  keyToUtcEnd,
  keyToUtcStart,
  monthMatrix,
  MONTHS_NOM,
  todayKey,
  type DayKey,
} from '../../../../lib/msk.js';
import { DateNav } from '../../../../components/DateNav.js';

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-\d{2}$/;
const MAX_CHIPS = 3;

const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

export default async function MonthPage({ params }: { params: Promise<{ date?: string[] }> }) {
  const ownerId = await requireUserId();
  const { date } = await params;
  const raw = date?.[0];
  const today = todayKey();
  const ym = raw && MONTH_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];

  // Хвостовые недели целиком из чужого месяца не показываем.
  const weeks = monthMatrix(year, month).filter((w) => w.some((k) => keyParts(k).m === month));
  const flat = weeks.flat();
  const items = await itemsForRange(ownerId, keyToUtcStart(flat[0]!), keyToUtcEnd(flat[flat.length - 1]!));
  const byDay = new Map<DayKey, typeof items>();
  for (const i of items) {
    const k = dateToKey(i.startAt);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k)!.push(i);
  }

  const prev = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;

  return (
    <div>
      <DateNav
        base="/month"
        prevKey={prev}
        nextKey={next}
        title={`${MONTHS_NOM[month - 1]} ${year}`}
        isToday={today.slice(0, 7) === ym}
      />

      <div className="scroll-x">
        <div className="brutal-box min-w-[58rem] overflow-hidden">
          {/* Шапка дней недели */}
          <div
            className="grid grid-cols-7"
            style={{ background: 'var(--color-ink)', color: 'var(--color-bg)' }}
          >
            {['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'].map((d) => (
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
                const dayItems = byDay.get(k) ?? [];
                const extra = dayItems.length - MAX_CHIPS;
                return (
                  <div
                    key={k}
                    className="group flex min-h-28 flex-col gap-1 p-1.5"
                    style={{
                      borderLeft: di > 0 ? 'var(--border-width-hair) solid var(--color-grid-line)' : undefined,
                      background: isWeekend ? 'var(--color-nonworking)' : 'var(--color-surface)',
                      opacity: inMonth ? 1 : 0.45,
                      ...(isToday
                        ? { outline: 'var(--border-width) solid var(--color-border)', outlineOffset: '-3px', zIndex: 1 }
                        : {}),
                    }}
                  >
                    <Link
                      href={`/day/${k}`}
                      className="tabular self-start px-1 text-sm font-bold hover:underline"
                      style={isToday ? { background: 'var(--color-meeting)', ...hair } : undefined}
                    >
                      {Number(k.slice(8))}
                    </Link>

                    {dayItems.slice(0, MAX_CHIPS).map((i) => {
                      const done = i.status === 'DONE';
                      const actionable = i.source === 'series' && Boolean(i.occurrenceId) && !done;
                      return (
                        <span
                          key={i.id}
                          className="group relative flex items-baseline gap-1 truncate px-1 py-0.5 text-[11px] leading-snug"
                          style={{
                            background: 'var(--color-surface)',
                            border: 'var(--border-width-hair) solid var(--color-grid-line)',
                            // У «чужих» событий календаря нет смыслового цвета —
                            // метка нейтральная тёмная.
                            borderLeft: `4px solid ${i.kind === 'EVENT' ? 'var(--color-grid-line-strong)' : kindColorVar(i.kind)}`,
                            ...(done ? { opacity: 0.55 } : {}),
                          }}
                          title={i.title}
                        >
                          {!i.isAllDay && <time className="shrink-0 font-bold">{fmtTime(i.startAt)}</time>}
                          <span className="truncate" style={done ? { textDecoration: 'line-through' } : undefined}>
                            {done && '✓ '}
                            {i.title}
                          </span>
                          {actionable && (
                            <span className="hover-reveal absolute top-0 right-0 flex gap-0.5">
                              <form action={completeOccurrence.bind(null, i.occurrenceId!, k)}>
                                <button
                                  title="Выполнено"
                                  aria-label="Выполнено"
                                  className="brutal-press flex h-4 w-4 items-center justify-center text-[9px] font-bold"
                                  style={{ ...hair, background: 'var(--color-done)' }}
                                >
                                  ✓
                                </button>
                              </form>
                              <form action={skipOccurrence.bind(null, i.occurrenceId!, k)}>
                                <button
                                  title="Убрать из этого дня (серию не трогает)"
                                  aria-label="Убрать из этого дня"
                                  className="brutal-press flex h-4 w-4 items-center justify-center text-[9px] font-bold"
                                  style={{ ...hair, background: 'var(--color-surface)' }}
                                >
                                  ✕
                                </button>
                              </form>
                            </span>
                          )}
                        </span>
                      );
                    })}
                    {extra > 0 && (
                      <Link href={`/day/${k}`} className="brutal-caps px-1 opacity-60 hover:opacity-100 hover:underline">
                        +{extra}
                      </Link>
                    )}

                    {/* Добавление: без времени — пункт плана дня, со временем — событие */}
                    <details className="mt-auto">
                      <summary
                        className="hover-reveal brutal-caps cursor-pointer list-none px-1 select-none hover:underline"
                        style={{ fontSize: '11px' }}
                      >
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
                        className="mt-1 flex flex-col gap-1"
                      >
                        <input
                          name="text"
                          required
                          placeholder="что сделать"
                          className="w-full px-1 py-0.5 text-[11px]"
                          style={{ ...hair, background: 'var(--color-surface-alt)' }}
                        />
                        <div className="flex gap-1">
                          <input type="time" name="time" className="min-w-0 flex-1 px-1 py-0.5 text-[11px]" style={hair} />
                          <button
                            className="brutal-press px-1.5 py-0.5 text-[11px] font-bold"
                            style={{ ...hair, background: 'var(--color-done)' }}
                          >
                            ок
                          </button>
                        </div>
                      </form>
                    </details>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
