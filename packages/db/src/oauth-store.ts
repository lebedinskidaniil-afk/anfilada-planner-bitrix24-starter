

import type { PrismaClient } from '../generated/client/index.js';
import { decryptSecret, encryptSecret } from './crypto.js';

/** Форма, которую ожидает `OAuthStore` из `@planner/bitrix`. */
export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export class PrismaOAuthStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly bitrixUserId: number,
  ) {}

  async load(): Promise<StoredTokens | null> {
    const row = await this.prisma.bitrixAuth.findUnique({
      where: { bitrixUserId: this.bitrixUserId },
    });
    if (!row) return null;

    try {
      return {
        accessToken: decryptSecret(row.accessToken),
        refreshToken: decryptSecret(row.refreshToken),
        expiresAt: row.expiresAt.getTime(),
      };
    } catch {
      // Ключ шифрования сменился или запись повреждена. Сообщаем «токенов
      // нет», чтобы вызывающий код попросил переустановить приложение,
      // а не падал на расшифровке.
      return null;
    }
  }

  async save(tokens: StoredTokens): Promise<void> {
    const data = {
      accessToken: encryptSecret(tokens.accessToken),
      refreshToken: encryptSecret(tokens.refreshToken),
      expiresAt: new Date(tokens.expiresAt),
      lastVerifiedAt: new Date(),
    };

    await this.prisma.bitrixAuth.upsert({
      where: { bitrixUserId: this.bitrixUserId },
      create: { bitrixUserId: this.bitrixUserId, ...data },
      update: data,
    });
  }

  async clear(): Promise<void> {
    await this.prisma.bitrixAuth
      .delete({ where: { bitrixUserId: this.bitrixUserId } })
      .catch(() => undefined);
  }
}

/**
 * ID пользователей, чьи токены у нас есть.
 *
 * Нужно воркеру, чтобы понимать, для кого он может писать в календарь, а для
 * кого придётся ограничиться сообщением от бота.
 */
export async function getAuthorizedUserIds(prisma: PrismaClient): Promise<number[]> {
  const rows = await prisma.bitrixAuth.findMany({
    select: { bitrixUserId: true },
  });
  return rows.map((r) => r.bitrixUserId);
}
