/**
 * Серверная авторизация страниц + делегирование.
 *
 * Два пользователя в каждом запросе:
 *   real      — кто реально вошёл через портал (сессия);
 *   effective — чей планнер открыт. Обычно совпадают; ассистент с
 *               делегированием (Delegation) может выбрать руководителя,
 *               и тогда ВСЕ выборки и правки идут от его имени.
 *
 * Выбор хранится в cookie planner_acting_as ('self' или id руководителя)
 * и на каждом запросе проверяется против таблицы Delegation — подделка
 * cookie без делегирования ничего не даёт.
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@planner/db';

import { getSessionUserId, SESSION_COOKIE } from './bitrix-app.js';

export const ACTING_COOKIE = 'planner_acting_as';

export interface SessionContext {
  realUserId: number;
  effectiveUserId: number;
  /** null — свой планнер; иначе id руководителя, чей планнер открыт. */
  actingAsId: number | null;
  /** Выбор уже сделан (cookie есть, хотя бы 'self'). */
  hasChosen: boolean;
}

export async function getSessionContextOrNull(): Promise<SessionContext | null> {
  const store = await cookies();
  const realUserId = await getSessionUserId(store.get(SESSION_COOKIE)?.value);
  if (realUserId === null) return null;

  const raw = store.get(ACTING_COOKIE)?.value;
  if (!raw || raw === 'self') {
    return { realUserId, effectiveUserId: realUserId, actingAsId: null, hasChosen: raw === 'self' };
  }

  const principalId = Number(raw);
  if (!Number.isInteger(principalId) || principalId === realUserId) {
    return { realUserId, effectiveUserId: realUserId, actingAsId: null, hasChosen: raw !== undefined };
  }
  if (!(await canActAs(realUserId, principalId))) {
    // Cookie без права — игнорируем молча, работаем от своего имени.
    return { realUserId, effectiveUserId: realUserId, actingAsId: null, hasChosen: false };
  }
  return { realUserId, effectiveUserId: principalId, actingAsId: principalId, hasChosen: true };
}


export async function canActAs(realUserId: number, principalId: number): Promise<boolean> {
  const [delegation, me, principal, ledDepts] = await Promise.all([
    prisma.delegation.findUnique({
      where: { assistantId_principalId: { assistantId: realUserId, principalId } },
    }),
    prisma.bitrixUser.findUnique({
      where: { bitrixId: realUserId },
      select: { canViewAllPlanners: true },
    }),
    prisma.bitrixUser.findUnique({
      where: { bitrixId: principalId },
      select: { departmentIds: true },
    }),
    ledDepartmentIds(realUserId),
  ]);
  if (delegation) return true;
  if (me?.canViewAllPlanners) return true;
  if (ledDepts.length > 0 && principal?.departmentIds.some((d) => ledDepts.includes(d))) {
    return true;
  }
  return false;
}

/** Отделы, где пользователь — руководитель (по зеркалу структуры портала). */
export async function ledDepartmentIds(userId: number): Promise<number[]> {
  const depts = await prisma.department.findMany({
    where: { headId: userId },
    select: { bitrixId: true },
  });
  return depts.map((d) => d.bitrixId);
}

/** Флаг супервизора текущего пользователя. */
export async function canViewAll(realUserId: number): Promise<boolean> {
  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: realUserId },
    select: { canViewAllPlanners: true },
  });
  return Boolean(me?.canViewAllPlanners);
}

export async function requireContext(): Promise<SessionContext> {
  const ctx = await getSessionContextOrNull();
  if (!ctx) redirect('/');
  return ctx;
}

/** Чей планнер открыт — этим id скоупятся все выборки и правки. */
export async function requireUserId(): Promise<number> {
  return (await requireContext()).effectiveUserId;
}

/** Настоящий автор действия — для журнала аудита. */
export async function requireRealUserId(): Promise<number> {
  return (await requireContext()).realUserId;
}

/** Делегирования пользователя (кого он может вести), с именами. */
export async function delegationsFor(realUserId: number) {
  return prisma.delegation.findMany({
    where: { assistantId: realUserId },
    include: { principal: { select: { bitrixId: true, name: true, lastName: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

/* ------------------------------------------------------------------ */
/*  Авторизация мобильного API (без cookies)                           */
/* ------------------------------------------------------------------ */

/**
 * Пользователь по HTTP-запросу: cookie-сессия ИЛИ `Authorization: Bearer
 * <токен сессии>`. Мобильная версия живёт без cookies — webview Битрикса
 * их режет, токен хранится в sessionStorage и ходит заголовком.
 */
export async function userIdFromRequest(req: Request): Promise<number | null> {
  const store = await cookies();
  const viaCookie = await getSessionUserId(store.get(SESSION_COOKIE)?.value);
  if (viaCookie !== null) return viaCookie;
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
  return m ? getSessionUserId(m[1]!) : null;
}

export interface MobileContext {
  realUserId: number;
  /** Чей планнер: сам пользователь или руководитель при делегировании. */
  userId: number;
}

/** Контекст мобильного API: Bearer/cookie + `?actAs=` (делегирование —
 * право проверяется против таблицы Delegation на каждом запросе). */
export async function mobileContext(req: Request): Promise<MobileContext | null> {
  const realUserId = await userIdFromRequest(req);
  if (realUserId === null) return null;
  const actAs = Number(new URL(req.url).searchParams.get('actAs') ?? '');
  if (
    Number.isInteger(actAs) &&
    actAs > 0 &&
    actAs !== realUserId &&
    (await canActAs(realUserId, actAs))
  ) {
    return { realUserId, userId: actAs };
  }
  return { realUserId, userId: realUserId };
}
