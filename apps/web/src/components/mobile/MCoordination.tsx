'use client';

/**
 * Мобильная «Координация»: долги по планам отслеживаемых — как карточки
 * на десктопе, только компактнее. Люди с долгами сверху и развёрнуты,
 * чистые — ниже. План и отчёт открываются в карточке; правки на десктопе.
 */

import { useEffect, useState } from 'react';

import { fmtAge } from '../../lib/coordination-hanging.js';
import type { PersonCoordinationSummary } from '../../lib/coordination-summary.js';
import { CoordinationSummary } from '../CoordinationSummary.js';
import { CoordinationSheetRefresh } from '../CoordinationSheetRefresh.js';
import type { OverduePlanItem } from '../../lib/plan-overdue-model.js';
import { shiftCoordinationCycle, weeklyRange, WEEKLY_STATUS_LABEL } from '../../lib/coordination-week.js';
import type { WeeklyCell, WeeklyOverview } from '../../lib/coordination-week-store.js';
import { type Api, Caps, hair, line, Spinner } from './ui.js';

interface HangRow {
  text: string;
  age: string;
  red: boolean;
  stale: boolean;
}

interface Row {
  userId: number;
  dept: string;
  name: string;
  noPlanToday: boolean;
  reportYesterday: 'ontime' | 'late' | 'none' | 'pending';
  nomads: number;
  hanging: number;
  top: HangRow[];
  weekly?: Pick<WeeklyOverview['rows'][number], 'plan' | 'report' | 'archiveReport'>;
}

interface Overview {
  rows: Row[];
  today: string;
  todayLabel: string;
  dayTitle: string;
  previousKey: string | null;
  nextKey: string | null;
  reportKey: string | null;
  reportLabel: string | null;
  currentWeek: string;
  weeklyCycle: WeeklyOverview['cycle'];
  sheetRefreshAvailable?: boolean;
}

interface PersonDay {
  items: { id: string; text: string; done: boolean; cancelled: boolean }[];
  reportText: string | null;
  reportAutomatic: boolean;
  reportPreview: string;
}

type Panel = 'plan' | 'report' | 'summary';
type PersonReadout = PersonDay | { summary: PersonCoordinationSummary };

const DOT: Record<Row['reportYesterday'], { bg: string; label: string }> = {
  ontime: { bg: 'var(--color-done)', label: 'отчёт вовремя' },
  late: { bg: 'var(--color-meeting)', label: 'отчёт с опозданием' },
  none: { bg: 'var(--color-overdue)', label: 'отчёта НЕТ' },
  pending: { bg: 'var(--color-grid-line)', label: 'срок не вышел' },
};

const chip: React.CSSProperties = {
  ...hair,
  background: 'var(--color-surface-alt)',
  padding: '0 4px',
  fontSize: 10,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  whiteSpace: 'nowrap',
};

function Header({ r, daily }: { r: Row; daily: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14 }}>{r.dept}</span>
        {r.dept !== r.name && (
          <span style={{ fontSize: 11, color: 'var(--color-ink-muted)', marginLeft: 6 }}>{r.name}</span>
        )}
      </span>
      {daily && <>
      {r.noPlanToday && <span style={{ ...chip, background: 'var(--color-meeting)' }}>нет плана</span>}
      {r.nomads > 0 && <span style={{ ...chip, color: 'var(--color-overdue)' }}>↷ {r.nomads}</span>}
      <span
        title={DOT[r.reportYesterday].label}
        style={{ width: 11, height: 11, flexShrink: 0, background: DOT[r.reportYesterday].bg, border: '1px solid var(--color-border)' }}
      />
      </>}
    </div>
  );
}

