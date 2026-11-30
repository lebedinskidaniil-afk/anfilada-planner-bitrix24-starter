/**
 * Обработчик Outbox: доставка исходящих изменений в Битрикс с ретраями.
 *
 * Интерфейс пишет намерение в outbox_event и сразу отвечает пользователю;
 * этот тик (каждые 30 секунд) доводит запись до портала. Без него любой
 * сбой REST — молча потерянная правка.
 *
 * Пока писателей в outbox нет (появятся с веб-интерфейсом, M5/M6) —
 * обработчик готов заранее и просто видит пустую выборку.
 */

import { prisma, type Prisma } from '@planner/db';

import { bitrix } from '../bitrix.js';

/** Задержки повторов: 1м, 5м, 15м, 1ч, 4ч — дальше DEAD на ручной разбор. */
const RETRY_DELAYS_MS = [60_000, 300_000, 900_000, 3_600_000, 14_400_000];

export interface OutboxStats {
  processed: number;
  failed: number;
  dead: number;
}

export async function runOutboxTick(now = new Date()): Promise<OutboxStats> {
  const stats: OutboxStats = { processed: 0, failed: 0, dead: 0 };

  const due = await prisma.outboxEvent.findMany({
    where: { status: 'PENDING', nextAttemptAt: { lte: now } },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });

  for (const event of due) {
    // Помечаем PROCESSING, чтобы параллельный тик не взял ту же запись.
    const claimed = await prisma.outboxEvent.updateMany({
      where: { id: event.id, status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count === 0) continue;

    // asUserId требует пользовательского OAuth-токена; до установки
    // локального приложения их нет — честно откладываем, не прожигая попытки.
    if (event.asUserId !== null) {
      const hasToken = await prisma.bitrixAuth.findUnique({
        where: { bitrixUserId: event.asUserId },
        select: { id: true },
      });
      if (!hasToken) {
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: 'PENDING',
            nextAttemptAt: new Date(now.getTime() + 3_600_000),
            lastError: `нет OAuth-токена пользователя ${event.asUserId} (приложение ещё не установлено)`,
          },
        });
        continue;
      }
      // TODO(M1): выполнить от имени пользователя через BitrixFacade.fromOAuth.
    }

    try {
      const res = await bitrix.client.call(event.method, event.payload as Record<string, unknown>);
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: 'DONE',
          result: (res.result ?? null) as Prisma.InputJsonValue,
          processedAt: new Date(),
          attempts: event.attempts + 1,
          lastError: null,
        },
      });
      stats.processed++;
    } catch (err) {
      const attempts = event.attempts + 1;
      const dead = attempts >= event.maxAttempts;
      const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)]!;
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: dead ? 'DEAD' : 'PENDING',
          attempts,
          nextAttemptAt: new Date(now.getTime() + delay),
          lastError: (err as Error).message,
        },
      });
      if (dead) stats.dead++;
      else stats.failed++;
    }
  }

  return stats;
}
