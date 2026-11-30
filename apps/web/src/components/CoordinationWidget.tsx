

import Link from 'next/link';

import { coordinationWidget, type ReportState } from '../lib/coordination.js';

const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

function reportDot(state: ReportState) {
  const map: Record<ReportState, { bg: string; label: string }> = {
    ontime: { bg: 'var(--color-done)', label: 'отчёт вовремя' },
    late: { bg: 'var(--color-meeting)', label: 'отчёт с опозданием' },
    none: { bg: 'var(--color-overdue)', label: 'отчёта нет' },
    pending: { bg: 'var(--color-grid-line)', label: 'срок ещё не вышел' },
  };
  const m = map[state];
  return (
    <span
      title={m.label}
      style={{ width: 12, height: 12, flexShrink: 0, background: m.bg, border: '1px solid var(--color-border)', display: 'inline-block' }}
    />
  );
}

export async function CoordinationWidget({ ownerId }: { ownerId: number }) {
  const data = await coordinationWidget(ownerId).catch(() => null);
  if (!data || data.rows.length === 0) return null;

  return (
    <section className="brutal-box p-4" style={{ borderTop: '6px solid var(--color-report)' }}>
      <div className="mb-2 flex items-baseline gap-2">
        <h2 className="brutal-caps">Координация сегодня</h2>
        <span className="tabular ml-auto text-sm font-bold">
          планы {data.planCount}/{data.rows.length} · отчёты {data.reportCount}/{data.rows.length}
        </span>
      </div>
      <ul className="flex flex-col gap-1.5">
        {data.rows.map((r) => (
          <li key={r.userId} className="flex items-center gap-2 text-sm">
            {reportDot(r.reportYesterday)}
            <Link href={`/coordination?u=${r.userId}`} className="min-w-0 flex-1 truncate hover:underline" title={r.name}>
              {r.dept ? (
                <>
                  <span className="font-semibold">{r.dept}</span>
                  <span className="opacity-60"> · {r.name}</span>
                </>
              ) : (
                r.name
              )}
            </Link>
            <span
              className="tabular shrink-0 px-1.5 text-xs font-bold"
              style={{
                ...hair,
                background: r.planToday > 0 ? 'var(--color-surface-alt)' : 'var(--color-overdue)',
                color: r.planToday > 0 ? 'var(--color-ink)' : '#fff',
              }}
              title={r.planToday > 0 ? `план на сегодня: ${r.planToday} пунктов` : 'плана на сегодня НЕТ'}
            >
              {r.planToday > 0 ? `план ${r.planToday}` : 'нет плана'}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs opacity-60">
        точка — отчёт за вчера · <Link href="/coordination" className="underline">открыть Координацию →</Link>
      </p>
    </section>
  );
}
