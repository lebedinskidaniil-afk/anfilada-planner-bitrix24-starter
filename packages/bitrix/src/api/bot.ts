

import type { BitrixClient } from '../client.js';
import type { BitrixBot, BotKeyboardButton } from '../types.js';

export interface BotRegisterOptions {
  /** Символьный код бота, уникальный на портале. */
  code: string;
  /** URL обработчика событий бота. Должен быть публичным HTTPS. */
  eventHandlerUrl: string;
  name: string;
  workPosition?: string;
  /** base64 изображения или URL. */
  photo?: string;
  color?: BotColor;
  /** `B` — обычный бот, `S` — супервайзер, `H` — скрытый. */
  type?: 'B' | 'S' | 'H';
  /** Участие в открытых линиях. */
  openline?: boolean;
}

export type BotColor =
  | 'RED'
  | 'GREEN'
  | 'MINT'
  | 'LIGHT_BLUE'
  | 'DARK_BLUE'
  | 'PURPLE'
  | 'AQUA'
  | 'PINK'
  | 'LIME'
  | 'BROWN'
  | 'AZURE'
  | 'KHAKI'
  | 'SAND'
  | 'MARENGO'
  | 'GRAY'
  | 'GRAPHITE';

export interface BotMessageOptions {
  /** ID диалога: `число` — личка с пользователем, `chatNN` — чат. */
  dialogId: string | number;
  message: string;
  keyboard?: BotKeyboardButton[];
  attach?: unknown;
  /** Меню по правому клику на сообщении. */
  menu?: Array<{ TEXT: string; COMMAND?: string; COMMAND_PARAMS?: string; LINK?: string }>;
  /** `Y` — скрыть системное «бот печатает». */
  system?: boolean;
  urlPreview?: boolean;
}

export interface BotCommandOptions {
  botId: number;
  /** Команда без слэша: `план`, `задачи`. */
  command: string;
  commandHandlerUrl: string;
  /** Подсказки в интерфейсе чата. */
  title?: string;
  params?: string;
  /** `Y` — команда видна в списке подсказок. */
  hidden?: boolean;
  extranetSupport?: boolean;
}

export class BotApi {
  /**
   * @param clientId Собственный идентификатор для `imbot.*` через вебхук.
   *   Обязателен — см. комментарий к модулю. При OAuth не нужен, но передавать
   *   его безопасно: портал игнорирует лишний параметр.
   */
  constructor(
    private readonly client: BitrixClient,
    private readonly clientId: string,
  ) {
    if (client.authKind === 'webhook' && !clientId) {
      throw new Error(
        'Для imbot.* через вебхук обязателен CLIENT_ID. ' +
          'Задайте BITRIX_BOT_CLIENT_ID в окружении.',
      );
    }
  }

  /** Подмешать CLIENT_ID во все вызовы imbot.*. */
  private withClientId(params: Record<string, unknown>): Record<string, unknown> {
    return this.clientId ? { ...params, CLIENT_ID: this.clientId } : params;
  }

  /* -------------------------- Жизненный цикл ----------------------- */

  /** Зарегистрировать бота. Возвращает его ID на портале. */
  async register(opts: BotRegisterOptions): Promise<number> {
    const res = await this.client.call<number | string>(
      'imbot.register',
      this.withClientId({
        CODE: opts.code,
        TYPE: opts.type ?? 'B',
        EVENT_HANDLER: opts.eventHandlerUrl,
        OPENLINE: opts.openline ? 'Y' : 'N',
        PROPERTIES: {
          NAME: opts.name,
          ...(opts.workPosition ? { WORK_POSITION: opts.workPosition } : {}),
          ...(opts.color ? { COLOR: opts.color } : {}),
          ...(opts.photo ? { PERSONAL_PHOTO: opts.photo } : {}),
        },
      }),
    );
    return Number(res.result);
  }

  async update(botId: number, properties: Record<string, unknown>): Promise<boolean> {
    const res = await this.client.call<boolean>(
      'imbot.update',
      this.withClientId({ BOT_ID: botId, FIELDS: { PROPERTIES: properties } }),
    );
    return Boolean(res.result);
  }

  async unregister(botId: number): Promise<boolean> {
    const res = await this.client.call<boolean>(
      'imbot.unregister',
      this.withClientId({ BOT_ID: botId }),
    );
    return Boolean(res.result);
  }


  async list(): Promise<BitrixBot[]> {
    const res = await this.client.call<Record<string, BitrixBot> | BitrixBot[]>(
      'imbot.bot.list',
      this.withClientId({}),
    );
    const result = res.result;
    if (Array.isArray(result)) return result;
    return Object.values(result ?? {});
  }

  /** Найти своего бота по коду — идемпотентная регистрация. */
  async findByCode(code: string): Promise<BitrixBot | null> {
    const bots = await this.list();
    return bots.find((b) => b.CODE === code) ?? null;
  }

