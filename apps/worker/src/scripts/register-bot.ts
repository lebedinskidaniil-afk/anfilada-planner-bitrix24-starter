/**
 * Регистрация чат-бота на портале (запускать, когда в .env появился
 * BITRIX_BOT_CLIENT_ID — он обязателен для imbot.* через вебхук).
 *
 *   docker compose run --rm worker apps/worker/node_modules/.bin/tsx \
 *     apps/worker/src/scripts/register-bot.ts
 *
 * Идемпотентен: повторный запуск находит бота по коду и не плодит дублей.
 * botId сохраняется в PortalConfig; команды «план»/«ack» регистрируются
 * для кнопок и /план.
 */

import { prisma } from '@planner/db';

import { bitrix } from '../bitrix.js';
import { env } from '../env.js';

async function main(): Promise<void> {
  const code = process.env.BITRIX_BOT_CODE ?? 'planner_bitrix';
  const callbackSecret = process.env.BITRIX_BOT_CALLBACK_SECRET ?? '';
  if (!/^[a-f0-9]{64}$/.test(callbackSecret)) throw new Error('Задайте BITRIX_BOT_CALLBACK_SECRET: openssl rand -hex 32');
  const events = new URL('/api/bitrix/bot/events', env.APP_URL);
  events.searchParams.set('key', callbackSecret);

  const { botId, created } = await bitrix.bot.ensureRegistered({
    code,
    eventHandlerUrl: events.toString(),
    name: 'Планнер',
    workPosition: 'Напоминания и план дня',
    color: 'AQUA',
    type: 'B',
  });
  console.log(`Бот ${created ? 'зарегистрирован' : 'уже есть'}: botId=${botId}`);

  for (const [command, description] of [
    ['plan', 'План на сегодня'],
    ['ack', 'Подтверждение напоминания (кнопка «Готово»)'],
  ] as const) {
    try {
      const id = await bitrix.bot.registerCommand({
        botId,
        command,
        commandHandlerUrl: events.toString(),
        title: description,
        hidden: command === 'ack',
      });
      console.log(`  команда /${command}: id=${id}`);
    } catch (err) {
      console.log(`  команда /${command}: ${(err as Error).message}`);
    }
  }

  await prisma.portalConfig.update({ where: { id: 1 }, data: { botId } });
  console.log('PortalConfig.botId сохранён. Напоминания пойдут от бота с кнопками.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