function ReadDay({ api, r, overview }: { api: Api; r: Row; overview: Overview }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [result, setResult] = useState<{ key: string; data: PersonReadout | null } | null>(null);
  const key = panel === 'summary' ? overview.today + '&stats=1'
    : panel === 'plan' ? overview.today : panel === 'report' ? overview.reportKey : null;

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    void api(`/api/m/coordination?u=${r.userId}&d=${key}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as PersonReadout;
        if (!cancelled) setResult({ key, data });
      })
      .catch(() => { if (!cancelled) setResult({ key, data: null }); });
    return () => { cancelled = true; };
  }, [api, r.userId, key]);

  const toggle = (next: Panel) => {
    setResult(null);
    setPanel(panel === next ? null : next);
  };
  const day = result?.key === key ? result?.data : undefined;

  return (
    <div style={{ marginTop: 5 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 12px' }}>
        {overview.reportKey && (
          <button type="button" aria-expanded={panel === 'report'} onClick={() => toggle('report')} className="min-h-10 py-1 text-left text-sm font-semibold">
            <span className="block underline underline-offset-2">Отчёт за {overview.reportLabel}</span>
            <span className="block text-xs font-normal text-ink-muted">{panel === 'report' ? '▴ Свернуть' : '▾ Развернуть'}</span>
          </button>
        )}
        <button type="button" aria-expanded={panel === 'plan'} onClick={() => toggle('plan')} className="min-h-10 py-1 text-left text-sm font-semibold">
          <span className="block underline underline-offset-2">План на {overview.todayLabel}</span>
          <span className="block text-xs font-normal text-ink-muted">{panel === 'plan' ? '▴ Свернуть' : '▾ Развернуть'}</span>
        </button>
        <button type="button" aria-expanded={panel === 'summary'} onClick={() => toggle('summary')}
          className="min-h-10 py-1 text-left text-sm font-semibold underline underline-offset-2">
          Сводка за 7 дней
        </button>
      </div>
      {panel && (
        <div className="break-words border-t border-[var(--color-grid-line)] py-2 text-[16px] leading-relaxed">
          {day === undefined ? <p>Загружаем…</p> : day === null ? <p>Не удалось открыть. Закройте и попробуйте ещё раз.</p>
            : 'summary' in day ? <CoordinationSummary value={day.summary} /> : panel === 'plan' ? (
            day.items.length ? (
              <ul className="space-y-1">
                {day.items.map((i) => <li key={i.id}>{i.cancelled ? '✕' : i.done ? '✓' : '○'} {i.text}</li>)}
              </ul>
            ) : <p>Плана на этот день нет</p>
          ) : (
            <>
              <p className="font-semibold">{day.reportAutomatic ? 'Сформирован автоматически' : day.reportPreview ? 'Предварительный отчёт по плану' : DOT[r.reportYesterday].label}</p>
              {(day.reportText || day.reportPreview) && <p className="mt-1 whitespace-pre-wrap">{day.reportText || day.reportPreview}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function WeeklyReadout({ label, cell }: { label: string; cell: WeeklyCell }) {
  return (
    <div className="border-t border-grid-line py-1.5">
      {cell.text ? (
        <details className="group min-w-0">
          <summary className="cursor-pointer py-1 text-sm font-semibold">
            {label} <span className="font-normal text-ink-muted group-open:hidden">Развернуть</span>
          </summary>
          <p className="whitespace-pre-wrap break-words text-base leading-relaxed">{cell.text}</p>
        </details>
      ) : <p className="text-sm font-semibold">{label}</p>}
      <p className="text-sm text-ink-muted">{cell.automatic ? 'Сформирован автоматически' : WEEKLY_STATUS_LABEL[cell.state]}</p>
    </div>
  );
}

export function MCoordination({ api, openOverdue }: { api: Api; openOverdue: (userId?: number) => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [weeklyView, setWeeklyView] = useState(false);
  const [week, setWeek] = useState('');
  const [day, setDay] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [lateByPerson, setLateByPerson] = useState<Map<number, OverduePlanItem[]> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pdfState, setPdfState] = useState<'ready' | 'loading' | 'error'>('ready');

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (week) params.set('w', week);
    if (day) params.set('d', day);
    void api('/api/m/coordination?' + params)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as Overview;
        if (!cancelled) { setOverview(d); setErr(null); }
      })
      .catch(() => !cancelled && setErr('Не удалось загрузить координацию.'))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [api, week, day, retry]);

  useEffect(() => {
    let cancelled = false;
    void api('/api/m/overdue?team=1')
      .then(async (response) => {
        if (!response.ok) return;
        const payload = await response.json() as { groups: { id: number; items: OverduePlanItem[] }[] };
        if (!cancelled) setLateByPerson(new Map(payload.groups.map((group) => [group.id, group.items])));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  function selectDay(value: string) {
    if (value === day) return;
    setLoading(true);
    setPdfState('ready');
    setDay(value);
  }

  async function downloadPdf() {
    if (!overview) return;
    setPdfState('loading');
    try {
      const response = await api(`/api/print/coordination?mobile=1&d=${encodeURIComponent(overview.today)}`);
      if (!response.ok) throw new Error(String(response.status));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'coordination.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setPdfState('ready');
    } catch {
      setPdfState('error');
    }
  }

  if (err) return <div className="m-4 flex flex-wrap items-center gap-2 text-sm">
    <p role="alert">{err}</p>
    <button type="button" className="btn-brutal min-h-9 px-2" onClick={() => { setErr(null); setRetry((value) => value + 1); }}>Повторить</button>
  </div>;
  if (!overview) return <Spinner text="Загружаем координацию…" />;
  const rows = overview.rows
    .map((row) => ({ row, overdue: lateByPerson?.get(row.userId) ?? [] }))
    .sort((a, b) => weeklyView ? 0 : Number(b.row.hanging > 0 || b.overdue.length > 0) - Number(a.row.hanging > 0 || a.overdue.length > 0));

  return (
    <div style={{ padding: '12px 12px 16px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <Caps style={{ color: 'var(--color-ink-muted)' }}>🎯 координация</Caps>
        <button className="brutal-press btn-brutal min-h-9 px-2 py-1 text-xs font-semibold" type="button" disabled={loading || pdfState === 'loading'} onClick={downloadPdf}>
          {pdfState === 'loading' ? 'Готовим PDF…' : '↓ PDF к собранию'}
        </button>
      </div>
      {!weeklyView && <div className="flex flex-wrap items-center gap-2 border-y border-grid-line py-2 text-sm" aria-label="Дни координации">
        <button type="button" aria-label="Предыдущий рабочий день" disabled={loading || !overview.previousKey} className="btn-brutal min-h-9 px-2" onClick={() => overview.previousKey && selectDay(overview.previousKey)}>←</button>
        <span className="font-semibold" aria-current="date">{overview.dayTitle}</span>
        <button type="button" aria-label="Следующий рабочий день" disabled={loading || !overview.nextKey} className="btn-brutal min-h-9 px-2" onClick={() => overview.nextKey && selectDay(overview.nextKey)}>→</button>
        {day && <button type="button" disabled={loading} className="min-h-9 underline underline-offset-2" onClick={() => selectDay('')}>К текущему дню</button>}
        <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('d');
          if (typeof value === 'string' && value && value !== day) selectDay(value);
          else event.currentTarget.reset();
        }}>
          <input key={`${day}:${overview.today}`} type="date" name="d" required defaultValue={overview.today} aria-label="Дата координации" disabled={loading} className="input-brutal min-h-9 min-w-0 px-1.5" />
          <button type="submit" disabled={loading} className="btn-brutal min-h-9 px-2">Перейти</button>
        </form>
      </div>}
      {overview.sheetRefreshAvailable && <CoordinationSheetRefresh api={api} />}
      <div aria-label="Период координации" className="flex gap-2">
        <button type="button" aria-pressed={!weeklyView} onClick={() => setWeeklyView(false)} className="btn-brutal min-h-10 px-3 aria-pressed:bg-surface-alt aria-pressed:underline aria-pressed:underline-offset-4">День</button>
        <button type="button" aria-pressed={weeklyView} onClick={() => setWeeklyView(true)} className="btn-brutal min-h-10 px-3 aria-pressed:bg-surface-alt aria-pressed:underline aria-pressed:underline-offset-4">Неделя</button>
      </div>
      {!weeklyView && <button className="brutal-press btn-brutal min-h-8 self-start px-2 py-1 text-sm" type="button" onClick={() => openOverdue()}>
        Просрочено по команде →
      </button>}
      {pdfState === 'error' && <p role="status" className="text-xs">PDF не загрузился. Попробуйте ещё раз.</p>}
      {weeklyView && overview.weeklyCycle && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" aria-label="Предыдущий недельный цикл" className="brutal-press btn-brutal min-h-8 px-2" onClick={() => setWeek(shiftCoordinationCycle(overview.weeklyCycle.planStart, -1))}>←</button>
          <span className="text-ink-muted">Недельный цикл {weeklyRange(overview.weeklyCycle.planStart, overview.weeklyCycle.planEnd)}</span>
          {overview.weeklyCycle.planStart < overview.currentWeek && (
            <button type="button" aria-label="Следующий недельный цикл" className="brutal-press btn-brutal min-h-8 px-2" onClick={() => setWeek(shiftCoordinationCycle(overview.weeklyCycle.planStart, 1))}>→</button>
          )}
        </div>
      )}

      {loading && <Spinner text="Загружаем выбранный день…" />}
      {!loading && rows.map(({ row: r, overdue }) => (
        <section key={`${r.userId}:${overview.today}`} style={{ ...line, borderLeft: `5px solid var(${r.hanging || overdue.length ? '--color-overdue' : '--color-done'})`, background: 'var(--color-surface)', padding: '8px 10px' }}>
          <Header r={r} daily={!weeklyView} />
          {!weeklyView && <>
          <ReadDay api={api} r={r} overview={overview} />
          <details className="mt-2 border-t border-grid-line pt-1">
            <summary className="cursor-pointer py-1 text-sm font-semibold" style={{ color: r.hanging ? 'var(--color-overdue)' : undefined }}>
              Без решения · {r.hanging}
            </summary>
          {r.top.map((h, i) => (
            <p key={i} className="flex items-baseline gap-2 border-t border-grid-line py-1 text-sm">
              <span className="min-w-0 flex-1 break-words">{h.text}</span>
              <span className="shrink-0" style={{ color: h.red ? 'var(--color-overdue)' : undefined }}>{h.stale ? `выпал · ${h.age}` : h.age}</span>
            </p>
          ))}
          {r.hanging > r.top.length && <p className="text-sm text-ink-muted">Остальные пункты — в полной версии.</p>}
          </details>
          <button className="min-h-9 text-sm font-semibold underline underline-offset-2" style={{ color: overdue.length ? 'var(--color-overdue)' : undefined }} type="button" onClick={() => openOverdue(r.userId)}>
            Просрочено в плане{lateByPerson ? ` · ${overdue.length}` : ''} →
          </button>
          {overdue.slice(0, 3).map((item) => (
            <p key={item.id} className="flex items-baseline gap-2 border-t border-grid-line py-1 text-sm">
              <span className="min-w-0 flex-1 break-words">{item.text}</span>
              <span className="shrink-0 font-semibold">{fmtAge(item.daysLate)}</span>
            </p>
          ))}
          </>}
          {weeklyView && r.weekly && overview.weeklyCycle && (
            <div key={overview.weeklyCycle.planStart} className="mt-2">
              <WeeklyReadout label={`Отчёт за неделю · ${weeklyRange(overview.weeklyCycle.reportStart, overview.weeklyCycle.reportEnd)}`} cell={r.weekly.report} />
              <WeeklyReadout label={`План на неделю · ${weeklyRange(overview.weeklyCycle.planStart, overview.weeklyCycle.planEnd)}`} cell={r.weekly.plan} />
              {r.weekly.archiveReport && <details className="border-t border-grid-line py-1.5 text-sm">
                <summary className="cursor-pointer font-semibold">Архивный отчёт за 18–24 ноября</summary>
                <p className="mt-1 whitespace-pre-wrap break-words">{r.weekly.archiveReport}</p>
              </details>}
            </div>
          )}
        </section>
      ))}

      {!weeklyView && <p style={{ fontSize: 10, color: 'var(--color-ink-muted)', lineHeight: 1.5 }}>
        точка — отчёт за предыдущий рабочий день (зелёная вовремя · жёлтая поздно · красная нет) · «висит» — пункт плана,
        который повторяется без решения · «выпал» — исчез из планов незакрытым · разбор человека и
        замечания — в полной версии
      </p>}
    </div>
  );
}
