/** Один клиент Битрикса на процесс — общий rate-limiter на все задания. */

import { BitrixFacade } from '@planner/bitrix';

import { env } from './env.js';

export const bitrix = BitrixFacade.fromWebhook(env.BITRIX_WEBHOOK_URL, {
  botClientId: env.BITRIX_BOT_CLIENT_ID,
  rateLimitRps: env.BITRIX_RATE_LIMIT_RPS,
});
