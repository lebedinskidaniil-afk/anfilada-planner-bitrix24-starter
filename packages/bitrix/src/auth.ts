

import { BitrixError, BitrixTransportError } from './errors.js';

export interface BitrixAuthStrategy {
  readonly kind: 'webhook' | 'oauth';
  /** Полный URL метода. */
  buildUrl(method: string): string;
  /** Дополнительные параметры авторизации в теле запроса. */
  authParams(): Record<string, string>;
  /**
   * Обновить токен после `expired_token`.
   * Возвращает `true`, если обновление удалось и запрос стоит повторить.
   */
  refresh(): Promise<boolean>;
}

/* ------------------------------------------------------------------ */
/*  Вебхук                                                             */
/* ------------------------------------------------------------------ */

export class WebhookAuth implements BitrixAuthStrategy {
  readonly kind = 'webhook' as const;
  private readonly base: string;

  /**
   * @param webhookUrl Полный URL вида
   *   `https://portal.example.com/rest/123/токен/` (слэш на конце не обязателен).
   */
  constructor(webhookUrl: string) {
    const trimmed = webhookUrl.trim();
    if (!/^https?:\/\/[^/]+\/rest\/\d+\/[^/]+/.test(trimmed)) {
      throw new Error(
        'BITRIX_WEBHOOK_URL должен иметь вид https://портал/rest/{userId}/{токен}/',
      );
    }
    this.base = trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  }

  buildUrl(method: string): string {
    return `${this.base}${method}.json`;
  }

  authParams(): Record<string, string> {
    return {}; // токен уже в пути URL
  }

  async refresh(): Promise<boolean> {
    return false; // вебхук не истекает — обновлять нечего
  }
}

/* ------------------------------------------------------------------ */
/*  OAuth локального приложения                                        */
/* ------------------------------------------------------------------ */

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Unix-время в миллисекундах, когда access_token станет недействителен. */
  expiresAt: number;
}

export interface OAuthStore {
  load(): Promise<OAuthTokens | null>;
  save(tokens: OAuthTokens): Promise<void>;
}

export interface OAuthAuthOptions {
  portalUrl: string;
  clientId: string;
  clientSecret: string;
  store: OAuthStore;

  oauthServerUrl?: string;
  fetchImpl?: typeof fetch;
}

export class OAuthAuth implements BitrixAuthStrategy {
  readonly kind = 'oauth' as const;
  private readonly portalUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly store: OAuthStore;
  private readonly oauthServerUrl: string;
  private readonly fetchImpl: typeof fetch;

  private cached: OAuthTokens | null = null;
  /** Чтобы параллельные запросы не обновляли токен наперегонки. */
  private refreshInFlight: Promise<boolean> | null = null;

  constructor(opts: OAuthAuthOptions) {
    this.portalUrl = opts.portalUrl.replace(/\/+$/, '');
    this.clientId = opts.clientId;
    this.clientSecret = opts.clientSecret;
    this.store = opts.store;
    this.oauthServerUrl = (opts.oauthServerUrl ?? this.portalUrl).replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  buildUrl(method: string): string {
    return `${this.portalUrl}/rest/${method}.json`;
  }

  authParams(): Record<string, string> {
    const token = this.cached?.accessToken;
    return token ? { auth: token } : {};
  }

  /** Загрузить токены из хранилища и обновить, если срок вышел. */
  async ensureToken(): Promise<void> {
    if (!this.cached) {
      this.cached = await this.store.load();
    }
    if (!this.cached) {
      throw new Error(
        'Локальное приложение не установлено: OAuth-токены не найдены. ' +
          'Установите приложение в Битриксе, чтобы получить доступ к placement.* и event.*',
      );
    }
    // Обновляем с запасом в минуту, чтобы не попасть в гонку с истечением
    if (Date.now() >= this.cached.expiresAt - 60_000) {
      await this.refresh();
    }
  }

  async refresh(): Promise<boolean> {
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = this.doRefresh().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async doRefresh(): Promise<boolean> {
    const current = this.cached ?? (await this.store.load());
    if (!current?.refreshToken) return false;

    const url = new URL(`${this.oauthServerUrl}/oauth/token/`);
    url.searchParams.set('grant_type', 'refresh_token');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('client_secret', this.clientSecret);
    url.searchParams.set('refresh_token', current.refreshToken);

    let payload: OAuthTokenResponse;
    try {
      const res = await this.fetchImpl(url, { method: 'GET' });
      payload = (await res.json()) as OAuthTokenResponse;
    } catch (cause) {
      throw new BitrixTransportError('oauth/token', cause);
    }

    if ('error' in payload && payload.error) {
      throw new BitrixError({
        method: 'oauth/token',
        code: payload.error,
        description: payload.error_description ?? '',
      });
    }
    if (!payload.access_token || !payload.refresh_token) {
      throw new BitrixError({
        method: 'oauth/token',
        code: 'INVALID_TOKEN_RESPONSE',
        description: 'OAuth-сервер не вернул access_token/refresh_token',
      });
    }

    const tokens: OAuthTokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    };
    this.cached = tokens;
    await this.store.save(tokens);
    return true;
  }
}

interface OAuthTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

/** Хранилище токенов в памяти — для тестов и разовых скриптов. */
export class InMemoryOAuthStore implements OAuthStore {
  private tokens: OAuthTokens | null;

  constructor(initial: OAuthTokens | null = null) {
    this.tokens = initial;
  }

  async load(): Promise<OAuthTokens | null> {
    return this.tokens;
  }

  async save(tokens: OAuthTokens): Promise<void> {
    this.tokens = tokens;
  }
}
