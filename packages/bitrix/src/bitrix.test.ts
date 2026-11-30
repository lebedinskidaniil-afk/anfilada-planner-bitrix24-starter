/**
 * Тесты адаптера Битрикса.
 *
 * Проверяют именно особенности платформы, на которых легко обжечься:
 * PHP-style сериализацию параметров, три разных формата дат, разбор ошибок
 * с HTTP 200, batch по 50 и обязательный CLIENT_ID для бота.
 */

import { describe, expect, it, vi } from 'vitest';

import { BotApi } from './api/bot.js';
import { WebhookAuth } from './auth.js';
import { BitrixClient } from './client.js';
import {
  formatCalendarDate,
  formatFilterDate,
  formatTaskDate,
  parseCalendarDate,
  parseTaskDate,
} from './dates.js';
import { BitrixError } from './errors.js';
import { buildBatchCommand, buildQueryString, flattenParams } from './query.js';
import { hasRecurrence, toBool, toInt } from './types.js';

const WEBHOOK = 'https://portal.example.com/rest/123/token123/';

/** Клиент с подменённым fetch — без обращений к сети. */
function makeClient(responder: (url: string, body: URLSearchParams) => unknown) {
  const calls: Array<{ url: string; params: URLSearchParams }> = [];

  const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => {
    const body = init?.body as URLSearchParams;
    calls.push({ url: String(url), params: body });
    return new Response(JSON.stringify(responder(String(url), body)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const client = new BitrixClient({
    auth: new WebhookAuth(WEBHOOK),
    fetchImpl,
    // Высокая частота: тесты не должны ждать ограничитель
    rateLimit: { rps: 1000, burst: 1000 },
  });

  return { client, calls };
}

/* ================================================================== */

describe('сериализация параметров', () => {
  it('вложенные фильтры разворачиваются в PHP-нотацию', () => {
    const qs = buildQueryString({
      filter: { RESPONSIBLE_ID: 12, '>CHANGED_DATE': '2026-10-01' },
    });
    expect(decodeURIComponent(qs)).toContain('filter[RESPONSIBLE_ID]=12');
    expect(decodeURIComponent(qs)).toContain('filter[>CHANGED_DATE]=2026-10-01');
  });

  it('массивы получают числовые индексы, а не пустые скобки', () => {
    // Часть методов портала не разбирает повторяющийся `select[]`,
    // а числовой индекс понимают все — отсюда такой формат.
    const pairs = flattenParams({ select: ['ID', 'TITLE'] });
    expect(pairs).toEqual([
      ['select[0]', 'ID'],
      ['select[1]', 'TITLE'],
    ]);
  });

  it('булево превращается в Y/N, как ожидает портал', () => {
    expect(flattenParams({ halt: true })).toEqual([['halt', 'Y']]);
    expect(flattenParams({ halt: false })).toEqual([['halt', 'N']]);
  });

  it('null и undefined выбрасываются, а не отправляются строкой', () => {
    expect(flattenParams({ a: null, b: undefined, c: 1 })).toEqual([['c', '1']]);
  });

  it('глубокая вложенность сохраняется', () => {
    const pairs = flattenParams({
      cmd: { first: 'profile', second: 'server.time' },
      rrule: { FREQ: 'WEEKLY', BYDAY: ['MO', 'WE'] },
    });
    const map = new Map(pairs.map(([k, v]) => [k, v]));
    expect(map.get('cmd[first]')).toBe('profile');
    expect(map.get('rrule[BYDAY][1]')).toBe('WE');
  });

  it('команда batch собирается строкой «метод?параметры»', () => {
    const cmd = buildBatchCommand('tasks.task.list', {
      filter: { RESPONSIBLE_ID: 12 },
    });
    expect(decodeURIComponent(cmd)).toBe(
      'tasks.task.list?filter[RESPONSIBLE_ID]=12',
    );
    expect(buildBatchCommand('profile')).toBe('profile');
  });
});

describe('форматы дат Битрикса', () => {
  it('календарная дата разбирается с учётом зоны', () => {
    // Портал отдаёт `DD.MM.YYYY HH:mm:ss` без указания зоны
    const d = parseCalendarDate('21.10.2026 14:00:00', 'Europe/Moscow');
    expect(d.toISOString()).toBe('2026-10-21T11:00:00.000Z'); // UTC+3
  });

  it('календарная дата без времени считается полуночью', () => {
    const d = parseCalendarDate('09.10.2026', 'Europe/Moscow');
    expect(d.toISOString()).toBe('2026-10-08T21:00:00.000Z');
  });

  it('обратное преобразование даёт исходную строку', () => {
    const original = '05.11.2026 15:00:00';
    const parsed = parseCalendarDate(original, 'Asia/Riyadh');
    expect(formatCalendarDate(parsed, 'Asia/Riyadh')).toBe(original);
  });

  it('неразбираемая дата даёт понятную ошибку, а не Invalid Date', () => {
    expect(() => parseCalendarDate('2026-10-21', 'UTC')).toThrow(
      /Не разобрана календарная дата/,
    );
  });

  it('дата задачи разбирается из ISO со смещением', () => {
    const d = parseTaskDate('2025-11-21T18:00:00+03:00');
    expect(d?.toISOString()).toBe('2025-11-21T15:00:00.000Z');
  });

  it('пустые значения даты задачи дают null', () => {
    // Портал отдаёт "", null и 0000-00-00 как взаимозаменяемые «нет даты»
    expect(parseTaskDate('')).toBeNull();
    expect(parseTaskDate(null)).toBeNull();
    expect(parseTaskDate(undefined)).toBeNull();
    expect(parseTaskDate('0000-00-00 00:00:00')).toBeNull();
  });

  it('запись даты задачи содержит смещение зоны', () => {
    const d = new Date('2026-10-21T11:00:00.000Z');
    expect(formatTaskDate(d, 'Europe/Moscow')).toBe('2026-10-21T14:00:00+03:00');
  });

  it('фильтр календаря использует YYYY-MM-DD', () => {
    expect(formatFilterDate(new Date('2026-10-21T00:00:00Z'))).toBe('2026-10-21');
  });
});

describe('приведение типов из ответов портала', () => {
  it('числа приходят строками и приводятся безопасно', () => {
    expect(toInt('369')).toBe(369);
    expect(toInt('')).toBe(0);
    expect(toInt(null, 5)).toBe(5);
    expect(toInt('не число', 7)).toBe(7);
  });

  it('флаги Y/N приводятся к boolean', () => {
    expect(toBool('Y')).toBe(true);
    expect(toBool('N')).toBe(false);
    expect(toBool(true)).toBe(true);
    expect(toBool('')).toBe(false);
  });

  it('пустая строка RRULE означает отсутствие повторения', () => {
    // Все семь встреч собственников на портале приходят с RRULE: ""
    expect(hasRecurrence({ RRULE: '' })).toBe(false);
    expect(hasRecurrence({ RRULE: undefined })).toBe(false);
    expect(hasRecurrence({ RRULE: { FREQ: 'WEEKLY' } })).toBe(true);
    expect(hasRecurrence({ RRULE: {} })).toBe(false);
  });
});

describe('разбор ошибок', () => {
  it('ошибка в теле при HTTP 200 распознаётся', async () => {
    const { client } = makeClient(() => ({
      error: 'ERROR_CORE',
      error_description: 'Что-то пошло не так',
    }));

    await expect(client.call('profile')).rejects.toThrow(BitrixError);
    await expect(client.call('profile')).rejects.toThrow(/ERROR_CORE/);
  });

  it('QUERY_LIMIT_EXCEEDED считается повторяемой', () => {
    const err = new BitrixError({ method: 'profile', code: 'QUERY_LIMIT_EXCEEDED' });
    expect(err.isRetryable).toBe(true);
  });

  it('403 на app-only методе помечается отдельно', () => {
    // Проверено на портале: вебхуку эти методы недоступны
    for (const method of ['placement.list', 'entity.get', 'event.bind']) {
      const err = new BitrixError({ method, code: 'ACCESS_DENIED', httpStatus: 403 });
      expect(err.isAppOnlyMethod).toBe(true);
    }
  });

  it('403 на обычном методе не помечается как app-only', () => {
    const err = new BitrixError({
      method: 'tasks.task.list',
      code: 'ACCESS_DENIED',
      httpStatus: 403,
    });
    expect(err.isAppOnlyMethod).toBe(false);
  });

  it('истёкший токен распознаётся для обновления', () => {
    expect(
      new BitrixError({ method: 'profile', code: 'expired_token' }).isExpiredToken,
    ).toBe(true);
  });
});

describe('вызовы и пагинация', () => {
  it('URL метода собирается из вебхука', async () => {
    const { client, calls } = makeClient(() => ({ result: { ID: '123' } }));
    await client.call('profile');
    expect(calls[0]!.url).toBe('https://portal.example.com/rest/123/token123/profile.json');
  });

  it('некорректный вебхук отвергается сразу', () => {
    expect(() => new WebhookAuth('https://crm.example.ru/')).toThrow(
      /BITRIX_WEBHOOK_URL/,
    );
  });

  it('пагинация идёт по next и останавливается на последней странице', async () => {
    let call = 0;
    const { client } = makeClient(() => {
      call += 1;
      if (call === 1) {
        return { result: { tasks: [{ id: '1' }, { id: '2' }] }, next: 2, total: 3 };
      }
      return { result: { tasks: [{ id: '3' }] }, total: 3 };
    });

    const all = await client.fetchAll<{ id: string }, { tasks: { id: string }[] }>(
      'tasks.task.list',
      {},
      (r) => r.tasks,
    );
    expect(all.map((t) => t.id)).toEqual(['1', '2', '3']);
  });

  it('повторяющееся смещение не вызывает бесконечный цикл', async () => {
    // Защита от портала, который вернёт то же значение next
    const { client, calls } = makeClient(() => ({
      result: { tasks: [{ id: '1' }] },
      next: 50,
    }));

    const all = await client.fetchAll<{ id: string }, { tasks: { id: string }[] }>(
      'tasks.task.list',
      {},
      (r) => r.tasks,
    );
    // Первая страница + одна по next, затем остановка
    expect(calls.length).toBe(2);
    expect(all).toHaveLength(2);
  });
});

describe('batch', () => {
  it('разбивает на порции по 50 команд', async () => {
    const { client, calls } = makeClient(() => ({
      result: { result: {}, result_error: {}, result_total: {}, result_next: {} },
    }));

    const commands: Record<string, { method: string }> = {};
    for (let i = 0; i < 120; i++) commands[`c${i}`] = { method: 'profile' };

    await client.batch(commands);
    // 120 команд → 50 + 50 + 20 = три запроса
    expect(calls).toHaveLength(3);
  });

  it('ошибки отдельных команд собираются, а не роняют весь batch', async () => {
    const { client } = makeClient(() => ({
      result: {
        result: { good: { ID: '1' } },
        result_error: {
          bad: { error: 'NOT_FOUND', error_description: 'Задача не найдена' },
        },
      },
    }));

    const { result, errors } = await client.batch<{ good: unknown; bad: unknown }>({
      good: { method: 'profile' },
      bad: { method: 'tasks.task.get', params: { taskId: 999999 } },
    });

    expect(result.good).toEqual({ ID: '1' });
    expect(errors.bad?.code).toBe('NOT_FOUND');
    expect(errors.bad?.commandKey).toBe('bad');
  });

  it('throwOnItemError превращает ошибку команды в исключение', async () => {
    const { client } = makeClient(() => ({
      result: { result: {}, result_error: { bad: { error: 'NOT_FOUND' } } },
    }));

    await expect(
      client.batch({ bad: { method: 'profile' } }, { throwOnItemError: true }),
    ).rejects.toThrow(/NOT_FOUND/);
  });
});

describe('чат-бот', () => {
  it('без CLIENT_ID создание API бота падает с понятным сообщением', () => {
    // Проверено на портале: imbot.* через вебхук без CLIENT_ID отвечает
    // CLIENT_ID_NOT_SPECIFIED, поэтому ловим это заранее
    const { client } = makeClient(() => ({ result: {} }));
    expect(() => new BotApi(client, '')).toThrow(/CLIENT_ID/);
  });

  it('CLIENT_ID подмешивается во все вызовы imbot.*', async () => {
    const { client, calls } = makeClient(() => ({ result: 42 }));
    const bot = new BotApi(client, 'my-client-id');

    await bot.sendMessage(7, { dialogId: 12, message: 'привет' });

    const params = calls[0]!.params;
    expect(params.get('CLIENT_ID')).toBe('my-client-id');
    expect(params.get('BOT_ID')).toBe('7');
    expect(params.get('DIALOG_ID')).toBe('12');
  });

  it('список ботов приходит объектом и приводится к массиву', async () => {
    // Портал отдаёт { "4": {...}, "95": {...} }, а не массив
    const { client } = makeClient(() => ({
      result: {
        '4': { ID: 4, NAME: 'Call Followup Bot', CODE: 'CallFollowupBot', OPENLINE: 'N' },
        '95': { ID: 95, NAME: 'BitrixGPT', CODE: 'copilot', OPENLINE: 'N' },
      },
    }));
    const bot = new BotApi(client, 'cid');

    const bots = await bot.list();
    expect(bots).toHaveLength(2);
    expect(bots.map((b) => b.CODE)).toContain('copilot');
  });

  it('повторная регистрация не создаёт второго бота', async () => {
    const { client, calls } = makeClient((url) => {
      if (url.includes('imbot.bot.list')) {
        return {
          result: {
            '10': { ID: 10, NAME: 'Планнер', CODE: 'planner_bitrix', OPENLINE: 'N' },
          },
        };
      }
      return { result: 99 };
    });
    const bot = new BotApi(client, 'cid');

    const res = await bot.ensureRegistered({
      code: 'planner_bitrix',
      eventHandlerUrl: 'https://planner.example.ru/api/bitrix/bot/events',
      name: 'Планнер',
    });

    expect(res).toEqual({ botId: 10, created: false });
    // Вызван только список — регистрации не было
    expect(calls.every((c) => c.url.includes('imbot.bot.list'))).toBe(true);
  });

  it('снятие клавиатуры передаётся как KEYBOARD=N', async () => {
    // Пустой массив портал игнорирует, кнопки остаются на месте
    const { client, calls } = makeClient(() => ({ result: true }));
    const bot = new BotApi(client, 'cid');

    await bot.updateMessage(7, 100, 'Готово', { keyboard: false });
    expect(calls[0]!.params.get('KEYBOARD')).toBe('N');
  });
});

describe('привязки задач к смарт-процессам (UF_CRM_TASK)', () => {
  it('разбирает оба типа и игнорирует чужие привязки', async () => {
    const { parseCrmBindingId, crmTaskBinding } =
      await import('./api/tasks.js');
    const bindings = ['CO_123', 'T402_47', 'T404_44'];
    expect(parseCrmBindingId(bindings, 1026)).toBe(47);
    expect(parseCrmBindingId(bindings, 1028)).toBe(44);
    // hex в любом регистре (портал отдаёт и так, и так)
    expect(parseCrmBindingId(['T404_7'], 1028)).toBe(7);
    expect(parseCrmBindingId(false, 1028)).toBeNull();
    expect(parseCrmBindingId(['T402_x'], 1026)).toBeNull();
    // обратная операция — то, что уходит в tasks.task.add
    expect(crmTaskBinding(1028, 44)).toBe('T404_44');
    expect(crmTaskBinding(1026, 47)).toBe('T402_47');
  });
});
