/**
 * «Объекты» — объекты производства (смарт-процесс «Производство»)
 * с привязанными задачами портала.
 *
 * Карточка: стадия, ответственный, сроки объекта с полосой прогресса по
 * календарю, счётчики задач (открыто/просрочено/готово). Главное действие —
 * Гант по объекту.
 */

import Link from 'next/link';
import { prisma } from '@planner/db';

import { requireUserId } from '../../../lib/auth.js';
import { fmtDayShort } from '../../../lib/msk.js';
import { MY_ROLES, OPEN_STATUSES, roleWhere, type MyRole } from '../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;

/** Человеческое имя стадии из "DT1026_1:UC_XXX" — последний сегмент кодов Битрикса. */
const STAGE_LABEL: Record<string, string> = {
  NEW: 'новый',
  PREPARATION: 'подготовка',
  CLIENT: 'в работе',
  SUCCESS: 'завершён',
  FAIL: 'остановлен',
};

function stageName(stageId: string | null): string {
  if (!stageId) return '—';
  const code = stageId.split(':').pop() ?? stageId;
  return STAGE_LABEL[code] ?? code.replace(/^UC_/, 'этап ').toLowerCase();
}

function dateProgress(begin: Date | null, close: Date | null): number | null {
  if (!begin || !close || close <= begin) return null;
  const now = Date.now();
  return Math.max(0, Math.min(100, Math.round(((now - begin.getTime()) / (close.getTime() - begin.getTime())) * 100)));
}

