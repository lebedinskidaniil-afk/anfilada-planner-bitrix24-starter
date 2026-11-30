/**
 * Ошибки Битрикс REST.
 *
 * Особенность платформы: ошибка приходит с HTTP 200 и телом
 * `{ error, error_description }`, а не статусом. Поэтому разбор ошибок
 * нельзя строить на `response.ok`.
 */

/** Коды, при которых повторять запрос осмысленно. */
const RETRYABLE_CODES = new Set([
  'QUERY_LIMIT_EXCEEDED', // превышен лимит запросов в секунду
  'OPERATION_TIME_LIMIT', // портал попросил притормозить
  'INTERNAL_SERVER_ERROR',
  'ERROR_BATCH_METHOD_NOT_ALLOWED',
  'overloaded',
]);

/** Коды, означающие «токен истёк, обнови и повтори». */
const EXPIRED_TOKEN_CODES = new Set(['expired_token', 'EXPIRED_TOKEN', 'invalid_token']);


const APP_ONLY_METHOD_PREFIXES = ['placement.', 'entity.', 'event.'];

export class BitrixError extends Error {
  readonly method: string;
  readonly code: string;
  readonly description: string;
  readonly httpStatus: number | undefined;

  constructor(opts: {
    method: string;
    code: string;
    description?: string;
    httpStatus?: number;
  }) {
    const description = opts.description ?? '';
    super(
      `Битрикс ${opts.method}: ${opts.code}${description ? ` — ${description}` : ''}`,
    );
    this.name = 'BitrixError';
    this.method = opts.method;
    this.code = opts.code;
    this.description = description;
    this.httpStatus = opts.httpStatus;
  }

  /** Стоит ли повторить запрос после паузы. */
  get isRetryable(): boolean {
    if (RETRYABLE_CODES.has(this.code)) return true;
    // 5xx — почти всегда временно; 429 — лимит
    if (this.httpStatus !== undefined) {
      if (this.httpStatus >= 500) return true;
      if (this.httpStatus === 429) return true;
    }
    return false;
  }

  /** Нужно обновить access_token и повторить. */
  get isExpiredToken(): boolean {
    return EXPIRED_TOKEN_CODES.has(this.code);
  }

  /**
   * Метод недоступен текущему каналу авторизации (нужно локальное
   * приложение вместо вебхука).
   */
  get isAppOnlyMethod(): boolean {
    if (this.httpStatus !== 403) return false;
    return APP_ONLY_METHOD_PREFIXES.some((p) => this.method.startsWith(p));
  }
}

/** Сеть не ответила или ответ не разобрался. */
export class BitrixTransportError extends Error {
  readonly method: string;
  override readonly cause: unknown;

  constructor(method: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Битрикс ${method}: сбой транспорта — ${reason}`);
    this.name = 'BitrixTransportError';
    this.method = method;
    this.cause = cause;
  }

  get isRetryable(): boolean {
    return true;
  }
}

/** Ошибка внутри одной команды batch-запроса. */
export class BitrixBatchItemError extends BitrixError {
  readonly commandKey: string;

  constructor(opts: {
    commandKey: string;
    method: string;
    code: string;
    description?: string;
  }) {
    super(opts);
    this.name = 'BitrixBatchItemError';
    this.commandKey = opts.commandKey;
  }
}

export function isRetryable(err: unknown): boolean {
  if (err instanceof BitrixError) return err.isRetryable;
  if (err instanceof BitrixTransportError) return true;
  return false;
}
