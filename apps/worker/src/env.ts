/**
 * Конфигурация воркера из переменных окружения.
 *
 * Валидируется на старте: опечатка в .env должна ронять процесс сразу
 * с понятным сообщением, а не всплывать `undefined` в момент отправки
 * напоминания.
 */

import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'нужен DATABASE_URL'),
  BITRIX_WEBHOOK_URL: z.string().url('нужен BITRIX_WEBHOOK_URL'),
  BITRIX_BOT_CLIENT_ID: z.string().optional().default(''),
  BITRIX_RATE_LIMIT_RPS: z.coerce.number().positive().default(2),


  REMINDER_DRY_RUN_REDIRECT_TO: z
    .union([z.literal(''), z.coerce.number().int().positive()])
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  /** Ещё строже: вообще не вызывать API, только помечать SUPPRESSED. */
  REMINDER_DRY_RUN_LOG_ONLY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),

  OCCURRENCE_HORIZON_DAYS: z.coerce.number().int().positive().default(120),

  /** Публичный адрес приложения — обработчики событий бота. */
  APP_URL: z.string().url(),
  /** Страница локального приложения на портале (…/marketplace/app/<id>/).
   * Задана — ссылки бота открывают планнер ВНУТРИ Битрикса, с deep-link
   * через ?goto=<путь>. Не задана — обычные ссылки на сайт. */
  BITRIX_APP_PAGE: z.preprocess((value) => value || undefined, z.string().url().optional()),
});

export type WorkerEnv = z.infer<typeof schema> & { dryRunRedirectTo: number | null };

function load(): WorkerEnv {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Некорректное окружение воркера:\n${lines.join('\n')}`);
  }
  return { ...parsed.data, dryRunRedirectTo: parsed.data.REMINDER_DRY_RUN_REDIRECT_TO };
}

export const env = load();
