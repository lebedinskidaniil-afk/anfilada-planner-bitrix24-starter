

import type { BitrixClient } from '../client.js';

export interface CrmItem {
  id: number;
  title?: string;
  stageId?: string;
  assignedById?: number;
  createdBy?: number;
  begindate?: string;
  closedate?: string;
  [key: string]: unknown;
}

export interface CrmFieldMeta {
  title?: string;
  type?: string;
  isMultiple?: boolean;
  items?: Array<{ ID: number | string; VALUE: string }>;
}

export interface CrmTimelineComment {
  ID: string | number;
  CREATED: string;
  ENTITY_ID: string | number;
  ENTITY_TYPE: string;
  AUTHOR_ID: string | number;
  COMMENT: string;
  FILES?: unknown;
}

export class CrmApi {
  constructor(private readonly client: BitrixClient) {}

  /** Перебрать все элементы смарт-процесса страницами по 50. */
  async *iterateItems(
    entityTypeId: number,
    select: readonly string[] = ['id', 'title', 'stageId', 'assignedById', 'begindate', 'closedate'],
  ): AsyncGenerator<CrmItem[], void, undefined> {
    let start: number | undefined = 0;
    while (start !== undefined) {
      const res: { result?: { items: CrmItem[] }; next?: number } = await this.client.call<{
        items: CrmItem[];
      }>('crm.item.list', { entityTypeId, select: [...select], start });
      yield res.result?.items ?? [];
      start = res.next;
    }
  }

  async getItem(entityTypeId: number, id: number): Promise<CrmItem | null> {
    const res = await this.client.call<{ item: CrmItem }>('crm.item.get', { entityTypeId, id });
    return res.result?.item ?? null;
  }

  /** Метаданные полей смарт-процесса: названия, типы, значения списков. */
  async getFields(entityTypeId: number): Promise<Record<string, CrmFieldMeta>> {
    const res = await this.client.call<{ fields: Record<string, CrmFieldMeta> }>(
      'crm.item.fields',
      { entityTypeId },
    );
    return res.result?.fields ?? {};
  }

  async addItem(entityTypeId: number, fields: Record<string, unknown>): Promise<CrmItem> {
    const res = await this.client.call<{ item: CrmItem }>('crm.item.add', {
      entityTypeId,
      fields,
    });
    return res.result.item;
  }

  async updateItem(
    entityTypeId: number,
    id: number,
    fields: Record<string, unknown>,
  ): Promise<CrmItem> {
    const res = await this.client.call<{ item: CrmItem }>('crm.item.update', {
      entityTypeId,
      id,
      fields,
    });
    return res.result.item;
  }

  async deleteItem(entityTypeId: number, id: number): Promise<void> {
    await this.client.call('crm.item.delete', { entityTypeId, id });
  }

  /* ---------------------- Чат карточки (таймлайн) ---------------------- */

  async listTimelineComments(
    entityTypeId: number,
    entityId: number,
  ): Promise<CrmTimelineComment[]> {
    const res = await this.client.call<CrmTimelineComment[]>('crm.timeline.comment.list', {
      filter: { ENTITY_TYPE: `dynamic_${entityTypeId}`, ENTITY_ID: entityId },
      order: { ID: 'ASC' },
    });
    return res.result ?? [];
  }

  /** Возвращает id созданного комментария. AUTHOR_ID портал игнорирует —
   *  комментарий уходит от владельца вебхука, подписываем автора в тексте. */
  async addTimelineComment(
    entityTypeId: number,
    entityId: number,
    comment: string,
  ): Promise<number> {
    const res = await this.client.call<number | string>('crm.timeline.comment.add', {
      fields: { ENTITY_TYPE: `dynamic_${entityTypeId}`, ENTITY_ID: entityId, COMMENT: comment },
    });
    return Number(res.result);
  }
}
