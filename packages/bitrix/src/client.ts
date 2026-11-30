/**
 * Клиент Битрикс REST.
 *
 * Поверх `fetch` добавляет то, без чего интеграция с порталом не живёт:
 * ограничение частоты, ретраи с экспоненциальной задержкой, обновление
 * истёкшего токена, batch по 50 команд и курсорную пагинацию.
 */

import type { BitrixAuthStrategy } from './auth.js';
import { OAuthAuth } from './auth.js';
import {
  BitrixBatchItemError,
  BitrixError,
  BitrixTransportError,
  isRetryable,
} from './errors.js';
import { buildBatchCommand, buildFormBody, type QueryParams } from './query.js';
import { RateLimiter, sleep, type RateLimiterOptions } from './rate-limiter.js';

/** Битрикс принимает не больше 50 команд в одном batch. */
export const BATCH_MAX_COMMANDS = 50;

export interface BitrixTimeInfo {
  start?: number;
  finish?: number;
  duration?: number;
  processing?: number;
  date_start?: string;
  date_finish?: string;
  operating?: number;
  operating_reset_at?: number;
}

export interface BitrixResponse<T> {
  result: T;
  total?: number;
  next?: number;
  time?: BitrixTimeInfo;
  error?: string;
  error_description?: string;
}

export interface BitrixClientOptions {
  auth: BitrixAuthStrategy;
  rateLimit?: RateLimiterOptions;
  /** Сколько раз повторять при временных ошибках. */
  maxRetries?: number;
  /** Таймаут одного запроса, мс. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  logger?: BitrixLogger;
}

export interface BitrixLogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

const noopLogger: BitrixLogger = {
  debug: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export class BitrixClient {
  private readonly auth: BitrixAuthStrategy;
  private readonly limiter: RateLimiter;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: BitrixLogger;

  constructor(opts: BitrixClientOptions) {
    this.auth = opts.auth;
    this.limiter = new RateLimiter(opts.rateLimit);
    this.maxRetries = opts.maxRetries ?? 4;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.log = opts.logger ?? noopLogger;
  }

  get authKind(): 'webhook' | 'oauth' {
    return this.auth.kind;
  }

  /* ---------------------------------------------------------------- */
  /*  Одиночный вызов                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Вызвать метод REST.
   *
   * @example
   * const profile = await client.call<{ ID: string }>('profile');
   * const tasks = await client.call('tasks.task.list', {
   *   filter: { RESPONSIBLE_ID: 12 },
   *   select: ['ID', 'TITLE', 'DEADLINE'],
   * });
   */
  async call<T>(method: string, params?: QueryParams): Promise<BitrixResponse<T>> {
    let attempt = 0;
    let refreshed = false;

    for (;;) {
      await this.limiter.acquire();

      try {
        const response = await this.rawRequest<T>(method, params);
        this.limiter.observeResponseTime(response.time);
        return response;
      } catch (err) {
        // Истёкший токен: обновляем один раз и повторяем, не считая попыткой
        if (err instanceof BitrixError && err.isExpiredToken && !refreshed) {
          refreshed = true;
          const ok = await this.auth.refresh();
          if (ok) {
            this.log.debug('Битрикс: токен обновлён, повтор запроса', { method });
            continue;
          }
        }

        if (!isRetryable(err) || attempt >= this.maxRetries) throw err;

        attempt += 1;
        const delay = this.backoffDelay(attempt);

        if (err instanceof BitrixError && err.code === 'QUERY_LIMIT_EXCEEDED') {
          this.limiter.penalize(delay);
        }

        this.log.warn('Битрикс: повтор запроса', {
          method,
          attempt,
          delayMs: delay,
          reason: err instanceof Error ? err.message : String(err),
        });
        await sleep(delay);
      }
    }
  }

  /** Вызов, возвращающий только `result`. */
  async callResult<T>(method: string, params?: QueryParams): Promise<T> {
    const res = await this.call<T>(method, params);
    return res.result;
  }

  private backoffDelay(attempt: number): number {
    // 500ms, 1s, 2s, 4s + случайный разброс, чтобы параллельные воркеры
    // не повторяли синхронно
    const base = 500 * 2 ** (attempt - 1);
    const jitter = Math.random() * 250;
    return Math.min(base + jitter, 15_000);
  }

