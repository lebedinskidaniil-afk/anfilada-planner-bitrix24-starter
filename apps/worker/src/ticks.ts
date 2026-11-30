/**
 * Планировщик тиков без внешней очереди.
 *
 * Изначально здесь был BullMQ поверх Redis, но для одного пользователя и
 * десятка напоминаний в день очередь избыточна: таблица reminder_job уже
 * хранит fireAt и status с индексом [status, fireAt] — отправитель просто
 * опрашивает её раз в полминуты. Состояние живёт только в Postgres, ничего
 * не теряется при рестарте, и локальная разработка не требует ни Docker,
 * ни Redis.
 *
 * Каждый тик защищён от наложения: пока прошлый прогон не завершился,
 * следующий пропускается (иначе долгий бэкфилл наслаивался бы сам на себя).
 */

export interface TickHandle {
  name: string;
  stop: () => void;
  /** Ждёт завершения текущего прогона, если он идёт. */
  drain: () => Promise<void>;
}

export function startTick(
  name: string,
  everyMs: number,
  fn: () => Promise<void>,
  onError: (name: string, err: Error) => void,
): TickHandle {
  let running: Promise<void> | null = null;
  let stopped = false;

  const runOnce = () => {
    if (stopped || running) return;
    running = fn()
      .catch((err) => onError(name, err as Error))
      .finally(() => {
        running = null;
      });
  };

  // Первый прогон сразу: после старта воркера не ждём целый интервал.
  runOnce();
  const timer = setInterval(runOnce, everyMs);

  return {
    name,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    drain: async () => {
      if (running) await running;
    },
  };
}
