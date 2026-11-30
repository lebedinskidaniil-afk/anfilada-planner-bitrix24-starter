/**
 * Клиент Битрикса для веб-слоя (серверные компоненты и действия).
 *
 * Живые вызовы здесь — только там, где нужен немедленный результат с ID
 * (создание задачи, комментарии в карточке). Отложенные правки по-прежнему
 * идут через Outbox и воркер.
 */

import { BitrixFacade } from '@planner/bitrix';
import { prisma, PrismaOAuthStore } from '@planner/db';

let facade: BitrixFacade | null = null;

export function bitrixWebhookOwnerId(): number | null {
  const url = process.env.BITRIX_WEBHOOK_URL;
  if (!url) return null;
  const owner = /^https?:\/\/[^/]+\/rest\/([1-9]\d*)\//.exec(url)?.[1];
  return owner ? Number(owner) : null;
}

export function bitrixWeb(): BitrixFacade {
  if (!facade) {
    const url = process.env.BITRIX_WEBHOOK_URL;
    if (!url) throw new Error('BITRIX_WEBHOOK_URL не задан');
    facade = BitrixFacade.fromWebhook(url, {
      rateLimitRps: Number(process.env.BITRIX_RATE_LIMIT_RPS ?? 2),
      // Для мгновенных ответов бота (ассистент): imbot.* через вебхук
      // требует собственного CLIENT_ID.
      botClientId: process.env.BITRIX_BOT_CLIENT_ID,
    });
  }
  return facade;
}

const userFacades = new Map<number, BitrixFacade>();

/**
 * Клиент ОТ ИМЕНИ пользователя (его OAuth-токен из установки приложения):
 * комментарии и правки уходят с настоящим автором, а не от владельца
 * вебхука. Токена нет (не открывал приложение) — возвращаем null,
 * вызывающий падает обратно на вебхук с подписью автора в тексте.
 */
export async function bitrixAsUser(userId: number): Promise<BitrixFacade | null> {
  const cached = userFacades.get(userId);
  if (cached) return cached;

  const row = await prisma.bitrixAuth.findUnique({
    where: { bitrixUserId: userId },
    select: { bitrixUserId: true },
  });
  if (!row) return null;
  const clientId = process.env.BITRIX_CLIENT_ID;
  const clientSecret = process.env.BITRIX_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  const f = BitrixFacade.fromOAuth({
    portalUrl: `https://${process.env.BITRIX_PORTAL_DOMAIN ?? 'portal.example.com'}`,
    clientId,
    clientSecret,
    store: new PrismaOAuthStore(prisma, userId),
  });
  userFacades.set(userId, f);
  return f;
}
