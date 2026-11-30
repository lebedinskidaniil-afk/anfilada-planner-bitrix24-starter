/**
 * Обмен одноразового билета на ТОКЕН сессии (для мобильной оболочки
 * внутри iframe, где cookie не живёт): десктопный POST-обработчик кладёт
 * билет в редирект /?bt=… → корень уводит в /m?s=… → оболочка меняет
 * билет здесь и работает по Authorization: Bearer, не покидая Битрикс.
 */

import { consumeLoginTicket, createSessionWithToken } from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { t?: string } | null;
  const userId = await consumeLoginTicket(String(body?.t ?? ''));
  if (!userId) return Response.json({ error: 'билет недействителен' }, { status: 403 });

  const { token, cookie } = await createSessionWithToken(userId, {
    inIframe: true,
    userAgent: req.headers.get('user-agent'),
  });
  return new Response(JSON.stringify({ ok: true, sessionToken: token }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'Set-Cookie': cookie },
  });
}
