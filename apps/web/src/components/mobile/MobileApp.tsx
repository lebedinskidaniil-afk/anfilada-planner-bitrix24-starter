'use client';

/**
 * Мобильная оболочка планнера: живёт ВНУТРИ Битрикса и не зависит от
 * cookies (webview их режет). Порядок входа:
 *   1) ?s=<билет> (iframe без cookies) → обмен на токен сессии;
 *   2) сохранённый токен из sessionStorage;
 *   3) живая cookie-сессия (где cookies работают);
 *   4) BX24 JS SDK (мобильное приложение: APP_SID) → mobile-auth.
 * Токен ходит заголовком Authorization: Bearer во все /api/m/*.
 */

import { useCallback, useEffect, useState } from 'react';

import { PlannerAppearance, ThemeSwitch } from '../PlannerAppearance.js';
import { Icons, Spinner, type Api } from './ui.js';
import { WeeklyEntryForms } from '../WeeklyEntryForms.js';
import { MToday } from './MToday.js';
import { MCalendar } from './MCalendar.js';
import { MTasks } from './MTasks.js';
import { MTask } from './MTask.js';
import { MStrategy } from './MStrategy.js';
import { MSecretary } from './MSecretary.js';
import { MCoordination } from './MCoordination.js';
import { MOverdue } from './MOverdue.js';

type Tab = 'today' | 'weekly' | 'coord' | 'overdue' | 'calendar' | 'tasks' | 'strategy' | 'secretary';
type Boot = { state: 'loading' | 'ready' | 'error'; msg?: string };

const TOKEN_KEY = 'planner_m_token';

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
function saveToken(t: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* приватный режим — поживём в памяти */
  }
}

declare global {
  interface Window {
    BX24?: { init: (cb: () => void) => void; getAuth: () => { access_token?: string } | null };
  }
}

