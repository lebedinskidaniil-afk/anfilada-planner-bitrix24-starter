import { prisma } from '@planner/db';
import { canViewAll, delegationsFor, ledDepartmentIds } from './auth.js';
import { watchedPeople } from './coordination.js';
import { shiftKey, todayKey } from './msk.js';
import { collectOverduePlanItems, PLAN_OVERDUE_DAYS, type PlanOverdueSource } from './plan-overdue-model.js';
import type { PickerPerson } from '../components/PersonPicker.js';

export async function overdueItemsFor(ids: number[], today = todayKey()) {
  if (ids.length === 0) return new Map<number, ReturnType<typeof collectOverduePlanItems>>();
  const rows = await prisma.dayPlanItem.findMany({
    where: {
      ownerId: { in: ids },
      date: { gte: new Date(shiftKey(today, -PLAN_OVERDUE_DAYS) + 'T00:00:00Z'), lte: new Date(today + 'T00:00:00Z') },
    },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { ownerId: true, id: true, text: true, date: true, isDone: true, cancelledAt: true, carriedFrom: true },
  });
  const byPerson = new Map<number, PlanOverdueSource[]>();
  for (const row of rows) {
    const list = byPerson.get(row.ownerId) ?? [];
    list.push(row);
    byPerson.set(row.ownerId, list);
  }
  return new Map(ids.map((id) => [id, collectOverduePlanItems(byPerson.get(id) ?? [], today)]));
}

export async function planOverdueView(
  realId: number,
  effectiveId: number,
  { team, rawId }: { team: boolean; rawId?: string | null },
) {
  const selectedId = team ? null : rawId == null ? effectiveId : Number(rawId);
  if (selectedId !== null && (!Number.isSafeInteger(selectedId) || selectedId < 1)) return null;

  const [supervisor, delegations, departments] = await Promise.all([
    canViewAll(realId),
    delegationsFor(realId),
    ledDepartmentIds(realId),
  ]);
  const coordinator = realId === effectiveId ? supervisor : await canViewAll(effectiveId);
  if (team && !coordinator) return null;

  const watched = coordinator ? await watchedPeople(effectiveId) : [];
  const names = await prisma.bitrixUser.findMany({
    where: {
      OR: [
        { bitrixId: { in: [realId, effectiveId] } },
        { isActive: true, ...(supervisor ? {} : {
          OR: [
            { bitrixId: { in: [...delegations.map((d) => d.principalId), ...watched.map((p) => p.userId)] } },
            { departmentIds: { hasSome: departments } },
          ],
        }) },
      ],
    },
    orderBy: [{ lastName: 'asc' }, { name: 'asc' }],
    select: { bitrixId: true, name: true, lastName: true, workPosition: true },
  });
  const allowed = new Map(names.map((person) => [person.bitrixId, person]));
  if (selectedId !== null && !allowed.has(selectedId)) return null;

  const watchedById = new Map(watched.map((person) => [person.userId, person]));
  const teamIds = watched.filter((person) => allowed.has(person.userId)).map((person) => person.userId);
  const ids = selectedId === null ? teamIds : [selectedId];
  const today = todayKey();
  const byPerson = await overdueItemsFor(ids, today);
  const groups = ids.map((id) => {
    const person = allowed.get(id)!;
    const own = id === effectiveId;
    return {
      id,
      name: (person.lastName + ' ' + person.name).trim(),
      department: watchedById.get(id)?.dept ?? person.workPosition ?? '',
      own,
      canOpenCoordination: coordinator && !own && watchedById.has(id),
      items: byPerson.get(id) ?? [],
    };
  });
  if (team) groups.sort((a, b) => Number(b.items.length > 0) - Number(a.items.length > 0));

  const people: PickerPerson[] = names.filter((person) => person.bitrixId !== realId).map((person) => ({
    id: person.bitrixId,
    label: (person.lastName + ' ' + person.name).trim(),
    hint: watchedById.get(person.bitrixId)?.dept || person.workPosition || undefined,
  }));
  return { realId, effectiveId, selectedId, team, canSeeTeam: coordinator, people, groups, today };
}
