/**
 * Обмен одноразового билета на cookie-сессию.
 *
 * Сюда переходит ВЕРХНЕЕ окно (target=_top из iframe или кнопка в
 * мобильном мосте) — контекст first-party, cookie ставится даже там,
 * где сторонние запрещены (мобильный webview Битрикса, строгие браузеры).
 */

import { consumeLoginTicket, createSession, safeInternalPath } from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const token = url.searchParams.get('t') ?? '';
  const userId = await consumeLoginTicket(token);
  if (!userId) {
    // Билет протух или уже использован — назад в заглушку.
    return new Response(null, { status: 303, headers: { Location: '/' } });
  }

  const cookie = await createSession(userId, {
    inIframe: false,
    userAgent: req.headers.get('user-agent'),
  });
  console.log(`[bitrix/magic] first-party вход пользователя #${userId}`);
  const goto = safeInternalPath(url.searchParams.get('goto'));
  return new Response(null, {
    status: 303,
    headers: { Location: goto ?? '/day', 'Set-Cookie': cookie },
  });
}
