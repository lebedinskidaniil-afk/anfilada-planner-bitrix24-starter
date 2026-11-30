import { expect, it } from 'vitest';
import { summarizeCoordination, summaryDates } from './coordination-summary.js';

it('отдельно измеряет выполнение, дисциплину и полноту отчётов', () => {
  const now = new Date('2026-11-26T05:30:00Z');
  const from = '2026-11-19';
  const through = '2026-11-25';
  expect(summarizeCoordination(from, through, {
    holidays: new Map([['2026-11-24', false]]),
    plans: [
      { key: '2026-11-19', reportAt: new Date('2026-11-20T06:00:00Z'), intention: null, reportText: 'Результат', automatic: true },
      { key: '2026-11-20', reportAt: new Date('2026-11-23T07:00:00Z'), intention: 'Главное', reportText: 'Подведение итогов' },
      { key: '2026-11-25', reportAt: null, intention: null, reportText: 'Черновик' },
    ],
    items: [
      { key: '2026-11-19', original: null, done: true, cancelled: false },
      { key: '2026-11-19', original: null, done: false, cancelled: true },
      { key: '2026-11-20', original: null, done: false, cancelled: false },
      { key: '2026-11-27', original: '2026-11-25', done: false, cancelled: false },
    ],
  }, now)).toEqual({
    from, through, daysWithPlan: 3, workdays: 4,
    done: 1, tasks: 2, moved: 1,
    onTime: 1, due: 3, submitted: 2, complete: 1, automatic: 1,
  });
});

it('исключает сегодняшний день по Москве, сохраняя дату при просмотре истории', () => {
  const now = new Date('2026-11-25T21:00:00Z');
  expect(summaryDates('2026-11-26', now)).toEqual({ from: '2026-11-19', through: '2026-11-25' });
  expect(summaryDates('2026-11-24', now)).toEqual({ from: '2026-11-18', through: '2026-11-24' });
});
