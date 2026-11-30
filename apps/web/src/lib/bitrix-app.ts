

import { prisma, PrismaOAuthStore, generateToken, hashToken } from '@planner/db';

const PORTAL = process.env.BITRIX_PORTAL_DOMAIN ?? 'portal.example.com';

/**
 * Внутренний путь для deep-link из Битрикса (?goto=/coordination):
 * только относительный путь внутри приложения — никакой возможности
 * увести пользователя на чужой домен через подделанную ссылку.
 */
export function safeInternalPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 200) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('..')) return null;
  return /^[\w\-./?=&%]+$/.test(raw) ? raw : null;
}

export interface BitrixPostAuth {
  accessToken: string;
  refreshToken: string;
  /** Миллисекунды эпохи. */
  expiresAt: number;
  memberId: string | null;
  placement: string | null;
}

export function parseBitrixPost(form: FormData): BitrixPostAuth | null {
  const accessToken = String(form.get('AUTH_ID') ?? '');
  const refreshToken = String(form.get('REFRESH_ID') ?? '');
  if (!accessToken || !refreshToken) return null;

  const expiresSec = Number(form.get('AUTH_EXPIRES') ?? 3600);
  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + (Number.isFinite(expiresSec) ? expiresSec : 3600) * 1000,
    memberId: form.get('member_id') ? String(form.get('member_id')) : null,
    placement: form.get('PLACEMENT') ? String(form.get('PLACEMENT')) : null,
  };
}

interface PortalUser {
  id: number;
  name: string;
  lastName: string;
  isAdmin: boolean;
  timeZone: string | null;
}

/** Проверка токена делом: спросить портал, чей он. */
export async function verifyTokenAndGetUser(accessToken: string): Promise<PortalUser | null> {
  const res = await fetch(
    `https://${PORTAL}/rest/user.current.json?auth=${encodeURIComponent(accessToken)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as {
    result?: { ID: string; NAME?: string; LAST_NAME?: string; ADMIN?: boolean; TIME_ZONE?: string };
    error?: string;
  };
  if (!body.result?.ID) return null;
  return {
    id: Number(body.result.ID),
    name: body.result.NAME ?? '',
    lastName: body.result.LAST_NAME ?? '',
    isAdmin: Boolean(body.result.ADMIN),
    timeZone: body.result.TIME_ZONE || null,
  };
}

/**
 * Автоопределение страницы приложения на портале (…/marketplace/app/<id>/):
 * спрашиваем app.info свежим токеном из открытия и запоминаем в
 * portal_config. Ссылки бота тогда ведут ВНУТРЬ Битрикса — и работают
 * на телефоне, где у домена планнера нет cookie. Ошибки глотаем:
 * вход важнее, страница обновится при следующем открытии.
 */
export async function discoverAppPage(accessToken: string): Promise<void> {
  try {
    const res = await fetch(
      `https://${PORTAL}/rest/app.info.json?auth=${encodeURIComponent(accessToken)}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return;
    const body = (await res.json()) as { result?: { ID?: number | string } };
    const id = Number(body.result?.ID);
    if (!Number.isInteger(id) || id <= 0) return;
    const appPage = `https://${PORTAL}/marketplace/app/${id}/`;
    const current = await prisma.portalConfig.findUnique({ where: { id: 1 }, select: { appPage: true } });
    if (current?.appPage === appPage) return;
    await prisma.portalConfig.upsert({
      where: { id: 1 },
      create: { id: 1, domain: PORTAL, appPage },
      update: { appPage },
    });
    console.log(`[bitrix/app] страница приложения: ${appPage}`);
  } catch {
    /* не мешаем входу */
  }
}

/**
 * Сохранить токены пользователя (шифруются в PrismaOAuthStore) и завести
 * страховочную запись пользователя, если синк его ещё не привёз.
 */
