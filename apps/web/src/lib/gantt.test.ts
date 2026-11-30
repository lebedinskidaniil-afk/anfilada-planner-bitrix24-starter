/** Тесты математики Ганта — синтез баров, окно, иерархия. */

import { describe, expect, it } from 'vitest';

import {
  buildTree,
  clampSentinel,
  dayIndex,
  ganttWindow,
  parentSpan,
  synthesizeBar,
} from './gantt.js';

const D = (s: string) => new Date(`${s}T12:00:00.000Z`);
const TODAY = '2026-10-12';

describe('clampSentinel', () => {
  it('9999-12-30 — заглушка Битрикса, не дата', () => {
    expect(clampSentinel(D('9999-12-30'))).toBeNull();
  });
  it('обычная дата проходит', () => {
    expect(clampSentinel(D('2026-11-01'))?.toISOString()).toContain('2026-11-01');
  });
});

describe('synthesizeBar', () => {
  it('обе плановые даты → настоящий бар', () => {
    const bar = synthesizeBar(
      { startDatePlan: D('2026-10-01'), endDatePlan: D('2026-10-20'), deadline: D('2026-10-21'), createdDate: D('2026-09-01') },
      TODAY,
    );
    expect(bar).toEqual({ start: '2026-10-01', end: '2026-10-20', synthesized: false, milestone: '2026-10-21' });
  });

  it('только дедлайн → синтез от createdDate, но не дальше 30 дней', () => {
    const bar = synthesizeBar(
      { startDatePlan: null, endDatePlan: null, deadline: D('2026-10-20'), createdDate: D('2026-05-01') },
      TODAY,
    );
    expect(bar).toMatchObject({ start: '2026-09-20', end: '2026-10-20', synthesized: true });
  });

  it('сломанные плановые даты (end < start) → фолбэк на дедлайн', () => {
    const bar = synthesizeBar(
      { startDatePlan: D('2026-10-20'), endDatePlan: D('2026-10-01'), deadline: D('2026-10-25'), createdDate: null },
      TODAY,
    );
    expect(bar?.synthesized).toBe(true);
    expect(bar?.end).toBe('2026-10-25');
  });

  it('совсем без дат → null (корзина «без сроков»)', () => {
    expect(
      synthesizeBar({ startDatePlan: null, endDatePlan: null, deadline: null, createdDate: D('2026-10-01') }, TODAY),
    ).toBeNull();
  });

  it('sentinel-дедлайн не рождает бар', () => {
    expect(
      synthesizeBar({ startDatePlan: null, endDatePlan: null, deadline: D('9999-12-30'), createdDate: null }, TODAY),
    ).toBeNull();
  });
});

describe('ganttWindow', () => {
  it('окно прижато к понедельнику и клампится в [−30; +90] дней', () => {
    const w = ganttWindow(
      [
        { start: '2026-01-01', end: '2027-06-01', synthesized: false },
      ],
      TODAY,
    );
    // не раньше −30 дней минус снап к понедельнику (до 6 дней назад)
    expect(w.from >= '2026-09-06').toBe(true);
    expect(w.to <= '2027-01-10').toBe(true); // не позже +90 дней
    // понедельник
    const [y, m, d] = w.from.split('-').map(Number);
    expect(new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()).toBe(1);
    expect(w.days).toBeGreaterThan(90);
  });

  it('пустой набор — окно вокруг сегодня', () => {
    const w = ganttWindow([], TODAY);
    expect(w.from <= TODAY && TODAY <= w.to).toBe(true);
  });

  it('dayIndex клампится в края', () => {
    const w = ganttWindow([], TODAY);
    expect(dayIndex(w, '2000-01-01')).toBe(0);
    expect(dayIndex(w, '2999-01-01')).toBe(w.days - 1);
  });
});

describe('buildTree / parentSpan', () => {
  it('ребёнок с родителем вне набора становится корнем', () => {
    const tree = buildTree([
      { bitrixId: 1, parentId: null },
      { bitrixId: 2, parentId: 1 },
      { bitrixId: 3, parentId: 999 },
    ]);
    expect(tree.map((n) => n.task.bitrixId)).toEqual([1, 3]);
    expect(tree[0]!.children.map((c) => c.bitrixId)).toEqual([2]);
  });

  it('пролёт родителя накрывает крайние даты детей', () => {
    const span = parentSpan([
      { start: '2026-10-05', end: '2026-10-10', synthesized: false },
      { start: '2026-10-01', end: '2026-10-07', synthesized: true },
    ]);
    expect(span).toMatchObject({ start: '2026-10-01', end: '2026-10-10' });
  });
});