export default async function ObjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ v?: string; role?: string }>;
}) {
  const userId = await requireUserId();
  const sp = await searchParams;
  // «Мои» — личный срез в одной из трёх ролей; «все» — общий вид.
  const scope: 'my' | 'all' = sp.v === 'all' ? 'all' : 'my';
  const role: MyRole = MY_ROLES.some((r) => r.id === sp.role) ? (sp.role as MyRole) : 'do';

  const taskWhereBase = {
    objectId: { not: null },
    deletedAt: null,
    ...(scope === 'my' ? roleWhere(userId, role) : {}),
  };

  const [objects, taskStats, people] = await Promise.all([
    prisma.productionObject.findMany({
      where: { deletedAt: null },
      orderBy: [{ closeDate: { sort: 'asc', nulls: 'last' } }],
    }),
    prisma.taskMirror.groupBy({
      by: ['objectId', 'status'],
      where: taskWhereBase,
      _count: true,
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);

  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const now = new Date();

  const stats = new Map<number, { open: number; done: number; overdue: number }>();
  for (const g of taskStats) {
    if (g.objectId === null) continue;
    const s = stats.get(g.objectId) ?? { open: 0, done: 0, overdue: 0 };
    if (g.status === 5) s.done += g._count;
    else if (OPEN_STATUSES.includes(g.status)) s.open += g._count;
    stats.set(g.objectId, s);
  }
  // Просрочка — отдельным лёгким запросом (groupBy по условию даты не умеет).
  const overdueRows = await prisma.taskMirror.groupBy({
    by: ['objectId'],
    where: { ...taskWhereBase, status: { in: OPEN_STATUSES }, deadline: { lt: now } },
    _count: true,
  });
  for (const g of overdueRows) {
    if (g.objectId === null) continue;
    const s = stats.get(g.objectId) ?? { open: 0, done: 0, overdue: 0 };
    s.overdue = g._count;
    stats.set(g.objectId, s);
  }

  // В личном срезе показываем только объекты, где у пользователя есть задачи.
  const visible = scope === 'my' ? objects.filter((o) => stats.has(o.bitrixId)) : objects;
  const active = visible.filter((o) => !(o.stageId ?? '').includes('SUCCESS') && !(o.stageId ?? '').includes('FAIL'));
  const finished = visible.filter((o) => !active.includes(o));

  const renderCard = (o: (typeof objects)[number]) => {
    const s = stats.get(o.bitrixId) ?? { open: 0, done: 0, overdue: 0 };
    const progress = dateProgress(o.beginDate, o.closeDate);
    const lateObject = o.closeDate !== null && o.closeDate < now && s.open > 0;
    return (
      <section key={o.bitrixId} className="brutal-box flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-start gap-2">
          <h2 className="min-w-0 flex-1 text-base leading-tight font-bold">{o.title}</h2>
          <span className="brutal-caps shrink-0 px-1.5 py-0.5" style={{ ...thin, background: 'var(--color-surface-alt)' }}>
            {stageName(o.stageId)}
          </span>
        </div>

        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {o.assignedById && (
            <span className="opacity-80">{personName.get(o.assignedById) ?? `#${o.assignedById}`}</span>
          )}
          {o.beginDate && o.closeDate && (
            <time className="tabular" style={lateObject ? { color: 'var(--color-overdue)', fontWeight: 700 } : undefined}>
              {fmtDayShort(o.beginDate.toISOString().slice(0, 10))} — {fmtDayShort(o.closeDate.toISOString().slice(0, 10))}
            </time>
          )}
        </p>

        {progress !== null && (
          <div style={{ ...thin, height: 10, background: 'var(--color-surface-alt)' }}>
            <div style={{ height: '100%', width: `${progress}%`, background: lateObject ? 'var(--color-overdue)' : 'var(--color-ritual)' }} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="chip-brutal" style={{ background: 'var(--color-surface-alt)' }}>
            открыто <strong className="tabular">{s.open}</strong>
          </span>
          {s.overdue > 0 && (
            <span className="chip-brutal" style={{ background: 'var(--color-overdue)', color: '#fff' }}>
              просрочено <strong className="tabular">{s.overdue}</strong>
            </span>
          )}
          <span className="chip-brutal" style={{ background: 'var(--color-done)' }}>
            готово <strong className="tabular">{s.done}</strong>
          </span>
          <Link
            href={`/tasks/gantt?f=object&obj=${o.bitrixId}&v=${scope}`}
            className="brutal-press btn-brutal ml-auto px-3 py-1 text-sm"
            style={{ background: 'var(--color-meeting)' }}
          >
            Гант →
          </Link>
          <Link href={`/tasks?f=object&obj=${o.bitrixId}&v=${scope}`} className="brutal-press btn-brutal px-3 py-1 text-sm">
            список
          </Link>
        </div>
      </section>
    );
  };

  return (
    <div className="max-w-4xl">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Объекты
        </h1>
        <div className="flex flex-wrap gap-2">
          {MY_ROLES.map((r) => (
            <Link
              key={r.id}
              href={`/objects?v=my&role=${r.id}`}
              className="brutal-press px-3 py-1 text-sm font-bold"
              style={{ ...thin, background: scope === 'my' && role === r.id ? 'var(--color-task)' : 'var(--color-surface)', boxShadow: scope === 'my' && role === r.id ? 'var(--shadow-sm)' : 'none' }}
            >
              {r.label}
            </Link>
          ))}
          <Link href="/objects?v=all" className="brutal-press px-3 py-1 text-sm font-bold" style={{ ...thin, background: scope === 'all' ? 'var(--color-task)' : 'var(--color-surface)', boxShadow: scope === 'all' ? 'var(--shadow-sm)' : 'none' }}>
            все
          </Link>
        </div>
      </div>
      <p className="mb-4 text-sm opacity-70">
        {scope === 'all'
          ? 'Смарт-процесс «Производство»: все задачи, ответственные и сроки по каждому объекту.'
          : role === 'do'
            ? 'Задачи, где вы исполнитель или соисполнитель, по объектам.'
            : role === 'wait'
              ? 'Задачи, которые вы поручили другим (ждёте результат), по объектам.'
              : 'Задачи, где вы наблюдатель, по объектам.'}
      </p>

      {visible.length === 0 && (
        <p className="brutal-caps opacity-50">
          {scope === 'my'
            ? 'у вас нет задач по объектам — переключитесь на «все»'
            : 'объекты ещё синхронизируются — загляните через пару минут'}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">{active.map(renderCard)}</div>

      {finished.length > 0 && (
        <details className="mt-6">
          <summary className="brutal-caps cursor-pointer opacity-60">
            завершённые и остановленные · {finished.length}
          </summary>
          <div className="mt-3 grid gap-4 opacity-80 lg:grid-cols-2">{finished.map(renderCard)}</div>
        </details>
      )}
    </div>
  );
}
