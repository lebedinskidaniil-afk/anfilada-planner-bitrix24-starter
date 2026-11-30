

export { BitrixClient, BATCH_MAX_COMMANDS } from './client.js';
export type {
  BatchResult,
  BitrixClientOptions,
  BitrixLogger,
  BitrixResponse,
  BitrixTimeInfo,
} from './client.js';

export {
  InMemoryOAuthStore,
  OAuthAuth,
  WebhookAuth,
} from './auth.js';
export type {
  BitrixAuthStrategy,
  OAuthAuthOptions,
  OAuthStore,
  OAuthTokens,
} from './auth.js';

export {
  BitrixBatchItemError,
  BitrixError,
  BitrixTransportError,
  isRetryable,
} from './errors.js';

export { RateLimiter, sleep } from './rate-limiter.js';
export type { RateLimiterOptions } from './rate-limiter.js';

export {
  buildBatchCommand,
  buildFormBody,
  buildQueryString,
  flattenParams,
} from './query.js';
export type { QueryParams, QueryValue } from './query.js';

export {
  formatCalendarDate,
  formatFilterDate,
  formatTaskDate,
  getUtcOffsetMinutes,
  getZonedParts,
  parseCalendarDate,
  parseTaskDate,
  zonedTimeToUtc,
} from './dates.js';
export type { DateParts } from './dates.js';

export * from './types.js';

export {
  TasksApi,
  TASK_SELECT_DEFAULT,
  TASK_SELECT_FULL,
  PRODUCTION_ENTITY_TYPE_ID,
  STRATEGY_ENTITY_TYPE_ID,
  parseCrmBindingId,
  crmTaskBinding,
  parseProductionObjectId,
} from './api/tasks.js';
export type { TaskFilter, TaskListOptions } from './api/tasks.js';

export { CrmApi } from './api/crm.js';
export type { CrmFieldMeta, CrmItem, CrmTimelineComment } from './api/crm.js';

export { DiskApi } from './api/disk.js';

export { CalendarApi } from './api/calendar.js';
export type { EventAddOptions, EventGetOptions } from './api/calendar.js';

export { UsersApi } from './api/users.js';
export { MessagingApi } from './api/messaging.js';

export { BotApi } from './api/bot.js';
export type {
  BotColor,
  BotCommandOptions,
  BotMessageOptions,
  BotRegisterOptions,
} from './api/bot.js';

/* ------------------------------------------------------------------ */
/*  Фасад                                                              */
/* ------------------------------------------------------------------ */

import { OAuthAuth, WebhookAuth, type OAuthStore } from './auth.js';
import { BitrixClient, type BitrixLogger } from './client.js';
import { BotApi } from './api/bot.js';
import { CalendarApi } from './api/calendar.js';
import { CrmApi } from './api/crm.js';
import { DiskApi } from './api/disk.js';
import { MessagingApi } from './api/messaging.js';
import { TasksApi } from './api/tasks.js';
import { UsersApi } from './api/users.js';

export interface BitrixFacadeOptions {
  botClientId?: string;
  rateLimitRps?: number;
  logger?: BitrixLogger;
  fetchImpl?: typeof fetch;
}

export class BitrixFacade {
  readonly client: BitrixClient;
  readonly tasks: TasksApi;
  readonly calendar: CalendarApi;
  readonly users: UsersApi;
  readonly messaging: MessagingApi;
  readonly crm: CrmApi;
  readonly disk: DiskApi;

  private readonly botClientId: string;
  private botApi: BotApi | null = null;

  constructor(client: BitrixClient, opts: BitrixFacadeOptions = {}) {
    this.client = client;
    this.tasks = new TasksApi(client);
    this.calendar = new CalendarApi(client);
    this.users = new UsersApi(client);
    this.messaging = new MessagingApi(client);
    this.crm = new CrmApi(client);
    this.disk = new DiskApi(client);
    this.botClientId = opts.botClientId ?? '';
  }

  /**
   * API бота.
   *
   * Отдельным геттером, потому что требует `botClientId` — при работе через
   * вебхук без него портал отвечает `CLIENT_ID_NOT_SPECIFIED`, и лучше
   * упасть с понятным сообщением в момент обращения, а не при старте.
   */
  get bot(): BotApi {
    this.botApi ??= new BotApi(this.client, this.botClientId);
    return this.botApi;
  }

  static fromWebhook(webhookUrl: string, opts: BitrixFacadeOptions = {}): BitrixFacade {
    const client = new BitrixClient({
      auth: new WebhookAuth(webhookUrl),
      rateLimit: { rps: opts.rateLimitRps ?? 2 },
      ...(opts.logger ? { logger: opts.logger } : {}),
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    });
    return new BitrixFacade(client, opts);
  }

  static fromOAuth(
    params: {
      portalUrl: string;
      clientId: string;
      clientSecret: string;
      store: OAuthStore;
      oauthServerUrl?: string;
    },
    opts: BitrixFacadeOptions = {},
  ): BitrixFacade {
    const client = new BitrixClient({
      auth: new OAuthAuth({
        portalUrl: params.portalUrl,
        clientId: params.clientId,
        clientSecret: params.clientSecret,
        store: params.store,
        ...(params.oauthServerUrl ? { oauthServerUrl: params.oauthServerUrl } : {}),
        ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      }),
      rateLimit: { rps: opts.rateLimitRps ?? 2 },
      ...(opts.logger ? { logger: opts.logger } : {}),
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    });
    return new BitrixFacade(client, opts);
  }
}