export async function storeUserTokens(user: PortalUser, auth: BitrixPostAuth): Promise<void> {
  await prisma.bitrixUser.upsert({
    where: { bitrixId: user.id },
    create: {
      bitrixId: user.id,
      name: user.name,
      lastName: user.lastName,
      ...(user.timeZone ? { timeZone: user.timeZone } : {}),
      isPortalAdmin: user.isAdmin,
    },
    update: { isPortalAdmin: user.isAdmin },
  });

  await new PrismaOAuthStore(prisma, user.id).save({
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresAt: auth.expiresAt,
  });

  if (auth.memberId) {
    await prisma.bitrixAuth.update({
      where: { bitrixUserId: user.id },
      data: { memberId: auth.memberId },
    });
  }
}

/* ------------------------------------------------------------------ */
/*  Сессии                                                             */
/* ------------------------------------------------------------------ */

const SESSION_COOKIE = 'planner_session';
const SESSION_DAYS = 30;

/**
 * Открыть сессию и вернуть готовый Set-Cookie.
 *
 * SameSite=None обязателен: приложение живёт в iframe чужого origin
 * (портала), и браузер иначе не отдаст cookie ни одному запросу.
 */
export async function createSessionWithToken(
  bitrixUserId: number,
  opts: { inIframe: boolean; userAgent?: string | null },
): Promise<{ token: string; cookie: string }> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await prisma.session.create({
    data: {
      bitrixUserId,
      tokenHash: hashToken(token),
      inIframe: opts.inIframe,
      userAgent: opts.userAgent ?? null,
      expiresAt,
    },
  });
  const cookie = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    `Max-Age=${SESSION_DAYS * 86_400}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    // CHIPS: современные Chrome/Edge блокируют сторонние cookies в iframe
    // портала, но партиционированные (изолированные под крышей crm.*)
    // разрешают. Без этого у части сотрудников вместо планнера — заглушка.
    'Partitioned',
  ].join('; ');
  return { token, cookie };
}

export async function createSession(
  bitrixUserId: number,
  opts: { inIframe: boolean; userAgent?: string | null },
): Promise<string> {
  return (await createSessionWithToken(bitrixUserId, opts)).cookie;
}

/* ------------------------------------------------------------------ */
/*  Одноразовые билеты входа                                            */
/* ------------------------------------------------------------------ */

const TICKET_TTL_MS = 2 * 60_000;

/**
 * Билет для обмена на сессию в first-party контексте: iframe и мобильный
 * webview Битрикса режут сторонние cookies, поэтому вход завершается
 * переходом верхнего окна на /api/bitrix/magic?t=<билет>.
 */
export async function createLoginTicket(bitrixUserId: number): Promise<string> {
  const token = generateToken();
  await prisma.loginTicket.create({
    data: {
      bitrixUserId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TICKET_TTL_MS),
    },
  });
  return token;
}

/** Обменять билет на пользователя. Билет одноразовый — сразу сжигается. */
export async function consumeLoginTicket(token: string): Promise<number | null> {
  if (!token) return null;
  const ticket = await prisma.loginTicket.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!ticket) return null;
  await prisma.loginTicket.delete({ where: { id: ticket.id } }).catch(() => undefined);
  // Заодно прибираем протухшие билеты — таблица не растёт.
  void prisma.loginTicket
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(() => undefined);
  if (ticket.expiresAt < new Date()) return null;
  return ticket.bitrixUserId;
}

/** Пользователь текущей сессии по cookie, либо null. */
export async function getSessionUserId(cookieValue: string | undefined): Promise<number | null> {
  if (!cookieValue) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(cookieValue) },
    select: { bitrixUserId: true, expiresAt: true, id: true },
  });
  if (!session || session.expiresAt < new Date()) return null;
  // lastSeenAt обновляем без ожидания — это телеметрия, не логика.
  void prisma.session
    .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined);
  return session.bitrixUserId;
}

export { SESSION_COOKIE };
