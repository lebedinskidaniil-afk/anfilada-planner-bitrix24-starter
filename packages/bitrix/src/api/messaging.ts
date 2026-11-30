/**
 * Уведомления и сообщения.
 *
 * Два канала доставки напоминаний, оба проверены на портале:
 *
 * 1. `im.notify.personal.add` — уведомление в «колокольчик». Работает без
 *    регистрации бота, годится как резерв.
 * 2. `imbot.message.add` — сообщение от бота в чат. Поддерживает кнопки,
 *    поэтому подтверждение «Готово» возможно только здесь.
 */

import type { BitrixClient } from '../client.js';
import type { BotKeyboardButton } from '../types.js';

export class MessagingApi {
  constructor(private readonly client: BitrixClient) {}

  /**
   * Персональное уведомление пользователю.
   *
   * @param userId получатель
   * @param message текст, поддерживает BB-коды Битрикса
   * @param tag метка для группировки/замены — повторная отправка с тем же
   *   тегом заменяет предыдущее уведомление вместо дублирования
   */
  async notifyPersonal(
    userId: number,
    message: string,
    opts: { tag?: string; subTag?: string; messageOut?: string } = {},
  ): Promise<number> {
    const params: Record<string, unknown> = {
      USER_ID: userId,
      MESSAGE: message,
    };
    if (opts.tag) params.TAG = opts.tag;
    if (opts.subTag) params.SUB_TAG = opts.subTag;
    if (opts.messageOut) params.MESSAGE_OUT = opts.messageOut;

    const res = await this.client.call<number | string>('im.notify.personal.add', params);
    return Number(res.result);
  }

  /** Системное уведомление — без автора, от имени портала. */
  async notifySystem(
    userId: number,
    message: string,
    opts: { tag?: string } = {},
  ): Promise<number> {
    const params: Record<string, unknown> = { USER_ID: userId, MESSAGE: message };
    if (opts.tag) params.TAG = opts.tag;
    const res = await this.client.call<number | string>('im.notify.system.add', params);
    return Number(res.result);
  }

  async deleteNotify(notifyId: number): Promise<void> {
    await this.client.call('im.notify.delete', { ID: notifyId });
  }

  /** Сообщение в чат или в личку от имени владельца авторизации. */
  async sendMessage(
    dialogId: string | number,
    message: string,
    opts: { keyboard?: BotKeyboardButton[]; attach?: unknown } = {},
  ): Promise<number> {
    const params: Record<string, unknown> = {
      DIALOG_ID: dialogId,
      MESSAGE: message,
    };
    if (opts.keyboard) params.KEYBOARD = opts.keyboard;
    if (opts.attach) params.ATTACH = opts.attach;

    const res = await this.client.call<number | string>('im.message.add', params);
    return Number(res.result);
  }

  async updateMessage(messageId: number, message: string): Promise<void> {
    await this.client.call('im.message.update', { MESSAGE_ID: messageId, MESSAGE: message });
  }

  async deleteMessage(messageId: number): Promise<void> {
    await this.client.call('im.message.delete', { MESSAGE_ID: messageId });
  }

  /** Счётчики непрочитанного — для бейджа в интерфейсе. */
  async counters(): Promise<Record<string, unknown>> {
    return this.client.callResult<Record<string, unknown>>('im.counters.get');
  }
}
