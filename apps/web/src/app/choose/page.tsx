

import { prisma } from '@planner/db';

import { setActingAs } from '../../lib/actions.js';
import { canViewAll, delegationsFor, ledDepartmentIds, requireContext } from '../../lib/auth.js';

export const dynamic = 'force-dynamic';

export default async function ChoosePage() {
  const ctx = await requireContext();
  const [delegations, supervisor, ledDepts] = await Promise.all([
    delegationsFor(ctx.realUserId),
    canViewAll(ctx.realUserId),
    ledDepartmentIds(ctx.realUserId),
  ]);

  // Супервизор выбирает любого; руководитель отдела — своих сотрудников.
  const people = supervisor
    ? await prisma.bitrixUser.findMany({
        where: { isActive: true, bitrixId: { not: ctx.realUserId } },
        orderBy: [{ lastName: 'asc' }],
        select: { bitrixId: true, name: true, lastName: true, workPosition: true },
      })
    : ledDepts.length > 0
      ? await prisma.bitrixUser.findMany({
          where: {
            isActive: true,
            bitrixId: { not: ctx.realUserId },
            departmentIds: { hasSome: ledDepts },
          },
          orderBy: [{ lastName: 'asc' }],
          select: { bitrixId: true, name: true, lastName: true, workPosition: true },
        })
      : [];

  // Выбирать некого — НЕ редиректим в /day (если оболочка считает иначе,
  // выйдет вечный цикл), а показываем одну карточку «Мой планнер»:
  // клик ставит cookie выбора, и цикл невозможен в принципе.

  const card = 'brutal-press flex w-full flex-col items-start gap-1 p-5 text-left';
  const cardStyle = {
    border: 'var(--border-width) solid var(--color-border)',
    background: 'var(--color-surface)',
    boxShadow: 'var(--shadow)',
  } as const;

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-5 p-6">
      <header>
        <span className="brutal-caps opacity-60">Планнер</span>
        <h1 className="mt-1 text-2xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Чей планнер открыть?
        </h1>
      </header>

      <form
        action={async () => {
          'use server';
          await setActingAs(null);
        }}
      >
        <button className={card} style={cardStyle}>
          <span className="text-lg font-bold">Мой планнер</span>
          <span className="text-sm opacity-60">личные события, правила и задачи</span>
        </button>
      </form>

      {/* Точечные делегирования — крупными карточками */}
      {delegations.map((d) => (
        <form
          key={d.principalId}
          action={async () => {
            'use server';
            await setActingAs(d.principalId);
          }}
        >
          <button className={card} style={{ ...cardStyle, background: 'var(--color-meeting)' }}>
            <span className="text-lg font-bold">
              Планнер: {d.principal.name} {d.principal.lastName}
            </span>
            <span className="text-sm opacity-70">
              вы ведёте этот планнер — все изменения от имени руководителя
            </span>
          </button>
        </form>
      ))}

      {/* Планнер сотрудника: супервизор — любого, руководитель — из своих отделов */}
      {people.length > 0 && (
        <section className="brutal-box flex flex-col gap-3 p-5">
          <div>
            <span className="text-lg font-bold">Планнер сотрудника</span>
            <p className="text-sm opacity-60">
              {supervisor
                ? 'доступ руководителя: любой сотрудник компании'
                : 'сотрудники ваших отделов'}
            </p>
          </div>
          <form
            action={async (fd: FormData) => {
              'use server';
              const id = Number(fd.get('employee'));
              if (Number.isInteger(id) && id > 0) await setActingAs(id);
            }}
            className="flex gap-2"
          >
            <select name="employee" className="input-brutal min-w-0 flex-1" required>
              {people.map((p) => (
                <option key={p.bitrixId} value={p.bitrixId}>
                  {p.lastName} {p.name}
                  {p.workPosition ? ` — ${p.workPosition}` : ''}
                </option>
              ))}
            </select>
            <button className="brutal-press btn-brutal px-4" style={{ background: 'var(--color-ritual)' }}>
              открыть
            </button>
          </form>
        </section>
      )}
    </main>
  );
}
