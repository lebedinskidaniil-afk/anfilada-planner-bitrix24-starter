/** Выдача прав выбранным пользователям собственного портала после их первого входа. */
import { PrismaClient } from '../generated/client/index.js';

const db = new PrismaClient();
const parseIds = (value: string | undefined) => {
  if (!value?.trim()) return [];
  const ids = value.split(',').map((part) => Number(part.trim()));
  if (ids.some((id) => !Number.isSafeInteger(id) || id < 1)) throw new Error('Ожидаются ID пользователей через запятую.');
  return [...new Set(ids)];
};

async function main() {
  const admins = parseIds(process.env.PLANNER_ADMIN_USER_IDS);
  const coordinators = parseIds(process.env.PLANNER_COORDINATOR_USER_IDS);
  const ids = [...new Set([...admins, ...coordinators])];
  if (!ids.length) throw new Error('Укажите PLANNER_ADMIN_USER_IDS или PLANNER_COORDINATOR_USER_IDS.');
  await db.$transaction(async (tx) => {
    const present = await tx.bitrixUser.findMany({ where: { bitrixId: { in: ids }, isActive: true }, select: { bitrixId: true } });
    const missing = ids.filter((id) => !present.some((user) => user.bitrixId === id));
    if (missing.length) throw new Error(`Сначала этим сотрудникам нужно открыть Планнер в Битриксе: ${missing.join(', ')}.`);
    await tx.bitrixUser.updateMany({ where: { bitrixId: { in: admins } }, data: { appRole: 'ADMIN' } });
    await tx.bitrixUser.updateMany({ where: { bitrixId: { in: coordinators } }, data: { canViewAllPlanners: true } });
  });
  console.log(`Назначены права администратора: ${admins.length}. Права координатора: ${coordinators.length}.`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
