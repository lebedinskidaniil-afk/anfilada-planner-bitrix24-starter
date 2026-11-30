/**
 * Синхронизация задач (M2): зеркало всех задач портала в TaskMirror.
 *
 * Два режима в одном тике (каждые 60 секунд):
 *   - пока бэкфилл не завершён — очередная порция полного обхода.
 *     Курсор `>ID` + сортировка по ID: обход возобновляем с места обрыва,
 *     и страницы не «съезжают» (сортировка по изменяемому полю теряет
 *     строки — проверено платформой).
 *   - затем — инкремент по `>CHANGED_DATE` от сохранённого курсора.
 *
 * Порция бэкфилла ограничена, чтобы тик оставался коротким и не блокировал
 * другие задания: ~тысячи задач при 2 rps занимают десятки минут, их нельзя
 * прожёвывать одним заданием.
 *
 * Конфликты: Битрикс всегда прав по своим полям (решение ТЗ), локальные
 * поля планнера (plannedForDate, isTriaged, localNote) не перетираются —
 * они не входят в update.
 */

import { formatTaskDate, type BitrixTask, type TaskFilter } from '@planner/bitrix';
import { prisma } from '@planner/db';

import { bitrix } from '../bitrix.js';
import { taskToMirror, taskUserIds } from '../mapping.js';

const BACKFILL_CURSOR = 'tasks:backfill';
const INCREMENTAL_CURSOR = 'tasks:incremental';

/** Страниц по 50 задач за один тик бэкфилла: ~25 секунд при 2 rps. */
const BACKFILL_PAGES_PER_TICK = 20;

export interface SyncTasksStats {
  mode: 'backfill' | 'incremental';
  upserted: number;
  backfillDone?: boolean;
}

export async function runSyncTasksTick(now = new Date()): Promise<SyncTasksStats> {
  const backfill = await prisma.syncCursor.upsert({
    where: { entity: BACKFILL_CURSOR },
    create: { entity: BACKFILL_CURSOR },
    update: {},
  });

  return backfill.backfillDone
    ? runIncremental(now)
    : runBackfillChunk(Number(backfill.backfillCursor ?? 0), now);
}

/* ------------------------------------------------------------------ */

async function runBackfillChunk(afterId: number, now: Date): Promise<SyncTasksStats> {
  let upserted = 0;
  let lastId = afterId;
  let pages = 0;
  let exhausted = true;

  const filter = (afterId > 0 ? { '>ID': afterId } : {}) as TaskFilter;

  for await (const page of bitrix.tasks.iterate({ filter, order: { ID: 'asc' } })) {
    for (const task of page) {
      await upsertTask(task);
      lastId = Math.max(lastId, Number(task.id));
      upserted++;
    }
    pages++;
    if (pages >= BACKFILL_PAGES_PER_TICK) {
      exhausted = false;
      break;
    }
  }

  await prisma.syncCursor.update({
    where: { entity: BACKFILL_CURSOR },
    data: {
      backfillCursor: String(lastId),
      backfillDone: exhausted,
      lastRunAt: now,
      lastSuccessAt: now,
      lastCount: upserted,
      // Инкременту отсюда стартовать безопасно: всё, что меняется во время
      // бэкфилла, он доберёт по CHANGED_DATE.
      ...(exhausted ? {} : {}),
    },
  });

  if (exhausted) {
    // Курсор инкремента ставим на начало бэкфилла минус запас — изменения,
    // случившиеся во время обхода, будут перечитаны, upsert их схлопнет.
    await prisma.syncCursor.upsert({
      where: { entity: INCREMENTAL_CURSOR },
      create: { entity: INCREMENTAL_CURSOR, lastChangedDate: new Date(now.getTime() - 3_600_000) },
      update: {},
    });
  }

  return { mode: 'backfill', upserted, backfillDone: exhausted };
}