  private async rawRequest<T>(
    method: string,
    params?: QueryParams,
  ): Promise<BitrixResponse<T>> {
    if (this.auth instanceof OAuthAuth) {
      await this.auth.ensureToken();
    }

    const url = this.auth.buildUrl(method);
    const body = buildFormBody(params);
    for (const [k, v] of Object.entries(this.auth.authParams())) {
      body.set(k, v);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let httpStatus: number;
    let text: string;
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
        },
        body,
        signal: controller.signal,
      });
      httpStatus = res.status;
      text = await res.text();
    } catch (cause) {
      throw new BitrixTransportError(method, cause);
    } finally {
      clearTimeout(timer);
    }

    let payload: BitrixResponse<T>;
    try {
      payload = JSON.parse(text) as BitrixResponse<T>;
    } catch {
      // 403 на app-only методах приходит с пустым телом — отдаём осмысленную
      // ошибку вместо «не разобрался JSON»
      throw new BitrixError({
        method,
        code: httpStatus === 403 ? 'ACCESS_DENIED' : 'INVALID_JSON',
        description:
          httpStatus === 403
            ? 'Метод недоступен этому каналу авторизации (нужно локальное приложение)'
            : `HTTP ${httpStatus}, тело не JSON: ${text.slice(0, 200)}`,
        httpStatus,
      });
    }

    if (payload.error) {
      throw new BitrixError({
        method,
        code: payload.error,
        description: payload.error_description ?? '',
        httpStatus,
      });
    }

    if (httpStatus >= 400) {
      throw new BitrixError({
        method,
        code: `HTTP_${httpStatus}`,
        description: text.slice(0, 200),
        httpStatus,
      });
    }

    return payload;
  }

  /* ---------------------------------------------------------------- */
  /*  Batch                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * Выполнить набор команд одним запросом.
   *
   * Разбивает на порции по 50 (ограничение Битрикса) и склеивает результаты.
   * Это основной способ не упереться в лимит частоты: 50 операций стоят
   * одного запроса вместо пятидесяти.
   *
   * @param halt `true` — прервать порцию на первой ошибке.
   */
  async batch<T extends Record<string, unknown>>(
    commands: Record<keyof T, { method: string; params?: QueryParams }>,
    opts: { halt?: boolean; throwOnItemError?: boolean } = {},
  ): Promise<BatchResult<T>> {
    const entries = Object.entries(commands) as Array<
      [string, { method: string; params?: QueryParams }]
    >;

    const result = {} as Record<string, unknown>;
    const errors: Record<string, BitrixBatchItemError> = {};
    const totals: Record<string, number> = {};
    const next: Record<string, number> = {};

    for (let i = 0; i < entries.length; i += BATCH_MAX_COMMANDS) {
      const chunk = entries.slice(i, i + BATCH_MAX_COMMANDS);
      const cmd: Record<string, string> = {};
      for (const [key, { method, params }] of chunk) {
        cmd[key] = buildBatchCommand(method, params);
      }

      const res = await this.call<BatchPayload>('batch', {
        halt: opts.halt ? 1 : 0,
        cmd,
      });

      const payload = res.result;
      for (const [key, value] of Object.entries(payload.result ?? {})) {
        result[key] = value;
      }
      for (const [key, value] of Object.entries(payload.result_total ?? {})) {
        totals[key] = Number(value);
      }
      for (const [key, value] of Object.entries(payload.result_next ?? {})) {
        next[key] = Number(value);
      }
      for (const [key, raw] of Object.entries(payload.result_error ?? {})) {
        const source = chunk.find(([k]) => k === key);
        const err = new BitrixBatchItemError({
          commandKey: key,
          method: source?.[1].method ?? 'batch',
          code: typeof raw === 'object' && raw ? String(raw.error ?? 'UNKNOWN') : String(raw),
          description:
            typeof raw === 'object' && raw ? String(raw.error_description ?? '') : '',
        });
        errors[key] = err;
      }
    }

    if (opts.throwOnItemError) {
      const first = Object.values(errors)[0];
      if (first) throw first;
    }

    return { result: result as T, errors, totals, next };
  }

  /* ---------------------------------------------------------------- */
  /*  Пагинация                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Перебрать все страницы списочного метода.
   *
   * Битрикс отдаёт `next` — смещение следующей страницы. Генератор отдаёт
   * страницы по мере получения, чтобы тысячи задач не оказались в памяти разом.
   *
   * @param extract достаёт массив из `result` (у разных методов он лежит
   *   по-разному: `tasks.task.list` → `result.tasks`, `user.get` → сам массив).
   */
  async *paginate<TItem, TResult = unknown>(
    method: string,
    params: QueryParams,
    extract: (result: TResult) => TItem[],
  ): AsyncGenerator<TItem[], void, undefined> {
    let start = 0;
    const seen = new Set<number>();

    for (;;) {
      const res = await this.call<TResult>(method, { ...params, start });
      const items = extract(res.result);
      if (items.length > 0) yield items;

      if (res.next === undefined || res.next === null) return;
      const nextStart = Number(res.next);
      // Защита от зацикливания, если портал вернёт то же смещение
      if (!Number.isFinite(nextStart) || seen.has(nextStart)) return;
      seen.add(nextStart);
      start = nextStart;
    }
  }

  /** Собрать все страницы в один массив. Осторожно с большими выборками. */
  async fetchAll<TItem, TResult = unknown>(
    method: string,
    params: QueryParams,
    extract: (result: TResult) => TItem[],
  ): Promise<TItem[]> {
    const out: TItem[] = [];
    for await (const page of this.paginate<TItem, TResult>(method, params, extract)) {
      out.push(...page);
    }
    return out;
  }
}

export interface BatchResult<T> {
  result: T;
  errors: Record<string, BitrixBatchItemError>;
  totals: Record<string, number>;
  next: Record<string, number>;
}

interface BatchPayload {
  result?: Record<string, unknown>;
  result_error?: Record<string, { error?: string; error_description?: string } | string>;
  result_total?: Record<string, number | string>;
  result_next?: Record<string, number | string>;
  result_time?: Record<string, BitrixTimeInfo>;
}
