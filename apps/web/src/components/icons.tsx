/** Инлайн-SVG-иконки (stroke = currentColor), чтобы не тянуть пакеты. */

function base(size: number) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

export function CalendarIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="5" width="18" height="16" rx="1.5" />
      <path d="M3 10h18M8 3v4M16 3v4" />
      <path d="M8 14h3M13 14h3M8 17.5h3" />
    </svg>
  );
}

export function BoardIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="4" width="5" height="16" rx="1" />
      <rect x="10" y="4" width="5" height="11" rx="1" />
      <rect x="17" y="4" width="4" height="7" rx="1" />
    </svg>
  );
}

export function GanttIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...base(size)}>
      <path d="M3 6h9M7 12h10M11 18h8" />
    </svg>
  );
}
