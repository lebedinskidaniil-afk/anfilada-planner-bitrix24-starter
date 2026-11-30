'use client';

/** Вкладка «Календарь»: переключатель Неделя | Месяц.
 * Месяц — мобильный паттерн: сетка с точками, под ней список выбранного дня. */

import { useCallback, useEffect, useState } from 'react';

import { DayList, makeOp, type DayPayload } from './DayList.js';
import { Dot, MMonthGrid, type MonthMeta } from './MMonthGrid.js';
import { MWeek } from './MWeek.js';
import { dayLabel } from './MToday.js';
import { Caps, Spinner, hair, type Api } from './ui.js';

interface MonthData extends MonthMeta {
  days: Record<string, { events: number; plan: number; tasks: number; overdue: boolean }>;
}

function MonthView({ api, openTask }: { api: Api; openTask: (id: number) => void }) {
  const [meta, setMeta] = useState<MonthData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [day, setDay] = useState<DayPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadMonth = useCallback(
    async (ym?: string) => {
      try {
        const r = await api(`/api/m/month${ym ? `?ym=${ym}` : ''}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        const d = (await r.json()) as MonthData;
        setMeta(d);
        setErr(null);
        setSelected((cur) => (cur && cur.startsWith(d.ym) ? cur : d.today.startsWith(d.ym) ? d.today : null));
      } catch (e) {
        setErr(`Не загрузилось: ${(e as Error).message}`);
      }
    },
    [api],
  );
  const loadDay = useCallback(
    async (k: string) => {
      setDay(null);
      const r = await api(`/api/m/day?d=${k}`);
      if (r.ok) setDay((await r.json()) as DayPayload);
    },
    [api],
  );

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);
  useEffect(() => {
    if (selected) void loadDay(selected);
  }, [selected, loadDay]);

  const op = makeOp(api, async () => {
    if (selected) await loadDay(selected);
    if (meta) await loadMonth(meta.ym);
  });

  if (err) return <p style={{ padding: 8, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>;
  if (!meta) return <Spinner text="Загружаем месяц…" />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <MMonthGrid
        meta={meta}
        selected={selected}
        onSelect={setSelected}
        onYm={(ym) => void loadMonth(ym)}
        dots={(k) => {
          const d = meta.days[k];
          if (!d) return null;
          return (
            <>
              {d.events > 0 && <Dot color="var(--color-meeting)" />}
              {d.plan > 0 && <Dot color="var(--color-ritual)" />}
              {d.tasks > 0 && <Dot color={d.overdue ? 'var(--color-overdue)' : 'var(--color-task)'} />}
            </>
          );
        }}
      />
      <Caps>
        точки: <span style={{ color: 'var(--color-ink)' }}>■</span> события · дела · задачи (красная — просрочка)
      </Caps>

      {selected && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, ...hair, background: 'var(--color-surface-alt)', padding: 12 }}>
          <Caps style={{ color: 'var(--color-ink)' }}>{dayLabel(selected)}</Caps>
          {day ? <DayList d={day} dayKey={selected} today={meta.today} op={op} openTask={openTask} /> : <Spinner text="Загружаем день…" />}
        </div>
      )}
    </div>
  );
}

export function MCalendar({ api, openTask }: { api: Api; openTask: (id: number) => void }) {
  const [view, setView] = useState<'week' | 'month'>('week');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 14px 80px 14px' }}>
      <div style={{ display: 'flex', gap: 0, alignSelf: 'flex-start', border: '2px solid var(--color-border)' }}>
        {(['week', 'month'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: '6px 14px',
              border: 0,
              borderLeft: v === 'month' ? '2px solid var(--color-border)' : undefined,
              background: view === v ? 'var(--color-meeting)' : 'var(--color-surface)',
              fontFamily: 'inherit',
            }}
          >
            {v === 'week' ? 'Неделя' : 'Месяц'}
          </button>
        ))}
      </div>
      {view === 'week' ? <MWeek api={api} embedded /> : <MonthView api={api} openTask={openTask} />}
    </div>
  );
}
