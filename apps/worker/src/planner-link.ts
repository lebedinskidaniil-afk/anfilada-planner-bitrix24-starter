/**
 * Ссылки планнера для сообщений бота.
 *
 * Если известна страница локального приложения (…/marketplace/app/<id>/),
 * ссылка открывает планнер ВНУТРИ Битрикса — это работает и на телефоне,
 * где у домена планнера нет cookie. Нужный раздел передаётся через
 * ?goto=<путь> — его разворачивает обработчик /api/bitrix/app и корневой
 * маршрутизатор веба. Страницу веб узнаёт сам (app.info при открытии)
 * и хранит в portal_config.appPage; BITRIX_APP_PAGE в .env — ручной
 * приоритетный способ задать её.
 */

import { prisma } from '@planner/db';

import { env } from './env.js';

let cache: { v: string | null; at: number } = { v: null, at: 0 };

async function appPage(): Promise<string | null> {
  if (env.BITRIX_APP_PAGE) return env.BITRIX_APP_PAGE;
  if (Date.now() - cache.at < 300_000) return cache.v;
  try {
    const pc = await prisma.portalConfig.findUnique({ where: { id: 1 }, select: { appPage: true } });
    cache = { v: pc?.appPage ?? null, at: Date.now() };
  } catch {
    /* базы нет — обычная ссылка на сайт */
  }
  return cache.v;
}

export async function plannerLink(path = '/day'): Promise<string> {
  const app = await appPage();
  if (app) return `${app}${app.includes('?') ? '&' : '?'}goto=${encodeURIComponent(path)}`;
  return `${env.APP_URL}${path}`;
}
