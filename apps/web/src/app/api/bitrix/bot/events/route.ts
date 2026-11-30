/**
 * События чат-бота (EVENT_HANDLER при imbot.register).
 *
 * Эндпоинт готов до регистрации бота: как только появится CLIENT_ID и
 * воркер зарегистрирует бота, события начнут приходить сюда.
 *
 * Подлинность: сверяем auth[application_token] с сохранённым при
 * регистрации (PortalConfig.botAppToken). Ответы НЕ шлём напрямую —
 * пишем в Outbox, воркер доставит с ретраями (и только у него есть
 * CLIENT_ID для imbot.*).
 */

import { prisma, safeCompare } from '@planner/db';

import { askAssistant } from '../../../../../lib/assistant.js';
import { bitrixWeb } from '../../../../../lib/bitrix-web.js';
import { itemsForDay } from '../../../../../lib/events.js';
import { fmtTime, todayKey } from '../../../../../lib/msk.js';
import { opListPlanItems } from '../../../../../lib/planner-ops.js';

export const dynamic = 'force-dynamic';

/** PHP-form `a[b][c]=v` → вложенный объект. */
function parsePhpForm(params: URLSearchParams): Record<string, unknown> {
  const root: Record<string, unknown> = Object.create(null);
  for (const [rawKey, value] of params.entries()) {
    const path = rawKey.replace(/\]/g, '').split('[');
    if (path.some((key) => key === '__proto__' || key === 'prototype' || key === 'constructor')) continue;
    let node = root;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i]!;
      if (typeof node[k] !== 'object' || node[k] === null) node[k] = Object.create(null);
      node = node[k] as Record<string, unknown>;
    }
    node[path[path.length - 1]!] = value;
  }
  return root;
}

function dig(obj: unknown, ...path: string[]): string | null {
  let cur: unknown = obj;
  for (const p of path) {
    if (typeof cur !== 'object' || cur === null) return null;
    cur = (cur as Record<string, unknown>)[p];
  }
  return typeof cur === 'string' ? cur : null;
}

/**
 * Клавиатура бота: ТОЛЬКО ссылки. Command-кнопки требуют доставки событий
 * из коробки, а она без подписки не работает (SUBSCRIPTION_REQUIRED) —
 * мёртвая кнопка хуже её отсутствия. Вернуть command-кнопки после
 * продления подписки коробки.
 */
const BOT_KEYBOARD = [
  { TEXT: '📅 Открыть планнер', LINK: `${process.env.APP_URL ?? 'https://planner.example.com'}/day`, DISPLAY: 'LINE' as const, BG_COLOR: '#ffd93d' },
  { TEXT: '🤖 Секретарь', LINK: `${process.env.APP_URL ?? 'https://planner.example.com'}/secretary`, DISPLAY: 'LINE' as const, BG_COLOR: '#4ecdc4' },
];

/**
 * Ответ бота: сперва живым вызовом (чат должен отвечать сразу), при сбое —
 * через Outbox (воркер доставит с ретраями, пусть и с задержкой до 30 с).
 */
async function sendBotMessage(dialogId: string, message: string, botId: number): Promise<void> {
  try {
    await bitrixWeb().bot.sendMessage(botId, { dialogId, message, keyboard: BOT_KEYBOARD });
  } catch {
    await prisma.outboxEvent.create({
      data: {
        method: 'imbot.message.add',
        payload: { BOT_ID: botId, DIALOG_ID: dialogId, MESSAGE: message, KEYBOARD: BOT_KEYBOARD },
        entityType: 'bot-message',
        entityId: dialogId,
      },
    });
  }
}

/**
 * Повестка дня — с разметкой Битрикса ([B]жирный[/B], переносы строк):
 * события по времени + план списком (пункты без времени — просто галочки).
 */
async function agendaText(userId: number): Promise<string> {
  const key = todayKey();
  const [items, planItems] = await Promise.all([
    itemsForDay(userId, key),
    opListPlanItems(userId, key),
  ]);

  const blocks: string[] = [`[B]📅 План на сегодня[/B]`];

  if (items.length > 0) {
    blocks.push(
      `[B]События:[/B]\n` +
        items
          .map((i) => `— ${i.isAllDay ? 'весь день' : `[B]${fmtTime(i.startAt)}[/B]`} ${i.title}`)
          .join('\n'),
    );
  } else {
    blocks.push('Событий по времени нет.');
  }

  if (planItems.length > 0) {
    blocks.push(
      `[B]Список дел:[/B]\n` +
        planItems
          .map((p) => {
            const time =
              p.minutes !== null
                ? `[B]${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}[/B] `
                : '';
            return `${p.isDone ? '✅' : '▫️'} ${time}${p.text}`;
          })
          .join('\n'),
    );
  }

  if (items.length === 0 && planItems.length === 0) {
    blocks.push('Скажите мне, что запланировать — например: «запиши в план: позвонить подрядчику».');
  }

  return blocks.join('\n\n');
}

