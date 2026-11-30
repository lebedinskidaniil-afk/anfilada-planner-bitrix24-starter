'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_THEME, isPlannerTheme, type PlannerTheme } from '../lib/theme.js';

type ThemeRequest = (url: string, init?: RequestInit) => Promise<Response>;

const ThemeContext = createContext<{
  theme: PlannerTheme;
  pending: boolean;
  error: boolean;
  change: (theme: PlannerTheme) => void;
} | null>(null);

export function PlannerAppearance({
  initialTheme,
  api,
  className,
  children,
}: {
  initialTheme?: PlannerTheme;
  api?: ThemeRequest;
  className?: string;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState(initialTheme ?? DEFAULT_THEME);
  const [pending, setPending] = useState(initialTheme === undefined);
  const [error, setError] = useState(false);
  const request = useCallback((url: string, init?: RequestInit) => api ? api(url, init) : fetch(url, init), [api]);

  useEffect(() => {
    if (initialTheme !== undefined) return;
    let active = true;
    void request('/api/theme')
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { theme?: unknown };
        if (active && isPlannerTheme(data.theme)) setTheme(data.theme);
      })
      .catch(() => {})
      .finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [initialTheme, request]);

  async function change(next: PlannerTheme) {
    if (pending || next === theme) return;
    setPending(true);
    setError(false);
    try {
      const response = await request('/api/theme', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ theme: next }),
      });
      if (!response.ok) throw new Error('theme save failed');
      setTheme(next);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, pending, error, change }}>
      <div data-theme={theme} className={className} style={{ background: 'var(--color-bg)', color: 'var(--color-ink)' }}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const appearance = useContext(ThemeContext);
  if (!appearance) return null;
  return (
    <label className={compact ? 'relative shrink-0' : 'flex flex-col gap-1'}>
      <span className={compact ? 'sr-only' : 'brutal-caps opacity-65'}>Тема оформления</span>
      <select
        className="input-brutal max-w-full cursor-pointer px-1.5 py-1 text-xs font-semibold"
        value={appearance.theme}
        disabled={appearance.pending}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (isPlannerTheme(value)) appearance.change(value);
        }}
        title="Тема оформления"
      >
        <option value="brutal">{compact ? 'Тема: обычная' : 'Обычная'}</option>
        <option value="neutral">{compact ? 'Тема: нейтральная' : 'Нейтральная'}</option>
        <option value="minimal">{compact ? 'Тема: лаконичная' : 'Лаконичная'}</option>
      </select>
      {appearance.error && <span role="status" className={compact ? 'absolute right-0 top-full z-40 w-max bg-surface p-1 text-xs' : 'text-xs'}>Тема не сохранилась. Повторите выбор.</span>}
    </label>
  );
}