async function runIncremental(now: Date): Promise<SyncTasksStats> {
  const cursor = await prisma.syncCursor.upsert({
    where: { entity: INCREMENTAL_CURSOR },
    create: { entity: INCREMENTAL_CURSOR, lastChangedDate: new Date(now.getTime() - 3_600_000) },
    update: {},
  });

  // Секундный нахлёст против потерь на границе: фильтр строго больше, а
  // CHANGED_DATE имеет секундную точность — повторный upsert безвреден.
  const since = new Date((cursor.lastChangedDate ?? new Date(0)).getTime() - 1_000);
  const filter = {
    '>CHANGED_DATE': formatTaskDate(since, 'Europe/Moscow'),
  } as TaskFilter;

  let upserted = 0;
  let maxChanged = cursor.lastChangedDate ?? new Date(0);

  try {
    for await (const page of bitrix.tasks.iterate({ filter, order: { ID: 'asc' } })) {
      for (const task of page) {
        await upsertTask(task, true);
        const changed = task.changedDate ? new Date(task.changedDate) : null;
        if (changed && changed > maxChanged) maxChanged = changed;
        upserted++;
      }
    }
  } catch (err) {
    await prisma.syncCursor.update({
      where: { entity: INCREMENTAL_CURSOR },
      data: {
        lastRunAt: now,
        errorCount: { increment: 1 },
        lastError: (err as Error).message,
      },
    });
    throw err;
  }

  await prisma.syncCursor.update({
    where: { entity: INCREMENTAL_CURSOR },
    data: {
      lastChangedDate: maxChanged,
      lastRunAt: now,
      lastSuccessAt: now,
      lastCount: upserted,
      lastError: null,
    },
  });

  return { mode: 'incremental', upserted };
}

/* ------------------------------------------------------------------ */

async function upsertTask(task: BitrixTask, detectShifts = false): Promise<void> {
  await ensureUsersExist(taskUserIds(task));
  const data = taskToMirror(task);
  const { bitrixId, ...fields } = data;

  // Координация: перенос дедлайна, сделанный в САМОМ Битриксе (мимо
  // планнера), фиксируем в журнале без причины — экран подсветит красным.
  // Только в инкременте: бэкфилл исторические изменения не разбирает.
  if (detectShifts) {
    const prev = await prisma.taskMirror.findUnique({
      where: { bitrixId },
      select: { deadline: true },
    });
    const oldD = prev?.deadline ?? null;
    const newD = (data.deadline as Date | null) ?? null;
    if (prev && oldD !== null && oldD.getTime() !== (newD?.getTime() ?? Number.NaN)) {
      const plannerEcho = await prisma.deadlineShift.findFirst({
        where: {
          bitrixTaskId: bitrixId,
          source: 'PLANNER',
          newDeadline: newD,
          createdAt: { gte: new Date(Date.now() - 15 * 60_000) },
        },
        select: { id: true },
      });
      if (!plannerEcho) {
        await prisma.deadlineShift.create({
          data: {
            bitrixTaskId: bitrixId,
            byUserId: null,
            oldDeadline: oldD,
            newDeadline: newD,
            source: 'BITRIX',
          },
        });
      }
    }
  }

  await prisma.taskMirror.upsert({
    where: { bitrixId },
    create: data,
    update: fields,
  });
}

const knownUsers = new Set<number>();

/**
 * Страховка внешнего ключа: задачи ссылаются и на уволенных сотрудников,
 * которых нет среди активных в сиде. Заводим неактивную заглушку — имя
 * подтянет полный синк пользователей, когда дойдём до него.
 */
async function ensureUsersExist(ids: number[]): Promise<void> {
  for (const id of ids) {
    if (knownUsers.has(id)) continue;
    await prisma.bitrixUser.upsert({
      where: { bitrixId: id },
      create: { bitrixId: id, name: `Пользователь #${id}`, lastName: '', isActive: false },
      update: {},
    });
    knownUsers.add(id);
  }
}
