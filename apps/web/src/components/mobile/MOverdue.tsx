'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { PersonPicker } from '../PersonPicker.js';
import type { planOverdueView } from '../../lib/plan-overdue.js';
import { fmtAge } from '../../lib/coordination-hanging.js';
import { makeOp } from './DayList.js';
import { MPlanItemActions } from './MPlanItemActions.js';
import { Spinner, type Api } from './ui.js';

type View = NonNullable<Awaited<ReturnType<typeof planOverdueView>>>;

const button = 'brutal-press btn-brutal min-h-9 px-2.5 py-1 text-sm';

function shortDay(key: string) {
  return key.slice(8, 10) + '.' + key.slice(5, 7);
}

export function MOverdue({ api, initialQuery }: { api: Api; initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    void api('/api/m/overdue?' + query)
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const payload = await response.json() as View;
        if (active) {
          setView(payload);
          setError(null);
        }
      })
      .catch(() => { if (active) setError('Не удалось открыть список.'); });
    return () => { active = false; };
  }, [api, query, refresh]);

  function select(next: string) {
    if (next === query) return;
    setView(null);
    setError(null);
    setQuery(next);
  }

  function findPerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = new FormData(event.currentTarget).get('u');
    if (typeof id === 'string' && id) select('u=' + encodeURIComponent(id));
  }

  if (error) {
    return (
      <div className="p-3">
        <p role="status" className="mb-2 text-base">{error}</p>
        <button type="button" className={button} onClick={() => { setError(null); setRefresh((n) => n + 1); }}>Повторить</button>
      </div>
    );
  }
  if (!view) return <Spinner text="Загружаем пункты плана…" />;

  const op = makeOp(api, async () => setRefresh((n) => n + 1));
  return (
    <div className="flex min-w-0 flex-col gap-3 p-3">
      <h1 className="font-display text-lg font-bold">Просрочено в плане</h1>
      {(view.people.length > 0 || view.canSeeTeam) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <button type="button" className={button} onClick={() => select('u=' + view.realId)} aria-pressed={!view.team && view.selectedId === view.realId}
            style={!view.team && view.selectedId === view.realId ? { background: 'var(--color-ritual)' } : undefined}>
            Мои пункты
          </button>
          {view.canSeeTeam && (
            <button type="button" className={button} onClick={() => select('team=1')} aria-pressed={view.team}
              style={view.team ? { background: 'var(--color-meeting)' } : undefined}>Команда координации</button>
          )}
          {view.people.length > 0 && (
            <form className="flex w-full min-w-0 items-start gap-2" onSubmit={findPerson}>
              <div className="min-w-0 flex-1"><PersonPicker key={query} people={view.people} name="u" placeholder="Фамилия или имя" /></div>
              <button className={button}>Показать</button>
            </form>
          )}
        </div>
      )}
      {view.groups.length === 0 && <p className="text-ink-muted">В списке наблюдения пока нет сотрудников.</p>}
      {view.groups.map((group) => (
        <section key={group.id} className="brutal-box-flat min-w-0 p-3" style={{ borderLeftWidth: 4, borderLeftColor: group.items.length ? 'var(--color-overdue)' : undefined }}>
          <h2 className="break-words text-base font-bold">{group.name}</h2>
          {group.department && <p className="text-sm text-ink-muted">{group.department}</p>}
          {!group.items.length && <p className="mt-1 text-sm text-ink-muted">Просроченных пунктов нет.</p>}
          <ul className="divide-y divide-grid-line">
            {group.items.map((item) => (
              <li key={item.id} className="py-2">
                <p className="text-sm text-ink-muted">План на {shortDay(item.day)} · {fmtAge(item.daysLate)} просрочки</p>
                <p className="my-1 whitespace-pre-wrap break-words text-[16px] leading-relaxed">{item.text}</p>
                {group.own && <MPlanItemActions id={item.id} day={item.day} today={view.today} op={op} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
