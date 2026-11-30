import { describe, expect, it } from 'vitest';
import { coordinationCycle, isCoordinationCycle, weeklyStatus } from './coordination-week.js';

describe('недельный цикл координации', () => {
  it('отделяет новый план от отчёта за завершившийся цикл', () => {
    const cycle = coordinationCycle('2030-05-01');
    expect(cycle).toEqual({ planStart: '2030-05-01', planEnd: '2030-05-07', reportStart: '2030-04-24', reportEnd: '2030-04-30' });
    expect(coordinationCycle('2030-05-02')).toEqual(cycle);
    expect(coordinationCycle('2030-05-07')).toEqual(cycle);
    expect(coordinationCycle('2030-05-08').reportStart).toBe(cycle.planStart);
  });

  it('принимает только существующую дату среды', () => {
    expect(isCoordinationCycle('2030-05-01')).toBe(true);
    expect(isCoordinationCycle('2030-05-02')).toBe(false);
    expect(isCoordinationCycle('2030-04-31')).toBe(false);
  });

  it('считает опоздание с полуночи четверга по Москве', () => {
    const endOfWednesday = new Date('2030-05-01T20:59:59.999Z');
    const firstMomentThursday = new Date('2030-05-01T21:00:00.000Z');
    expect(weeklyStatus('2030-05-01', null, endOfWednesday)).toBe('pending');
    expect(weeklyStatus('2030-05-01', null, firstMomentThursday)).toBe('none');
    expect(weeklyStatus('2030-05-01', endOfWednesday, firstMomentThursday)).toBe('ontime');
    expect(weeklyStatus('2030-05-01', firstMomentThursday, firstMomentThursday)).toBe('late');
  });
});
