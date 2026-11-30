/**
 * Сериализация параметров в формат, который понимает Битрикс REST.
 *
 * Битрикс ожидает PHP-style вложенность, а не JSON:
 *   { filter: { RESPONSIBLE_ID: 12 }, select: ['ID', 'TITLE'] }
 *   → filter[RESPONSIBLE_ID]=12&select[0]=ID&select[1]=TITLE
 *
 * `URLSearchParams` сам так не умеет, а `JSON.stringify` Битрикс не примет
 * в GET-параметрах — отсюда своя реализация.
 */

/**
 * Значение параметра.
 *
 * Намеренно `unknown`, а не узкое объединение: параметры методов Битрикса
 * разнородны (вложенные фильтры, массивы кодов, объекты RRULE, флаги `Y`/`N`),
 * и вызывающий код собирает их как `Record<string, unknown>`. Сериализатор
 * разбирает значения защитно, поэтому узкий тип давал бы только приведения
 * типов в каждом месте вызова, не добавляя безопасности.
 */
export type QueryValue = unknown;

export type QueryParams = Record<string, QueryValue>;

/** Битрикс принимает даты в ISO 8601 со смещением. */
function formatScalar(value: string | number | bigint | boolean | Date): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 'Y' : 'N';
  return String(value);
}

function walk(prefix: string, value: QueryValue, out: string[][]): void {
  if (value === null || value === undefined) return;

  if (Array.isArray(value)) {
    // Индексы обязательны: Битрикс не разбирает повторяющийся `select[]`
    // в части методов, а числовой индекс понимают все.
    value.forEach((item, i) => walk(`${prefix}[${i}]`, item, out));
    return;
  }

  if (value instanceof Date) {
    out.push([prefix, formatScalar(value)]);
    return;
  }

  switch (typeof value) {
    case 'object':
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        walk(`${prefix}[${key}]`, nested, out);
      }
      return;
    case 'string':
    case 'number':
    case 'bigint':
    case 'boolean':
      out.push([prefix, formatScalar(value)]);
      return;
    default:
      // Функции и символы в параметрах REST смысла не имеют — молча пропускаем,
      // чтобы случайная утечка из объекта настроек не ломала запрос.
      return;
  }
}

/** Плоский список пар ключ-значение в PHP-style нотации. */
export function flattenParams(params: QueryParams | undefined): string[][] {
  if (!params) return [];
  const out: string[][] = [];
  for (const [key, value] of Object.entries(params)) {
    walk(key, value, out);
  }
  return out;
}

/** Строка запроса без ведущего `?`. */
export function buildQueryString(params: QueryParams | undefined): string {
  const pairs = flattenParams(params);
  if (pairs.length === 0) return '';
  return pairs
    .map(([k, v]) => `${encodeURIComponent(k!)}=${encodeURIComponent(v!)}`)
    .join('&');
}

/** Тело запроса для POST (Битрикс принимает form-urlencoded). */
export function buildFormBody(params: QueryParams | undefined): URLSearchParams {
  const body = new URLSearchParams();
  for (const [k, v] of flattenParams(params)) {
    body.append(k!, v!);
  }
  return body;
}

/**
 * Команда для `batch`: `method?query`.
 *
 * Внутри batch Битрикс ждёт именно строку, а не объект, поэтому параметры
 * приходится сериализовать заранее.
 */
export function buildBatchCommand(method: string, params?: QueryParams): string {
  const qs = buildQueryString(params);
  return qs ? `${method}?${qs}` : method;
}
