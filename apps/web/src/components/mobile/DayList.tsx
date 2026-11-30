'use client';

/** Содержимое дня (события ✓/✕, план-чеклист, задачи) — общий блок
 * для «Сегодня» и выбранного дня в месяце. */

import { useState } from 'react';

import { Caps, CheckBtn, Icons, hair, kindColor, type Api } from './ui.js';
import { MPlanItemActions, type PlanOperation } from './MPlanItemActions.js';

export interface DayPayload {
  events: Array<{ id: string; title: string; time: string | null; kind: string; status: string | null; occurrenceId: string | null; source: string }>;
  plan: Array<{ id: string; text: string; done: boolean; canDelete?: boolean }>;
  tasks: Array<{ id: number; title: string; done: boolean; time: string | null; overdue: boolean; copies: number }>;
}

export function DayList({
  d,
  dayKey,
  today,
  op,
  openTask,
}: {
  d: DayPayload;
  /** День списка — для переносов «на завтра». */
  dayKey?: string;
  today?: string;
  op: PlanOperation;
  openTask: (id: number) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const openPlan = d.plan.filter((p) => !p.done);
  const donePlan = d.plan.filter((p) => p.done);

  return (
    <>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <Caps>события</Caps>
        {d.events.length === 0 && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>пусто</p>}
        {d.events.map((ev) => {
          const done = ev.status === 'DONE';
          const actionable = ev.source === 'series' && ev.occurrenceId && !done;
          return (
            <div key={ev.id} style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
              <span style={{ width: 42, flexShrink: 0, fontSize: 12, fontWeight: 700, paddingTop: 8, fontVariantNumeric: 'tabular-nums' }}>
                {ev.time ?? 'день'}
              </span>
              <div style={{ flex: 1, minWidth: 0, background: 'var(--color-surface)', ...hair, borderLeft: `5px solid ${kindColor(ev.kind)}`, padding: '8px 10px', display: 'flex', alignItems: 'center', gap: 8, ...(done ? { opacity: 0.55 } : {}) }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, ...(done ? { textDecoration: 'line-through' } : {}) }}>
                  {done && '✓ '}
                  {ev.title}
                </span>
                {actionable && (
                  <>
                    <button type="button" aria-label="Выполнено" onClick={() => op({ op: 'completeOcc', occurrenceId: ev.occurrenceId })} style={{ width: 26, height: 26, flexShrink: 0, border: '2px solid var(--color-border)', background: 'var(--color-done)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {Icons.check()}
                    </button>
                    <button type="button" aria-label="Убрать из этого дня" onClick={() => op({ op: 'skipOcc', occurrenceId: ev.occurrenceId })} style={{ width: 26, height: 26, flexShrink: 0, border: '2px solid var(--color-border)', background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {Icons.x()}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Caps>план на день</Caps>
        {openPlan.length === 0 && donePlan.length === 0 && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>список пуст — добавьте через «+»</p>
        )}
        {openPlan.map((p) => (
          <div key={p.id} className="flex min-w-0 items-start gap-2.5 border-b border-grid-line pb-2.5">
            <CheckBtn done={false} size={24} onClick={() => void op({ op: 'togglePlan', id: p.id })} />
            <div className="min-w-0 flex-1">
              <p className="whitespace-pre-wrap break-words text-[16px] leading-relaxed">{p.text}</p>
              {dayKey && (
                <div className="mt-1.5">
                  <MPlanItemActions id={p.id} day={dayKey} today={today ?? dayKey} canDelete={p.canDelete} op={op} />
                </div>
              )}
            </div>
          </div>
        ))}
        {donePlan.length > 0 && (
          <button type="button" onClick={() => setShowDone((v) => !v)} style={{ alignSelf: 'flex-start', border: 0, background: 'transparent', fontSize: 11, fontWeight: 700, color: 'var(--color-ink-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', padding: 0, fontFamily: 'inherit' }}>
            ✓ сделано · {donePlan.length} {showDone ? '▲' : '▼'}
          </button>
        )}
        {showDone &&
          donePlan.map((p) => (
            <div key={p.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, opacity: 0.5 }}>
              <CheckBtn done size={20} onClick={() => op({ op: 'togglePlan', id: p.id })} />
              <span style={{ fontSize: 15, minWidth: 0, textDecoration: 'line-through' }}>{p.text}</span>
            </div>
          ))}
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <Caps>задачи дня</Caps>
        {d.tasks.length === 0 && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>нет задач с дедлайном на этот день</p>}
        {d.tasks.map((t) => (
          <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 9, background: 'var(--color-surface)', ...hair, borderLeft: `5px solid ${t.done ? 'var(--color-done)' : t.overdue ? 'var(--color-overdue)' : 'var(--color-task)'}`, padding: '8px 10px', ...(t.done ? { opacity: 0.55 } : {}) }}>
            <CheckBtn done={t.done} size={20} onClick={() => op({ op: t.done ? 'reopenTask' : 'completeTask', taskId: t.id })} />
            <button type="button" onClick={() => openTask(t.id)} style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', textAlign: 'left', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', padding: 0, ...(t.done ? { textDecoration: 'line-through' } : {}) }}>
              {t.title}
            </button>
            {t.copies > 1 && (
              <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--color-task)', border: '1px solid var(--color-border)', padding: '1px 5px', flexShrink: 0 }}>×{t.copies}</span>
            )}
            {t.time && (
              <span style={{ fontSize: 11, fontWeight: 700, flexShrink: 0, color: t.overdue ? 'var(--color-overdue)' : 'var(--color-ink)' }}>{t.time}</span>
            )}
          </div>
        ))}
      </section>
    </>
  );
}

/** Нужен и «Сегодня», и месяцу — чтобы op оставался в одном месте. */
export function makeOp(api: Api, reload: () => Promise<void>): PlanOperation {
  return async (body) => {
    try {
      const response = await api('/api/m/op', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null) as { error?: string } | null;
        window.alert(error?.error ?? 'Действие не выполнено. Попробуйте ещё раз.');
      }
      await reload();
      return response.ok;
    } catch {
      window.alert('Действие не выполнено. Проверьте соединение.');
      return false;
    }
  };
}
