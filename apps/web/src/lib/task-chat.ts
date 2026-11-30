/**
 * Чат задачи — общее ядро десктопного окна задачи и мобильного API.
 *
 * Чтение: слияние комментариев портала (видимых через REST) с нашей
 * таблицей comment — у свежесозданных задач коробка не отдаёт комментарии,
 * пока нет форумного топика, локальная копия закрывает дыру.
 * Отправка: файлы в Диск Битрикса, комментарий легаси-методом
 * task.comment.add (единственный видимый на этой коробке), копия у нас.
 */

import { prisma, type Prisma } from '@planner/db';
import { toInt, type BitrixChecklistItem } from '@planner/bitrix';

import { bitrixAsUser, bitrixWeb, bitrixWebhookOwnerId } from './bitrix-web.js';

export interface CommentAttachment {
  diskId: number;
  name: string;
  size: number;
  contentType: string;
}

export interface TaskChatMessage {
  key: string;
  authorId: number | null;
  authorName: string;
  /** ISO-строка или null, если портал не дал даты. */
  at: string | null;
  text: string;
  attachments: CommentAttachment[];
}

/** BB-код → текст с переносами; подпись «[B]Имя:[/B]» из вебхук-фолбэка убираем. */
export function bbToText(s: string): string {
  return s
    .replace(/^\[B\][^[]*:\[\/B\]\n/, '')
    .replace(/\[\/?(B|I|U)\]/gi, '')
    .replace(/\[URL=[^\]]*\]/gi, '')
    .replace(/\[\/URL\]/gi, '')
    .trim();
}

export interface TaskChatData {
  messages: TaskChatMessage[];
  checklist: BitrixChecklistItem[];
  liveError: string | null;
}

