/**
 * ИИ-ассистент чат-бота (M9): свободный вопрос боту → дешёвая модель через
 * OpenRouter с личным контекстом пользователя (его день, задачи,
 * напоминания) → ответ в чат.
 *
 * Деньги под контролем: модель задаётся OPENROUTER_MODEL (по умолчанию
 * лёгкая), ответ ограничен max_tokens, контекст — компактная выжимка, а не
 * вся база. Ключа нет в env → функция выключена, бот отвечает подсказкой.
 *
 * Границы: ассистент получает данные ТОЛЬКО спросившего пользователя —
 * чужие планнеры и задачи в контекст не попадают.
 */

import { prisma, readDayReport } from '@planner/db';

import { intakeOwnReport } from './coordination-intake.js';
import { splitPlanText } from './coordination-parse.js';
import { coordinationCycle, weeklyRange, WEEKLY_TEXT_LIMIT } from './coordination-week.js';
import { saveCoordinationWeeklyEntry } from './coordination-week-store.js';
import { itemsForDay, itemsForRange, remindersForDay } from './events.js';
import { fmtDayShort, fmtDayTitle, fmtTime, shiftKey, todayKey } from './msk.js';
import {
  opAddPlanItems,
  opCreateBitrixTask,
  opCreateQuickEvent,
  opListPlanItems,
  opMoveOccurrence,
  opMovePlanItem,
  opSetDayIntention,
} from './planner-ops.js';
import { bitrixWeb } from './bitrix-web.js';
import { stageInfo, STRATEGY_STAGES, strategyAccess } from './strategy.js';
import { OPEN_STATUSES } from './task-filters.js';

const TIMEOUT_MS = 30_000;
// У reasoning-моделей (gpt-5-nano) лимит покрывает И размышления, И ответ —
// 600 съедалось размышлениями до единого слова. Выход дешёвый: 2000 ток. ≈ $0.001.
const MAX_TOKENS = 2000;
const MAX_TOOL_ROUNDS = 3;

