import { describe, expect, it } from 'vitest';
import { collectOverduePlanItems, type PlanOverdueSource } from './plan-overdue-model.js';

const at = (day: string) => new Date(day + 'T00:00:00Z');
const row = (id: string, day: string, extra: Partial<PlanOverdueSource> = {}): PlanOverdueSource => ({
  id, date: at(day), text: 'Проверить комплект чертежей', isDone: false, cancelledAt: null, carriedFrom: null, ...extra,
});
const today = '2026-11-25';

describe('просроченные пункты плана', () => {
  it('показывает одиночный пункт за вчера и не добавляет текущий, будущий, закрытые и архив', () => {
    const points = collectOverduePlanItems([
      row('unresolved', '2026-11-24'),
      row('today', today),
      row('future', '2026-11-26'),
      row('done', '2026-11-24', { isDone: true }),
      row('cancelled', '2026-11-21', { cancelledAt: at(today) }),
      row('too-old', '2026-10-25'),
    ], today);
    expect(points.map(({ id, daysLate }) => [id, daysLate])).toEqual([['unresolved', 1]]);
  });

  it('сохраняет отсечение шума старой таблицы и показывает её подтверждённый долг один раз', () => {
    const points = collectOverduePlanItems([
      row('bfc-single', '2026-11-24', { text: 'Получить согласование' }),
      row('bfc-rubric', '2026-11-24', { text: 'Иные задачи' }),
      row('bfc-1', '2026-11-21'),
      row('bfc-2', '2026-11-24'),
    ], today);
    expect(points.map(({ id, day }) => [id, day])).toEqual([['bfc-2', '2026-11-24']]);
  });

  it('не помечает старую запись, если похожий пункт закрыли или добавили на сегодня', () => {
    const history = [row('bfc-1', '2026-11-21'), row('bfc-2', '2026-11-24')];
    expect(collectOverduePlanItems([...history, row('closed', today, { isDone: true })], today)).toEqual([]);
    expect(collectOverduePlanItems([...history, row('today', today)], today)).toEqual([]);
  });

  it('учитывает реальный перенос по новой дате, в том числе у записи из старой таблицы', () => {
    const moved = row('bfc-moved', '2026-11-24', { carriedFrom: at('2026-11-17') });
    expect(collectOverduePlanItems([moved], today).map((item) => item.daysLate)).toEqual([1]);
    expect(collectOverduePlanItems([{ ...moved, date: at(today) }], today)).toEqual([]);
  });
});
