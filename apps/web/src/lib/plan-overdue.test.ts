import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  people: vi.fn(),
  items: vi.fn(),
  canViewAll: vi.fn(),
  delegations: vi.fn(),
  departments: vi.fn(),
  watch: vi.fn(),
}));

vi.mock('@planner/db', () => ({ prisma: { bitrixUser: { findMany: mock.people }, dayPlanItem: { findMany: mock.items } } }));
vi.mock('./auth.js', () => ({ canViewAll: mock.canViewAll, delegationsFor: mock.delegations, ledDepartmentIds: mock.departments }));
vi.mock('./coordination.js', () => ({ watchedPeople: mock.watch }));

import { planOverdueView } from './plan-overdue.js';

const person = (bitrixId: number) => ({ bitrixId, name: 'Имя', lastName: 'Сотрудник ' + bitrixId, workPosition: null });

beforeEach(() => {
  vi.resetAllMocks();
  mock.people.mockResolvedValue([person(1)]);
  mock.items.mockResolvedValue([]);
  mock.canViewAll.mockResolvedValue(false);
  mock.delegations.mockResolvedValue([]);
  mock.departments.mockResolvedValue([]);
  mock.watch.mockResolvedValue([]);
});

describe('доступ к просроченным пунктам', () => {
  it('обычный сотрудник видит своё и не может прочитать чужого через адрес', async () => {
    const self = await planOverdueView(1, 1, { team: false });
    expect(self?.people).toEqual([]);
    expect(self?.groups.map((group) => group.id)).toEqual([1]);

    mock.items.mockClear();
    expect(await planOverdueView(1, 1, { team: false, rawId: '2' })).toBeNull();
    expect(await planOverdueView(1, 1, { team: true })).toBeNull();
    expect(mock.items).not.toHaveBeenCalled();
  });

  it('ограничивает поиск руководителя его отделами и делегированиями', async () => {
    mock.departments.mockResolvedValue([60]);
    mock.delegations.mockResolvedValue([{ principalId: 7 }]);
    mock.people.mockResolvedValue([person(1), person(7), person(8)]);
    const view = await planOverdueView(1, 1, { team: false, rawId: '8' });
    expect(mock.people).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [
        { bitrixId: { in: [1, 1] } },
        { isActive: true, OR: [{ bitrixId: { in: [7] } }, { departmentIds: { hasSome: [60] } }] },
      ] },
    }));
    expect(view?.groups[0]?.own).toBe(false);
  });

  it('команда собирается по списку наблюдения открытого планнера', async () => {
    mock.canViewAll.mockImplementation(async (id) => id === 12);
    mock.people.mockResolvedValue([person(1), person(12), person(8), person(3)]);
    mock.watch.mockResolvedValue([{ userId: 8, dept: 'Строительство' }, { userId: 3, dept: 'Проектирование' }]);
    const view = await planOverdueView(1, 12, { team: true });
    expect(mock.watch).toHaveBeenCalledWith(12);
    expect(view?.groups.map((group) => group.id)).toEqual([8, 3]);
    expect(mock.items).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ ownerId: { in: [8, 3] } }) }));
  });
});
