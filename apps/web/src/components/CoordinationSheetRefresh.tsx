'use client';

import { useRef, useState } from 'react';

type Requester = (path: string, init?: RequestInit) => Promise<Response>;

export function CoordinationSheetRefresh({ api }: { api?: Requester }) {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  async function refresh() {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setMessage('');
    try {
      const endpoint = '/api/integrations/coordination-sheet/refresh' + (api ? '?mobile=1' : '');
      const response = await (api ?? fetch)(endpoint, {
        method: 'POST', headers: { 'x-planner-action': 'coordination-sheet-refresh' },
      });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.error ?? 'Не удалось обновить таблицу.');
        return;
      }
      const update = result.written ? `Обновлено ячеек: ${result.written}.` : 'Новых изменений нет.';
      const skipped = result.conflicts ? ` Требуют сверки: ${result.conflicts}.` : '';
      setMessage(update + skipped);
    } catch {
      setMessage('Не удалось проверить обновление. Попробуйте ещё раз.');
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <button type="button" onClick={refresh} disabled={pending} aria-busy={pending}
        className="brutal-press btn-brutal min-h-9 whitespace-nowrap px-2.5 py-1 text-sm font-semibold disabled:opacity-60">
        {pending ? 'Обновляем таблицу…' : 'Обновить Google-таблицу'}
      </button>
      <span role="status" className="max-w-xs text-xs text-ink-muted">{message}</span>
    </div>
  );
}
