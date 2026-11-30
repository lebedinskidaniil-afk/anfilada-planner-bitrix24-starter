import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '@planner/db';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { dateToKey, fmtDayShort, fmtDayTitle, fmtTime, keyToUtcEnd, keyToUtcStart, shiftKey, todayKey } from '../../../../lib/msk.js';
import {
  canDeleteNewPlanItem,
  opAddPlanItems,
  opCancelPlanItem,
  opDeletePlanItem,
  opEditPlanItem,
  opListPlanItems,
  opMovePlanItem,
  opTogglePlanItem,
} from '../../../../lib/planner-ops.js';
import { readSecretaryHistory, sendSecretaryMessage } from '../../../../lib/secretary-chat.js';
import { mineWhere } from '../../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'private, no-store' };
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers });
const changed = () => error('Пункт изменился. Обновите план и попробуйте снова.', 409);

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function readBitrixTasks(userId: number, filter: unknown) {
  const today = todayKey();
  const now = new Date();
  const where = mineWhere(userId);
  if (filter === 'overdue') where.deadline = { lt: now };
  if (filter === 'today') {
    where.AND = [{ OR: [
      { deadline: { gte: keyToUtcStart(today), lt: keyToUtcEnd(today) } },
      { plans: { some: { ownerId: userId, date: new Date(`${today}T00:00:00Z`) } } },
    ] }];
  }
  const tasks = await prisma.taskMirror.findMany({
    where,
    orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }, { bitrixId: 'asc' }],
    take: 61,
    select: { bitrixId: true, responsibleId: true, title: true, parentId: true, status: true, deadline: true },
  });
  return Response.json({
    more: tasks.length > 60,
    tasks: groupDuplicates(tasks.slice(0, 60)).map((group) => {
      const task = group.copies.find((copy) => copy.responsibleId === userId) ?? group.main;
      return {
        id: task.bitrixId,
        responsibleId: task.responsibleId ?? userId,
        title: task.title,
        deadline: task.deadline ? `${fmtDayShort(dateToKey(task.deadline))}, ${fmtTime(task.deadline)}` : null,
        overdue: task.deadline !== null && task.deadline < now,
      };
    }),
  }, { headers });
}

export async function POST(request: Request) {
  const key = process.env.PLANNER_WIDGET_PORTAL_KEY;
  if (!key || !/^[a-f0-9]{64}$/.test(key)) return error('Виджет не подключён', 503);

  const timestamp = request.headers.get('x-planner-widget-time') ?? '';
  const signature = request.headers.get('x-planner-widget-signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 45 || !/^[a-f0-9]{64}$/.test(signature)) {
    return error('Нет доступа', 401);
  }
  const raw = await request.text();
  if (raw.length > 32_000) return error('Слишком большой запрос', 400);
  const expected = createHmac('sha256', key).update(`planner-bitrix-widget:v1\n${timestamp}\n${raw}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return error('Нет доступа', 401);

  let payload: Record<string, unknown> | null;
  try { payload = JSON.parse(raw); } catch { return error('Неверный запрос', 400); }
  if (!payload || typeof payload.userId !== 'number' || !Number.isSafeInteger(payload.userId) || payload.userId < 1) {
    return error('Неверный запрос', 400);
  }
  const userId = payload.userId;
  const user = await prisma.bitrixUser.findUnique({ where: { bitrixId: userId }, select: { isActive: true } });
  if (!user?.isActive) return error('Нет доступа к Планнеру', 403);

  if (payload.action === 'secretaryHistory') return Response.json({ messages: await readSecretaryHistory(userId) }, { headers });
  if (payload.action === 'secretaryAsk') {
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text || text.length > 8_000) return error('Введите сообщение до 8000 символов', 400);
    await sendSecretaryMessage(userId, text);
    return Response.json({ messages: await readSecretaryHistory(userId) }, { headers });
  }

  const { action, id, done, toDay, filter } = payload;
  if (action === 'tasks') {
    if (filter !== 'mine' && filter !== 'today' && filter !== 'overdue') return error('Неверный фильтр', 400);
    return readBitrixTasks(userId, filter);
  }

  const today = todayKey();
  const day = action === 'read' && payload.day === undefined ? today : payload.day;
  if (!validDate(day)) return error('Укажите дату плана.', 400);
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  let added: number | undefined;
  if (action === 'add') {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length || text.length > 8_000 || lines.length > 30 || lines.some((line) => line.length > 1_000)) {
      return error('Введите до 30 пунктов, по одному на строку. Каждый пункт — до 1000 символов.', 400);
    }
    added = await opAddPlanItems(userId, day, lines.map((line) => ({ text: line })), true);
  } else if (action !== 'read') {
    if (typeof id !== 'string' || !/^[\w-]{1,160}$/.test(id)) return error('Неверный пункт плана', 400);
    switch (action) {
      case 'mark':
        if (typeof done !== 'boolean') return error('Неверная отметка', 400);
        if (!(await opTogglePlanItem(userId, id, { day, done }))) return changed();
        break;
      case 'edit':
        if (!text || text.length > 1_000 || typeof payload.previousText !== 'string') return error('Введите текст пункта до 1000 символов.', 400);
        if (!(await opEditPlanItem(userId, id, day, payload.previousText, text))) return changed();
        break;
      case 'move':
        if (!validDate(toDay) || toDay <= day || toDay < today) return error('Выберите будущую дату после дня плана.', 400);
        if (!reason || reason.length > 1_000) return error('Укажите причину переноса до 1000 символов.', 400);
        if (!(await opMovePlanItem(userId, id, toDay, reason, userId, day))) return changed();
        break;
      case 'cancel':
        if (!reason || reason.length > 1_000) return error('Укажите причину отмены до 1000 символов.', 400);
        if (!(await opCancelPlanItem(userId, id, reason, userId, day))) return changed();
        break;
      case 'delete':
        if (!(await opDeletePlanItem(userId, id, day))) return changed();
        break;
      default:
        return error('Неверное действие', 400);
    }
  }

  const [items, plan] = await Promise.all([
    opListPlanItems(userId, day),
    prisma.dayPlan.findUnique({ where: { ownerId_date: { ownerId: userId, date: new Date(`${day}T00:00:00Z`) } }, select: { intention: true } }),
  ]);
  return Response.json({ day, today, nextDay: shiftKey(day, 1), label: fmtDayTitle(day), intention: plan?.intention ?? null, added,
    items: items.map((item) => ({ id: item.id, text: item.text, done: item.isDone, canDelete: canDeleteNewPlanItem(item) })),
  }, { headers });
}