  /**
   * Зарегистрировать бота, если его ещё нет.
   *
   * Повторная регистрация с тем же CODE даёт ошибку, поэтому при установке
   * приложения всегда идём через этот метод.
   */
  async ensureRegistered(opts: BotRegisterOptions): Promise<{ botId: number; created: boolean }> {
    const existing = await this.findByCode(opts.code);
    if (existing) return { botId: existing.ID, created: false };
    const botId = await this.register(opts);
    return { botId, created: true };
  }

  /* ---------------------------- Сообщения -------------------------- */

  /** Отправить сообщение от имени бота. Возвращает ID сообщения. */
  async sendMessage(botId: number, opts: BotMessageOptions): Promise<number> {
    const params: Record<string, unknown> = {
      BOT_ID: botId,
      DIALOG_ID: opts.dialogId,
      MESSAGE: opts.message,
    };
    if (opts.keyboard?.length) params.KEYBOARD = opts.keyboard;
    if (opts.menu?.length) params.MENU = opts.menu;
    if (opts.attach) params.ATTACH = opts.attach;
    if (opts.system !== undefined) params.SYSTEM = opts.system ? 'Y' : 'N';
    if (opts.urlPreview !== undefined) params.URL_PREVIEW = opts.urlPreview ? 'Y' : 'N';

    const res = await this.client.call<number | string>(
      'imbot.message.add',
      this.withClientId(params),
    );
    return Number(res.result);
  }


  async updateMessage(
    botId: number,
    messageId: number,
    message: string,
    opts: { keyboard?: BotKeyboardButton[] | false } = {},
  ): Promise<boolean> {
    const params: Record<string, unknown> = {
      BOT_ID: botId,
      MESSAGE_ID: messageId,
      MESSAGE: message,
    };
    // `KEYBOARD: 'N'` — единственный способ убрать клавиатуру: передача
    // пустого массива оставляет её на месте.
    if (opts.keyboard === false) params.KEYBOARD = 'N';
    else if (opts.keyboard) params.KEYBOARD = opts.keyboard;

    const res = await this.client.call<boolean>(
      'imbot.message.update',
      this.withClientId(params),
    );
    return Boolean(res.result);
  }

  async deleteMessage(botId: number, messageId: number): Promise<boolean> {
    const res = await this.client.call<boolean>(
      'imbot.message.delete',
      this.withClientId({ BOT_ID: botId, MESSAGE_ID: messageId }),
    );
    return Boolean(res.result);
  }

  /** Показать «бот печатает» — для долгих ответов ИИ-ассистента. */
  async sendTyping(botId: number, dialogId: string | number): Promise<void> {
    await this.client.call(
      'imbot.chat.sendTyping',
      this.withClientId({ BOT_ID: botId, DIALOG_ID: dialogId }),
    );
  }

  /* ---------------------------- Команды ---------------------------- */

  async registerCommand(opts: BotCommandOptions): Promise<number> {
    const res = await this.client.call<number | string>(
      'imbot.command.register',
      this.withClientId({
        BOT_ID: opts.botId,
        COMMAND: opts.command,
        COMMON: 'N',
        HIDDEN: opts.hidden ? 'Y' : 'N',
        EXTRANET_SUPPORT: opts.extranetSupport ? 'Y' : 'N',
        EVENT_COMMAND_ADD: opts.commandHandlerUrl,
        LANG: [
          {
            LANGUAGE_ID: 'ru',
            TITLE: opts.title ?? opts.command,
            PARAMS: opts.params ?? '',
          },
          {
            LANGUAGE_ID: 'en',
            TITLE: opts.title ?? opts.command,
            PARAMS: opts.params ?? '',
          },
        ],
      }),
    );
    return Number(res.result);
  }

  async unregisterCommand(commandId: number): Promise<boolean> {
    const res = await this.client.call<boolean>(
      'imbot.command.unregister',
      this.withClientId({ COMMAND_ID: commandId }),
    );
    return Boolean(res.result);
  }

  /** Ответ на выполнение команды. */
  async answerCommand(
    commandId: number,
    messageId: number,
    message: string,
    opts: { keyboard?: BotKeyboardButton[] } = {},
  ): Promise<boolean> {
    const params: Record<string, unknown> = {
      COMMAND_ID: commandId,
      MESSAGE_ID: messageId,
      MESSAGE: message,
    };
    if (opts.keyboard?.length) params.KEYBOARD = opts.keyboard;
    const res = await this.client.call<boolean>(
      'imbot.command.answer',
      this.withClientId(params),
    );
    return Boolean(res.result);
  }

  /* ------------------------------ Чаты ----------------------------- */

  /** Создать чат от имени бота (например, групповой для совещания). */
  async createChat(
    botId: number,
    opts: { title: string; users: number[]; description?: string; color?: BotColor },
  ): Promise<number> {
    const params: Record<string, unknown> = {
      BOT_ID: botId,
      TITLE: opts.title,
      USERS: opts.users,
    };
    if (opts.description) params.DESCRIPTION = opts.description;
    if (opts.color) params.COLOR = opts.color;

    const res = await this.client.call<number | string>(
      'imbot.chat.add',
      this.withClientId(params),
    );
    return Number(res.result);
  }
}
