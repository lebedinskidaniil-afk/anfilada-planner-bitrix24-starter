

import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@planner/db';

import { createStrategyCard } from '../../../lib/actions.js';
import { requireUserId } from '../../../lib/auth.js';
import { fmtDayShort } from '../../../lib/msk.js';
import { OPEN_STATUSES, myRoleClauses } from '../../../lib/task-filters.js';
import { STRATEGY_STAGES, stageInfo, strategyAccess, visibleCardIds } from '../../../lib/strategy.js';
import { CalendarIcon } from '../../../components/icons.js';
import { HoverCard } from '../../../components/HoverCard.js';
import { PreviewCard } from '../../../components/MonthCalendar.js';
import { StrategyNav } from '../../../components/StrategyNav.js';

export const dynamic = 'force-dynamic';

const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;
const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;

export default async function StrategyPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; v?: string }>;
}) {
  const userId = await requireUserId();
  const access = strategyAccess(userId);
  if (!access) notFound();

  const sp = await searchParams;
  const q = (sp.q ?? '').trim();
  // limited и так видит только своё — переключатель есть лишь у full.
  const mineOnly = access === 'full' && sp.v === 'my';

  const visibleIds = await visibleCardIds(userId, access);
  const myTaskCardIds = mineOnly
    ? (
        await prisma.taskMirror.findMany({
          where: { deletedAt: null, strategicId: { not: null }, OR: myRoleClauses(userId) },
          select: { strategicId: true },
          distinct: ['strategicId'],
        })
      ).map((t) => t.strategicId!)
    : null;

  const taskWhere = {
    deletedAt: null,
    strategicId: { not: null },
    ...(access === 'limited' ? { OR: myRoleClauses(userId) } : {}),
  };

  const [cards, taskStats, overdueRows, people] = await Promise.all([
    prisma.strategyCard.findMany({
      where: {
        deletedAt: null,
        ...(visibleIds !== null ? { bitrixId: { in: visibleIds } } : {}),
        ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}),
        ...(myTaskCardIds !== null
          ? { OR: [{ assignedById: userId }, { createdById: userId }, { bitrixId: { in: myTaskCardIds } }] }
          : {}),
      },
      orderBy: [{ closeDate: { sort: 'asc', nulls: 'last' } }, { bitrixId: 'asc' }],
    }),
    prisma.taskMirror.groupBy({ by: ['strategicId', 'status'], where: taskWhere, _count: true }),
    prisma.taskMirror.groupBy({
      by: ['strategicId'],
      where: { ...taskWhere, status: { in: OPEN_STATUSES }, deadline: { lt: new Date() } },
      _count: true,
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);

  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const now = new Date();

  const stats = new Map<number, { open: number; done: number; overdue: number }>();
  for (const g of taskStats) {
    if (g.strategicId === null) continue;
    const s = stats.get(g.strategicId) ?? { open: 0, done: 0, overdue: 0 };
    if (g.status === 5) s.done += g._count;
    else if (OPEN_STATUSES.includes(g.status)) s.open += g._count;
    stats.set(g.strategicId, s);
  }
  for (const g of overdueRows) {
    if (g.strategicId === null) continue;
    const s = stats.get(g.strategicId) ?? { open: 0, done: 0, overdue: 0 };
    s.overdue = g._count;
    stats.set(g.strategicId, s);
  }

  const dateProgress = (begin: Date | null, close: Date | null): number | null => {
    if (!begin || !close || close <= begin) return null;
    return Math.max(0, Math.min(100, Math.round(((now.getTime() - begin.getTime()) / (close.getTime() - begin.getTime())) * 100)));
  };

  const fmtD = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('.');

  const renderCard = (c: (typeof cards)[number], closed: boolean) => {
    const s = stats.get(c.bitrixId) ?? { open: 0, done: 0, overdue: 0 };
    const progress = dateProgress(c.beginDate, c.closeDate);
    const late = !closed && c.closeDate !== null && c.closeDate < now;
    const card = (
      <Link
        href={`/strategy/${c.bitrixId}`}
        className="brutal-press flex flex-col gap-1.5 p-2.5"
        style={{ ...hair, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}
      >
        <h3 className="text-sm leading-snug font-bold">{c.title}</h3>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs opacity-75">
          {c.assignedById && <span>{personName.get(c.assignedById) ?? `#${c.assignedById}`}</span>}
          {c.closeDate && (
            <span
              className="flex items-center gap-1"
              style={late ? { color: 'var(--color-overdue)', fontWeight: 700, opacity: 1 } : undefined}
            >
              <CalendarIcon size={13} />
              {fmtDayShort(c.closeDate.toISOString().slice(0, 10))}
            </span>
          )}
        </p>
        {progress !== null && !closed && (
          <div style={{ height: 4, background: 'var(--color-surface-alt)', ...hair, borderWidth: 1 }}>
            <div
              style={{
                height: '100%',
                width: `${progress}%`,
                background: late ? 'var(--color-overdue)' : 'var(--color-grid-line-strong)',
              }}
            />
          </div>
        )}
        {(s.open > 0 || s.done > 0) && (
          <p className="flex flex-wrap gap-1.5 text-[11px]">
            <span className="px-1" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
              задач {s.open + s.done}
            </span>
            {s.overdue > 0 && (
              <span className="px-1 font-bold" style={{ ...hair, background: 'var(--color-overdue)', color: '#fff' }}>
                просрочено {s.overdue}
              </span>
            )}
          </p>
        )}
      </Link>
    );
    const st = stageInfo(c.stageId);
    return (
      <HoverCard
        key={c.bitrixId}
        card={
          <PreviewCard
            p={{
              title: c.title,
              rows: [
                { label: 'стадия', value: st.label },
                ...(c.closeDate
                  ? [{ label: 'срок', value: fmtD(c.closeDate) + (late ? ' · просрочен' : ''), alert: late }]
                  : []),
                ...(c.assignedById
                  ? [{ label: 'ответственный', value: personName.get(c.assignedById) ?? `#${c.assignedById}` }]
                  : []),
                {
                  label: 'задачи',
                  value: `${s.open} открыто · ${s.done} готово${s.overdue ? ` · ${s.overdue} просрочено` : ''}`,
                  alert: s.overdue > 0,
                },
              ],
            }}
            href={`/strategy/${c.bitrixId}`}
          />
        }
      >
        {card}
      </HoverCard>
    );
  };

  const columns = STRATEGY_STAGES.map((stage) => ({
    stage,
    cards: cards.filter((c) => c.stageId === stage.id),
  }));
  const known = new Set(STRATEGY_STAGES.map((s) => s.id));
  const unknown = cards.filter((c) => !known.has(c.stageId ?? ''));

  return (
    <div>
      <StrategyNav active="board" />

      {/* Тулбар: поиск + мои/все */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <form action="/strategy" className="flex gap-1">
          {sp.v && <input type="hidden" name="v" value={sp.v} />}
          <input
            name="q"
            defaultValue={q}
            placeholder="найти карточку…"
            className="w-56 px-2 py-1 text-sm"
            style={{ ...thin, background: 'var(--color-surface)' }}
          />
          <button className="brutal-press px-2 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-surface)' }}>
            🔍
          </button>
        </form>
        {access === 'full' && (
          <span className="flex gap-1">
            <Link
              href={`/strategy${q ? `?q=${encodeURIComponent(q)}` : ''}`}
              className="brutal-press px-2.5 py-1 text-sm font-semibold"
              style={{ ...thin, background: !mineOnly ? 'var(--color-task)' : 'var(--color-surface)' }}
            >
              все
            </Link>
            <Link
              href={`/strategy?v=my${q ? `&q=${encodeURIComponent(q)}` : ''}`}
              className="brutal-press px-2.5 py-1 text-sm font-semibold"
              style={{ ...thin, background: mineOnly ? 'var(--color-task)' : 'var(--color-surface)' }}
            >
              мои
            </Link>
          </span>
        )}
        {access === 'limited' && <span className="brutal-caps opacity-60">ваши карточки и задачи</span>}
        {q && (
          <span className="brutal-caps opacity-60">
            найдено {cards.length} · <Link href="/strategy" className="underline">сбросить</Link>
          </span>
        )}
      </div>

      {/* Канбан */}
      <div className="scroll-x pb-4">
        <div className="flex items-start gap-3">
          {columns.map(({ stage, cards: list }) => (
            <section
              key={stage.id}
              className="flex w-72 shrink-0 flex-col gap-2"
              style={stage.closed ? { opacity: 0.65 } : undefined}
            >
              <h2
                className="brutal-caps flex items-baseline justify-between px-2 py-1.5"
                style={{ ...thin, background: stage.color, boxShadow: 'var(--shadow-sm)' }}
              >
                {stage.label}
                <span className="tabular text-sm font-bold">{list.length}</span>
              </h2>

              {/* Быстрая карточка в стадию (full) */}
              {access === 'full' && !stage.closed && (
                <details>
                  <summary
                    className="brutal-caps cursor-pointer px-2 py-1 text-center select-none opacity-50 hover:opacity-100"
                    style={hair}
                  >
                    + карточка
                  </summary>
                  <form
                    action={async (fd: FormData) => {
                      'use server';
                      const title = String(fd.get('title') ?? '').trim();
                      if (!title) return;
                      const id = await createStrategyCard({ title, stageId: stage.id });
                      redirect(`/strategy/${id}`);
                    }}
                    className="mt-1 flex gap-1"
                  >
                    <input
                      name="title"
                      required
                      placeholder="название"
                      className="min-w-0 flex-1 px-1.5 py-1 text-xs"
                      style={{ ...hair, background: 'var(--color-surface-alt)' }}
                    />
                    <button className="brutal-press px-2 text-xs font-bold" style={{ ...hair, background: 'var(--color-done)' }}>
                      ок
                    </button>
                  </form>
                </details>
              )}

              {stage.closed ? (
                list.length > 0 && (
                  <details>
                    <summary className="brutal-caps cursor-pointer px-2 py-1 select-none opacity-60" style={hair}>
                      показать · {list.length}
                    </summary>
                    <div className="mt-2 flex flex-col gap-2">{list.map((c) => renderCard(c, true))}</div>
                  </details>
                )
              ) : (
                list.map((c) => renderCard(c, false))
              )}
              {!stage.closed && list.length === 0 && (
                <p className="brutal-caps px-2 py-3 text-center opacity-30" style={{ border: '1px dashed var(--color-grid-line-strong)' }}>
                  пусто
                </p>
              )}
            </section>
          ))}

          {unknown.length > 0 && (
            <section className="flex w-72 shrink-0 flex-col gap-2">
              <h2 className="brutal-caps px-2 py-1.5" style={{ ...thin, background: 'var(--color-surface-alt)' }}>
                прочие <span className="tabular text-sm font-bold">{unknown.length}</span>
              </h2>
              {unknown.map((c) => renderCard(c, false))}
            </section>
          )}
        </div>
      </div>

      {cards.length === 0 && (
        <p className="brutal-caps mt-2 opacity-50">
          {q
            ? 'по запросу ничего не найдено'
            : access === 'limited'
              ? 'пока нет карточек с вашими задачами'
              : 'карточки ещё синхронизируются — загляните через пару минут'}
        </p>
      )}
    </div>
  );
}
