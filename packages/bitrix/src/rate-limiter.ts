/**
 * Ограничитель частоты запросов к Битрикс REST.
 *
 * Портал держит примерно 2 запроса/сек устойчиво и короткие всплески сверху.
 * Превышение даёт `QUERY_LIMIT_EXCEEDED`, а при упорстве — временную
 * блокировку приложения. С тысячами задач на портале это не теоретический
 * риск: бэкфилл без ограничителя гарантированно упрётся.
 *
 * Реализация — токен-бакет: накопленные токены позволяют всплеск, но средняя
 * частота держится на `rps`. Плюс учёт `time.operating` из ответа: Битрикс
 * сам сообщает, сколько процессорного времени израсходовано, и при подходе к
 * лимиту мы притормаживаем заранее, не дожидаясь ошибки.
 */

export interface RateLimiterOptions {
  /** Устойчивая частота, запросов в секунду. */
  rps?: number;
  /** Размер всплеска — сколько запросов можно выпустить разом. */
  burst?: number;
}

/** Порог `time.operating`, после которого Битрикс начинает замедлять портал. */
const OPERATING_LIMIT_SEC = 480;
/** Доля лимита, после которой начинаем притормаживать сами. */
const OPERATING_SOFT_RATIO = 0.8;

export class RateLimiter {
  private readonly rps: number;
  private readonly burst: number;
  private tokens: number;
  private lastRefill: number;
  /** Очередь, чтобы запросы уходили по порядку, а не толпой. */
  private tail: Promise<void> = Promise.resolve();
  /** Пауза, назначенная после ответа портала (throttle/backoff). */
  private penaltyUntil = 0;

  constructor(opts: RateLimiterOptions = {}) {
    this.rps = Math.max(0.1, opts.rps ?? 2);
    this.burst = Math.max(1, opts.burst ?? Math.ceil(this.rps));
    this.tokens = this.burst;
    this.lastRefill = Date.now();
  }

  /** Дождаться своей очереди на запрос. */
  async acquire(): Promise<void> {
    // Сериализуем ожидание: иначе параллельные вызовы разберут одни и те же
    // токены и всплеск окажется больше заявленного.
    const turn = this.tail.then(() => this.waitForToken());
    this.tail = turn.catch(() => undefined);
    return turn;
  }

  private async waitForToken(): Promise<void> {
    for (;;) {
      const now = Date.now();

      if (now < this.penaltyUntil) {
        await sleep(this.penaltyUntil - now);
        continue;
      }

      this.refill(now);

      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }

      // Сколько ждать до появления следующего токена
      const deficit = 1 - this.tokens;
      await sleep(Math.ceil((deficit / this.rps) * 1000));
    }
  }

  private refill(now: number): void {
    const elapsedSec = (now - this.lastRefill) / 1000;
    if (elapsedSec <= 0) return;
    this.tokens = Math.min(this.burst, this.tokens + elapsedSec * this.rps);
    this.lastRefill = now;
  }

  /**
   * Учесть блок `time` из ответа Битрикса.
   *
   * `operating` — израсходованное процессорное время портала в текущем окне.
   * При подходе к лимиту портал начинает возвращать `OPERATION_TIME_LIMIT`,
   * поэтому лучше замедлиться самим.
   */
  observeResponseTime(time: { operating?: number; operating_reset_at?: number } | undefined): void {
    if (!time?.operating) return;
    if (time.operating < OPERATING_LIMIT_SEC * OPERATING_SOFT_RATIO) return;

    const resetAtMs = time.operating_reset_at ? time.operating_reset_at * 1000 : 0;
    const now = Date.now();
    // Либо ждём до сброса окна, либо берём разумную паузу по умолчанию.
    const until = resetAtMs > now ? resetAtMs : now + 10_000;
    this.penaltyUntil = Math.max(this.penaltyUntil, until);
  }

  /** Назначить паузу после `QUERY_LIMIT_EXCEEDED` или 429. */
  penalize(ms: number): void {
    this.penaltyUntil = Math.max(this.penaltyUntil, Date.now() + ms);
  }
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
