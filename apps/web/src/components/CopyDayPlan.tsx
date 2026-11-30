'use client';

import { useEffect, useRef, useState } from 'react';

export function CopyDayPlan({ value, subject = 'план' }: { value: string; subject?: 'план' | 'отчёт' }) {
  const [copy, setCopy] = useState<{ value: string; state: 'copied' | 'manual' } | null>(null);
  const [ready, setReady] = useState(false);
  const state = copy?.value === value ? copy.state : 'idle';
  useEffect(() => setReady(true), []);
  const copyField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === 'manual') {
      copyField.current?.focus();
      copyField.current?.select();
    }
  }, [state]);
  if (!value) return null;
  return (
    <div className="min-w-0">
      <button type="button" disabled={!ready} className="btn-brutal min-h-8 px-2 py-1 text-sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopy({ value, state: 'copied' });
          } catch {
            setCopy({ value, state: 'manual' });
          }
        }}>
        Скопировать весь {subject}
      </button>
      {state === 'copied' && <span role="status" className="ml-2 text-xs text-ink-muted">{subject === 'план' ? 'План скопирован' : 'Отчёт скопирован'}</span>}
      {state === 'manual' && (
        <label className="mt-2 block text-xs text-ink-muted">
          Скопируйте выделенный текст.
          <textarea ref={copyField} readOnly value={value} rows={5} className="input-brutal mt-1 block w-full text-sm" />
        </label>
      )}
    </div>
  );
}
