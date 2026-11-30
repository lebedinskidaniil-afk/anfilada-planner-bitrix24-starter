'use client';

/**
 * Всплывающее окно при наведении (desktop): показывает «укрупнённую»
 * карточку задачи/решения. position:fixed — не режется overflow'ом
 * календарной сетки; прячется с задержкой, чтобы успеть навести мышь
 * внутрь (окно интерактивное — ссылка «открыть»). На тач-экранах не
 * показывается вовсе.
 */

import { useRef, useState, type ReactNode } from 'react';

const WIDTH = 300;
const EST_HEIGHT = 230;

export function HoverCard({ children, card }: { children: ReactNode; card: ReactNode }) {
  const [pos, setPos] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = () => {
    if (!window.matchMedia('(hover: hover)').matches) return;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.min(Math.max(rect.left, 8), window.innerWidth - WIDTH - 8);
    const up = rect.bottom + EST_HEIGHT + 12 > window.innerHeight;
    setPos({ x, y: up ? window.innerHeight - rect.top + 6 : rect.bottom + 6, up });
  };
  const hide = () => {
    hideTimer.current = setTimeout(() => setPos(null), 150);
  };

  return (
    <span ref={wrapRef} className="block min-w-0" onMouseEnter={show} onMouseLeave={hide}>
      {children}
      {pos && (
        <div
          role="tooltip"
          onMouseEnter={() => hideTimer.current && clearTimeout(hideTimer.current)}
          onMouseLeave={hide}
          style={{
            position: 'fixed',
            left: pos.x,
            ...(pos.up ? { bottom: pos.y } : { top: pos.y }),
            width: WIDTH,
            zIndex: 60,
            background: 'var(--color-surface)',
            border: 'var(--border-width) solid var(--color-border)',
            boxShadow: 'var(--shadow)',
          }}
        >
          {card}
        </div>
      )}
    </span>
  );
}
