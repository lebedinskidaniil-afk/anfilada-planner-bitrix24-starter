

import { isRetryable } from '@planner/bitrix';
import { prisma, type ReminderChannel } from '@planner/db';

import { bitrix } from '../bitrix.js';
import { env } from '../env.js';
import { plannerLink } from '../planner-link.js';

/**
 * Доставка: пока бот не зарегистрирован (PortalConfig.botId пуст) — резервный
 * канал im.notify («колокольчик»). Как только бот появится, канал BITRIX_BOT
 * шлёт сообщение от бота с кнопкой «Готово» (подтверждение — требование ТЗ,
 * у notify кнопок нет).
 */
let cachedBotId: number | null | undefined;

async function botId(): Promise<number | null> {
  if (cachedBotId === undefined) {
    const cfg = await prisma.portalConfig.findUnique({ where: { id: 1 } });
    cachedBotId = cfg?.botId ?? null;
  }
  return cachedBotId;
}

async function deliver(
  jobId: string,
  target: number,
  text: string,
  channel: ReminderChannel,
): Promise<number> {
  const bot = channel === 'BITRIX_BOT' ? await botId() : null;
  if (bot) {
    return bitrix.bot.sendMessage(bot, {
      dialogId: String(target),
      message: text,
      // Только ссылки: command-кнопка «Готово» требует доставки событий из
      // коробки, а подписка истекла — отметить можно в планнере.
      keyboard: [
        {
          TEXT: '📅 Открыть планнер',
          LINK: await plannerLink('/day'),
          BG_COLOR: '#ffd93d',
          DISPLAY: 'LINE',
        },
      ],
    });
  }
  return bitrix.messaging.notifyPersonal(target, text, { tag: `planner-reminder-${jobId}` });
}

const MAX_SEND_ATTEMPTS = 5;

/** Напоминание старше этого — отменяем: напоминать о прошедшем вредно. */
const EXPIRE_GRACE_MS = 60 * 60_000;

export interface SendLoopStats {
  sent: number;
  suppressed: number;
  blocked: number;
  failed: number;
  expired: number;
}

export async function runSendTick(now = new Date()): Promise<SendLoopStats> {
  const stats: SendLoopStats = { sent: 0, suppressed: 0, blocked: 0, failed: 0, expired: 0 };

  // Сильно просроченные (воркер долго лежал) — отменяем, не отправляем.
  const expired = await prisma.reminderJob.updateMany({
    where: { status: 'PENDING', fireAt: { lt: new Date(now.getTime() - EXPIRE_GRACE_MS) } },
    data: { status: 'CANCELLED', lastError: 'просрочено за время простоя воркера' },
  });
  stats.expired = expired.count;

  const due = await prisma.reminderJob.findMany({
    where: { status: 'PENDING', fireAt: { lte: now } },
    orderBy: { fireAt: 'asc' },
    take: 50,
    include: { occurrence: true },
  });

  for (const job of due) {
    // Вхождение могли отменить/закрыть, пока строка ждала срока.
    // MOVED — живое: его напоминания пересчитаны от нового времени.
    if (job.occurrence && !['PLANNED', 'MOVED'].includes(job.occurrence.status)) {
      await prisma.reminderJob.update({
        where: { id: job.id },
        data: { status: 'CANCELLED', lastError: 'вхождение уже не запланировано' },
      });
      continue;
    }

    const target = env.dryRunRedirectTo ?? job.recipientId;


    // получить ни одного сообщения — ни по ошибке конфига, ни по коду.
    if (env.REMINDER_DRY_RUN_LOG_ONLY) {
      await prisma.reminderJob.update({
        where: { id: job.id },
        data: { status: 'SUPPRESSED', sentToId: target, lastError: null },
      });
      stats.suppressed++;
      continue;
    }

    const redirected = env.dryRunRedirectTo !== null && target !== job.recipientId;
    const text = redirected
      ? `[ТЕСТ, адресат: #${job.recipientId}] ${job.message}`
      : job.message;

    try {
      const messageId = await deliver(job.id, target, text, job.channel);
      await prisma.reminderJob.update({
        where: { id: job.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          sentToId: target,
          bitrixMessageId: messageId,
          attempts: job.attempts + 1,
          lastError: null,
        },
      });
      stats.sent++;
    } catch (err) {
      const attempts = job.attempts + 1;
      const retry = isRetryable(err) && attempts < MAX_SEND_ATTEMPTS;
      await prisma.reminderJob.update({
        where: { id: job.id },
        data: {
          attempts,
          lastError: (err as Error).message,
          // PENDING остаётся — следующий опрос попробует снова.
          ...(retry ? {} : { status: 'FAILED' as const }),
        },
      });
      stats.failed++;
    }
  }

  return stats;
}
