/**
 * Корень: публичная заглушка + маршрутизатор входов.
 *
 * - Живая cookie-сессия → полная версия (/day).
 * - Открыто из оболочки Битрикса (APP_SID/DOMAIN — мобильное приложение
 *   или iframe без POST) → мобильная версия /m: она добывает токен через
 *   сам Битрикс и живёт без cookies, НЕ выходя из приложения.
 * - ?bt=<билет> (десктопный iframe, браузер выкинул стороннюю cookie) →
 *   /m?s=<билет>: оболочка меняет билет на токен и работает в iframe.
 * - Иначе — заглушка (домен публичный, наружу ничего не показываем).
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { getSessionUserId, safeInternalPath, SESSION_COOKIE } from '../lib/bitrix-app.js';

export const dynamic = 'force-dynamic';

export default async function RootPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;

  // Оболочка Битрикса (APP_SID в query — так открывает ТОЛЬКО мобильное
  // приложение; десктопный iframe приходит POST'ом в обработчик) —
  // мобильная версия, раньше проверки cookie.
  if (sp.APP_SID || sp.DOMAIN) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (typeof v === 'string') qs.set(k, v);
    }
    redirect(`/m?${qs.toString()}`);
  }

  // Живая cookie — полная версия. Проверка РАНЬШЕ ветки билета: билет
  // в query есть у всех заходов из десктопного iframe, он лишь страховка
  // на случай, когда браузер выкинул cookie. goto — deep-link из ссылок
  // бота (валидируется: только внутренний путь).
  const goto = safeInternalPath(typeof sp.goto === 'string' ? sp.goto : null);
  const cookieStore = await cookies();
  const userId = await getSessionUserId(cookieStore.get(SESSION_COOKIE)?.value);
  if (userId !== null) redirect(goto ?? '/day');

  // Cookie не прижилась, но есть одноразовый билет: телефон/узкий экран —
  // в мобильную оболочку; десктоп — кнопка полной версии верхним окном
  // (мобилке на десктопе не место).
  const bt = typeof sp.bt === 'string' ? sp.bt : undefined;
  if (bt) {
    const safeBt = encodeURIComponent(bt);
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-6">
        <h1 style={{ fontFamily: 'var(--font-display)' }} className="text-3xl font-bold">
          Планнер
        </h1>
        <p className="text-sm opacity-70">
          Браузер не сохранил cookie во встроенном окне — откроем планнер отдельно:
        </p>
        <a
          id="open-full"
          href={`/api/bitrix/magic?t=${safeBt}${goto ? `&goto=${encodeURIComponent(goto)}` : ''}`}
          target="_top"
          className="brutal-press block p-4 text-center text-lg font-bold"
          style={{
            border: 'var(--border-width) solid var(--color-border)',
            background: 'var(--color-meeting)',
            boxShadow: 'var(--shadow)',
          }}
        >
          → Открыть планнер
        </a>
        <script
          dangerouslySetInnerHTML={{
            __html: `if (Math.min(window.innerWidth, window.screen.width) < 900) location.replace('/m?s=${safeBt}');`,
          }}
        />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-6">
      <h1 style={{ fontFamily: 'var(--font-display)' }} className="text-3xl font-bold">
        Планнер
      </h1>
      <p className="text-sm opacity-70">
        Сервис работает. Вход — через Битрикс24: откройте «Планнер» в меню портала.
      </p>
    </main>
  );
}
