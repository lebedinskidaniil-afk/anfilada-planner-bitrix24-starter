/**
 * Диск Битрикса — ровно то, что нужно для вложений в комментарии задач:
 * хранилище пользователя → папка «Планнер — вложения» → загрузка файла.
 *
 * Загруженный файл прикладывается к КАРТОЧКЕ задачи через
 * `tasks.task.update` c `UF_TASK_WEBDAV_FILES: ['n<fileId>', …]`
 * (префикс n — «объект Диска»; вложения к самим комментариям коробка
 * через REST не принимает — проверено пробами 23.10).
 */

import type { BitrixClient } from '../client.js';
import { toInt } from '../types.js';

interface DiskStorage {
  ID: string | number;
  ROOT_OBJECT_ID: string | number;
}

interface DiskObject {
  ID: string | number;
  NAME: string;
  TYPE?: string;
}

export class DiskApi {
  constructor(private readonly client: BitrixClient) {}

  /** Корневая папка личного хранилища пользователя. */
  async userStorageRoot(userId: number): Promise<number | null> {
    const res = await this.client.call<DiskStorage[]>('disk.storage.getlist', {
      filter: { ENTITY_TYPE: 'user', ENTITY_ID: userId },
    });
    const storage = res.result?.[0];
    return storage ? toInt(storage.ROOT_OBJECT_ID) : null;
  }

  /** Подпапка по имени; нет — создаётся. Возвращает id папки. */
  async ensureSubfolder(parentFolderId: number, name: string): Promise<number> {
    const children = await this.client.call<DiskObject[]>('disk.folder.getchildren', {
      id: parentFolderId,
      filter: { NAME: name },
    });
    const existing = (children.result ?? []).find((o) => o.NAME === name && o.TYPE !== 'file');
    if (existing) return toInt(existing.ID);

    const created = await this.client.call<DiskObject>('disk.folder.addsubfolder', {
      id: parentFolderId,
      data: { NAME: name },
    });
    return toInt(created.result.ID);
  }

  /**
   * Загрузка файла в папку (содержимое — base64, как принимает REST).
   * Возвращает id объекта Диска.
   */
  async uploadFile(folderId: number, filename: string, base64: string): Promise<number> {
    const res = await this.client.call<DiskObject>('disk.folder.uploadfile', {
      id: folderId,
      data: { NAME: filename },
      fileContent: [filename, base64],
      generateUniqueName: true,
    });
    return toInt(res.result.ID);
  }
}
