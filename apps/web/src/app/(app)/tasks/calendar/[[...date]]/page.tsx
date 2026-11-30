/**
 * Задачи в виде календаря: раскладка по дням ДЕДЛАЙНОВ на месячной сетке.
 * Те же фильтры, что в списке и Ганте; дубли-«рассылки» схлопнуты (×N).
 * Просрочено — красная метка, выполнено — зачёркнуто.
 */

import Link from 'next/link';

import { requireUserId } from '../../../../../lib/auth.js';
import { groupDuplicates } from '../../../../../lib/dedup.js';
import { prisma } from '@planner/db';
import { fmtTime, keyToUtcEnd, keyToUtcStart, monthMatrix, MONTHS_NOM, todayKey, type DayKey } from '../../../../../lib/msk.js';
import { buildTaskWhere, TASK_FILTERS, type MyRole, type TaskFilterId } from '../../../../../lib/task-filters.js';
import { DateNav } from '../../../../../components/DateNav.js';
import { MonthCalendar, type CalendarChip } from '../../../../../components/MonthCalendar.js';

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-\d{2}$/;
const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;

const STATUS_LABEL: Record<number, string> = {
  1: 'новая', 2: 'ждёт выполнения', 3: 'в работе', 4: 'ждёт контроля', 5: 'завершена', 6: 'отложена', 7: 'отклонена',
};

export default async function TasksCalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ date?: string[] }>;
  searchParams: Promise<{ f?: string; q?: string; r?: string; obj?: string; v?: string; role?: string }>;
}) {
  const userId = await requireUserId();
  const { date } = await params;
  const sp = await searchParams;
  const raw = date?.[0];
  const today = todayKey();
  const ym = raw && MONTH_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];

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
  const role: MyRole = sp.role === 'wait' || sp.role === 'watch' ? sp.role : 'do';

  const base = await buildTaskWhere(filter, userId, {
    personId,
    objectId,
    myOnly: sp.v !== 'all',
    role,
  });
  if (q) base.title = { contains: q, mode: 'insensitive' };

  // Окно сетки (с хвостами соседних месяцев); AND — чтобы не затереть
  // условия на deadline внутри фильтра (overdue/week).
  const weeks = monthMatrix(year, month);
  const flat = weeks.flat();
  const from = keyToUtcStart(flat[0]!);
  const to = keyToUtcEnd(flat[flat.length - 1]!);

  const [tasks, people] = await Promise.all([
    prisma.taskMirror.findMany({
      where: { AND: [base, { deadline: { gte: from, lt: to } }] },
      orderBy: [{ deadline: 'asc' }],
      take: 600,
      select: {
        bitrixId: true,
        title: true,
        status: true,
        deadline: true,
        parentId: true,
        responsibleId: true,
        description: true,
      },
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));

  const now = new Date();
  const fmtDeadline = (d: Date) =>
    `${d.toISOString().slice(0, 10).split('-').reverse().join('.')} ${fmtTime(d)}`;
  const chipsByDay = new Map<DayKey, CalendarChip[]>();
  for (const g of groupDuplicates(tasks)) {
    const t = g.copies.find((c) => c.responsibleId === userId && c.status !== 5) ?? g.main;
    if (!t.deadline) continue;
    const k = t.deadline.toISOString().slice(0, 10) as DayKey;
    const done = g.copies.every((c) => c.status === 5);
    const overdue = !done && t.deadline < now;
    const responsibles = [
      ...new Set(
        g.copies.map((c) => (c.responsibleId ? (personName.get(c.responsibleId) ?? `#${c.responsibleId}`) : '—')),
      ),
    ];
    const list = chipsByDay.get(k) ?? [];
    list.push({
      key: String(t.bitrixId),
      label: `${fmtTime(t.deadline)} ${t.title}${g.copies.length > 1 ? ` ×${g.copies.length}` : ''}`,
      href: `/tasks/${t.bitrixId}`,
      color: done ? 'var(--color-done)' : overdue ? 'var(--color-overdue)' : 'var(--color-task)',
      strike: done,
      title: t.title,
      preview: {
        title: t.title,
        rows: [
          {
            label: 'статус',
            value: done
              ? 'завершена'
              : g.copies.length > 1
                ? `${g.copies.filter((c) => c.status === 5).length}/${g.copies.length} готово`
                : (STATUS_LABEL[t.status] ?? String(t.status)),
          },
          { label: 'дедлайн', value: fmtDeadline(t.deadline) + (overdue ? ' · просрочена' : ''), alert: overdue },
          {
            label: g.copies.length > 1 ? `исполнители ×${g.copies.length}` : 'ответственный',
            value: responsibles.slice(0, 4).join(', ') + (responsibles.length > 4 ? ` +${responsibles.length - 4}` : ''),
          },
        ],
        ...(t.description ? { text: t.description.slice(0, 400) } : {}),
      },
    });
    chipsByDay.set(k, list);
  }

  const prev = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;

  const qsPairs = new URLSearchParams();
  qsPairs.set('f', filter);
  qsPairs.set('role', role);
  if (q) qsPairs.set('q', q);
  if (personId) qsPairs.set('r', String(personId));
  if (objectId) qsPairs.set('obj', String(objectId));
  if (sp.v) qsPairs.set('v', sp.v);
  const suffix = `?${qsPairs.toString()}`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Задачи: календарь дедлайнов
        </h1>
        <Link
          href={`/tasks${suffix}`}
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}
        >
          список
        </Link>
        <Link
          href={`/tasks/gantt${suffix}`}
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}
        >
          Гант
        </Link>
        <span
          className="brutal-press px-2.5 py-1 text-sm font-bold"
          style={{ ...thin, background: 'var(--color-task)', boxShadow: 'var(--shadow-sm)' }}
        >
          календарь ✓
        </span>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {TASK_FILTERS.map((f) => {
          const p = new URLSearchParams(qsPairs);
          p.set('f', f.id);
          return (
            <Link
              key={f.id}
              href={`/tasks/calendar/${ym}?${p.toString()}`}
              className="brutal-press px-2.5 py-1 text-sm font-semibold"
              style={{
                ...thin,
                background: filter === f.id ? 'var(--color-task)' : 'var(--color-surface)',
                boxShadow: filter === f.id ? 'var(--shadow-sm)' : 'none',
              }}
            >
              {f.label}
            </Link>
          );
        })}
      </div>

      <DateNav
        base="/tasks/calendar"
        prevKey={prev}
        nextKey={next}
        title={`${MONTHS_NOM[month - 1]} ${year}`}
        isToday={today.slice(0, 7) === ym}
        suffix={suffix}
        monthMode
      />

      <MonthCalendar year={year} month={month} chipsByDay={chipsByDay} dayHref={(k) => `/day/${k}`} />

      <p className="brutal-caps mt-2 opacity-60">
        плашка — дедлайн задачи · красная метка — просрочено · ✓ — выполнено · ×N — поставлена нескольким
      </p>
    </div>
  );
}
