/**
 * API задач.
 *
 * Главная особенность: `tasks.task.*` принимает поля в UPPER_SNAKE
 * (`filter: { RESPONSIBLE_ID: 12 }`), а возвращает в camelCase
 * (`task.responsibleId`). Это не опечатка в коде — так работает портал.
 */

import type { BitrixClient } from '../client.js';
import {
  type BitrixTask,
  type BitrixTaskComment,
  type TaskGetResult,
  type TaskListResult,
} from '../types.js';

/** Поля, которых хватает для списков и синхронизации. */
export const TASK_SELECT_DEFAULT = [
  'ID',
  'TITLE',
  'STATUS',
  'PRIORITY',
  'RESPONSIBLE_ID',
  'CREATED_BY',
  'CREATED_DATE',
  'CHANGED_DATE',
  'CLOSED_DATE',
  'DEADLINE',
  'START_DATE_PLAN',
  'END_DATE_PLAN',
  'GROUP_ID',
  'STAGE_ID',
  'FLOW_ID',
  'PARENT_ID',
  'TIME_ESTIMATE',
  'TIME_SPENT_IN_LOGS',
  'COMMENTS_COUNT',
  'NEW_COMMENTS_COUNT',
  'ACCOMPLICES',
  'AUDITORS',
  'FAVORITE',
  'MARK',
  'ALLOW_CHANGE_DEADLINE',
  'TASK_CONTROL',
  // Привязки к CRM (объекты производства "T<hex>_<id>") — нужны зеркалу.
  'UF_CRM_TASK',
] as const;


export const PRODUCTION_ENTITY_TYPE_ID = Number(process.env.BITRIX_OBJECT_ENTITY_TYPE_ID) || 0;

/** entityTypeId смарт-процесса «Стратегические решения» (Стратегический офис). */
export const STRATEGY_ENTITY_TYPE_ID = Number(process.env.BITRIX_STRATEGY_ENTITY_TYPE_ID) || 0;

/**
 * Привязка задачи к элементу смарт-процесса в UF_CRM_TASK:
 * Формат привязки: T<hex(entityTypeId)>_<id>. Регистр значения не важен.
 */
export function parseCrmBindingId(
  bindings: string[] | false | undefined,
  entityTypeId: number,
): number | null {
  if (entityTypeId <= 0 || !Array.isArray(bindings)) return null;
  const prefix = `T${entityTypeId.toString(16)}_`.toUpperCase();
  for (const b of bindings) {
    if (typeof b === 'string' && b.toUpperCase().startsWith(prefix)) {
      const id = Number(b.slice(prefix.length));
      if (Number.isInteger(id) && id > 0) return id;
    }
  }
  return null;
}

/** Обратная операция: значение UF_CRM_TASK для привязки задачи к элементу. */
export function crmTaskBinding(entityTypeId: number, itemId: number): string {
  return `T${entityTypeId.toString(16)}_${itemId}`;
}

/** ID объекта производства из привязок UF_CRM_TASK. */
export function parseProductionObjectId(
  bindings: string[] | false | undefined,
  entityTypeId = PRODUCTION_ENTITY_TYPE_ID,
): number | null {
  return parseCrmBindingId(bindings, entityTypeId);
}

/** Поля для карточки задачи — дороже, но полнее. */
export const TASK_SELECT_FULL = [
  ...TASK_SELECT_DEFAULT,
  'DESCRIPTION',
  'CHECKLIST',
  'TAGS',
  'GROUP',
  'DATE_START',
  'ACTIVITY_DATE',
  'UF_CRM_TASK',
  'UF_TASK_WEBDAV_FILES',
] as const;

export interface TaskFilter {
  ID?: number | number[];
  RESPONSIBLE_ID?: number | number[];
  CREATED_BY?: number;
  ACCOMPLICE?: number;
  AUDITOR?: number;
  GROUP_ID?: number;
  FLOW_ID?: number;
  STATUS?: number | number[];
  '!STATUS'?: number | number[];
  PRIORITY?: number;
  /** Строго больше — основной курсор инкрементальной синхронизации. */
  '>CHANGED_DATE'?: string;
  '<DEADLINE'?: string;
  '>DEADLINE'?: string;
  '>=DEADLINE'?: string;
  '<=DEADLINE'?: string;
  /** Поиск по названию: `%текст%`. */
  '%TITLE'?: string;
  ZOMBIE?: 'Y' | 'N';
  [key: string]: unknown;
}

export interface TaskListOptions {
  filter?: TaskFilter;
  order?: Record<string, 'asc' | 'desc'>;
  select?: readonly string[];
  /** `start: -1` отключает подсчёт total и ускоряет запрос. */
  start?: number;
}

