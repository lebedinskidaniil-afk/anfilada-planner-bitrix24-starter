/**
 * Раздел задач: персональное зеркало Битрикса с фильтрами, счётчиками
 * и быстрыми действиями. По умолчанию — задачи текущего пользователя.
 *
 * Правки уходят в Битрикс через Outbox (воркер доставит с ретраями),
 * зеркало обновляется сразу — интерфейс не ждёт портал.
 */

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@planner/db';

import { createTask, planTaskForDay, reopenTask } from '../../../lib/actions.js';
import { CompleteTaskButton } from '../../../components/CompleteTaskButton.js';
import { PersonPicker } from '../../../components/PersonPicker.js';
import { requireUserId } from '../../../lib/auth.js';
import { groupDuplicates } from '../../../lib/dedup.js';
import { fmtDayShort, shiftKey, todayKey } from '../../../lib/msk.js';
import {
  buildTaskWhere,
  deptContext,
  MY_ROLES,
  TASK_FILTERS,
  taskCounters,
  type MyRole,
  type TaskFilterId,
} from '../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<number, string> = {
  1: 'новая', 2: 'ждёт', 3: 'в работе', 4: 'на контроле', 5: 'готова', 6: 'отложена', 7: 'отклонена',
};

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; q?: string; r?: string; obj?: string; v?: string; role?: string }>;
}) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const personId = sp.r ? Number(sp.r) : undefined;
  const objectId = sp.obj ? Number(sp.obj) : undefined;
  const filter: TaskFilterId = objectId
    ? 'object'
    : personId
      ? 'person'
      : TASK_FILTERS.some((f) => f.id === sp.f)
        ? (sp.f as TaskFilterId)
        : 'mine';
  const q = (sp.q ?? '').trim();

  const role: MyRole = MY_ROLES.some((r) => r.id === sp.role) ? (sp.role as MyRole) : 'do';

  const objectInfo = objectId
    ? await prisma.productionObject.findUnique({ where: { bitrixId: objectId } })
    : null;

  const where = await buildTaskWhere(filter, userId, {
    personId,
    objectId,
    myOnly: sp.v !== 'all',
    role,
  });
  if (q) where.title = { contains: q, mode: 'insensitive' };

  const [tasks, total, counters, people] = await Promise.all([
    prisma.taskMirror.findMany({
      where,
      orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }, { changedDate: 'desc' }],
      take: 100,
      include: { responsible: { select: { name: true, lastName: true } } },
    }),
    prisma.taskMirror.count({ where }),
    taskCounters(userId, role),
    prisma.bitrixUser.findMany({
      where: { isActive: true },
      orderBy: [{ lastName: 'asc' }],
      select: { bitrixId: true, name: true, lastName: true, workPosition: true },
    }),
  ]);

  const pickerPeople = people.map((p) => ({
    id: p.bitrixId,
    label: `${p.lastName} ${p.name}`,
    ...(p.workPosition ? { hint: p.workPosition } : {}),
  }));

  const planMap = new Map<number, string>();
  if (tasks.length) {
    const plans = await prisma.taskPlan.findMany({
      where: { ownerId: userId, bitrixTaskId: { in: tasks.map((t) => t.bitrixId) } },
      select: { bitrixTaskId: true, date: true },
    });
    for (const p of plans) planMap.set(p.bitrixTaskId, p.date.toISOString().slice(0, 10));
  }

  const deptNames = filter === 'dept' ? (await deptContext(userId)).deptNames : [];
  const person = personId ? people.find((p) => p.bitrixId === personId) : undefined;

  // Задача, поставленная нескольким людям, существует в Битриксе отдельными
  // копиями — в списке показываем одну строку со всеми ответственными.
  const groups = groupDuplicates(tasks);
  const duplicateCount = tasks.length - groups.length;

  const today = todayKey();
  const tomorrow = shiftKey(today, 1);
  const now = new Date();

  const roleCount: Record<MyRole, number> = {
    do: counters.do,
    wait: counters.wait,
    watch: counters.watch,
  };
  const ROLE_HINT: Record<MyRole, string> = {
    do: 'я исполнитель или соисполнитель',
    wait: 'я поставил, исполняет другой — жду результат',
    watch: 'я наблюдатель',
  };

  return (
    <div className="max-w-5xl">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Задачи Битрикса
        </h1>
        <span
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-task)', boxShadow: 'var(--shadow-sm)' }}
        >
          список ✓
        </span>
        <Link
          href={`/tasks/gantt?f=${filter}&role=${role}${q ? `&q=${encodeURIComponent(q)}` : ''}${personId ? `&r=${personId}` : ''}`}
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}
        >
          Гант
        </Link>
        <Link
          href={`/tasks/calendar?f=${filter}&role=${role}${q ? `&q=${encodeURIComponent(q)}` : ''}${personId ? `&r=${personId}` : ''}`}
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}
        >
          календарь
        </Link>
      </div>

      {/* Роли: исполняю / поручил / наблюдаю — счётчики и переключатель разом */}
      <div className="mb-3 flex flex-wrap gap-2">
        {MY_ROLES.map((r) => (
          <Link
            key={r.id}
            href={`/tasks?f=${filter === 'person' || filter === 'dept' || filter === 'all' || filter === 'object' ? 'mine' : filter}&role=${r.id}`}
            title={ROLE_HINT[r.id]}
            className="brutal-press flex items-baseline gap-2 px-3 py-1.5"
            style={{
              ...thin,
              background: role === r.id ? 'var(--color-task)' : 'var(--color-surface)',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <span className="brutal-caps">{r.label}</span>
            <span className="tabular text-lg font-bold">{roleCount[r.id]}</span>
          </Link>
        ))}
        <Link
          href={`/tasks?f=overdue&role=${role}`}
          className="brutal-press flex items-baseline gap-2 px-3 py-1.5"
          style={{
            ...thin,
            background: filter === 'overdue' ? 'var(--color-task)' : 'var(--color-surface)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <span className="brutal-caps">просрочено</span>
          <span className="tabular text-lg font-bold" style={counters.overdue > 0 ? { color: 'var(--color-overdue)' } : undefined}>
            {counters.overdue}
          </span>
        </Link>
      </div>

      {/* Создание задачи */}
      <details className="brutal-box mb-4 p-3">
        <summary className="brutal-caps cursor-pointer select-none">+ новая задача</summary>
        <form
          action={async (fd: FormData) => {
            'use server';
            const title = String(fd.get('title') ?? '').trim();
            if (!title) return;
            const uid = await requireUserId();
            const taskId = await createTask({
              title,
              description: String(fd.get('description') ?? '').trim() || undefined,
              responsibleId: Number(fd.get('responsible') || uid),
              deadlineDayKey: String(fd.get('deadline') ?? '') || null,
              accompliceIds: fd
                .getAll('accomplices')
                .map(Number)
                .filter((x) => Number.isInteger(x) && x > 0),
            });
            redirect(`/tasks/${taskId}`);
          }}
          className="mt-3 flex flex-wrap items-end gap-2"
        >
          <input
            name="title"
            required
            placeholder="Что сделать"
            className="min-w-56 flex-1 px-2 py-1.5 text-sm"
            style={{ ...thin, background: 'var(--color-surface-alt)' }}
          />
          <label className="flex flex-col gap-0.5 text-xs">
            ответственный
            <PersonPicker people={pickerPeople} name="responsible" defaultIds={[userId]} />
          </label>
          <label className="flex min-w-52 flex-col gap-0.5 text-xs">
            соисполнители
            <PersonPicker people={pickerPeople} name="accomplices" multi />
          </label>
          <label className="flex flex-col gap-0.5 text-xs">
            дедлайн
            <input type="date" name="deadline" className="px-2 py-1.5 text-sm" style={thin} />
          </label>
          <button className="brutal-press px-3 py-1.5 text-sm font-bold" style={{ ...thin, background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}>
            создать
          </button>
          <input
            name="description"
            placeholder="описание (не обязательно)"
            className="w-full px-2 py-1.5 text-sm"
            style={{ ...thin, background: 'var(--color-surface-alt)' }}
          />
        </form>
      </details>

      {/* Фильтры + поиск */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {TASK_FILTERS.map((f) => (
          <Link
            key={f.id}
            href={`/tasks?f=${f.id}&role=${role}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
            className="brutal-press px-2.5 py-1 text-sm font-semibold"
            style={{
              ...thin,
              background: filter === f.id ? 'var(--color-task)' : 'var(--color-surface)',
              boxShadow: filter === f.id ? 'var(--shadow-sm)' : 'none',
            }}
          >
            {f.label}
          </Link>
        ))}
        {person && (
          <span className="brutal-caps px-2 py-1" style={{ ...thin, background: 'var(--color-task)' }}>
            {person.lastName} {person.name} ✕{' '}
            <Link href="/tasks" className="underline">снять</Link>
          </span>
        )}
        {objectInfo && (
          <span className="brutal-caps px-2 py-1" style={{ ...thin, background: 'var(--color-meeting)' }}>
            объект: {objectInfo.title.slice(0, 40)} ·{' '}
            <Link href="/objects" className="underline">к объектам</Link>
          </span>
        )}
        <form className="ml-auto flex gap-2" action="/tasks">
          <input type="hidden" name="f" value={filter} />
          <input type="hidden" name="role" value={role} />
          <input
            name="q"
            defaultValue={q}
            placeholder="поиск по названию"
            className="w-48 px-2 py-1 text-sm"
            style={{ ...thin, background: 'var(--color-surface)' }}
          />
        </form>
      </div>

      <p className="brutal-caps mb-2 opacity-60">
        показано {groups.length} из {total}
        {duplicateCount > 0 && ` · дубли схлопнуты: ${duplicateCount}`}
        {deptNames.length > 0 && ` · отдел: ${deptNames.join(', ')}`}
      </p>

      <div className="brutal-box scroll-x">
        <table className="w-full min-w-[46rem] border-collapse text-sm">
          <thead>
            <tr className="brutal-caps text-left" style={{ background: 'var(--color-surface-alt)' }}>
              <th className="w-8 p-2" />
              <th className="p-2">задача</th>
              <th className="w-28 p-2">дедлайн</th>
              <th className="w-28 p-2">статус</th>
              <th className="w-36 p-2">ответственный</th>
              <th className="w-44 p-2">план</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              // Галочка работает с МОЕЙ копией задачи, если она есть, —
              // чтобы «выполнено» закрывало именно мою, а не чужую.
              const myCopy = g.copies.find((c) => c.responsibleId === userId && c.status !== 5);
              const t = myCopy ?? g.main;
              const isGroup = g.copies.length > 1;
              const allDone = g.copies.every((c) => c.status === 5);
              const done = isGroup ? allDone : t.status === 5;
              const overdue = t.deadline !== null && t.deadline < now && !done;
              const planned = planMap.get(t.bitrixId);
              const responsibles = [
                ...new Map(
                  g.copies
                    .filter((c) => c.responsibleId && c.responsible)
                    .map((c) => [
                      c.responsibleId!,
                      { id: c.responsibleId!, name: `${c.responsible!.name} ${c.responsible!.lastName}` },
                    ]),
                ).values(),
              ];
              return (
                <tr
                  key={t.bitrixId}
                  data-task-row
                  className={done ? 'task-done' : undefined}
                  style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}
                >
                  <td className="p-2 align-top">
                    {done ? (
                      <form
                        action={async () => {
                          'use server';
                          await reopenTask(t.bitrixId);
                        }}
                      >
                        <button
                          aria-label="Вернуть в работу"
                          title="Вернуть в работу"
                          className="brutal-press h-5 w-5 text-xs font-bold"
                          style={{ ...thin, background: 'var(--color-done)' }}
                        >
                          ↩
                        </button>
                      </form>
                    ) : (
                      <CompleteTaskButton taskId={t.bitrixId} done={false} />
                    )}
                  </td>
                  <td className="p-2 align-top">
                    <Link href={`/tasks/${t.bitrixId}`} className="task-title font-medium hover:underline">
                      {t.title}
                    </Link>
                    {t.commentsCount > 0 && (
                      <span className="tabular ml-2 text-xs opacity-50">💬{t.commentsCount}</span>
                    )}
                    {isGroup && (
                      <details className="mt-1">
                        <summary
                          className="brutal-caps inline-block cursor-pointer select-none px-1.5 py-0.5"
                          style={{ ...thin, background: 'var(--color-task)' }}
                        >
                          ×{g.copies.length} исполнителей
                        </summary>
                        <ul className="mt-1 flex flex-col gap-0.5 pl-1 text-xs">
                          {g.copies.map((c) => (
                            <li key={c.bitrixId} className="flex items-center gap-2">
                              <span style={c.status === 5 ? { opacity: 0.5, textDecoration: 'line-through' } : undefined}>
                                {c.responsible ? `${c.responsible.name} ${c.responsible.lastName}` : '—'}
                              </span>
                              <span className="opacity-50">{STATUS_LABEL[c.status] ?? c.status}</span>
                              <Link href={`/tasks/${c.bitrixId}`} className="underline opacity-60 hover:opacity-100">
                                открыть
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td className="p-2 align-top">
                    {t.deadline ? (
                      <time className="tabular font-bold" style={overdue ? { color: 'var(--color-overdue)' } : undefined}>
                        {fmtDayShort(t.deadline.toISOString().slice(0, 10))}
                      </time>
                    ) : (
                      <span className="opacity-40">—</span>
                    )}
                  </td>
                  <td className="p-2 align-top">
                    {isGroup && !allDone
                      ? `${g.copies.filter((c) => c.status === 5).length}/${g.copies.length} готово`
                      : STATUS_LABEL[t.status] ?? t.status}
                  </td>
                  <td className="p-2 align-top">
                    {responsibles.length === 0 ? (
                      '—'
                    ) : (
                      <span title={responsibles.map((r) => r.name).join(', ')}>
                        {responsibles.slice(0, 2).map((r, i) => (
                          <span key={r.id}>
                            {i > 0 && ', '}
                            <Link href={`/tasks?f=person&r=${r.id}`} className="hover:underline">
                              {r.name}
                            </Link>
                          </span>
                        ))}
                        {responsibles.length > 2 && (
                          <span className="brutal-caps ml-1 px-1" style={{ ...thin, background: 'var(--color-task)' }}>
                            +{responsibles.length - 2}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="p-2 align-top">
                    <div className="flex gap-1">
                      {[
                        { k: today, label: 'сегодня' },
                        { k: tomorrow, label: 'завтра' },
                      ].map(({ k, label }) => (
                        <form
                          key={k}
                          action={async () => {
                            'use server';
                            await planTaskForDay(t.bitrixId, planned === k ? null : k);
                          }}
                        >
                          <button
                            className="brutal-press px-1.5 py-0.5 text-xs font-semibold"
                            style={{
                              border: 'var(--border-width-hair) solid var(--color-border)',
                              background: planned === k ? 'var(--color-task)' : 'var(--color-surface)',
                            }}
                          >
                            {label}
                          </button>
                        </form>
                      ))}
                      {planned && planned !== today && planned !== tomorrow && (
                        <span className="brutal-caps px-1 py-0.5" style={{ background: 'var(--color-task)' }}>
                          {fmtDayShort(planned)}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {tasks.length === 0 && <p className="brutal-caps p-4 opacity-50">пусто по этому фильтру</p>}
      </div>
    </div>
  );
}
