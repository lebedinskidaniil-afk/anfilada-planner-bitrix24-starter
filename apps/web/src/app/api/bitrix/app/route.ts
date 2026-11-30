

import {
  createLoginTicket,
  createSession,
  discoverAppPage,
  parseBitrixPost,
  safeInternalPath,
  storeUserTokens,
  verifyTokenAndGetUser,
} from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const auth = parseBitrixPost(await req.formData());
  if (!auth) {
    return new Response('Нет токенов — обработчик должен открываться порталом', { status: 400 });
  }

  const user = await verifyTokenAndGetUser(auth.accessToken);
  if (!user) {
    return new Response('Токен не подтверждён порталом', { status: 403 });
  }

  await storeUserTokens(user, auth);
  // Страница приложения для ссылок бота — в фоне, вход не ждёт.
  void discoverAppPage(auth.accessToken);
  const cookie = await createSession(user.id, {
    inIframe: true,
    userAgent: req.headers.get('user-agent'),
  });

  console.log(`[bitrix/app] вход пользователя #${user.id} (${user.name} ${user.lastName})`);

  // 303: браузер повторит запрос как GET на главную уже с cookie.
  // Билет в query — страховка: если браузер выкинул стороннюю cookie
  // (iframe в строгом браузере), корень покажет кнопку first-party входа.
  // goto — deep-link из ссылок бота (?goto=/coordination на странице
  // приложения): портал пробрасывает query обработчику.
  const ticket = await createLoginTicket(user.id);
  const goto = safeInternalPath(new URL(req.url).searchParams.get('goto'));
  return new Response(null, {
    status: 303,
    headers: {
      Location: `/?bt=${ticket}${goto ? `&goto=${encodeURIComponent(goto)}` : ''}`,
      'Set-Cookie': cookie,
    },
  });
}

/**
 * Открытие без POST: мобильное приложение заходит GET'ом c APP_SID —
 * query сохраняем, корень по нему поднимет мобильный вход через JS SDK.
 */
export function GET(req: Request): Response {
  const { search } = new URL(req.url);
  return Response.redirect(
    new URL(`/${search}`, `https://${process.env.PLANNER_DOMAIN ?? 'planner.example.com'}`),
    302,
  );
}
