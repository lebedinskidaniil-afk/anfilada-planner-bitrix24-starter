/**
 * Фильтры раздела задач — общий модуль списка и Ганта.
 *
 * Отправная точка — «мои» (ответственный или соисполнитель — текущий
 * пользователь), дальше отдел (пересечение departmentIds), конкретный
 * человек и весь портал.
 */

import { prisma, type Prisma } from '@planner/db';

import { todayKey } from './msk.js';

export type TaskFilterId =
  | 'mine'
  | 'today'
  | 'overdue'
  | 'week'
  | 'dept'
  | 'inbox'
  | 'done'
  | 'all'
  | 'person'
  | 'object'
  | 'strategy';

export const TASK_FILTERS: Array<{ id: TaskFilterId; label: string }> = [
  { id: 'mine', label: 'мои' },
  { id: 'today', label: 'на сегодня' },
  { id: 'overdue', label: 'просроченные' },
  { id: 'week', label: 'дедлайн 7 дней' },
  { id: 'dept', label: 'мой отдел' },
  { id: 'inbox', label: 'неразобранные' },
  { id: 'done', label: 'завершённые' },
  { id: 'all', label: 'все (портал)' },
];

export const OPEN_STATUSES = [1, 2, 3, 4, 6];

const open: Prisma.TaskMirrorWhereInput = {
  status: { in: OPEN_STATUSES },
  deletedAt: null,
};

/**
 * Роль пользователя в задаче — три разных рабочих контекста:
 *   do    — «исполняю»: я исполнитель или соисполнитель;
 *   wait  — «поручил»: я постановщик, исполняет другой (жду результат);
 *   watch — «наблюдаю»: я в наблюдателях.
 */
export type MyRole = 'do' | 'wait' | 'watch';

export const MY_ROLES: Array<{ id: MyRole; label: string }> = [
  { id: 'do', label: 'исполняю' },
  { id: 'wait', label: 'поручил' },
  { id: 'watch', label: 'наблюдаю' },
];

export function roleWhere(userId: number, role: MyRole): Prisma.TaskMirrorWhereInput {
  switch (role) {
    case 'do':
      return { OR: [{ responsibleId: userId }, { accompliceIds: { has: userId } }] };
    case 'wait':
      // Поставил другому: сам себе поставленная задача — это «исполняю».
      return { createdById: userId, responsibleId: { not: userId } };
    case 'watch':
      return { auditorIds: { has: userId } };
  }
}

/** Любая причастность (исполнитель/соисполнитель/постановщик/наблюдатель) —
 * для копий напоминаний и агрегатов, где роли не различаются. */
export function myRoleClauses(userId: number): Prisma.TaskMirrorWhereInput[] {
  return [
    { responsibleId: userId },
    { accompliceIds: { has: userId } },
    { auditorIds: { has: userId } },
    { createdById: userId },
  ];
}

export function mineWhere(userId: number, role: MyRole = 'do'): Prisma.TaskMirrorWhereInput {
  return { ...open, ...roleWhere(userId, role) };
}

/** Коллеги по отделу (включая самого пользователя) + имена отделов. */
export async function deptContext(userId: number): Promise<{ ids: number[]; deptNames: string[] }> {
  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: userId },
    select: { departmentIds: true },
  });
  const deptIds = me?.departmentIds ?? [];
  if (deptIds.length === 0) return { ids: [userId], deptNames: [] };

  const [colleagues, depts] = await Promise.all([
    prisma.bitrixUser.findMany({
      where: { isActive: true, departmentIds: { hasSome: deptIds } },
      select: { bitrixId: true },
    }),
    prisma.department.findMany({
      where: { bitrixId: { in: deptIds } },
      select: { name: true },
    }),
  ]);
  return { ids: colleagues.map((c) => c.bitrixId), deptNames: depts.map((d) => d.name) };
}

export interface TaskWhereOpts {
  personId?: number;
  objectId?: number;
  /** Для 'strategy': конкретная карточка СО (иначе — все привязанные). */
  strategicId?: number;
  /** Для 'strategy': видеть только задачи со своим участием (limited-доступ). */
  participantOnly?: boolean;
  /** Для 'object': только задачи, где у пользователя есть роль. */
  myOnly?: boolean;
  /** Какая роль считается «моей» (по умолчанию — исполняю). */
  role?: MyRole;
}

export async function buildTaskWhere(
  filter: TaskFilterId,
  userId: number,
  opts: TaskWhereOpts = {},
): Promise<Prisma.TaskMirrorWhereInput> {
  const now = new Date();
  const role = opts.role ?? 'do';
  switch (filter) {
    case 'object': {
      // Задачи объекта, включая закрытые: Гант объекта — полная картина.
      const base: Prisma.TaskMirrorWhereInput = { deletedAt: null, objectId: opts.objectId ?? -1 };
      return opts.myOnly ? { ...base, ...roleWhere(userId, role) } : base;
    }
    case 'strategy': {
      // Задачи Стратегического офиса, включая закрытые (полная картина).
      const base: Prisma.TaskMirrorWhereInput = {
        deletedAt: null,
        strategicId: opts.strategicId ?? { not: null },
      };
      // limited-доступ: только задачи со своим участием (любая роль).
      return opts.participantOnly ? { ...base, OR: myRoleClauses(userId) } : base;
    }
    case 'mine':
      return mineWhere(userId, role);
    case 'today': {
      const todayDate = new Date(`${todayKey()}T00:00:00.000Z`);
      return {
        ...mineWhere(userId, role),
        AND: [
          {
            OR: [
              { deadline: { gte: now, lt: new Date(now.getTime() + 86_400_000) } },
              { plans: { some: { ownerId: userId, date: todayDate } } },
            ],
          },
        ],
      };
    }
    case 'overdue':
      return { ...mineWhere(userId, role), deadline: { lt: now } };
    case 'week':
      return {
        ...mineWhere(userId, role),
        deadline: { gte: now, lt: new Date(now.getTime() + 7 * 86_400_000) },
      };
    case 'dept': {
      const { ids } = await deptContext(userId);
      return { ...open, responsibleId: { in: ids } };
    }
    case 'inbox':
      return {
        ...mineWhere(userId, role),
        deadline: null,
        plans: { none: { ownerId: userId } },
      };
    case 'done':
      // Завершённые в моей роли — отсюда задачу можно вернуть в работу.
      return { deletedAt: null, status: 5, ...roleWhere(userId, role) };
    case 'person':
      return { ...open, responsibleId: opts.personId ?? userId };
    case 'all':
      return open;
  }
}

export interface TaskCounters {
  do: number;
  wait: number;
  watch: number;
  /** Просрочено в выбранной роли. */
  overdue: number;
}

/** Счётчики по ролям: исполняю / поручил / наблюдаю + просрочка роли. */
export async function taskCounters(userId: number, role: MyRole = 'do'): Promise<TaskCounters> {
  const now = new Date();
  const [doN, waitN, watchN, overdue] = await Promise.all([
    prisma.taskMirror.count({ where: mineWhere(userId, 'do') }),
    prisma.taskMirror.count({ where: mineWhere(userId, 'wait') }),
    prisma.taskMirror.count({ where: mineWhere(userId, 'watch') }),
    prisma.taskMirror.count({ where: { ...mineWhere(userId, role), deadline: { lt: now } } }),
  ]);
  return { do: doN, wait: waitN, watch: watchN, overdue };
}