export function assistantEnabled(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

/** Компактная выжимка планнера пользователя — топливо для модели. */
async function buildContext(userId: number): Promise<string> {
  const today = todayKey();
  const [user, todayItems, reminders, tasks, upcoming, planItems] = await Promise.all([
    prisma.bitrixUser.findUnique({
      where: { bitrixId: userId },
      select: { name: true, lastName: true, workPosition: true },
    }),
    itemsForDay(userId, today),
    remindersForDay(userId, today),
    prisma.taskMirror.findMany({
      where: {
        deletedAt: null,
        status: { in: OPEN_STATUSES },
        OR: [{ responsibleId: userId }, { accompliceIds: { has: userId } }],
      },
      orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }],
      take: 12,
      select: { bitrixId: true, title: true, deadline: true, status: true },
    }),
    // Неделя вперёд — чтобы ассистент отвечал «что у меня в четверг».
    itemsForRange(userId, new Date(), new Date(Date.now() + 7 * 86_400_000)),
    opListPlanItems(userId, today),
  ]);

  const lines: string[] = [];
  lines.push(
    `Пользователь: ${user?.name ?? ''} ${user?.lastName ?? ''}${user?.workPosition ? `, ${user.workPosition}` : ''}.`,
  );
  // Полная ISO-дата обязательна: без года модель однажды записала
  // «завтра» в 2024-й.
  lines.push(`Сегодня ${fmtDayTitle(today)}, ISO-дата: ${today}.`);

  lines.push('\nСобытия сегодня:');
  lines.push(
    todayItems.length
      ? todayItems.map((i) => `- ${i.isAllDay ? 'весь день' : fmtTime(i.startAt)} ${i.title}`).join('\n')
      : '- нет',
  );

  lines.push('\nБлижайшие события (7 дней):');
  const future = upcoming.filter((i) => fmtDayShort(i.startAt.toISOString().slice(0, 10)) !== fmtDayShort(today)).slice(0, 12);
  lines.push(
    future.length
      ? future
          .map((i) => `- ${fmtDayShort(i.startAt.toISOString().slice(0, 10))} ${i.isAllDay ? '' : fmtTime(i.startAt)} ${i.title}`)
          .join('\n')
      : '- нет',
  );

  lines.push('\nОткрытые задачи (ближайшие дедлайны):');
  lines.push(
    tasks.length
      ? tasks
          .map(
            (t) =>
              `- [#${t.bitrixId}] ${t.title}${t.deadline ? ` (до ${fmtDayShort(t.deadline.toISOString().slice(0, 10))})` : ''}`,
          )
          .join('\n')
      : '- нет',
  );

  if (planItems.length) {
    lines.push('\nПлан на сегодня списком:');
    lines.push(
      planItems
        .map((p) => `- [${p.isDone ? 'сделано' : 'не сделано'}]${p.minutes !== null ? ` ${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}` : ''} ${p.text}`)
        .join('\n'),
    );
  }

  if (reminders.length) {
    lines.push('\nНапоминания сегодня:');
    lines.push(reminders.map((r) => `- ${fmtTime(r.fireAt)} ${r.message}`).join('\n'));
  }

  // Участникам Стратегического офиса — краткий список активных карточек,
  // чтобы привязка задач по названию работала без лишних уточнений.
  if (strategyAccess(userId) !== null) {
    const cards = await prisma.strategyCard.findMany({
      where: { deletedAt: null, NOT: [{ stageId: { contains: 'SUCCESS' } }, { stageId: { contains: 'FAIL' } }] },
      orderBy: [{ closeDate: { sort: 'asc', nulls: 'last' } }],
      take: 10,
      select: { bitrixId: true, title: true, stageId: true },
    });
    if (cards.length) {
      lines.push('\nКарточки Стратегического офиса (активные):');
      lines.push(cards.map((c) => `- [№${c.bitrixId}] ${c.title} (${stageInfo(c.stageId).label})`).join('\n'));
    }
  }

  return lines.join('\n');
}

const SYSTEM_PROMPT = `Ты — личный секретарь-планнер сотрудника в чате Битрикс24.
Отвечай по-русски, коротко и по делу, без воды и лишних смайликов.

ФОРМАТИРОВАНИЕ (мессенджер Битрикс24, Markdown НЕ работает):
- жирный — [B]текст[/B]; курсив — [I]текст[/I]; ** и # запрещены;
- подзаголовки блоков выделяй жирным, между блоками — пустая строка;
- перечисления — строками, каждая начинается с «— »;
- время и даты выделяй жирным: [B]15:00[/B], [B]16.10[/B];
- короткий ответ (1–2 фразы) оформляй без заголовков, просто текстом.

Ты умеешь ДЕЙСТВОВАТЬ инструментами: ставить события с напоминаниями, переносить их,
заполнять план на день списком (add_plan_items — пункты БЕЗ времени, если время не
названо), записывать «главное на день», СОЗДАВАТЬ ЗАДАЧИ в Битриксе (create_task —
на себя или на коллегу по фамилии; можно привязать к карточке Стратегического офиса),
а участникам Стратегического офиса — создавать карточки (create_strategy_card).
Попросили сделать — делай инструментом и подтверждай коротко («Записал в план: 3 пункта»).
Даты считай от сегодняшней (дана ниже); «завтра», «в четверг» — переводи в YYYY-MM-DD сам.
Числа, даты и названия бери только из данных — не выдумывай события и задачи.
Если просьба неоднозначна — задай ОДИН короткий уточняющий вопрос.
Если спрашивают не про работу/планы — ответь в одну строку и мягко верни к делу.`;

