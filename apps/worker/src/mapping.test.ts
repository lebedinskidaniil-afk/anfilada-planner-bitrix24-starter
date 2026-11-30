/** Тесты чистых преобразований воркера — без Redis, Postgres и портала. */

import { describe, expect, it } from 'vitest';

import { staleJobIds, taskToMirror, taskUserIds, toHolidayEntry, toReminderRule } from './mapping.js';
import type { BitrixTask } from '@planner/bitrix';

describe('toReminderRule', () => {
  it('переносит поля один в один', () => {
    const rule = toReminderRule({
      id: 'r1',
      offsetMinutes: -4320,
      anchor: 'DAY_START',
      useWorkingDays: true,
    });
    expect(rule).toEqual({
      id: 'r1',
      offsetMinutes: -4320,
      anchor: 'DAY_START',
      useWorkingDays: true,
    });
  });
});

describe('toHolidayEntry', () => {
  it('ключ даты берётся из UTC-компонент (колонка @db.Date)', () => {
    const entry = toHolidayEntry({
      date: new Date('2026-12-31T00:00:00.000Z'),
      name: 'Перенос',
      isWorkingDay: false,
    });
    expect(entry.date).toBe('2026-12-31');
  });

  it('рабочая суббота сохраняет флаг', () => {
    const entry = toHolidayEntry({
      date: new Date('2027-02-20T00:00:00.000Z'),
      name: 'Рабочая суббота',
      isWorkingDay: true,
    });
    expect(entry.isWorkingDay).toBe(true);
  });
});

describe('staleJobIds', () => {
  const at = (iso: string) => new Date(iso);

  it('пересчёт со сдвигом времени отменяет старое задание', () => {
    const pending = [
      { id: 'old', seriesReminderId: 'r1', fireAt: at('2026-10-16T06:00:00Z') },
    ];
    const desired = [{ seriesReminderId: 'r1', fireAt: at('2026-10-19T06:00:00Z') }];
    expect(staleJobIds(pending, desired)).toEqual(['old']);
  });

  it('совпадающее задание не трогаем', () => {
    const fireAt = at('2026-10-16T06:00:00Z');
    expect(staleJobIds([{ id: 'ok', seriesReminderId: 'r1', fireAt }], [{ seriesReminderId: 'r1', fireAt }])).toEqual([]);
  });

  it('задание исчезнувшей ступени отменяется', () => {
    const pending = [
      { id: 'a', seriesReminderId: 'r1', fireAt: at('2026-10-16T06:00:00Z') },
      { id: 'b', seriesReminderId: 'r2', fireAt: at('2026-10-20T06:00:00Z') },
    ];
    const desired = [{ seriesReminderId: 'r1', fireAt: at('2026-10-16T06:00:00Z') }];
    expect(staleJobIds(pending, desired)).toEqual(['b']);
  });
});

describe('taskToMirror', () => {
  const task: BitrixTask = {
    id: '4242',
    title: 'Подготовить отчёт',
    status: '2',
    priority: '1',
    createdBy: '204',
    responsibleId: '205',
    deadline: '2026-11-21T18:00:00+03:00',
    changedDate: '2026-10-10T12:00:00+03:00',
    groupId: '0',
    accomplices: ['206'],
    auditors: [],
    commentsCount: '3',
    favorite: 'N',
  };

  it('строковые коды портала становятся числами', () => {
    const m = taskToMirror(task);
    expect(m.bitrixId).toBe(4242);
    expect(m.status).toBe(2);
    expect(m.responsibleId).toBe(205);
    expect(m.accompliceIds).toEqual([206]);
    expect(m.commentsCount).toBe(3);
  });

  it('groupId=0 означает «вне проекта» и становится null', () => {
    expect(taskToMirror(task).groupId).toBeNull();
  });

  it('дедлайн парсится с учётом смещения', () => {
    expect((taskToMirror(task).deadline as Date).toISOString()).toBe('2026-11-21T15:00:00.000Z');
  });

  it('локальных полей планнера в маппинге нет — их нельзя перетирать', () => {
    const m = taskToMirror(task) as Record<string, unknown>;
    expect('plannedForDate' in m).toBe(false);
    expect('isTriaged' in m).toBe(false);
    expect('localNote' in m).toBe(false);
  });

  it('FK-страховка нужна только для ответственного', () => {
    expect(taskUserIds(task)).toEqual([205]);
  });
});
