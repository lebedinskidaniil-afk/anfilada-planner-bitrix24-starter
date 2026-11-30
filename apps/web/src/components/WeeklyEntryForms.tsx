'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  coordinationCycle,
  WEEKLY_STATUS_LABEL,
  WEEKLY_TEXT_LIMIT,
  weeklyRange,
  type WeeklyKind,
} from '../lib/coordination-week.js';
import type { WeeklyOverview } from '../lib/coordination-week-store.js';
import { todayKey } from '../lib/msk.js';
import { CopyDayPlan } from './CopyDayPlan.js';

const path = '/api/m/coordination-week';
const browserFetch = (url: string, init?: RequestInit) => fetch(url, init);
const weekTextClass = 'input-brutal block min-h-48 min-w-0 w-full resize-y text-base leading-relaxed sm:min-h-64';

type Item = WeeklyOverview['rows'][number]['planItems'][number];
type ItemStatus = Item['status'];
type ItemTarget = 'plan' | 'report' | 'next';
type Save = (payload: Record<string, unknown>, confirmation: string) => Promise<boolean>;

const statusLabel: Record<ItemStatus, string> = {
  PENDING: 'Без отметки',
  DONE: 'Выполнено',
  NOT_DONE: 'Не выполнено',
  MOVED: 'Перенесено',
};
const statusStyle: Record<ItemStatus, string> = {
  PENDING: 'text-ink-muted',
  DONE: 'border-l-4 border-done',
  NOT_DONE: 'border-l-4 border-overdue',
  MOVED: 'border-l-4 border-meeting',
};

