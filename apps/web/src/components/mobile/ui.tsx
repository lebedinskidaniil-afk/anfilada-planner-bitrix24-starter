'use client';

/** Мобильная версия: общие примитивы — цвета-токены, иконки, кнопки. */

import type { CSSProperties, ReactNode } from 'react';

export type Api = (path: string, init?: RequestInit) => Promise<Response>;

export const hair: CSSProperties = { border: '1px solid var(--color-grid-line)' };
export const line: CSSProperties = { border: '2px solid var(--color-border)' };

export function kindColor(kind: string): string {
  switch (kind) {
    case 'MEETING': return 'var(--color-meeting)';
    case 'REPORT': return 'var(--color-report)';
    case 'RITUAL': case 'CHECK': return 'var(--color-ritual)';
    default: return 'var(--color-grid-line-strong)';
  }
}

function svg(size: number, children: ReactNode, strokeWidth = 2.2) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

export const Icons = {
  sun: (s = 18) => svg(s, <><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" /></>),
  cal: (s = 18) => svg(s, <><rect x="3" y="5" width="18" height="16" rx="1.5" /><path d="M3 10h18M8 3v4M16 3v4" /></>),
  list: (s = 18) => svg(s, <path d="M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10" />),
  board: (s = 18) => svg(s, <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="11" rx="1" /><rect x="17" y="4" width="4" height="7" rx="1" /></>),
  chat: (s = 18) => svg(s, <path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z" />),
  target: (s = 18) => svg(s, <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></>),
  back: (s = 14) => svg(s, <path d="M15 5l-7 7 7 7" />, 3),
  fwd: (s = 14) => svg(s, <path d="M9 5l7 7-7 7" />, 3),
  plus: (s = 20) => svg(s, <path d="M12 4v16M4 12h16" />, 3),
  check: (s = 12) => svg(s, <path d="M4 13l5 5L20 7" />, 3.5),
  x: (s = 11) => svg(s, <path d="M5 5l14 14M19 5L5 19" />, 3.5),
  send: (s = 17) => svg(s, <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />, 2.4),
  clip: (s = 17) => svg(s, <path d="M21 12.5l-8.5 8.5a6 6 0 0 1-8.5-8.5L12.5 4a4 4 0 0 1 5.7 5.7L9.7 18a2 2 0 0 1-2.8-2.8l7.8-7.8" />),
  search: (s = 15) => svg(s, <><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>, 2.5),
};

/** Квадратная чек-кнопка в стиле планнера. */
export function CheckBtn({ done, onClick, size = 22 }: { done: boolean; onClick: () => void; size?: number }) {
  return (
    <button
      type="button"
      aria-label={done ? 'Вернуть в работу' : 'Выполнено'}
      onClick={onClick}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        border: '2px solid var(--color-border)',
        background: done ? 'var(--color-done)' : 'var(--color-surface)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        color: 'var(--color-ink)',
      }}
    >
      {done && Icons.check(Math.round(size * 0.55))}
    </button>
  );
}

export function Caps({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <p
      style={{
        margin: 0,
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
        color: 'var(--color-ink-muted)',
        ...style,
      }}
    >
      {children}
    </p>
  );
}

export function Spinner({ text }: { text: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '40px 20px' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <span style={{ width: 12, height: 12, background: 'var(--color-meeting)', border: '2px solid var(--color-border)' }} />
        <span style={{ width: 12, height: 12, background: 'var(--color-ritual)', border: '2px solid var(--color-border)' }} />
        <span style={{ width: 12, height: 12, background: 'var(--color-task)', border: '2px solid var(--color-border)' }} />
      </div>
      <p style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>{text}</p>
    </div>
  );
}