export function MobileApp() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const [token, setToken] = useState<string>('');
  const [tab, setTab] = useState<Tab>('today');
  const [taskId, setTaskId] = useState<number | null>(null);
  const [canCoord, setCanCoord] = useState(false);
  const [overdueQuery, setOverdueQuery] = useState('');

  const api: Api = useCallback(
    (path, init = {}) =>
      fetch(path, {
        ...init,
        credentials: 'same-origin',
        headers: {
          ...(init.headers ?? {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      }),
    [token],
  );

  useEffect(() => {
    let cancelled = false;
    const finish = (t: string) => {
      if (cancelled) return;
      if (t) saveToken(t);
      setToken(t);
      setBoot({ state: 'ready' });
    };
    const fail = (msg: string) => !cancelled && setBoot({ state: 'error', msg });

    const check = async (tok: string | null): Promise<boolean> => {
      try {
        const r = await fetch('/api/m/day', {
          credentials: 'same-origin',
          headers: tok ? { authorization: `Bearer ${tok}` } : {},
        });
        return r.ok;
      } catch {
        return false;
      }
    };

    const bxAuth = () => {
      const start = () => {
        if (!window.BX24) return fail('Не удалось связаться с Битрикс24 — откройте «Планнер» из меню портала ещё раз.');
        try {
          window.BX24.init(() => {
            const a = window.BX24?.getAuth();
            if (!a?.access_token) return fail('Битрикс24 не выдал токен — закройте и откройте планнер ещё раз.');
            void fetch('/api/bitrix/mobile-auth', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(a),
            }).then(async (r) => {
              if (!r.ok) return fail(`Вход не подтверждён (${r.status}) — попробуйте ещё раз.`);
              const d = (await r.json()) as { sessionToken?: string };
              finish(d.sessionToken ?? '');
            }).catch(() => fail('Сеть недоступна — попробуйте ещё раз.'));
          });
        } catch {
          fail('Ошибка инициализации Битрикс24.');
        }
      };
      const s = document.createElement('script');
      s.src = 'https://api.bitrix24.com/api/v1/';
      s.onload = start;
      s.onerror = () => fail('Не загрузился SDK Битрикс24 — проверьте интернет.');
      document.head.appendChild(s);
    };

    void (async () => {
      const url = new URL(window.location.href);

      // 1) одноразовый билет из десктопного iframe
      const ticket = url.searchParams.get('s');
      if (ticket) {
        try {
          const r = await fetch('/api/bitrix/ticket-token', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ t: ticket }),
          });
          if (r.ok) {
            const d = (await r.json()) as { sessionToken?: string };
            window.history.replaceState(null, '', '/m');
            return finish(d.sessionToken ?? '');
          }
        } catch {
          /* ниже другие пути */
        }
      }

      // 2) сохранённый токен
      const stored = readToken();
      if (stored && (await check(stored))) return finish(stored);

      // 3) cookie-сессия
      if (await check(null)) return finish('');

      // 4) мобильное приложение Битрикса (APP_SID)
      if (url.searchParams.get('APP_SID') || url.searchParams.get('DOMAIN')) return bxAuth();

      fail('Откройте «Планнер» из меню Битрикс24 — вход происходит через портал.');
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openTask = useCallback((id: number) => setTaskId(id), []);
  const openOverdue = (query = '') => {
    setTaskId(null);
    setOverdueQuery(query);
    setTab('overdue');
  };

  // Вкладка «Координация» — только обладателям коорд-доступа.
  useEffect(() => {
    if (boot.state !== 'ready') return;
    let cancelled = false;
    void api('/api/m/coordination?probe=1')
      .then((r) => !cancelled && setCanCoord(r.status === 204))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [boot.state, api]);

  if (boot.state !== 'ready') {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--color-bg)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'var(--font-sans)' }}>
        <span style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, border: '3px solid var(--color-border)', background: 'var(--color-surface)', boxShadow: '6px 6px 0 var(--color-border)', padding: '8px 20px', margin: '8px 0 10px 0' }}>
          Планнер
        </span>
        {boot.state === 'loading' ? (
          <Spinner text="Входим через Битрикс24…" />
        ) : (
          <p style={{ margin: 12, fontSize: 13, textAlign: 'center', maxWidth: 320, lineHeight: 1.45 }}>{boot.msg}</p>
        )}
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string; icon: () => React.ReactNode }> = [
    { id: 'today', label: 'Сегодня', icon: () => Icons.sun() },
    ...(canCoord ? [{ id: 'coord' as Tab, label: 'Коорд.', icon: () => Icons.target() }] : []),
    { id: 'calendar', label: 'Календарь', icon: () => Icons.cal() },
    { id: 'tasks', label: 'Задачи', icon: () => Icons.list() },
    { id: 'strategy', label: 'СО', icon: () => Icons.board() },
    { id: 'secretary', label: 'Секретарь', icon: () => Icons.chat() },
  ];

  return (
    <PlannerAppearance api={api} className="min-h-dvh">
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--color-bg)', fontFamily: 'var(--font-sans)', maxWidth: 640, margin: '0 auto', overflow: 'hidden' }}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-grid-line bg-surface px-3 py-1.5">
        <button type="button" className="brutal-press btn-brutal min-h-8 px-2.5 py-1 text-sm font-semibold" aria-pressed={tab === 'overdue'} onClick={() => openOverdue()}>
          Просрочено
        </button>
        <ThemeSwitch compact />
      </header>
      <main style={{ flex: 1, minHeight: 0, overflowY: taskId !== null || tab === 'secretary' ? 'hidden' : 'auto', display: 'flex', flexDirection: 'column' }}>
        {taskId !== null ? (
          <MTask api={api} id={taskId} back={() => setTaskId(null)} />
        ) : tab === 'today' ? (
          <MToday api={api} openTask={openTask} openWeekly={() => setTab('weekly')} />
        ) : tab === 'weekly' ? (
          <div className="p-3"><WeeklyEntryForms api={api} /></div>
        ) : tab === 'coord' ? (
          <MCoordination api={api} openOverdue={(userId) => openOverdue(userId == null ? 'team=1' : 'u=' + userId)} />
        ) : tab === 'overdue' ? (
          <MOverdue key={overdueQuery} api={api} initialQuery={overdueQuery} />
        ) : tab === 'calendar' ? (
          <MCalendar api={api} openTask={openTask} />
        ) : tab === 'tasks' ? (
          <MTasks api={api} openTask={openTask} />
        ) : tab === 'strategy' ? (
          <MStrategy api={api} openTask={openTask} />
        ) : (
          <MSecretary api={api} />
        )}
      </main>

      <nav style={{ flexShrink: 0, display: 'flex', borderTop: '2px solid var(--color-border)', background: 'var(--color-surface)' }}>
        {tabs.map((t) => {
          const active = tab === t.id && taskId === null;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTaskId(null);
                setTab(t.id);
              }}
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 3,
                padding: '9px 0 11px 0',
                border: 0,
                borderRight: '1px solid var(--color-grid-line)',
                background: active ? 'var(--color-meeting)' : 'transparent',
                fontFamily: 'inherit',
                color: 'var(--color-ink)',
              }}
            >
              {t.icon()}
              <span style={{ fontSize: 10, fontWeight: active ? 700 : 600 }}>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
    </PlannerAppearance>
  );
}
