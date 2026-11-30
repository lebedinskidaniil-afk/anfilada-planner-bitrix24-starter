'use client';

import { useEffect, useState } from 'react';
import type { DayReportView } from '@planner/db';
import { saveShutdown, submitReportByText } from '../lib/actions.js';
import { CopyDayPlan } from './CopyDayPlan.js';

type Result = { error?: string | null; submitted?: boolean; openCount?: number; processingFailed?: boolean };

export function OwnReportForm({ day, initial, api, onSaved, writable }: {
  day: string;
  initial: DayReportView;
  api?: (url: string, init?: RequestInit) => Promise<Response>;
  onSaved?: () => Promise<void>;
  writable: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const unavailable = !ready || busy;
  const [message, setMessage] = useState('');
  const [value, setValue] = useState(initial.draft ?? initial.supplement ?? (initial.automatic ? '' : initial.published) ?? '');
  const [mood, setMood] = useState(initial.mood === null ? '' : String(initial.mood));
  const includePlanFacts = !initial.submittedAt || initial.automatic || initial.supplement != null;
  const automaticPublished = initial.automatic && initial.published === 'Автоотчёт по отметкам плана\n' + initial.facts;

  async function save(draft: boolean) {
    if (unavailable || !writable) return;
    setBusy(true);
    setMessage('');
    try {
      const moodNumber = Number(mood);
      const rating = moodNumber >= 1 && moodNumber <= 3 ? moodNumber : null;
      let result: Result;
      if (api) {
        const response = await api('/api/m/op', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ op: draft ? 'saveReportDraft' : 'submitReport', day, note: value, mood: rating, includePlanFacts }),
        });
        result = await response.json() as Result;
        if (!response.ok && !result.error) throw new Error();
      } else {
        result = draft ? await saveShutdown(day, value, rating) : await submitReportByText(day, value, rating, includePlanFacts);
      }
      if (result.error) {
        setMessage(result.error);
        return;
      }
      await onSaved?.();
      if (draft) {
        setMessage('Черновик сохранён.');
      } else if (result.submitted) {
        const open = result.processingFailed ? ' Проверьте отметки в плане дня.'
          : result.openCount ? ` Осталось открытых пунктов — ${result.openCount}.` : '';
        setMessage('Отчёт сдан в Планнере.' + open);
      }
    } catch {
      setMessage('Не удалось сохранить. Текст остался в поле, попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="day-report" className="brutal-box scroll-mt-16 p-4" aria-labelledby="day-report-title"
      style={initial.submittedAt ? { borderLeft: '6px solid var(--color-done)' } : undefined}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="day-report-title" className="text-base font-bold">Отчёт за день</h2>
        <span className="text-sm text-ink-muted">
          {initial.submittedAt ? initial.automatic ? 'Автоотчёт' : 'Сдан' : initial.draft ? 'Черновик' : 'Срок до 9:30 следующего рабочего дня'}
          {initial.submittedAt && initial.draft && ' · есть черновик'}
        </span>
      </div>

      {initial.published && (!initial.facts || !automaticPublished) && (
        <details className="mt-2 border-t border-grid-line pt-2 text-sm">
          <summary className="cursor-pointer font-semibold">Отчёт в координации</summary>
          <p className="mt-1 whitespace-pre-wrap break-words">{initial.published}</p>
        </details>
      )}
      {initial.facts && (
        <details className="mt-2 border-t border-grid-line pt-2 text-sm" open={includePlanFacts || undefined}>
          <summary className="cursor-pointer font-semibold">Итоги по отметкам плана</summary>
          <p className="mt-1 whitespace-pre-wrap break-words" aria-live="polite">{initial.facts}</p>
          <div className="mt-2">
            <CopyDayPlan subject="отчёт" value={initial.published ?? initial.facts} />
          </div>
        </details>
      )}
      {writable && (
        <form className="mt-3 flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
          <label htmlFor="day-report-note" className="text-sm font-semibold">{includePlanFacts ? 'Дополнение к отчёту' : 'Текст отчёта'}</label>
          <textarea id="day-report-note" rows={8} maxLength={20000} value={value} readOnly={unavailable}
            onChange={(event) => setValue(event.target.value)} className="input-brutal min-h-48 min-w-0 w-full resize-y text-base leading-relaxed sm:min-h-64"
            placeholder={includePlanFacts ? 'По желанию: детали и результаты вне плана' : 'Что сделано, что осталось в работе'} />
          {initial.openCount > 0 && (
            <p className="text-sm text-ink-muted">Без отметки: {initial.openCount}.</p>
          )}
          {initial.facts && !initial.submittedAt && <p className="text-sm text-ink-muted">После окончания дня отчёт появится в координации автоматически.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Оценка дня" value={mood} disabled={unavailable} onChange={(event) => setMood(event.target.value)}
              className="input-brutal min-h-9 px-2 py-1 text-sm">
              <option value="">Оценка дня</option>
              <option value="3">3 · отличный день</option>
              <option value="2">2 · нормально</option>
              <option value="1">1 · тяжёлый день</option>
            </select>
            <button type="button" disabled={unavailable || (!value.trim() && !initial.draft)} onClick={() => void save(true)}
              className="btn-brutal min-h-9 px-2 py-1 text-sm">Сохранить черновик</button>
            <button type="submit" disabled={unavailable || (!value.trim() && !initial.facts)}
              className="brutal-press btn-brutal min-h-9 bg-done px-3 py-1 text-sm font-semibold">
              {busy ? 'Сохраняем…' : initial.submittedAt ? 'Обновить отчёт' : 'Сдать сейчас'}
            </button>
          </div>
          {message && <p role="status" className="text-sm font-semibold">{message}</p>}
        </form>
      )}
    </section>
  );
}
