'use client';

/** «← назад» по истории браузера; истории нет (прямая ссылка) — fallback. */
export function BackButton({ fallback = '/day' }: { fallback?: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (window.history.length > 1) window.history.back();
        else window.location.assign(fallback);
      }}
      className="brutal-press px-2.5 py-1 text-sm font-bold"
      style={{
        border: 'var(--border-width-thin) solid var(--color-border)',
        background: 'var(--color-surface)',
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      ← назад
    </button>
  );
}
