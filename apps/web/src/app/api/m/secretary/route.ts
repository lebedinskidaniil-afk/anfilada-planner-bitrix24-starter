/** Мобильное API: чат с ИИ-секретарём (история в secretary_message). */

import { mobileContext } from '../../../../lib/auth.js';
import { readSecretaryHistory, sendSecretaryMessage } from '../../../../lib/secretary-chat.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  return Response.json({ messages: await readSecretaryHistory(ctx.userId) });
}

export async function POST(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { text?: string } | null;
  const q = String(body?.text ?? '').trim();
  if (!q) return Response.json({ error: 'пустой вопрос' }, { status: 400 });

  return Response.json({ answer: await sendSecretaryMessage(ctx.userId, q) });
}