export class TasksApi {
  constructor(private readonly client: BitrixClient) {}

  /** Одна страница задач плюс общее количество. */
  async list(
    opts: TaskListOptions = {},
  ): Promise<{ tasks: BitrixTask[]; total: number; next?: number }> {
    const res = await this.client.call<TaskListResult>('tasks.task.list', {
      filter: opts.filter ?? {},
      order: opts.order ?? { ID: 'desc' },
      select: [...(opts.select ?? TASK_SELECT_DEFAULT)],
      start: opts.start ?? 0,
    });
    return {
      tasks: res.result?.tasks ?? [],
      total: res.total ?? 0,
      next: res.next,
    };
  }

  /**
   * Перебрать все задачи по фильтру страницами.
   *
   * Для бэкфилла тысячи задач — именно так: генератор не держит всё в памяти.
   */
  async *iterate(opts: TaskListOptions = {}): AsyncGenerator<BitrixTask[], void, undefined> {
    yield* this.client.paginate<BitrixTask, TaskListResult>(
      'tasks.task.list',
      {
        filter: opts.filter ?? {},
        // Сортировка по ID обязательна: при сортировке по изменяемому полю
        // страницы «съезжают», и часть задач теряется или дублируется.
        order: opts.order ?? { ID: 'asc' },
        select: [...(opts.select ?? TASK_SELECT_DEFAULT)],
      },
      (result) => result?.tasks ?? [],
    );
  }

  async get(taskId: number, select: readonly string[] = TASK_SELECT_FULL): Promise<BitrixTask | null> {
    const res = await this.client.call<TaskGetResult>('tasks.task.get', {
      taskId,
      select: [...select],
    });
    return res.result?.task ?? null;
  }

  /** Получить много задач одним batch — вместо N отдельных запросов. */
  async getMany(
    taskIds: number[],
    select: readonly string[] = TASK_SELECT_FULL,
  ): Promise<BitrixTask[]> {
    if (taskIds.length === 0) return [];

    const commands: Record<string, { method: string; params: Record<string, unknown> }> = {};
    for (const id of taskIds) {
      commands[`t${id}`] = {
        method: 'tasks.task.get',
        params: { taskId: id, select: [...select] },
      };
    }

    const { result } = await this.client.batch<Record<string, TaskGetResult>>(commands);
    return Object.values(result)
      .map((r) => r?.task)
      .filter((t): t is BitrixTask => Boolean(t));
  }

  async add(fields: Record<string, unknown>): Promise<BitrixTask> {
    const res = await this.client.call<TaskGetResult>('tasks.task.add', { fields });
    return res.result.task;
  }

  async update(taskId: number, fields: Record<string, unknown>): Promise<BitrixTask> {
    const res = await this.client.call<TaskGetResult>('tasks.task.update', {
      taskId,
      fields,
    });
    return res.result.task;
  }

  async complete(taskId: number): Promise<void> {
    await this.client.call('tasks.task.complete', { taskId });
  }

  async delete(taskId: number): Promise<void> {
    await this.client.call('tasks.task.delete', { taskId });
  }

  /** Карта доступных полей — для проверки, что портал поддерживает нужное. */
  async getFields(): Promise<Record<string, unknown>> {
    const res = await this.client.call<{ fields: Record<string, unknown> }>(
      'tasks.task.getFields',
    );
    return res.result?.fields ?? {};
  }

  /* -------------------------- Комментарии -------------------------- */

  async listComments(taskId: number): Promise<BitrixTaskComment[]> {
    const res = await this.client.call<BitrixTaskComment[]>('task.commentitem.getlist', {
      TASKID: taskId,
      ORDER: { POST_DATE: 'asc' },
    });
    return res.result ?? [];
  }


  async addComment(taskId: number, text: string, authorId?: number): Promise<number> {
    const params: Record<string, unknown> = { TASK_ID: taskId, TEXT: text };
    if (authorId !== undefined) params.AUTHOR_ID = authorId;
    const res = await this.client.call<number | string>('task.comment.add', params);
    return Number(res.result);
  }

  async updateComment(taskId: number, commentId: number, text: string): Promise<void> {
    await this.client.call('task.commentitem.update', {
      TASKID: taskId,
      ITEMID: commentId,
      FIELDS: { POST_MESSAGE: text },
    });
  }

  async deleteComment(taskId: number, commentId: number): Promise<void> {
    await this.client.call('task.commentitem.delete', {
      TASKID: taskId,
      ITEMID: commentId,
    });
  }
}
