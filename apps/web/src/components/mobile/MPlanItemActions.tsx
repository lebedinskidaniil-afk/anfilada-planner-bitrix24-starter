'use client';

import { useState, type FormEvent } from 'react';

export type PlanOperation = (body: Record<string, unknown>) => Promise<boolean>;

export function MPlanItemActions({ id, day, today, canDelete = false, op }: {
  id: string;
  day: string;
  today: string;
  canDelete?: boolean;
  op: PlanOperation;
}) {
  const [form, setForm] = useState<'move' | 'cancel' | null>(null);
  const [busy, setBusy] = useState(false);
  const tomorrow = new Date(day + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const target = day < today ? today : tomorrow.toISOString().slice(0, 10);
  const button = 'brutal-press btn-brutal min-h-8 px-2 py-1 text-sm';

  async function send(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      if (await op({ id, ...body })) setForm(null);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = String(data.get('reason') ?? '').trim();
    if (!reason) return;
    void send(form === 'move' ? { op: 'movePlan', to: data.get('date'), reason } : { op: 'cancelPlan', reason });
  }

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} aria-expanded={form === 'move'} onClick={() => setForm(form === 'move' ? null : 'move')}>
          Перенести
        </button>
        {canDelete ? (
          <button type="button" className={button} disabled={busy} onClick={() => void send({ op: 'deletePlan' })}>
            Удалить
          </button>
        ) : (
          <button type="button" className={button} disabled={busy} aria-expanded={form === 'cancel'} onClick={() => setForm(form === 'cancel' ? null : 'cancel')}>
            Убрать из плана
          </button>
        )}
      </div>
      {form && (
        <form key={form} className="mt-2 flex min-w-0 flex-wrap items-center gap-2" onSubmit={submit}>
          {form === 'move' && (
            <input className="input-brutal min-w-0" type="date" name="date" aria-label="Новая дата" defaultValue={target} required />
          )}
          <input className="input-brutal min-w-24 flex-1" name="reason" aria-label={form === 'move' ? 'Причина переноса' : 'Причина отмены'} placeholder="Причина" required />
          <button type="submit" disabled={busy} className={button} style={{ background: 'var(--color-meeting)' }}>
            {form === 'move' ? 'Подтвердить перенос' : 'Подтвердить отмену'}
          </button>
        </form>
      )}
    </div>
  );
}
