/** API пользователей и структуры компании. */

import type { BitrixClient } from '../client.js';
import type { BitrixDepartment, BitrixProfile, BitrixUser } from '../types.js';

export class UsersApi {
  constructor(private readonly client: BitrixClient) {}

  /** Профиль владельца текущей авторизации. */
  async profile(): Promise<BitrixProfile> {
    return this.client.callResult<BitrixProfile>('profile');
  }

  async get(userId: number): Promise<BitrixUser | null> {
    const res = await this.client.call<BitrixUser[]>('user.get', { ID: userId });
    return res.result?.[0] ?? null;
  }

  /**
   * Все активные сотрудники.
   *
   * На портале 56 активных пользователей — влезает в пару страниц,
   * но пагинацию соблюдаем: лимит страницы у портала 50.
   */
  async listActive(): Promise<BitrixUser[]> {
    return this.client.fetchAll<BitrixUser, BitrixUser[]>(
      'user.get',
      { FILTER: { ACTIVE: 'Y' }, SORT: 'ID', ORDER: 'ASC' },
      (result) => result ?? [],
    );
  }

  async listAll(): Promise<BitrixUser[]> {
    return this.client.fetchAll<BitrixUser, BitrixUser[]>(
      'user.get',
      { SORT: 'ID', ORDER: 'ASC' },
      (result) => result ?? [],
    );
  }

  async search(query: string): Promise<BitrixUser[]> {
    const res = await this.client.call<BitrixUser[]>('user.search', {
      FIND: query,
      FILTER: { ACTIVE: 'Y' },
    });
    return res.result ?? [];
  }

  async departments(): Promise<BitrixDepartment[]> {
    return this.client.fetchAll<BitrixDepartment, BitrixDepartment[]>(
      'department.get',
      {},
      (result) => result ?? [],
    );
  }

  /** Доступные скоупы текущей авторизации — полезно для диагностики. */
  async scopes(): Promise<string[]> {
    return this.client.callResult<string[]>('scope');
  }

  /** Список методов, доступных авторизации (опционально по скоупу). */
  async methods(scope?: string): Promise<string[]> {
    return this.client.callResult<string[]>('methods', scope ? { scope } : {});
  }

  /** Время сервера — проверка связи и смещения зоны портала. */
  async serverTime(): Promise<string> {
    return this.client.callResult<string>('server.time');
  }
}
