/**
 * Вход из МОБИЛЬНОГО приложения Битрикс24.
 *
 * Мобильный шелл открывает приложение GET-запросом с APP_SID (без POST
 * с AUTH_ID, как на десктопе); токен достаёт страница через JS SDK
 * (BX24.getAuth) и шлёт сюда. Проверка та же, что у встройки: токен
 * должен работать против портала — чужой или выдуманный отвергнется.
 */

import {
  createSessionWithToken,
  discoverAppPage,
  storeUserTokens,
  verifyTokenAndGetUser,
} from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number | string;
    member_id?: string;
  } | null;
  const accessToken = body?.access_token;
  if (!accessToken) return Response.json({ error: 'нет access_token' }, { status: 400 });

  const user = await verifyTokenAndGetUser(accessToken);
  if (!user) return Response.json({ error: 'токен не подтверждён порталом' }, { status: 403 });

  // Страница приложения для ссылок бота — в фоне, вход не ждёт.
  void discoverAppPage(accessToken);

  // refresh-токен мобильный SDK выдаёт не всегда — сессию заводим в любом
  // случае, а пару токенов сохраняем, только если она полная.
  if (body?.refresh_token) {
    await storeUserTokens(user, {
      accessToken,
      refreshToken: body.refresh_token,
      expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
      memberId: body.member_id ?? null,
      placement: 'MOBILE',
    });
  }

  // Токен сессии уходит в ответе: мобильная оболочка хранит его в
  // sessionStorage и ходит с заголовком Authorization — webview Битрикса
  // режет сторонние cookies, из приложения никто не выходит.
  const { token, cookie } = await createSessionWithToken(user.id, {
    inIframe: true,
    userAgent: req.headers.get('user-agent'),
  });
  console.log(`[bitrix/mobile-auth] вход пользователя #${user.id} (${user.name} ${user.lastName})`);

  return new Response(JSON.stringify({ ok: true, sessionToken: token }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'Set-Cookie': cookie },
  });
}
