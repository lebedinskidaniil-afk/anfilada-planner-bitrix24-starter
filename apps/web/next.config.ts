import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const config: NextConfig = {
  // Монорепозиторий: трассировка файлов от корня workspace, иначе
  // standalone-сборка не найдёт симлинки pnpm.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  devIndicators: false,

  // Заголовки безопасности (CSP frame-ancestors для встройки в Битрикс)
  // ставит краевой nginx — здесь их не дублируем, чтобы не разъехались.

  // Чат задач принимает вложения (фото с телефона — до ~10 МБ каждое).
  experimental: {
    serverActions: { bodySizeLimit: '25mb' },
  },

  // Workspace-пакеты поставляются исходниками (.ts) — Next должен их
  // транспилировать сам.
  transpilePackages: ['@planner/core', '@planner/bitrix', '@planner/db'],

  // Пакеты написаны в ESM-стиле с расширениями `./x.js` в импортах,
  // но файлы на диске — .ts: webpack должен проверять оба варианта.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};

export default config;