/* ------------------------------------------------------------------ */
/*  Инструменты секретаря                                              */
/* ------------------------------------------------------------------ */

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_event',
      description: 'Создать событие в планнере пользователя с напоминанием',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Название события' },
          date: { type: 'string', description: 'Дата YYYY-MM-DD' },
          time: { type: 'string', description: 'Время ЧЧ:ММ по Москве' },
          duration_min: { type: 'number', description: 'Длительность в минутах, по умолчанию 60' },
          remind_before_min: {
            type: 'number',
            description: 'За сколько минут напомнить (0 — без напоминания), по умолчанию 60',
          },
        },
        required: ['title', 'date', 'time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_event',
      description: 'Перенести событие пользователя на другое время (напоминания пересчитаются)',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Дата события YYYY-MM-DD' },
          title_query: { type: 'string', description: 'Часть названия события' },
          new_time: { type: 'string', description: 'Новое время ЧЧ:ММ' },
          new_date: { type: 'string', description: 'Новая дата YYYY-MM-DD (если меняется день)' },
        },
        required: ['date', 'title_query', 'new_time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_plan_items',
      description:
        'Добавить пункты плана на день. Пункт БЕЗ времени попадает в список дел; пункт СО временем становится событием в сетке часов. Время указывай только если пользователь его назвал.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Дата YYYY-MM-DD' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Текст пункта' },
                time: { type: 'string', description: 'Время ЧЧ:ММ, только если названо' },
              },
              required: ['text'],
            },
          },
        },
        required: ['date', 'items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description:
        'Создать задачу в Битриксе. Ответственный — по фамилии (responsible_name) или сам пользователь. Можно привязать к карточке Стратегического офиса (strategic_card_query — часть названия или №).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Название задачи' },
          description: { type: 'string', description: 'Описание (не обязательно)' },
          date: { type: 'string', description: 'Дедлайн YYYY-MM-DD (не обязательно)' },
          time: { type: 'string', description: 'Время дедлайна ЧЧ:ММ (по умолчанию 18:00)' },
          responsible_name: {
            type: 'string',
            description: 'Фамилия (и имя) ответственного; не указана — задача на самого пользователя',
          },
          strategic_card_query: {
            type: 'string',
            description: 'Часть названия или номер карточки Стратегического офиса для привязки',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_strategy_card',
      description:
        'Создать карточку в Стратегическом офисе (только для участников с полным доступом). Стадии: Инициатива, Паспорт, Краткосрочная, Долгосрочная, Банк идей.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Название решения' },
          stage: { type: 'string', description: 'Название стадии (по умолчанию Инициатива)' },
          close_date: { type: 'string', description: 'Срок YYYY-MM-DD (не обязательно)' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_strategy_cards',
      description: 'Список карточек Стратегического офиса (поиск по части названия)',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Часть названия (пусто — все активные)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'submit_report',
      description:
        'Сдать отчёт за день (Координация). Текст отчёта сохранится; сдача невозможна, пока есть невыполненные пункты плана — тогда сообщи, что их нужно выполнить, перенести с причиной или отменить.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'За какой день, YYYY-MM-DD (по умолчанию сегодня)' },
          text: { type: 'string', description: 'Текст отчёта' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_day_intention',
      description: 'Записать «главное на день» (план дня одной фразой)',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Дата YYYY-MM-DD' },
          text: { type: 'string', description: 'Формулировка главного на день' },
        },
        required: ['date', 'text'],
      },
    },
  },
] as const;

