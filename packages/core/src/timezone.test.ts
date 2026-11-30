import { describe, expect, it } from 'vitest';
import { atLocalMinutes, toLocalDateKey, zonedTimeToUtc } from './timezone.js';

describe('часовой пояс рабочего дня', () => {
  it('считает дату по Москве после 21:00 UTC', () => {
    expect(toLocalDateKey(new Date('2030-05-01T21:00:00Z'), 'Europe/Moscow')).toBe('2030-05-02');
  });

  it('отправляет напоминание в 09:30 по местному времени', () => {
    expect(atLocalMinutes('2030-05-01', 570, 'Europe/Moscow').toISOString()).toBe('2030-05-01T06:30:00.000Z');
  });

  it('учитывает летнее время в зонах с сезонным переводом часов', () => {
    const toUtc = (month: number) => zonedTimeToUtc({ year: 2030, month, day: 1, hour: 9, minute: 0, second: 0 }, 'Europe/London').getUTCHours();
    expect(toUtc(1)).toBe(9);
    expect(toUtc(7)).toBe(8);
  });
});
