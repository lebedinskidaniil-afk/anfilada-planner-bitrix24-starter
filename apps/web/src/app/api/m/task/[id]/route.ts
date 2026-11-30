/** Мобильное API: окно задачи — инфо + чат (слияние с порталом). */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../../lib/auth.js';
import { fmtTime } from '../../../../../lib/msk.js';
import { taskChatData } from '../../../../../lib/task-chat.js';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<number, string> = {
  1: 'новая', 2: 'ждёт выполнения', 3: 'в работе', 4: 'ждёт контроля', 5: 'завершена', 6: 'отложена', 7: 'отклонена',
};

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const { id } = await params;
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) {
    return Response.json({ error: 'неверный id' }, { status: 400 });
  }

  const [mirror, people, chat] = await Promise.all([
    prisma.taskMirror.findUnique({
      where: { bitrixId: taskId },
      include: { responsible: { select: { name: true, lastName: true } } },
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
    taskChatData(taskId),
  ]);
  if (!mirror) return Response.json({ error: 'нет такой задачи' }, { status: 404 });
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));

  const done = mirror.status === 5;
  return Response.json({
    me: ctx.realUserId,
    task: {
      id: mirror.bitrixId,
      title: mirror.title,
      description: mirror.description,
      status: mirror.status,
      statusLabel: STATUS_LABEL[mirror.status] ?? String(mirror.status),
      done,
      deadline: mirror.deadline?.toISOString() ?? null,
      deadlineTime: mirror.deadline ? fmtTime(mirror.deadline) : null,
      overdue: !done && mirror.deadline !== null && mirror.deadline < new Date(),
      responsible: mirror.responsible
        ? `${mirror.responsible.name} ${mirror.responsible.lastName}`
        : null,
      responsibleId: mirror.responsibleId,
      creator: mirror.createdById ? (personName.get(mirror.createdById) ?? null) : null,
      accomplices: mirror.accompliceIds.map((a) => personName.get(a) ?? `#${a}`),
      accompliceIds: mirror.accompliceIds,
    },
    chat: {
      liveError: chat.liveError,
      messages: chat.messages,
      checklist: chat.checklist.map((c) => ({
        title: c.TITLE,
        done: c.IS_COMPLETE === 'Y',
      })),
    },
  });
}
