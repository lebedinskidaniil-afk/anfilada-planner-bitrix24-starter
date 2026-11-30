import type { PersonCoordinationSummary } from '../lib/coordination-summary.js';
import { fmtDayShort } from '../lib/msk.js';

export function CoordinationSummary({ value }: { value: PersonCoordinationSummary }) {
  const metrics = [
    ['Рабочие дни с планом', value.daysWithPlan, value.workdays],
    ['Пункты выполнены', value.done, value.tasks],
    ['Отчёты вовремя', value.onTime, value.due],
    ['Полнота отчётов', value.complete, value.submitted],
  ] as const;
  return (
    <section aria-label="Сводка сотрудника" className="min-w-0">
      <h2 className="text-base font-bold">Сводка за 7 дней</h2>
      <p className="mt-1 text-sm text-ink-muted">{fmtDayShort(value.from)} — {fmtDayShort(value.through)}</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 min-[850px]:grid-cols-4">
        {metrics.map(([label, count, total]) => (
          <div key={label} className="min-w-0 border border-grid-line px-2.5 py-2">
            <dt className="text-sm font-semibold">{label}</dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-xl font-bold tabular-nums">{total ? Math.round(100 * count / total) + '%' : '—'}</span>
              {total > 0 && <span className="text-sm text-ink-muted">{count} из {total}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-sm">Отчётов {value.submitted} из {value.due} · Из них автоотчётов {value.automatic} · Перенесено пунктов {value.moved}</p>
      <details className="mt-2 text-sm text-ink-muted">
        <summary className="cursor-pointer">Как считаются проценты</summary>
        <p className="mt-1">Выполнение считается по действующим пунктам на этих датах. Срок отчёта — до 9:30 следующего рабочего дня. Полным считается сданный отчёт с текстом, когда есть план и по всем его пунктам приняты решения.</p>
      </details>
    </section>
  );
}
