/** Мобильное API: сообщение в чат задачи (текст + файлы/фото). */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../../../lib/auth.js';
import { sendTaskChatMessage, type ChatFile } from '../../../../../../lib/task-chat.js';

export const dynamic = 'force-dynamic';

export async function POST(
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

  const fd = await req.formData().catch(() => null);
  if (!fd) return Response.json({ error: 'нужна multipart-форма' }, { status: 400 });
  const text = String(fd.get('text') ?? '').trim();
  const rawFiles = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!text && rawFiles.length === 0) return Response.json({ error: 'пустое сообщение' }, { status: 400 });

  const files: ChatFile[] = await Promise.all(
    rawFiles.map(async (f) => ({
      name: f.name || 'файл',
      contentType: f.type || 'application/octet-stream',
      data: Buffer.from(await f.arrayBuffer()),
    })),
  );

  // Автор — настоящий человек, даже в режиме делегирования.
  await sendTaskChatMessage(ctx.realUserId, taskId, text, files);
  await prisma.auditLog
    .create({ data: { actorId: ctx.realUserId, action: 'task.comment', entityType: 'task', entityId: String(taskId) } })
    .catch(() => undefined);

  return Response.json({ ok: true });
}
