/**
 * Календарь Стратегического офиса: дедлайны задач СО + сроки карточек
 * (вехи жирным). Для limited — только свои задачи и карточки.
 */

import { notFound } from 'next/navigation';
import { prisma } from '@planner/db';

import { requireUserId } from '../../../../../lib/auth.js';
import { groupDuplicates } from '../../../../../lib/dedup.js';
import { fmtTime, keyToUtcEnd, keyToUtcStart, monthMatrix, MONTHS_NOM, todayKey, type DayKey } from '../../../../../lib/msk.js';
import { myRoleClauses } from '../../../../../lib/task-filters.js';
import { stageInfo, strategyAccess, visibleCardIds } from '../../../../../lib/strategy.js';
import { DateNav } from '../../../../../components/DateNav.js';
import { MonthCalendar, type CalendarChip } from '../../../../../components/MonthCalendar.js';
import { StrategyNav } from '../../../../../components/StrategyNav.js';

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-\d{2}$/;

export default async function StrategyCalendarPage({ params }: { params: Promise<{ date?: string[] }> }) {
  const userId = await requireUserId();
  const access = strategyAccess(userId);
  if (!access) notFound();

  const { date } = await params;
  const raw = date?.[0];
  const today = todayKey();
  const ym = raw && MONTH_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];

  const weeks = monthMatrix(year, month);
  const flat = weeks.flat();
  const from = keyToUtcStart(flat[0]!);
  const to = keyToUtcEnd(flat[flat.length - 1]!);

  const visibleIds = await visibleCardIds(userId, access);

  const [tasks, cards, people] = await Promise.all([
    prisma.taskMirror.findMany({
      where: {
        deletedAt: null,
        strategicId: visibleIds !== null ? { in: visibleIds } : { not: null },
        deadline: { gte: from, lt: to },
        ...(access === 'limited' ? { OR: myRoleClauses(userId) } : {}),
      },
      orderBy: [{ deadline: 'asc' }],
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
    prisma.strategyCard.findMany({
      where: {
        deletedAt: null,
        closeDate: { gte: from, lt: to },
        ...(visibleIds !== null ? { bitrixId: { in: visibleIds } } : {}),
      },
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const fmtD = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('.');

  const now = new Date();
  const chipsByDay = new Map<DayKey, CalendarChip[]>();
  const push = (k: DayKey, chip: CalendarChip) => {
    const list = chipsByDay.get(k) ?? [];
    list.push(chip);
    chipsByDay.set(k, list);
  };

  // Вехи карточек — первыми в дне, жирным, цветом стадии.
  for (const c of cards) {
    const k = c.closeDate!.toISOString().slice(0, 10) as DayKey;
    const st = stageInfo(c.stageId);
    const late = !st.closed && c.closeDate! < now;
    push(k, {
      key: `card-${c.bitrixId}`,
      label: `◆ ${c.title}`,
      href: `/strategy/${c.bitrixId}`,
      color: st.color,
      bold: true,
      title: `Срок карточки: ${c.title}`,
      preview: {
        title: `◆ ${c.title}`,
        rows: [
          { label: 'стадия', value: st.label },
          { label: 'срок', value: fmtD(c.closeDate!) + (late ? ' · просрочен' : ''), alert: late },
          ...(c.assignedById
            ? [{ label: 'ответственный', value: personName.get(c.assignedById) ?? `#${c.assignedById}` }]
            : []),
        ],
      },
    });
  }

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
    push(k, {
      key: String(t.bitrixId),
      label: `${fmtTime(t.deadline)} ${t.title}${g.copies.length > 1 ? ` ×${g.copies.length}` : ''}`,
      href: `/tasks/${t.bitrixId}`,
      color: done ? 'var(--color-done)' : overdue ? 'var(--color-overdue)' : 'var(--color-task)',
      strike: done,
      title: t.title,
      preview: {
        title: t.title,
        rows: [
          { label: 'статус', value: done ? 'завершена' : 'в работе' },
          {
            label: 'дедлайн',
            value: `${fmtD(t.deadline)} ${fmtTime(t.deadline)}${overdue ? ' · просрочена' : ''}`,
            alert: overdue,
          },
          {
            label: g.copies.length > 1 ? `исполнители ×${g.copies.length}` : 'ответственный',
            value: responsibles.slice(0, 4).join(', '),
          },
        ],
        ...(t.description ? { text: t.description.slice(0, 400) } : {}),
      },
    });
  }

  const prev = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;

  return (
    <div>
      <StrategyNav active="calendar" />

      <DateNav
        base="/strategy/calendar"
        prevKey={prev}
        nextKey={next}
        title={`${MONTHS_NOM[month - 1]} ${year}`}
        isToday={today.slice(0, 7) === ym}
        monthMode
      />

      <MonthCalendar year={year} month={month} chipsByDay={chipsByDay} dayHref={(k) => `/day/${k}`} />

      <p className="brutal-caps mt-2 opacity-60">
        ◆ — срок карточки · плашки — дедлайны задач СО · красное — просрочено
      </p>
    </div>
  );
}
