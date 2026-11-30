'use client';

/** Мобильный выбор сотрудников: поиск по части фамилии/имени, чипы с ✕. */

import { useMemo, useState } from 'react';

import { hair, line } from './ui.js';

export interface MPerson {
  id: number;
  label: string;
  hint?: string | null;
}

function norm(s: string): string {
  return s.toLowerCase().replaceAll('ё', 'е');
}

export function MPersonPicker({
  people,
  selected,
  onChange,
  multi = false,
  placeholder = 'поиск: фамилия…',
}: {
  people: MPerson[];
  selected: number[];
  onChange: (ids: number[]) => void;
  multi?: boolean;
  placeholder?: string;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const matches = useMemo(() => {
    const pool = people.filter((p) => !selected.includes(p.id));
    const nq = norm(q.trim());
    if (!nq) return pool.slice(0, 6);
    const tokens = nq.split(/\s+/);
    return pool
      .filter((p) => {
        const hay = norm(`${p.label} ${p.hint ?? ''}`);
        const words = hay.split(/\s+/);
        return tokens.every((t) => words.some((w) => w.startsWith(t)) || hay.includes(t));
      })
      .slice(0, 6);
  }, [q, people, selected]);

  const pick = (id: number) => {
    onChange(multi ? [...selected, id] : [id]);
    setQ('');
    if (!multi) setOpen(false);
  };

  const showInput = multi || selected.length === 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, minHeight: 40, ...hair, background: 'var(--color-surface-alt)', padding: '5px 8px' }}>
        {selected.map((id) => (
          <span key={id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, ...hair, background: 'var(--color-surface)', padding: '4px 7px' }}>
            {byId.get(id)?.label ?? `#${id}`}
            <button type="button" aria-label="Убрать" onClick={() => onChange(selected.filter((x) => x !== id))} style={{ border: 0, background: 'transparent', fontWeight: 700, opacity: 0.5, padding: '0 2px', fontFamily: 'inherit' }}>
              ✕
            </button>
          </span>
        ))}
        {showInput && (
          <input
            value={q}
            placeholder={selected.length === 0 ? placeholder : '+ ещё…'}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 180)}
            style={{ flex: 1, minWidth: 90, border: 0, outline: 'none', background: 'transparent', fontSize: 14, fontFamily: 'inherit' }}
          />
        )}
      </div>
      {open && showInput && matches.length > 0 && (
        <div style={{ ...line, background: 'var(--color-surface)', boxShadow: '3px 3px 0 var(--color-border)', maxHeight: 220, overflowY: 'auto' }}>
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p.id);
              }}
              onTouchStart={(e) => {
                e.preventDefault();
                pick(p.id);
              }}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--color-grid-line)', background: 'transparent', padding: '10px 10px', fontFamily: 'inherit' }}
            >
              <span style={{ fontSize: 13, fontWeight: 600 }}>{p.label}</span>
              {p.hint && <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--color-ink-muted)' }}>{p.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
