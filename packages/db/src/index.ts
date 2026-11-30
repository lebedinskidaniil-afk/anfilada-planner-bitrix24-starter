/**
 * Доступ к базе данных планнера.
 *
 * Отдаёт singleton Prisma-клиента и хранилище OAuth-токенов, которое
 * шифрует их при записи.
 */

import { PrismaClient } from '../generated/client/index.js';

export * from '../generated/client/index.js';
export {
  decryptSecret,
  encryptSecret,
  generateToken,
  hashToken,
  resetKeyCache,
  safeCompare,
  verifyPkceS256,
} from './crypto.js';
export { PrismaOAuthStore, getAuthorizedUserIds } from './oauth-store.js';
export * from './day-report.js';
export * from './coordination-week-report.js';

/* ------------------------------------------------------------------ */
/*  Singleton                                                          */
/* ------------------------------------------------------------------ */

declare global {
  // eslint-disable-next-line no-var
  var __plannerPrisma: PrismaClient | undefined;
}

function createClient(): PrismaClient {
  return new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? [{ emit: 'stdout', level: 'warn' }, { emit: 'stdout', level: 'error' }]
        : [{ emit: 'stdout', level: 'error' }],
  });
}

/**
 * Единственный экземпляр на процесс.
 *
 * В dev-режиме Next.js перезагружает модули на каждое изменение, и без
 * кэша в globalThis каждый перезапуск открывал бы новый пул соединений,
 * пока Postgres не откажет по лимиту.
 */
export const prisma: PrismaClient = globalThis.__plannerPrisma ?? createClient();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__plannerPrisma = prisma;
}
