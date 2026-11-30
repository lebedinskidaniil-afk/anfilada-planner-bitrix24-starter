'use client';

/** Мобильная «Неделя»: лента дней, сегодня раскрыт и светится. */

import { useCallback, useEffect, useState } from 'react';

import { Caps, CheckBtn, Icons, Spinner, hair, kindColor, line, type Api } from './ui.js';
import { WeeklyEntryForms } from '../WeeklyEntryForms.js';
import { coordinationCycle } from '../../lib/coordination-week.js';
import { todayKey } from '../../lib/msk.js';

interface WeekDay {
  key: string;
  label: string;
  isToday: boolean;
  isWeekend: boolean;
  events: Array<{ id: string; title: string; time: string | null; kind: string; status: string | null; occurrenceId: string | null; source: string }>;
  plan: Array<{ id: string; text: string; done: boolean }>;
  taskCount: number;
}

function shiftDay(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function MWeek({ api, embedded = false }: { api: Api; embedded?: boolean }) {
  const [anchor, setAnchor] = useState<string | null>(null);
  const [days, setDays] = useState<WeekDay[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (a?: string | null) => {
      try {
        const r = await api(`/api/m/week${a ? `?anchor=${a}` : ''}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        const d = (await r.json()) as { anchor: string; days: WeekDay[] };
        setDays(d.days);
        setAnchor(d.anchor);
        setOpen((cur) => cur ?? d.days.find((x) => x.isToday)?.key ?? d.days[0]?.key ?? null);
        setErr(null);
      } catch (e) {
        setErr(`Не загрузилось: ${(e as Error).message}`);
      }
    },
    [api],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const op = async (body: Record<string, unknown>) => {
    await api('/api/m/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    await load(anchor);
  };

  if (err) return <p style={{ padding: 20, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>;
  if (!days) return <Spinner text="Загружаем неделю…" />;

  const first = days[0]!.key.slice(8);
  const last = days[6]!.key.slice(8);
  const today = todayKey();
  const cycle = coordinationCycle(anchor && anchor < today ? anchor : today).planStart;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9, padding: embedded ? 0 : '14px 14px 80px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" aria-label="Пред. неделя" onClick={() => void load(shiftDay(days[0]!.key, -7))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.back()}
        </button>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700 }}>
          Неделя {first}–{last}
        </h1>
        <button type="button" aria-label="След. неделя" onClick={() => void load(shiftDay(days[0]!.key, 7))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.fwd()}
        </button>
      </div>

      <WeeklyEntryForms key={cycle} api={api} cycle={cycle} />

      {days.map((d) => {
        const expanded = open === d.key;
        const doneCount = d.plan.filter((p) => p.done).length;
        const openPlan = d.plan.filter((p) => !p.done);
        return (
          <div
            key={d.key}
            style={{
              background: d.isWeekend && !d.isToday ? 'var(--color-nonworking)' : 'var(--color-surface)',
              ...(d.isToday
                ? { border: '2px solid var(--color-border)', boxShadow: '0 0 0 3px var(--color-meeting), 4px 4px 0 var(--color-border)' }
                : hair),
            }}
          >
            <button
              type="button"
              onClick={() => setOpen(expanded ? null : d.key)}
              style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: 8, border: 0, background: 'transparent', padding: '9px 11px', fontFamily: 'inherit', textAlign: 'left' }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, width: 46, flexShrink: 0, color: d.isToday ? 'var(--color-ink)' : 'var(--color-ink-muted)' }}>{d.label}</span>
              {d.isToday && (
                <span style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', background: 'var(--color-done)', border: '1px solid var(--color-border)', padding: '1px 5px' }}>сегодня</span>
              )}
              <span style={{ fontSize: 11, color: 'var(--color-ink-muted)', flex: 1, minWidth: 0 }}>
                {d.events.length > 0 && `${d.events.length} соб.`}
                {openPlan.length > 0 && ` · ${openPlan.length} дел`}
                {d.taskCount > 0 && ` · ${d.taskCount} зад.`}
                {d.events.length === 0 && openPlan.length === 0 && d.taskCount === 0 && (d.isWeekend ? 'выходной' : 'пусто')}
              </span>
              <span style={{ flexShrink: 0, opacity: 0.5 }}>{expanded ? '▲' : '▼'}</span>
            </button>

            {expanded && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '2px 11px 11px 11px' }}>
                {d.events.map((ev) => {
                  const done = ev.status === 'DONE';
                  return (
                    <div key={ev.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span style={{ width: 40, flexShrink: 0, fontSize: 12, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{ev.time ?? '—'}</span>
                      <div style={{ flex: 1, minWidth: 0, ...hair, borderLeft: `5px solid ${kindColor(ev.kind)}`, padding: '6px 9px', fontSize: 13, fontWeight: 600, background: 'var(--color-surface)', ...(done ? { opacity: 0.5, textDecoration: 'line-through' } : {}) }}>
                        {done && '✓ '}
                        {ev.title}
                      </div>
                    </div>
                  );
                })}
                {openPlan.map((p) => (
                  <div key={p.id} className="flex items-start gap-2">
                    <CheckBtn done={false} size={18} onClick={() => void op({ op: 'togglePlan', id: p.id })} />
                    <span className="min-w-0 break-words text-sm">{p.text}</span>
                  </div>
                ))}
                {doneCount > 0 && (
                  <details className="text-sm text-ink-muted">
                    <summary className="cursor-pointer py-1 font-semibold">Выполнено · {doneCount}</summary>
                    {d.plan.filter((p) => p.done).map((p) => (
                      <div key={p.id} className="flex items-start gap-2 py-1">
                        <CheckBtn done size={18} onClick={() => void op({ op: 'togglePlan', id: p.id })} />
                        <span className="min-w-0 break-words line-through">{p.text}</span>
                      </div>
                    ))}
                  </details>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    const text = String(fd.get('text') ?? '').trim();
                    if (!text) return;
                    const time = /^(\d{1,2}):(\d{2})$/.exec(String(fd.get('time') ?? ''));
                    void op({ op: 'addPlan', day: d.key, text, ...(time ? { minutes: Number(time[1]) * 60 + Number(time[2]) } : {}) });
                    e.currentTarget.reset();
                  }}
                  style={{ display: 'flex', gap: 6, marginTop: 4 }}
                >
                  <input name="text" placeholder="+ добавить в этот день" style={{ ...hair, flex: 1, minWidth: 0, background: 'var(--color-surface-alt)', padding: '7px 9px', fontSize: 12, fontFamily: 'inherit', outline: 'none' }} />
                  <input type="time" name="time" style={{ ...hair, width: 86, padding: '5px 6px', fontSize: 12, fontFamily: 'inherit' }} />
                  <button type="submit" style={{ ...hair, background: 'var(--color-done)', fontWeight: 700, fontSize: 12, padding: '5px 10px', fontFamily: 'inherit' }}>ок</button>
                </form>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