function WeeklyItemRow({ item, target, toRange, busy, save }: {
  item: Item;
  target: ItemTarget;
  toRange: string;
  busy: boolean;
  save: Save;
}) {
  const [edit, setEdit] = useState<'NOT_DONE' | 'MOVED' | 'text' | 'remove' | null>(null);
  const editableText = target !== 'report' && item.status === 'PENDING';
  const canMark = target !== 'next' && item.status !== 'MOVED';

  async function mark(status: ItemStatus, reason?: string) {
    const saved = await save({ action: 'item-status', target, itemId: item.id, status, reason },
      status === 'MOVED' ? 'Пункт уже в плане следующей недели.' : 'Отметка сохранена. Итог обновлён.');
    if (saved) setEdit(null);
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('value') ?? '').trim();
    if (!value) return;
    if (edit === 'NOT_DONE' || edit === 'MOVED') await mark(edit, value);
    if (edit === 'text' && await save({ action: 'item-text', target, itemId: item.id, text: value }, 'Пункт обновлён.')) {
      setEdit(null);
    }
  }

  return (
    <li className={`min-w-0 border-t border-grid-line px-2 py-2 ${statusStyle[item.status]}`}>
      <p className="whitespace-pre-wrap break-words text-sm font-semibold text-ink">{item.text}</p>
      <p className="mt-0.5 text-xs text-ink-muted">
        {statusLabel[item.status]}
        {item.status === 'MOVED' && ` · в неделю ${toRange}`}
        {item.carriedFrom && item.status === 'PENDING' && ' · из предыдущей недели'}
        {item.reason && <span className="block whitespace-pre-wrap break-words">{item.reason}</span>}
      </p>
      {(canMark || editableText) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {canMark && (
            <>
              <button type="button" aria-pressed={item.status === 'DONE'} disabled={busy}
                className="btn-brutal min-h-9 px-2 py-1 text-xs aria-pressed:bg-done"
                onClick={() => void mark(item.status === 'DONE' ? 'PENDING' : 'DONE')}>
                {item.status === 'DONE' ? '✓ Снять отметку' : 'Выполнено'}
              </button>
              <button type="button" aria-expanded={edit === 'NOT_DONE'} disabled={busy}
                className="btn-brutal min-h-9 px-2 py-1 text-xs aria-expanded:bg-surface-alt"
                onClick={() => setEdit(edit === 'NOT_DONE' ? null : 'NOT_DONE')}>
                {item.status === 'NOT_DONE' ? 'Изменить причину' : 'Не выполнено'}
              </button>
              <button type="button" aria-expanded={edit === 'MOVED'} disabled={busy}
                className="btn-brutal min-h-9 px-2 py-1 text-xs aria-expanded:bg-surface-alt"
                onClick={() => setEdit(edit === 'MOVED' ? null : 'MOVED')}>
                Перенести
              </button>
              {item.status === 'NOT_DONE' && (
                <button type="button" disabled={busy} className="min-h-9 px-2 text-xs underline underline-offset-2"
                  onClick={() => void mark('PENDING')}>Снять отметку</button>
              )}
            </>
          )}
          {editableText && (
            <details className="text-xs">
              <summary className="cursor-pointer py-2 text-ink-muted">Ещё</summary>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <button type="button" disabled={busy} className="min-h-8 underline underline-offset-2"
                  onClick={() => setEdit('text')}>Изменить пункт</button>
                {!item.carriedFrom && (
                  <button type="button" disabled={busy} className="min-h-8 underline underline-offset-2"
                    onClick={() => setEdit('remove')}>Убрать из плана</button>
                )}
              </div>
            </details>
          )}
        </div>
      )}
      {(edit === 'NOT_DONE' || edit === 'MOVED' || edit === 'text') && (
        <form key={edit} className="mt-2 flex flex-wrap items-end gap-2" method="post" action={path}
          onSubmit={(event) => void apply(event)}>
          <label className="min-w-0 flex-[1_1_13rem] text-xs font-semibold">
            {edit === 'text' ? 'Текст пункта' : edit === 'MOVED' ? `Причина переноса на ${toRange}` : 'Почему не выполнено'}
            <textarea name="value" rows={2} maxLength={edit === 'text' ? WEEKLY_TEXT_LIMIT : 300}
              className="input-brutal mt-1 block min-w-0 w-full text-base" required
              defaultValue={edit === 'text' ? item.text : edit === 'NOT_DONE' ? item.reason ?? '' : ''} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn-brutal min-h-9 px-2 py-1 text-xs font-semibold">
              {edit === 'MOVED' ? 'Перенести пункт' : 'Сохранить'}
            </button>
            <button type="button" className="min-h-9 px-1 text-xs underline underline-offset-2"
              onClick={() => setEdit(null)}>Отмена</button>
          </div>
        </form>
      )}
      {edit === 'remove' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span>Убрать этот пункт из плана?</span>
          <button type="button" disabled={busy} className="btn-brutal min-h-9 px-2"
            onClick={async () => {
              if (await save({ action: 'remove-item', target, itemId: item.id }, 'Пункт убран из плана.')) setEdit(null);
            }}>Убрать</button>
          <button type="button" className="min-h-9 underline underline-offset-2" onClick={() => setEdit(null)}>Отмена</button>
        </div>
      )}
    </li>
  );
}

function WeeklyItems({ items, target, toRange, busy, save }: {
  items: Item[];
  target: ItemTarget;
  toRange: string;
  busy: boolean;
  save: Save;
}) {
  return (
    <ul className="mt-2">
      {items.map((item) => <WeeklyItemRow key={item.id} item={item} target={target}
        toRange={toRange} busy={busy} save={save} />)}
    </ul>
  );
}

function AddWeeklyItem({ target, busy, save }: { target: 'plan' | 'next'; busy: boolean; save: Save }) {
  return (
    <form className="mt-2 flex flex-wrap items-end gap-2" method="post" action={path} onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const text = String(new FormData(form).get('text') ?? '').trim();
      if (text && await save({ action: 'add-item', target, text }, 'Пункт добавлен.')) form.reset();
    }}>
      <label className="min-w-0 flex-[1_1_13rem] text-xs font-semibold">
        {target === 'next' ? 'Новый пункт следующей недели' : 'Новый пункт плана'}
        <input name="text" type="text" required maxLength={WEEKLY_TEXT_LIMIT} className="input-brutal mt-1 block min-w-0 w-full text-base" />
      </label>
      <button type="submit" disabled={busy} className="btn-brutal min-h-10 px-3 py-1 text-sm font-semibold">
        Добавить пункт
      </button>
    </form>
  );
}

