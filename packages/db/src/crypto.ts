/**
 * Шифрование токенов перед записью в БД.
 *
 * OAuth-токены Битрикса дают полный доступ к порталу от имени пользователя,
 * поэтому в базе они лежат только зашифрованными: дамп БД или доступ к
 * реплике сам по себе не должен давать доступ к CRM.
 *
 * AES-256-GCM: шифрование плюс встроенная проверка целостности — подменить
 * шифротекст незаметно не получится.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // рекомендованный размер nonce для GCM
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

let cachedKey: Buffer | null = null;

/**
 * Ключ шифрования из окружения.
 *
 * Принимаем 64 hex-символа (32 байта). Если передана строка другой длины,
 * сворачиваем её в 32 байта через SHA-256 — чтобы разработческий запуск не
 * падал, но в production ключ должен быть сгенерирован `openssl rand -hex 32`.
 */
function getKey(): Buffer {
  if (cachedKey) return cachedKey;

  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY не задан. Сгенерируйте: openssl rand -hex 32',
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    cachedKey = Buffer.from(raw, 'hex');
  } else {
    cachedKey = createHash('sha256').update(raw, 'utf8').digest();
  }

  if (cachedKey.length !== KEY_LENGTH) {
    throw new Error('TOKEN_ENCRYPTION_KEY: не удалось получить 32-байтовый ключ');
  }
  return cachedKey;
}

/** Сбросить кэш ключа — для тестов, меняющих окружение. */
export function resetKeyCache(): void {
  cachedKey = null;
}

/**
 * Зашифровать строку.
 *
 * Формат результата: `v1:<iv>:<tag>:<ciphertext>` в base64url. Версия в
 * префиксе нужна, чтобы при смене алгоритма старые записи можно было
 * прочитать и перешифровать, а не потерять.
 */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

/** Расшифровать строку, созданную `encryptSecret`. */
export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Неизвестный формат зашифрованного значения');
  }
  const [, ivB64, tagB64, dataB64] = parts;

  const decipher = createDecipheriv(
    ALGORITHM,
    getKey(),
    Buffer.from(ivB64!, 'base64url'),
    { authTagLength: AUTH_TAG_LENGTH },
  );
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64url'));

  return Buffer.concat([
    decipher.update(Buffer.from(dataB64!, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/* ------------------------------------------------------------------ */
/*  Хэширование токенов сессий и MCP                                   */
/* ------------------------------------------------------------------ */

/**
 * Хэш токена для хранения.
 *
 * Токены сессий и MCP в БД не нужны в открытом виде — достаточно сравнивать
 * хэши. SHA-256 здесь уместен (в отличие от паролей): токен — случайные
 * 32 байта, перебор по словарю невозможен, а скорость важна, потому что
 * проверка идёт на каждом запросе.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('base64url');
}

/** Случайный токен, пригодный для URL. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Сравнение хэшей за постоянное время — защита от атак по таймингу. */
export function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** PKCE: проверка `code_verifier` против `code_challenge` (метод S256). */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  const computed = createHash('sha256').update(verifier, 'utf8').digest('base64url');
  return safeCompare(computed, challenge);
}
