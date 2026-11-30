import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PersonPicker } from '../../../components/PersonPicker.js';
import { PlanItemActions } from '../../../components/PlanItemActions.js';
import { requireContext } from '../../../lib/auth.js';
import { fmtAge } from '../../../lib/coordination-hanging.js';
import { fmtDayShort } from '../../../lib/msk.js';
import { planOverdueView } from '../../../lib/plan-overdue.js';
import { PLAN_OVERDUE_DAYS } from '../../../lib/plan-overdue-model.js';

export const dynamic = 'force-dynamic';

const button = 'brutal-press btn-brutal inline-block px-3 py-1.5 text-sm font-semibold';

export default async function OverduePage({ searchParams }: { searchParams: Promise<{ u?: string; team?: string }> }) {
  const ctx = await requireContext();
  const params = await searchParams;
  const view = await planOverdueView(ctx.realUserId, ctx.effectiveUserId, { team: params.team === '1', rawId: params.u });
  if (!view) notFound();

  const { people, groups, team, canSeeTeam, selectedId, realId } = view;
  const total = groups.reduce((count, group) => count + group.items.length, 0);
  const myView = !team && selectedId === realId;
  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <h1 className="font-display text-2xl font-bold">Просрочено в плане</h1>
        <p className="mt-1 text-base text-ink-muted">Пункты прошлых дней без решения за последние {PLAN_OVERDUE_DAYS} дней.</p>
      </header>
      {(people.length > 0 || canSeeTeam) && (
        <div className="brutal-box-flat mb-4 flex flex-wrap items-start gap-3 p-3">
          <Link
            href={'/overdue?u=' + realId}
            className={button}
            aria-current={myView ? 'page' : undefined}
            style={myView ? { background: 'var(--color-ritual)' } : undefined}
          >
            Мои пункты
          </Link>
          {canSeeTeam && (
            <Link
              href="/overdue?team=1"
              className={button}
              aria-current={team ? 'page' : undefined}
              style={team ? { background: 'var(--color-meeting)' } : undefined}
            >
              Команда координации
            </Link>
          )}
          {people.length > 0 && (
            <form action="/overdue" className="flex w-full min-w-0 items-start gap-2 min-[780px]:w-auto min-[780px]:min-w-64 min-[780px]:flex-1">
              <div className="min-w-0 grow">
                <PersonPicker key={selectedId ?? 'team'} people={people} name="u" placeholder="Фамилия или имя сотрудника" />
              </div>
              <button className={button}>Показать</button>
            </form>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <p className="brutal-box p-4 text-base text-ink-muted">В списке наблюдения пока нет сотрудников.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {team && <p className="text-sm text-ink-muted">Сотрудников в списке — {groups.length}. Просроченных пунктов — {total}.</p>}
          {groups.map((group) => (
            <section key={group.id} className="brutal-box p-4" style={{ borderLeftColor: group.items.length ? 'var(--color-overdue)' : 'var(--color-border)', borderLeftWidth: 5 }}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 className="font-display text-lg font-bold">{group.name}</h2>
                <span className="text-sm font-semibold" style={{ color: group.items.length ? 'var(--color-overdue)' : 'var(--color-ink-muted)' }}>
                  {group.items.length ? 'Просрочено · ' + group.items.length : 'Просроченных пунктов нет'}
                </span>
              </div>
              {group.department && <p className="mt-1 text-sm text-ink-muted">{group.department}</p>}
              {group.items.length > 0 && (
                <ul className="mt-2 divide-y divide-grid-line">
                  {group.items.map((item) => {
                    const href = group.own
                      ? '/day/' + item.day + '#plan-item-' + item.id
                      : group.canOpenCoordination ? '/coordination?u=' + group.id + '&d=' + item.day + '#coord-plan' : null;
                    return (
                      <li key={item.id} className="py-3">
                        <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                          <span className="text-ink-muted">План на {fmtDayShort(item.day)}</span>
                          <span className="font-semibold" style={{ color: 'var(--color-overdue)' }}>{fmtAge(item.daysLate)} просрочки</span>
                        </div>
                        {href ? (
                          <Link href={href} className="block whitespace-pre-wrap break-words text-[16px] leading-relaxed hover:underline">
                            {item.text}
                          </Link>
                        ) : <p className="whitespace-pre-wrap break-words text-[16px] leading-relaxed">{item.text}</p>}
                        {group.own && (
                          <div className="mt-2"><PlanItemActions id={item.id} day={item.day} /></div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