function WeeklyReportPreview({ generated, supplement, target, busy, save }: {
  generated: string;
  supplement: string | null;
  target: WeeklyKind;
  busy: boolean;
  save: Save;
}) {
  const report = [generated, supplement && 'Дополнительно\n' + supplement].filter(Boolean).join('\n\n');
  return (
    <div id={`weekly-preview-${target}`} className="mt-3 min-w-0 scroll-mt-16 border-t border-grid-line pt-2">
      <h3 className="text-sm font-bold">Отчёт по отметкам</h3>
      {report ? (
        <>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{report}</p>
          <div className="mt-2"><CopyDayPlan value={report} subject="отчёт" /></div>
        </>
      ) : (
        <p className="mt-1 text-sm text-ink-muted">Здесь появится итог по пунктам недельного плана.</p>
      )}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-semibold">{supplement ? 'Изменить дополнение' : 'Дополнить отчёт'}</summary>
        <form className="mt-2" key={supplement ?? ''} method="post" action={path} onSubmit={(event) => {
          event.preventDefault();
          const text = String(new FormData(event.currentTarget).get('text') ?? '').trim();
          void save({ action: 'report-supplement', target, text }, 'Дополнение к отчёту сохранено.');
        }}>
          <textarea name="text" rows={6} aria-label="Дополнение к отчёту" maxLength={WEEKLY_TEXT_LIMIT}
            defaultValue={supplement ?? ''} className="input-brutal block min-h-36 min-w-0 w-full resize-y text-base leading-relaxed sm:min-h-44"
            placeholder="Дополнительные результаты или комментарий" />
          <button type="submit" disabled={busy} className="btn-brutal mt-2 min-h-9 px-2 py-1 text-xs font-semibold">
            Сохранить дополнение
          </button>
        </form>
      </details>
    </div>
  );
}