export async function taskChatData(taskId: number): Promise<TaskChatData> {
  const [localComments, people] = await Promise.all([
    prisma.comment.findMany({
      where: { bitrixTaskId: taskId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));

  let bitrixComments: Array<{ ID: unknown; AUTHOR_ID: unknown; AUTHOR_NAME?: string; POST_DATE?: string; POST_MESSAGE?: string }> = [];
  let checklist: BitrixChecklistItem[] = [];
  let liveError: string | null = null;
  try {
    const [c, task] = await Promise.all([
      bitrixWeb().tasks.listComments(taskId),
      bitrixWeb().tasks.get(taskId),
    ]);
    bitrixComments = c;
    checklist = task?.checklist ?? [];
  } catch (err) {
    liveError = (err as Error).message;
  }

  const localByBitrixId = new Map(
    localComments.filter((c) => c.bitrixCommentId).map((c) => [c.bitrixCommentId!, c]),
  );
  const used = new Set<string>();
  const messages: TaskChatMessage[] = [];

  const fromLocal = (local: (typeof localComments)[number]): TaskChatMessage => ({
    key: `l-${local.id}`,
    authorId: local.authorId,
    authorName: personName.get(local.authorId) ?? `#${local.authorId}`,
    at: local.createdAt.toISOString(),
    text: local.body,
    attachments: (local.attachments as CommentAttachment[] | null) ?? [],
  });

  for (const c of bitrixComments) {
    const local = localByBitrixId.get(toInt(c.ID));
    if (local) {
      used.add(local.id);
      messages.push(fromLocal(local));
    } else {
      const authorId = toInt(c.AUTHOR_ID);
      const at = c.POST_DATE ? new Date(c.POST_DATE) : null;
      messages.push({
        key: `b-${c.ID}`,
        authorId: authorId || null,
        authorName: c.AUTHOR_NAME ?? personName.get(authorId) ?? `#${authorId}`,
        at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
        text: bbToText(c.POST_MESSAGE ?? ''),
        attachments: [],
      });
    }
  }
  for (const local of localComments) {
    if (used.has(local.id)) continue;
    if (local.bitrixCommentId && bitrixComments.length > 0) {
      // Портал уже отдаёт топик, но этого id в списке нет — комментарий
      // удалили в Битриксе; локальную копию не показываем.
      continue;
    }
    messages.push(fromLocal(local));
  }
  messages.sort((a, b) => (a.at ? Date.parse(a.at) : 0) - (b.at ? Date.parse(b.at) : 0));

  return { messages, checklist, liveError };
}

/* ------------------------------------------------------------------ */
/*  Отправка                                                           */
/* ------------------------------------------------------------------ */

export interface ChatFile {
  name: string;
  contentType: string;
  data: Buffer;
}

const MAX_ATTACHMENTS = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * Сообщение в чат задачи от имени authorId: файлы → Диск, комментарий →
 * легаси task.comment.add (через OAuth-токен автора, фолбэк вебхук с
 * подписью), файлы → карточка задачи, локальная копия → comment.
 */
export async function sendTaskChatMessage(
  authorId: number,
  taskId: number,
  text: string,
  files: ChatFile[] = [],
): Promise<void> {
  const clean = files.filter((f) => f.data.length > 0 && f.data.length <= MAX_FILE_BYTES).slice(0, MAX_ATTACHMENTS);
  if (!text && clean.length === 0) return;

  // 1) Файлы → папка «Планнер — вложения» в Диске.
  const attachments: CommentAttachment[] = [];
  const webhookOwner = bitrixWebhookOwnerId();
  if (clean.length > 0) {
    if (!webhookOwner) throw new Error('Не удалось определить владельца вебхука Диска.');
    const disk = bitrixWeb().disk;
    const root = await disk.userStorageRoot(webhookOwner);
    if (root) {
      const folder = await disk.ensureSubfolder(root, 'Планнер — вложения');
      for (const f of clean) {
        const name = f.name || 'файл';
        const diskId = await disk.uploadFile(folder, name, f.data.toString('base64'));
        attachments.push({
          diskId,
          name,
          size: f.data.length,
          contentType: f.contentType || 'application/octet-stream',
        });
      }
    }
  }

  // 2) Комментарий в Битрикс — ТОЛЬКО легаси-методом task.comment.add
  //    AUTHOR_ID легаси игнорирует,
  //    поэтому сперва пробуем токен самого автора.
  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: authorId },
    select: { name: true, lastName: true },
  });
  const fileNote =
    attachments.length > 0
      ? `${text ? '\n' : ''}📎 ${attachments.map((a) => a.name).join(', ')} — файл${attachments.length > 1 ? 'ы' : ''} в карточке задачи`
      : '';
  const bodyFor = (signed: boolean) =>
    (signed && me && authorId !== webhookOwner ? `[B]${me.name} ${me.lastName}:[/B]\n` : '') + text + fileNote;

  let bitrixCommentId: number | null = null;
  try {
    const asUser = await bitrixAsUser(authorId);
    if (asUser) {
      const res = await asUser.client.call<number | string>('task.comment.add', {
        TASK_ID: taskId,
        TEXT: bodyFor(false),
      });
      bitrixCommentId = Number(res.result) || null;
    }
  } catch {
    // Токен автора протух/без прав — ниже запасной путь через вебхук.
  }
  if (bitrixCommentId === null) {
    try {
      const res = await bitrixWeb().client.call<number | string>('task.comment.add', {
        TASK_ID: taskId,
        TEXT: bodyFor(true),
      });
      bitrixCommentId = Number(res.result) || null;
    } catch {
      // Портал недоступен — сообщение останется локальным, чат не ломаем.
    }
  }

  // 2б) Файлы — в раздел «Файлы» карточки задачи (вложения к самим
  //     комментариям коробка через REST не принимает).
  if (attachments.length > 0) {
    try {
      const live = (await bitrixWeb().tasks.get(taskId, ['ID', 'UF_TASK_WEBDAV_FILES'])) as
        | (Record<string, unknown> & { ufTaskWebdavFiles?: Array<number | string> })
        | null;
      const current = Array.isArray(live?.ufTaskWebdavFiles) ? live.ufTaskWebdavFiles : [];
      await bitrixWeb().tasks.update(taskId, {
        UF_TASK_WEBDAV_FILES: [...current, ...attachments.map((a) => `n${a.diskId}`)],
      });
    } catch {
      // Файлы уже в Диске и видны в чате планнера — не критично.
    }
  }

  // 3) Локальная копия — источник правды для отображения чата.
  await prisma.comment.create({
    data: {
      authorId,
      target: 'TASK',
      targetId: String(taskId),
      body: text,
      bitrixCommentId,
      bitrixTaskId: taskId,
      syncState: bitrixCommentId ? 'SYNCED' : 'LOCAL_ONLY',
      ...(attachments.length > 0
        ? { attachments: attachments as unknown as Prisma.InputJsonValue }
        : {}),
    },
  });
  await prisma.taskMirror
    .update({ where: { bitrixId: taskId }, data: { commentsCount: { increment: 1 } } })
    .catch(() => undefined);
}