function parseHHMM(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes >= 0 && minutes < 1440 ? minutes : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Исполнение инструмента от имени спросившего. Результат — строка для модели. */
async function runTool(userId: number, name: string, args: Record<string, unknown>): Promise<string> {
  try {
    if (name === 'create_event') {
      const date = String(args.date ?? '');
      const minutes = parseHHMM(String(args.time ?? ''));
      if (!DATE_RE.test(date) || minutes === null) return 'Ошибка: неверная дата или время.';
      const remind = Number(args.remind_before_min ?? 60);
      const res = await opCreateQuickEvent(userId, {
        title: String(args.title ?? ''),
        dayKey: date,
        minutes,
        durationMin: Math.max(15, Number(args.duration_min ?? 60)),
        kind: 'MEETING',
        remindBeforeMin: remind > 0 ? remind : null,
      });
      return res ? `Создано: ${args.title} ${date} ${args.time}${remind > 0 ? `, напоминание за ${remind} мин` : ''}.` : 'Ошибка: пустое название.';
    }

    if (name === 'move_event') {
      const date = String(args.date ?? '');
      const newTime = parseHHMM(String(args.new_time ?? ''));
      const newDate = args.new_date ? String(args.new_date) : date;
      if (!DATE_RE.test(date) || !DATE_RE.test(newDate) || newTime === null) {
        return 'Ошибка: неверная дата или время.';
      }
      const items = await itemsForDay(userId, date);
      const q = String(args.title_query ?? '').toLowerCase();
      const found = items.filter((i) => i.occurrenceId && i.title.toLowerCase().includes(q));
      if (found.length === 0) return `Не нашёл событие «${args.title_query}» на ${date}. Перенести можно только события планнера (не зеркало календаря Битрикса).`;
      if (found.length > 1) return `Нашёл несколько: ${found.map((f) => f.title).join('; ')}. Уточни название.`;
      const ok = await opMoveOccurrence(userId, found[0]!.occurrenceId!, newDate, newTime);
      return ok ? `Перенесено: «${found[0]!.title}» → ${newDate} ${args.new_time}. Напоминания пересчитаются.` : 'Не получилось: событие не твоё или не найдено.';
    }

    if (name === 'add_plan_items') {
      const date = String(args.date ?? '');
      if (!DATE_RE.test(date)) return 'Ошибка: неверная дата.';
      const raw = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];

      // Пункты со временем становятся СОБЫТИЯМИ в сетке часов,
      // без времени — простым списком плана.
      let events = 0;
      const listItems: Array<{ text: string; minutes: number | null }> = [];
      for (const i of raw) {
        const text = String(i.text ?? '').trim();
        if (!text) continue;
        const minutes = i.time ? parseHHMM(String(i.time)) : null;
        if (minutes !== null) {
          const res = await opCreateQuickEvent(userId, {
            title: text,
            dayKey: date,
            minutes,
            durationMin: 60,
            kind: 'RITUAL',
            remindBeforeMin: null,
          });
          if (res) events++;
        } else {
          listItems.push({ text, minutes: null });
        }
      }
      const n = await opAddPlanItems(userId, date, listItems);
      const parts: string[] = [];
      if (n > 0) parts.push(`в план: ${n}`);
      if (events > 0) parts.push(`в сетку по времени: ${events}`);
      return parts.length ? `Записал на ${date} — ${parts.join(', ')}.` : 'Ошибка: пустой список.';
    }

    if (name === 'create_task') {
      const title = String(args.title ?? '').trim();
      if (!title) return 'Ошибка: пустое название задачи.';
      const date = args.date ? String(args.date) : null;
      if (date && !DATE_RE.test(date)) return 'Ошибка: дедлайн в формате YYYY-MM-DD.';
      const minutes = args.time ? parseHHMM(String(args.time)) : null;

      // Ответственный по фамилии; неоднозначность возвращаем модели вопросом.
      let responsibleId = userId;
      let responsibleLabel = 'на себя';
      const who = String(args.responsible_name ?? '').trim();
      if (who) {
        const parts = who.split(/\s+/);
        const found = await prisma.bitrixUser.findMany({
          where: {
            isActive: true,
            AND: parts.map((p) => ({
              OR: [
                { lastName: { contains: p, mode: 'insensitive' as const } },
                { name: { contains: p, mode: 'insensitive' as const } },
              ],
            })),
          },
          select: { bitrixId: true, name: true, lastName: true },
          take: 5,
        });
        if (found.length === 0) return `Не нашёл сотрудника «${who}». Уточни фамилию.`;
        if (found.length > 1)
          return `Нашёл несколько: ${found.map((f) => `${f.lastName} ${f.name}`).join('; ')}. Уточни, кому ставить.`;
        responsibleId = found[0]!.bitrixId;
        responsibleLabel = `${found[0]!.lastName} ${found[0]!.name}`;
      }

      // Привязка к карточке СО — только участникам офиса.
      let strategicId: number | undefined;
      let cardLabel = '';
      const cardQuery = String(args.strategic_card_query ?? '').trim();
      if (cardQuery) {
        if (strategyAccess(userId) === null)
          return 'Привязка к Стратегическому офису доступна только его участникам.';
        const byNumber = /^№?(\d+)$/.exec(cardQuery);
        const cards = await prisma.strategyCard.findMany({
          where: byNumber
            ? { bitrixId: Number(byNumber[1]), deletedAt: null }
            : { deletedAt: null, title: { contains: cardQuery, mode: 'insensitive' } },
          select: { bitrixId: true, title: true },
          take: 5,
        });
        if (cards.length === 0) return `Не нашёл карточку СО «${cardQuery}».`;
        if (cards.length > 1)
          return `Нашёл несколько карточек: ${cards.map((c) => `№${c.bitrixId} ${c.title}`).join('; ')}. Уточни.`;
        strategicId = cards[0]!.bitrixId;
        cardLabel = ` в карточку «${cards[0]!.title}»`;
      }

      const taskId = await opCreateBitrixTask(userId, {
        title,
        description: String(args.description ?? '').trim() || undefined,
        responsibleId,
        deadlineDayKey: date,
        ...(minutes !== null ? { deadlineMinutes: minutes } : {}),
        ...(strategicId ? { strategicId } : {}),
      });
      return `Задача №${taskId} создана ${responsibleLabel}${cardLabel}${date ? `, дедлайн ${date}` : ''}: ${title}`;
    }

    if (name === 'create_strategy_card') {
      if (strategyAccess(userId) !== 'full')
        return 'Создавать карточки Стратегического офиса могут только участники с полным доступом.';
      const title = String(args.title ?? '').trim();
      if (!title) return 'Ошибка: пустое название карточки.';
      const closeDate = args.close_date ? String(args.close_date) : null;
      if (closeDate && !DATE_RE.test(closeDate)) return 'Ошибка: срок в формате YYYY-MM-DD.';

      const stageQuery = String(args.stage ?? '').trim().toLowerCase();
      const stage =
        STRATEGY_STAGES.find((s) => !s.closed && s.label.toLowerCase().includes(stageQuery)) ??
        STRATEGY_STAGES[0]!;

      if (!stage) return 'Сначала настройте стадии смарт-процесса.';
      const { STRATEGY_ENTITY_TYPE_ID } = await import('@planner/bitrix');
      const fields: Record<string, unknown> = { title, stageId: stage.id };
      if (closeDate) fields.closedate = `${closeDate}T18:00:00+03:00`;
      const item = await bitrixWeb().crm.addItem(STRATEGY_ENTITY_TYPE_ID, fields);
      const bitrixId = Number(item.id);
      await prisma.strategyCard.upsert({
        where: { bitrixId },
        create: {
          bitrixId,
          title,
          stageId: stage.id,
          assignedById: userId,
          createdById: userId,
          closeDate: closeDate ? new Date(`${closeDate}T15:00:00.000Z`) : null,
        },
        update: {},
      });
      return `Карточка №${bitrixId} «${title}» создана в стадии «${stage.label}»${closeDate ? `, срок ${closeDate}` : ''}.`;
    }

    if (name === 'list_strategy_cards') {
      if (strategyAccess(userId) === null)
        return 'Стратегический офис доступен только его участникам.';
      const query = String(args.query ?? '').trim();
      const cards = await prisma.strategyCard.findMany({
        where: {
          deletedAt: null,
          ...(query ? { title: { contains: query, mode: 'insensitive' } } : {}),
        },
        orderBy: [{ closeDate: { sort: 'asc', nulls: 'last' } }],
        take: 15,
        select: { bitrixId: true, title: true, stageId: true },
      });
      if (cards.length === 0) return query ? `Карточек по «${query}» нет.` : 'Карточек пока нет.';
      return cards.map((c) => `№${c.bitrixId} ${c.title} (${stageInfo(c.stageId).label})`).join('\n');
    }

    if (name === 'set_day_intention') {
      const date = String(args.date ?? '');
      if (!DATE_RE.test(date)) return 'Ошибка: неверная дата.';
      await opSetDayIntention(userId, date, String(args.text ?? ''));
      return `Записал главное на ${date}: ${args.text}`;
    }

    return `Неизвестный инструмент ${name}.`;
  } catch (err) {
    return `Ошибка исполнения: ${(err as Error).message}`;
  }
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

async function chatCompletion(messages: ChatMessage[], withTools: boolean) {
  const baseUrl = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1';
  const model = process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash-lite';
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'content-type': 'application/json',
      'http-referer': process.env.OPENROUTER_SITE_URL ?? 'https://planner.example.com',
      'x-title': process.env.OPENROUTER_APP_NAME ?? 'Planner',
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_TOKENS,
      temperature: 0.3,
      // Секретарские задачи простые — длинные размышления не нужны.
      reasoning: { effort: 'low' },
      messages,
      ...(withTools ? { tools: TOOLS } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: ChatMessage; finish_reason?: string }>;
  };
  const choice = data.choices?.[0];
  const msg = choice?.message;
  if (!msg) throw new Error('пустой ответ модели');
  if (!msg.tool_calls?.length && !msg.content) {
    console.warn(`[assistant] пустой контент, finish_reason=${choice?.finish_reason}`);
  }
  return msg;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Вопрос → ответ секретаря. До MAX_TOOL_ROUNDS раундов инструментов
 * (создать/перенести событие, записать план дня), затем финальный текст.
 * history — последние реплики диалога (память чата на странице Секретаря).
 * Любая ошибка проглатывается в вежливый фолбэк — чат не должен молчать.
 */
function googleWriteStatus() {
  return process.env.COORDINATION_SHEET_TOKEN ? '' : ' Автоматическая запись в Google-таблицу пока выключена.';
}

function planDay(token: string, now: string): string | null {
  const value = token.toLowerCase();
  if (value === 'сегодня') return now;
  if (value === 'вчера') return shiftKey(now, -1);
  if (value === 'завтра') return shiftKey(now, 1);
  const parsed = new Date(value + 'T00:00:00Z');
  return DATE_RE.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

async function moveDayPlan(userId: number, question: string): Promise<string> {
  const match = /^перенеси(?:те)?(?: пункт)?\s+[«"]([^\n]+?)[»"]\s+с\s+(\S+)\s+на\s+(\S+?)\s*:\s*([\s\S]+)$/iu.exec(question);
  if (!match) return 'Укажите пункт, обе даты и причину. Пример — Перенеси пункт «Проверить смету» с сегодня на завтра: ждём данные.';
  const now = todayKey();
  const from = planDay(match[2]!, now);
  const to = planDay(match[3]!, now);
  const reason = match[4]!.trim();
  if (!from || !to || from === to) return 'Укажите две разные даты. Подойдут ГГГГ-ММ-ДД, сегодня, вчера или завтра.';
  if (!reason || reason.length > 1000) return 'Укажите причину переноса длиной до 1000 символов.';
  const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ').toLowerCase().replaceAll('ё', 'е');
  const matches = (await opListPlanItems(userId, from))
    .filter((item) => !item.isDone && normalize(item.text) === normalize(match[1]!));
  if (matches.length > 1) return 'В этот день несколько одинаковых пунктов. Выберите нужный в плане дня.';
  if (matches.length === 0) return `На ${fmtDayShort(from)} открытого пункта с таким названием нет. Скопируйте точное название из плана.`;
  const moved = await opMovePlanItem(userId, matches[0]!.id, to, reason, userId, from);
  if (!moved) return 'Пункт уже изменился. Откройте план дня и проверьте его текущую дату.';
  return `Перенёс «${matches[0]!.text}» с ${fmtDayShort(from)} на ${fmtDayShort(to)}. Причину сохранил.` + googleWriteStatus();
}

async function recordDayReport(userId: number, date: string, text: string): Promise<string> {
  const parsed = new Date(date + 'T00:00:00Z');
  if (!DATE_RE.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > todayKey()) {
    return 'Укажите прошедшую дату или сегодня в формате ГГГГ-ММ-ДД.';
  }
  const result = await intakeOwnReport(userId, date, text, null);
  const changes = `Закрыто пунктов — ${result.done}, перенесено — ${result.moved}.`;
  if (!result.submitted) return result.error ?? 'Не удалось сохранить отчёт. Попробуйте отправить ещё раз.';
  const confirmation = `Отчёт за ${fmtDayShort(date)} сдан в Планнере. ${changes}`;
  const open = result.processingFailed ? ' Проверьте отметки по пунктам в плане дня.'
    : result.openCount ? ` Осталось открытых пунктов — ${result.openCount}.` : '';
  const titles = result.openTitles?.map((title) => '\n• ' + title.slice(0, 180)).join('') ?? '';
  return confirmation + open + googleWriteStatus() + titles;
}

function reportDate(label?: string): string | null {
  const now = todayKey();
  if (!label || label.toLowerCase() === 'день') return now;
  const short = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/u.exec(label);
  if (!short) return planDay(label, now);
  let year = short[3] ?? now.slice(0, 4);
  const monthDay = short[2]!.padStart(2, '0') + '-' + short[1]!.padStart(2, '0');
  if (!short[3] && year + '-' + monthDay > now && now.slice(5, 7) === '01' && short[2] === '12') year = String(Number(year) - 1);
  return planDay(year + '-' + monthDay, now);
}

export async function askAssistant(
  userId: number,
  question: string,
  history: ChatTurn[] = [],
): Promise<string> {
  try {
    const selfTask = /^создать задачу себе\s*:\s*([\s\S]+)$/iu.exec(question.trim());
    if (selfTask) {
      const title = selfTask[1]!.trim();
      if (!title || title.length > 240) return 'Укажите название задачи до 240 символов.';
      const id = await opCreateBitrixTask(userId, { title, responsibleId: userId });
      return `Задача №${id} создана в Битриксе и назначена вам.`;
    }
    if (/^перенеси(?:те)?\s+(?:пункт(?:\s|$)|[«"])/iu.test(question.trim())) {
      return await moveDayPlan(userId, question.trim());
    }
    const weekly = /^(отч[её]т за неделю|план на неделю)\s*[:\n]\s*([\s\S]*)$/iu.exec(question.trim());
    if (weekly) {
      const cycle = coordinationCycle(todayKey());
      const kind = /^план/iu.test(weekly[1]!) ? 'plan' : 'report';
      const result = await saveCoordinationWeeklyEntry(userId, cycle.planStart, kind, weekly[2]);
      if (result.error) return result.error;
      return (kind === 'plan'
        ? `План на ${weeklyRange(cycle.planStart, cycle.planEnd)} сохранён в Планнере.`
        : `Отчёт за ${weeklyRange(cycle.reportStart, cycle.reportEnd)} сохранён в Планнере.`) + googleWriteStatus();
    }
    const byMarks = /^(собери|сформируй|сдай) отч[её]т по отметкам(?: за (сегодня|вчера|\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}(?:\.\d{4})?))?\.?$/iu.exec(question.trim());
    if (byMarks) {
      const date = reportDate(byMarks[2]);
      if (!date || date > todayKey()) return 'Укажите сегодняшнюю или прошедшую дату.';
      if (byMarks[1]!.toLowerCase() === 'сдай') return await recordDayReport(userId, date, '');
      const report = await readDayReport(prisma, userId, date);
      return report.facts ? `Отчёт по отметкам за ${fmtDayShort(date)}\n${report.facts}` : 'На эту дату в плане пока нет пунктов для отчёта.';
    }
    const daily = /^(?:(?:вот\s+)?мой\s+|сдай\s+|запиши\s+)?отч[её]т(?: за)?(?: (сегодня|вчера|день|\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}(?:\.\d{4})?))?\s*[:\n]\s*([\s\S]*)$/iu.exec(question.trim());
    if (daily) {
      const date = reportDate(daily[1]);
      if (!date) return 'Проверьте дату отчёта.';
      if (!daily[2]?.trim()) return 'Добавьте текст отчёта. Чтобы сдать по состоянию плана, напишите «Сдай отчёт по отметкам».';
      return await recordDayReport(userId, date, daily[2]!);
    }
    const dayPlan = /^план на (сегодня|завтра)\s*[:\n]\s*([\s\S]*)$/iu.exec(question.trim());
    if (dayPlan) {
      const date = dayPlan[1]!.toLowerCase() === 'завтра' ? shiftKey(todayKey(), 1) : todayKey();
      const body = dayPlan[2]!;
      if (body.length > WEEKLY_TEXT_LIMIT) return `Введите план до ${WEEKLY_TEXT_LIMIT} символов.`;
      const items = splitPlanText(body);
      if (!items.length) return 'Добавьте хотя бы один пункт плана.';
      const count = await opAddPlanItems(userId, date, items.map((text) => ({ text })), true);
      const result = count ? `Добавлено пунктов — ${count}.` : 'Эти пункты уже есть.';
      return `План на ${fmtDayShort(date)} сохранён в Планнере. ${result}` + googleWriteStatus();
    }
    if (!process.env.OPENROUTER_API_KEY) {
      return 'Для записи используйте «Отчёт за сегодня:», «Отчёт за неделю:» или «План на неделю:», а затем напишите текст.';
    }
    const context = await buildContext(userId);
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'system', content: `Данные планнера пользователя:\n${context}` },
      // Память диалога: последние 10 реплик, чтобы не раздувать расход.
      ...history.slice(-10).map((h) => ({ role: h.role, content: h.content }) as ChatMessage),
      { role: 'user', content: question },
    ];

    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const lastRound = round === MAX_TOOL_ROUNDS;
      const msg = await chatCompletion(messages, !lastRound);

      if (!msg.tool_calls?.length) {
        return msg.content?.trim() || 'Не получилось сформулировать ответ — попробуйте переспросить.';
      }

      if (msg.tool_calls.some((call) => call.function.name === 'submit_report')) {
        return 'Чтобы записать отчёт, пришлите «Отчёт за сегодня:», «Отчёт за вчера:» или «Отчёт за ГГГГ-ММ-ДД:» и текст с результатами по пунктам.';
      }
      messages.push(msg);
      for (const call of msg.tool_calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          /* кривой JSON от модели — инструмент сам ответит ошибкой */
        }
        const result = await runTool(userId, call.function.name, args);
        messages.push({ role: 'tool', content: result, tool_call_id: call.id });
      }
    }
    return 'Сделал, что смог — проверьте планнер.';
  } catch (err) {
    console.error(`[assistant] ошибка: ${(err as Error).message}`);
    return 'Ассистент сейчас недоступен — попробуйте позже. Команда /план работает всегда.';
  }
}