export function WeeklyEntryForms({ cycle, api = browserFetch, initial }: {
  cycle?: string;
  api?: (url: string, init?: RequestInit) => Promise<Response>;
  initial?: WeeklyOverview;
}) {
  const [view, setView] = useState<WeeklyOverview | null>(initial ?? null);
  const [active, setActive] = useState<WeeklyKind>('report');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const saving = useRef(false);
  const unavailable = busy || !ready;

  useEffect(() => {
    setReady(true);
    if (initial) {
      setView(initial);
      return;
    }
    const controller = new AbortController();
    setView(null);
    setMessage(null);
    void api(path + (cycle ? '?cycle=' + encodeURIComponent(cycle) : ''), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const payload = await response.json() as WeeklyOverview;
        if (!controller.signal.aborted) setView(payload);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage('Не удалось открыть недельные формы. Попробуйте обновить страницу.');
      });
    return () => controller.abort();
  }, [api, cycle, initial]);

  const save: Save = async (payload, confirmation) => {
    if (saving.current || !ready || !view) return false;
    saving.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const response = await api(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, cycle: view.cycle.planStart }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(result?.error || 'Не удалось сохранить. Попробуйте ещё раз.');
      }
      setView(await response.json() as WeeklyOverview);
      setMessage(confirmation);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось сохранить. Попробуйте ещё раз.');
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  async function submitText(event: FormEvent<HTMLFormElement>, kind: WeeklyKind) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get('text') ?? '').trim();
    if (!text) {
      setMessage('Заполните текст перед сдачей.');
      return;
    }
    await save({ kind, text }, kind === 'plan' ? 'Недельный план сохранён.' : 'Недельный отчёт сохранён.');
  }

  const row = view?.rows[0];
  const nextWeek = view?.cycle.nextPlanStart;
  const periods = view && nextWeek ? {
    plan: weeklyRange(view.cycle.planStart, view.cycle.planEnd),
    report: weeklyRange(view.cycle.reportStart, view.cycle.reportEnd),
    next: weeklyRange(nextWeek, coordinationCycle(nextWeek).planEnd),
  } : null;
  const itemsText = view?.cycle.structuredPlan ? row?.planItems.map((item) => item.text).join('\n') : '';
  const planText = itemsText || row?.plan.text || '';
  const hasManualReport = Boolean(row?.report.submittedAt && !row.report.automatic);
  const completed = row?.planItems.filter((item) => item.status === 'DONE').length ?? 0;

  return (
    <section id="weekly-coordination" className="brutal-box-flat mb-3 min-w-0 scroll-mt-16 p-3" aria-labelledby="weekly-title">
      <h2 id="weekly-title" className="text-base font-bold">План и отчёт недели</h2>
      {!view && !message && <p className="mt-1 text-sm text-ink-muted">Загружаем недельные формы…</p>}
      {view && row && periods && (
        <>
          <div className="my-2 grid grid-cols-2 gap-2">
            {(['report', 'plan'] as const).map((kind) => (
              <button key={kind} type="button" aria-pressed={active === kind} aria-controls={`weekly-form-${kind}`}
                className="btn-brutal min-h-11 px-2 py-1 text-left text-sm font-semibold aria-pressed:bg-surface-alt aria-pressed:underline"
                onClick={() => { setActive(kind); setMessage(null); }}>
                {kind === 'plan' ? 'План на неделю' : 'Отчёт за неделю'}
                <span className="block text-xs font-normal text-ink-muted">{periods[kind]}</span>
              </button>
            ))}
          </div>
          {message && <p role="status" className="my-2 text-sm font-semibold">{message}</p>}
          <div id="weekly-form-plan" hidden={active !== 'plan'} aria-busy={busy}>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Пункты недельного плана</h3>
                <p className="text-xs text-ink-muted">
                  {view.cycle.structuredPlan && row.planItems.length > 0 && `Выполнено ${completed} из ${row.planItems.length} · `}
                  {WEEKLY_STATUS_LABEL[row.plan.state]}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {view.cycle.structuredPlan && <a href="#weekly-preview-plan" className="text-xs font-semibold underline underline-offset-2">Итог по отметкам ↓</a>}
                <CopyDayPlan value={planText} />
              </div>
            </div>
            {view.cycle.structuredPlan && <>
              <WeeklyItems items={row.planItems} target="plan" toRange={periods.next} busy={unavailable} save={save} />
              <AddWeeklyItem target="plan" busy={unavailable} save={save} />
            </>}
            {view.cycle.structuredPlan && row.planItems.length > 0 && !row.plan.submittedAt && (
              <button type="button" disabled={unavailable} className="brutal-press btn-brutal mt-2 min-h-10 bg-done px-3 py-1 text-sm font-semibold"
                onClick={() => void save({ action: 'submit-plan' }, 'Недельный план сохранён.')}>Сдать план</button>
            )}
            <details className="mt-3 text-sm" open={!view.cycle.structuredPlan || undefined}>
              <summary className="cursor-pointer font-semibold">{planText ? 'Редактировать план текстом' : 'Вставить план текстом'}</summary>
              <form key={planText} className="mt-2" method="post" action={path} onSubmit={(event) => void submitText(event, 'plan')}>
                <textarea aria-label="План на неделю" name="text" rows={8} maxLength={WEEKLY_TEXT_LIMIT} required
                  defaultValue={planText} placeholder="По одному пункту на строку"
                  className={weekTextClass} />
                <button type="submit" disabled={unavailable} className="btn-brutal mt-2 min-h-9 px-3 py-1 text-sm">
                  {row.plan.submittedAt ? 'Сохранить план' : 'Сдать план'}
                </button>
              </form>
            </details>
            {view.cycle.structuredPlan && <WeeklyReportPreview generated={row.currentGeneratedReport} supplement={row.currentReportSupplement}
              target="plan" busy={unavailable} save={save} />}
            {view.cycle.structuredPlan && nextWeek && nextWeek > coordinationCycle(todayKey()).planStart && <details className="mt-3 border-t border-grid-line pt-2 text-sm">
              <summary className="cursor-pointer font-semibold">Следующая неделя · {periods.next} · {row.nextPlanItems.length}</summary>
              <p className="mt-1 text-xs text-ink-muted">Перенесённые пункты войдут в план, когда начнётся следующая неделя.</p>
              <WeeklyItems items={row.nextPlanItems} target="next" toRange={periods.next} busy={unavailable} save={save} />
              <AddWeeklyItem target="next" busy={unavailable} save={save} />
            </details>}
          </div>
          <div id="weekly-form-report" hidden={active !== 'report'} aria-busy={busy}>
            <p className="mt-3 text-xs text-ink-muted">
              {row.report.automatic ? 'Сформирован автоматически' : WEEKLY_STATUS_LABEL[row.report.state]}
            </p>
            {view.cycle.structuredReport && row.reportItems.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-semibold">Отметки по плану · {row.reportItems.length}</summary>
                <WeeklyItems items={row.reportItems} target="report" toRange={periods.plan} busy={unavailable} save={save} />
              </details>
            )}
            {view.cycle.structuredReport && <WeeklyReportPreview generated={row.generatedReport} supplement={row.reportSupplement} target="report" busy={unavailable} save={save} />}
            {hasManualReport && row.report.text && (
              <details className="mt-3 border-t border-grid-line pt-2 text-sm" open>
                <summary className="cursor-pointer font-semibold">Сданный отчёт</summary>
                <p className="mt-1 whitespace-pre-wrap break-words">{row.report.text}</p>
                <div className="mt-2"><CopyDayPlan value={row.report.text} subject="отчёт" /></div>
              </details>
            )}
            {view.cycle.structuredReport && !row.report.automatic && (row.generatedReport || row.reportSupplement) && (
              <button type="button" disabled={unavailable} className="btn-brutal brutal-press mt-2 min-h-10 bg-done px-3 py-1 text-sm font-semibold"
                onClick={() => void save({ action: 'submit-generated-report', target: 'report' }, 'Недельный отчёт сохранён.')}>
                {hasManualReport ? 'Дополнить сданный отчёт отметками' : 'Сдать по отметкам'}
              </button>
            )}
            <details className="mt-3 text-sm" open={!view.cycle.structuredReport && !hasManualReport || undefined}>
              <summary className="cursor-pointer font-semibold">{hasManualReport ? 'Редактировать сданный отчёт' : 'Заполнить отчёт вручную'}</summary>
              <form key={row.report.text ?? ''} className="mt-2" method="post" action={path} onSubmit={(event) => void submitText(event, 'report')}>
                <textarea aria-label="Отчёт за неделю" name="text" rows={8} maxLength={WEEKLY_TEXT_LIMIT} required
                  defaultValue={hasManualReport ? row.report.text ?? '' : ''}
                  placeholder="Результаты недели и что осталось в работе"
                  className={weekTextClass} />
                <button type="submit" disabled={unavailable} className="btn-brutal mt-2 min-h-9 px-3 py-1 text-sm">
                  {row.report.submittedAt ? 'Сохранить отчёт' : 'Сдать отчёт'}
                </button>
              </form>
            </details>
          </div>
          {row.archiveReport && <details className="mt-3 border-t border-grid-line pt-2 text-sm">
            <summary className="cursor-pointer font-semibold">Архивный отчёт за 18–24 ноября</summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{row.archiveReport}</p>
          </details>}
        </>
      )}
      {!view && message && <p role="status" className="mt-2 text-sm font-semibold">{message}</p>}
    </section>
  );
}
