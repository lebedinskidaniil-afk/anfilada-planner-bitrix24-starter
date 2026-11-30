/** Жива ли cookie-сессия — мост проверяет, сохранил ли webview cookie. */

import { cookies } from 'next/headers';

import { getSessionUserId, SESSION_COOKIE } from '../../../../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const store = await cookies();
  const userId = await getSessionUserId(store.get(SESSION_COOKIE)?.value);
  return Response.json({ ok: userId !== null });
}
