/** Мобильное API: создание задачи (ответственный, соисполнители, дедлайн, СО). */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { opCreateBitrixTask } from '../../../../lib/planner-ops.js';
import { strategyAccess } from '../../../../lib/strategy.js';

export const dynamic = 'force-dynamic';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const body = (await req.json().catch(() => null)) as {
    title?: string;
    description?: string;
    responsibleId?: number;
    accompliceIds?: number[];
    day?: string;
    time?: string;
    strategicId?: number;
  } | null;
  const title = String(body?.title ?? '').trim();
  if (!title) return Response.json({ error: 'пустое название' }, { status: 400 });

  const day = body?.day && DAY_RE.test(body.day) ? body.day : null;
  const time = /^(\d{1,2}):(\d{2})$/.exec(String(body?.time ?? ''));

  let strategicId: number | undefined;
  if (body?.strategicId) {
    if (strategyAccess(ctx.userId) === null) {
      return Response.json({ error: 'привязка к СО — только участникам' }, { status: 403 });
    }
    strategicId = Number(body.strategicId);
  }

  const taskId = await opCreateBitrixTask(ctx.realUserId, {
    title,
    description: String(body?.description ?? '').trim() || undefined,
    responsibleId: Number(body?.responsibleId) > 0 ? Number(body?.responsibleId) : ctx.userId,
    accompliceIds: Array.isArray(body?.accompliceIds) ? body.accompliceIds.map(Number) : [],
    deadlineDayKey: day,
    ...(time ? { deadlineMinutes: Number(time[1]) * 60 + Number(time[2]) } : {}),
    ...(strategicId ? { strategicId } : {}),
  });
  await prisma.auditLog
    .create({ data: { actorId: ctx.realUserId, action: 'task.create', entityType: 'task', entityId: String(taskId) } })
    .catch(() => undefined);

  return Response.json({ ok: true, taskId });
}
