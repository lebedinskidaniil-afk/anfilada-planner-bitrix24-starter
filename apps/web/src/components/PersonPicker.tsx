'use client';

/**
 * Выбор сотрудника(-ов) с умным поиском: печатаешь часть фамилии/имени —
 * выпадает список, клик или Enter выбирает. multi — несколько (чипы с ✕).
 *
 * Для серверных форм: выбранные id кладутся в скрытые input'ы с именем
 * `name` (multi — по одному на выбранного), сервер читает fd.getAll(name).
 */

import { useMemo, useRef, useState } from 'react';

export interface PickerPerson {
  id: number;
  /** «Фамилия Имя». */
  label: string;
  /** Должность — вторая строка в подсказке. */
  hint?: string;
}

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;
const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

function norm(s: string): string {
  return s.toLowerCase().replaceAll('ё', 'е');
}

export function PersonPicker({
  people,
  name,
  defaultIds = [],
  multi = false,
  placeholder = 'поиск: фамилия или имя…',
}: {
  people: PickerPerson[];
  name: string;
  defaultIds?: number[];
  multi?: boolean;
  placeholder?: string;
}) {
  const [selected, setSelected] = useState<number[]>(defaultIds);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const matches = useMemo(() => {
    const pool = people.filter((p) => !selected.includes(p.id));
    const nq = norm(q.trim());
    if (!nq) return pool.slice(0, 8);
    const tokens = nq.split(/\s+/);
    const scored: Array<{ p: PickerPerson; score: number }> = [];
    for (const p of pool) {
      const hay = norm(`${p.label} ${p.hint ?? ''}`);
      const words = hay.split(/\s+/);
      let score = 0;
      let ok = true;
      for (const t of tokens) {
        if (words.some((w) => w.startsWith(t))) score += 2;
        else if (hay.includes(t)) score += 1;
        else {
          ok = false;
          break;
        }
      }
      if (ok) scored.push({ p, score });
    }
    return scored
      .sort((a, b) => b.score - a.score || a.p.label.localeCompare(b.p.label, 'ru'))
      .slice(0, 8)
      .map((x) => x.p);
  }, [q, people, selected]);

  const pick = (id: number) => {
    setSelected((prev) => (multi ? [...prev, id] : [id]));
    setQ('');
    setHi(0);
    if (multi) inputRef.current?.focus();
    else setOpen(false);
  };
  const remove = (id: number) => setSelected((prev) => prev.filter((x) => x !== id));

  const showInput = multi || selected.length === 0;

  return (
    <div className="relative min-w-44">
      {/* выбранные — в форму скрытыми полями */}
      {selected.map((id) => (
        <input key={id} type="hidden" name={name} value={id} />
      ))}

      <div
        className="flex min-h-8 flex-wrap items-center gap-1 px-1.5 py-1"
        style={{ ...thin, background: 'var(--color-surface-alt)' }}
      >
        {selected.map((id) => (
          <span
            key={id}
            className="flex items-center gap-1 px-1.5 py-0.5 text-xs font-semibold"
            style={{ ...hair, background: 'var(--color-surface)' }}
          >
            {byId.get(id)?.label ?? `#${id}`}
            <button
              type="button"
              aria-label="Убрать"
              className="font-bold opacity-50 hover:opacity-100"
              onClick={() => remove(id)}
            >
              ✕
            </button>
          </span>
        ))}
        {showInput && (
          <input
            ref={inputRef}
            value={q}
            placeholder={selected.length === 0 ? placeholder : '+ ещё…'}
            className="min-w-24 flex-1 bg-transparent text-sm outline-none"
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
              setHi(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (!open || matches.length === 0) {
                if (e.key === 'Enter' && q.trim()) e.preventDefault();
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHi((h) => Math.min(h + 1, matches.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHi((h) => Math.max(h - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const m = matches[hi];
                if (m) pick(m.id);
              } else if (e.key === 'Escape') {
                setOpen(false);
              }
            }}
          />
        )}
      </div>

      {open && showInput && matches.length > 0 && (
        <ul
          className="absolute right-0 left-0 z-30 mt-0.5 max-h-64 overflow-y-auto"
          style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow)' }}
        >
          {matches.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                className="block w-full px-2 py-1.5 text-left text-sm"
                style={i === hi ? { background: 'var(--color-task)' } : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p.id)}
                onMouseEnter={() => setHi(i)}
              >
                <span className="font-semibold">{p.label}</span>
                {p.hint && <span className="ml-2 text-xs opacity-50">{p.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
