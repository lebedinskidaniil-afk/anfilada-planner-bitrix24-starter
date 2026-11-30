/**
 * Воркер планнера: периодические тики без внешней очереди.
 *
 * Расписание:
 *   plan           каждые 5 мин — материализация вхождений + план напоминаний
 *   send           каждые 30 с  — отправка PENDING-напоминаний с наступившим сроком
 *   sync-tasks     каждые 60 с  — бэкфилл порциями, затем инкремент
 *   sync-calendar  каждые 5 мин — зеркало секций и событий
 *   outbox         каждые 30 с  — доставка исходящих изменений
 *
 * Всё состояние — в Postgres: рестарт воркера ничего не теряет, догонка
 * не нужна (send-тик сам отменяет сильно просроченное и шлёт назревшее).
 */

import { prisma } from '@planner/db';

import { env } from './env.js';
import { runCoordinationTick } from './jobs/coordination.js';
import { runOutboxTick } from './jobs/outbox.js';
import { runPlanTick } from './jobs/plan.js';
import { runSendTick } from './jobs/send.js';
import { runSyncCalendarTick } from './jobs/sync-calendar.js';
import { runSyncObjectsTick } from './jobs/sync-objects.js';
import { runSyncTasksTick } from './jobs/sync-tasks.js';
import { startTick, type TickHandle } from './ticks.js';

const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);

async function main(): Promise<void> {
  log('Воркер планнера стартует');
  if (env.dryRunRedirectTo !== null) {
    log(`СУХОЙ ПРОГОН: все напоминания идут пользователю #${env.dryRunRedirectTo}`);
  } else {
    log('ВНИМАНИЕ: сухой прогон выключен — напоминания идут настоящим адресатам');
  }

  // Проверка связи до запуска тиков: без базы воркер бесполезен,
  // лучше упасть сразу с понятной ошибкой.
  await prisma.$queryRaw`SELECT 1`;

  const onError = (name: string, err: Error) => log(`ОШИБКА тика ${name}: ${err.message}`);

  const ticks: TickHandle[] = [
    startTick('plan', 300_000, async () => {
      const s = await runPlanTick();
      log(
        `plan: серий ${s.seriesProcessed}, новых вхождений ${s.occurrencesUpserted}, ` +
          `напоминаний ${s.remindersPlanned}, отменено ${s.remindersCancelled}`,
      );
    }, onError),

    startTick('send', 30_000, async () => {
      const s = await runSendTick();
      if (s.sent || s.suppressed || s.blocked || s.failed || s.expired) {
        log(
          `send: отправлено ${s.sent}, подавлено ${s.suppressed}, заблокировано ${s.blocked}, ` +
            `ошибок ${s.failed}, просрочено ${s.expired}`,
        );
      }
    }, onError),

    startTick('sync-tasks', 60_000, async () => {
      const s = await runSyncTasksTick();
      if (s.upserted > 0 || s.mode === 'backfill') {
        log(
          `sync-tasks (${s.mode}): обновлено ${s.upserted}` +
            `${s.backfillDone ? ', бэкфилл завершён' : ''}`,
        );
      }
    }, onError),

    startTick('sync-calendar', 300_000, async () => {
      const s = await runSyncCalendarTick();
      log(`sync-calendar: секций ${s.sections}, событий ${s.events}, удалено ${s.markedDeleted}`);
    }, onError),

    startTick('sync-objects', 600_000, async () => {
      const s = await runSyncObjectsTick();
      log(`sync-objects: объектов ${s.upserted}, удалено ${s.markedDeleted}`);
    }, onError),

    startTick('coordination', 60_000, async () => {
      const s = await runCoordinationTick();
      if (s.nagged || s.digests) {
        log(`coordination: напоминаний о сдаче ${s.nagged}, дайджестов ${s.digests}`);
      }
    }, onError),

    startTick('outbox', 30_000, async () => {
      const s = await runOutboxTick();
      if (s.processed || s.failed || s.dead) {
        log(`outbox: доставлено ${s.processed}, повторов ${s.failed}, DEAD ${s.dead}`);
      }
    }, onError),
  ];

  log('Готов: тики запущены');

  const shutdown = async (signal: string) => {
    log(`${signal}: останавливаюсь`);
    for (const t of ticks) t.stop();
    await Promise.allSettled(ticks.map((t) => t.drain()));
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Воркер не стартовал:', err);
  process.exit(1);
});
