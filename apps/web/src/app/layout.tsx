/**
 * Корневой layout: русская локаль, брутальная тема, шрифты из токенов.
 *
 * Шрифты подключаются через next/font — они же переменные
 * --font-unbounded / --font-plex-sans / --font-plex-mono, на которые
 * ссылается tokens.css. Без этого display-шрифт тихо падал бы в fallback.
 */

import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Unbounded } from 'next/font/google';

import '../styles/tokens.css';
import '../styles/globals.css';

const unbounded = Unbounded({
  subsets: ['cyrillic', 'latin'],
  variable: '--font-unbounded',
});

const plexSans = IBM_Plex_Sans({
  weight: ['400', '500', '600', '700'],
  subsets: ['cyrillic', 'latin'],
  variable: '--font-plex-sans',
});

const plexMono = IBM_Plex_Mono({
  weight: ['400', '500', '700'],
  subsets: ['cyrillic', 'latin'],
  variable: '--font-plex-mono',
});

export const metadata: Metadata = {
  title: 'Планнер',
  description: 'Планнер исполнительного директора, встроенный в Битрикс24',
  robots: { index: false, follow: false },
  icons: {
    // Инлайн-эмодзи вместо файла: без лишнего запроса и бинарника в репо.
    icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🗓️</text></svg>',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f2eee3',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="ru"
      data-theme="brutal"
      className={`${unbounded.variable} ${plexSans.variable} ${plexMono.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
