/** Страница «Секретарь» — чат с ИИ-помощником по своим задачам и планам. */

import { prisma } from '@planner/db';

import { requireUserId } from '../../../lib/auth.js';
import { SecretaryChat, type Turn } from '../../../components/SecretaryChat.js';

export const dynamic = 'force-dynamic';

export default async function SecretaryPage() {
  const userId = await requireUserId();

  // История с сервера: последние 50 реплик, хронологически.
  const log = await prisma.secretaryMessage.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const initialTurns: Turn[] = log
    .reverse()
    .map((m) => ({ role: m.role as Turn['role'], content: m.content }));

  return (
    <div className="mx-auto flex h-[calc(100dvh-7rem)] max-w-3xl flex-col gap-3">
      <div>
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Секретарь
        </h1>
        <p className="text-sm opacity-60">
          Видит ваши задачи, события и план. Умеет: заполнить план дня, поставить и
          перенести событие, напомнить, ответить «что горит».
        </p>
      </div>
      <SecretaryChat initialTurns={initialTurns} />
    </div>
  );
}
