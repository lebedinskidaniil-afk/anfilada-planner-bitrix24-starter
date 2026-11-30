/**
 * Прокси вложений из Диска Битрикса: проверяем планнер-сессию, берём
 * DOWNLOAD_URL через disk.file.get и стримим содержимое. Сам DOWNLOAD_URL
 * наружу не отдаётся никогда — в нём зашит токен вебхука.
 */

import { userIdFromRequest } from '../../../../../lib/auth.js';
import { bitrixWeb } from '../../../../../lib/bitrix-web.js';

export const dynamic = 'force-dynamic';

interface DiskFile {
  ID: string | number;
  NAME?: string;
  DOWNLOAD_URL?: string;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  // cookie ИЛИ Authorization: Bearer — мобильная версия живёт без cookies.
  const userId = await userIdFromRequest(req);
  if (userId === null) return new Response('нет сессии', { status: 401 });

  const { id } = await params;
  const fileId = Number(id);
  if (!Number.isInteger(fileId) || fileId <= 0) {
    return new Response('неверный id', { status: 400 });
  }

  let file: DiskFile | null = null;
  try {
    const res = await bitrixWeb().client.call<DiskFile>('disk.file.get', { id: fileId });
    file = res.result ?? null;
  } catch {
    file = null;
  }
  if (!file?.DOWNLOAD_URL) return new Response('файл не найден', { status: 404 });

  const upstream = await fetch(file.DOWNLOAD_URL);
  if (!upstream.ok || !upstream.body) return new Response('файл недоступен', { status: 502 });

  const headers = new Headers();
  headers.set('content-type', upstream.headers.get('content-type') ?? 'application/octet-stream');
  const len = upstream.headers.get('content-length');
  if (len) headers.set('content-length', len);
  headers.set(
    'content-disposition',
    `inline; filename*=UTF-8''${encodeURIComponent(file.NAME ?? 'file')}`,
  );
  headers.set('cache-control', 'private, max-age=3600');
  return new Response(upstream.body, { headers });
}