export async function POST(req: Request): Promise<Response> {
  const callbackSecret = process.env.BITRIX_BOT_CALLBACK_SECRET ?? '';
  const supplied = new URL(req.url).searchParams.get('key') ?? '';
  if (!/^[a-f0-9]{64}$/.test(callbackSecret) || !safeCompare(callbackSecret, supplied)) {
    return new Response('forbidden', { status: 403 });
  }
  const body = parsePhpForm(new URLSearchParams(await req.text()));
  const event = String((body.event as string) ?? '').toUpperCase();

  // Видимость: каждое входящее событие — в лог (диагностика доставки).
  console.log(
    `[bot/events] ${event || 'без события'} from=${dig(body, 'data', 'PARAMS', 'FROM_USER_ID') ?? '—'}`,
  );

  const config = await prisma.portalConfig.findUnique({ where: { id: 1 } });
  const expectedToken = config?.botAppToken;
  const gotToken = dig(body, 'auth', 'application_token');

  // При самой регистрации (ONIMBOTJOINCHAT/первое событие) токена у нас ещё
  // нет — принимаем и сохраняем. Дальше — строгая сверка.
  // Токен запоминаем только от СОБЫТИЙ БОТА: на этот же URL может прийти
  // исходящий вебхук с собственным токеном (напр., ONTASKUPDATE) — он не
  // должен занять место ботового.
  const isBotEvent = event.startsWith('ONIM');
  if (isBotEvent && expectedToken && gotToken !== expectedToken) {
    return new Response('bad token', { status: 403 });
  }
  if (isBotEvent && !expectedToken && gotToken) {
    await prisma.portalConfig.update({
      where: { id: 1 },
      data: { botAppToken: gotToken },
    });
  }

  const botId = config?.botId ?? 0;

  if (event === 'ONIMBOTMESSAGEADD' && botId) {
    const fromUserId = dig(body, 'data', 'PARAMS', 'FROM_USER_ID');
    const dialogId = dig(body, 'data', 'PARAMS', 'DIALOG_ID') ?? fromUserId;
    const rawText = (dig(body, 'data', 'PARAMS', 'MESSAGE') ?? '').trim();
    const text = rawText.toLowerCase();
    if (dialogId && rawText) {
      const userId = Number(fromUserId ?? dialogId);
      if (text.startsWith('/план') || text === 'план') {
        // Повестка персональная: чей вопрос — того и план.
        await sendBotMessage(dialogId, await agendaText(userId), botId);
      } else {
        // Свободный вопрос → ИИ-ассистент с личным контекстом планнера.
        // askAssistant без ключа OpenRouter вернёт подсказку про /план.
        await sendBotMessage(dialogId, await askAssistant(userId, rawText), botId);
      }
    }
  }

  if (event === 'ONIMCOMMANDADD' && botId) {
    const command = dig(body, 'data', 'COMMAND', '0', 'COMMAND') ?? '';
    const params = dig(body, 'data', 'COMMAND', '0', 'COMMAND_PARAMS') ?? '';
    const dialogId = dig(body, 'data', 'PARAMS', 'DIALOG_ID');

    // Кнопка «Готово» под напоминанием: COMMAND=ack, params = id задания.
    if (command === 'ack' && params) {
      const job = await prisma.reminderJob.update({
        where: { id: params },
        data: { status: 'ACKED', ackAt: new Date(), awaitingAck: false },
      }).catch(() => null);
      if (job?.bitrixMessageId) {
        await prisma.outboxEvent.create({
          data: {
            method: 'imbot.message.update',
            payload: {
              BOT_ID: botId,
              MESSAGE_ID: job.bitrixMessageId,
              MESSAGE: `${job.message}\n\n✓ Готово`,
              KEYBOARD: 'N',
            },
            entityType: 'reminder-ack',
            entityId: job.id,
          },
        });
      }
    } else if (command === 'plan' && dialogId) {
      const fromUserId = dig(body, 'data', 'COMMAND', '0', 'USER_ID') ?? dialogId;
      await sendBotMessage(dialogId, await agendaText(Number(fromUserId)), botId);
    }
  }

  return Response.json({ ok: true });
}
