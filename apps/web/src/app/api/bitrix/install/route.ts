/**
 * Первоначальная установка локального приложения (указывается в поле
 * «Путь для первоначальной установки» при регистрации на портале).
 *
 * Портал вызывает его один раз: POST с токенами установившего администратора.
 * Мы сохраняем токены, помечаем приложение установленным и отвечаем
 * страницей с BX24.installFinish() — без этого вызова портал считает
 * установку незавершённой и не показывает приложение в меню.
 */

import { prisma } from '@planner/db';

import { parseBitrixPost, storeUserTokens, verifyTokenAndGetUser } from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

const FINISH_HTML = `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="utf-8"><title>Установка планнера</title></head>
<body>
  <p>Планнер установлен. Окно сейчас закроется…</p>
  <script src="//api.bitrix24.com/api/v1/"></script>
  <script>BX24.init(function(){ BX24.installFinish(); });</script>
</body>
</html>`;

export async function POST(req: Request): Promise<Response> {
  const auth = parseBitrixPost(await req.formData());
  if (!auth) {
    return new Response('Нет токенов в запросе установки', { status: 400 });
  }

  const user = await verifyTokenAndGetUser(auth.accessToken);
  if (!user) {
    return new Response('Токен не подтверждён порталом', { status: 403 });
  }

  await storeUserTokens(user, auth);
  await prisma.portalConfig.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      domain: process.env.BITRIX_PORTAL_DOMAIN ?? 'portal.example.com',
      appInstalled: true,
      appInstalledAt: new Date(),
    },
    update: { appInstalled: true, appInstalledAt: new Date() },
  });

  console.log(`[bitrix/install] приложение установлено пользователем #${user.id}`);
  return new Response(FINISH_HTML, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}
