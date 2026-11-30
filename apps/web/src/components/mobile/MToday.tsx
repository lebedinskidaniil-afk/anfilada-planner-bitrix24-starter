'use client';

/** Мобильный экран «Сегодня»: шапка, «главное», день (DayList), FAB. */

import { useCallback, useEffect, useState } from 'react';
import type { DayReportView } from '@planner/db';
import { CopyDayPlan } from '../CopyDayPlan.js';
import { OwnReportForm } from '../OwnReportForm.js';

import { DayList, makeOp, type DayPayload } from './DayList.js';
import { Caps, Icons, Spinner, hair, line, type Api } from './ui.js';

interface DayData extends DayPayload {
  key: string;
  today: string;
  me: { id: number; name: string };
  intention: string | null;
  report: DayReportView;
}

function shiftDay(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dayLabel(key: string): string {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString('ru-RU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function MToday({ api, openTask, openWeekly }: { api: Api; openTask: (id: number) => void; openWeekly: () => void }) {
  const [key, setKey] = useState<string>('');
  const [data, setData] = useState<DayData | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (k?: string) => {
      try {
        const r = await api(`/api/m/day${k ? `?d=${k}` : ''}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        const d = (await r.json()) as DayData;
        setData(d);
        setKey(d.key);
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

  const op = makeOp(api, () => load(key));

  if (err) return <p style={{ padding: 20, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>;
  if (!data) return <Spinner text="Загружаем день…" />;

  const isToday = data.key === data.today;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '14px 14px 90px 14px' }}>
      <button type="button" onClick={openWeekly} className="btn-brutal min-h-10 self-start px-3 py-1 text-sm font-semibold">
        План и отчёт недели →
      </button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" aria-label="Назад" onClick={() => void load(shiftDay(key, -1))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.back()}
        </button>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700 }}>
          {dayLabel(data.key)}
        </h1>
        {isToday && (
          <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', background: 'var(--color-done)', border: '2px solid var(--color-border)', padding: '2px 7px' }}>
            сегодня
          </span>
        )}
        <button type="button" aria-label="Вперёд" onClick={() => void load(shiftDay(key, 1))} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {Icons.fwd()}
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--color-ink-muted)' }}>{data.me.name}</span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const text = String(new FormData(e.currentTarget).get('t') ?? '').trim();
          op({ op: 'setIntention', day: key, text });
        }}
        style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-surface)', ...line, boxShadow: '3px 3px 0 var(--color-border)', padding: '8px 10px' }}
      >
        <Caps>главное</Caps>
        <input
          name="t"
          key={data.intention ?? ''}
          defaultValue={data.intention ?? ''}
          placeholder="что сделает день удачным…"
          style={{ flex: 1, minWidth: 0, border: 0, outline: 'none', background: 'transparent', fontSize: 13, fontWeight: 600, fontFamily: 'inherit' }}
        />
        <button type="submit" style={{ ...hair, background: 'var(--color-surface-alt)', fontSize: 11, fontWeight: 700, padding: '3px 8px', fontFamily: 'inherit' }}>ок</button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <CopyDayPlan key={key} value={data.report.planText} />
        <a href="#day-report" className="btn-brutal min-h-8 px-2 py-1 text-sm">Отчёт за день ↓</a>
      </div>
      <DayList d={data} dayKey={key} today={data.today} op={op} openTask={openTask} />

      <OwnReportForm key={`${data.me.id}:${key}`} day={key} initial={data.report} api={api}
        onSaved={() => load(key)} writable={key <= data.today} />

      {addOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const text = String(fd.get('text') ?? '').trim();
            if (!text) return;
            const time = /^(\d{1,2}):(\d{2})$/.exec(String(fd.get('time') ?? ''));
            op({ op: 'addPlan', day: key, text, ...(time ? { minutes: Number(time[1]) * 60 + Number(time[2]) } : {}) });
            setAddOpen(false);
          }}
          style={{ position: 'fixed', left: 12, right: 12, bottom: 80, zIndex: 30, background: 'var(--color-surface)', ...line, boxShadow: '5px 5px 0 var(--color-border)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 536, margin: '0 auto' }}
        >
          <Caps>новая запись на {dayLabel(key)}</Caps>
          <input name="text" autoFocus placeholder="что сделать" style={{ ...hair, background: 'var(--color-surface-alt)', padding: '9px 10px', fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <input type="time" name="time" style={{ ...hair, flex: 1, minWidth: 0, padding: '7px 8px', fontSize: 13, fontFamily: 'inherit' }} />
            <button type="submit" style={{ ...line, background: 'var(--color-done)', fontWeight: 700, fontSize: 13, padding: '7px 16px', fontFamily: 'inherit' }}>ок</button>
            <button type="button" onClick={() => setAddOpen(false)} style={{ ...hair, background: 'var(--color-surface)', fontWeight: 700, fontSize: 13, padding: '7px 10px', fontFamily: 'inherit' }}>✕</button>
          </div>
          <span style={{ fontSize: 10, color: 'var(--color-ink-muted)' }}>со временем — встанет в сетку часов</span>
        </form>
      )}
      <button type="button" aria-label="Добавить запись" onClick={() => setAddOpen((v) => !v)} style={{ position: 'fixed', right: 14, bottom: 80, zIndex: 25, width: 54, height: 54, background: 'var(--color-meeting)', border: '2px solid var(--color-border)', boxShadow: '4px 4px 0 var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {Icons.plus()}
      </button>
    </div>
  );
}
