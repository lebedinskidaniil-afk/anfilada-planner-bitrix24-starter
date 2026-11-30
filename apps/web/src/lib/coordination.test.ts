import { describe, expect, it } from 'vitest';

import { coordinationDayDates, isWorkingKey, nextWorkingKey, parseCoordinationDay, previousWorkingKey, reportState } from './coordination-calendar.js';
import { explicitReportMatches, heuristicMatch, splitPlanText } from './coordination-parse.js';

const noOverrides = new Map<string, boolean>();

describe('навигация по дням координации', () => {
  it.each(['2026-11-28', '2026-11-29', '2026-11-30'])('показывает план понедельника и отчёт пятницы для %s', (key) => {
    expect(coordinationDayDates(key, noOverrides)).toEqual({
      planKey: '2026-11-30', reportKey: '2026-11-27', previousKey: '2026-11-27', nextKey: '2026-12-01',
    });
  });

  it('переходит через выходные и праздник, сохраняя календарь личного планнера', () => {
    const holidays = new Map([['2026-11-28', true], ['2026-11-30', false]]);
    expect(coordinationDayDates('2026-11-27', holidays).nextKey).toBe('2026-12-01');
    expect(coordinationDayDates('2026-11-30', holidays)).toMatchObject({ planKey: '2026-12-01', reportKey: '2026-11-27' });
    expect(isWorkingKey('2026-11-28', holidays)).toBe(true);
  });

  it('отклоняет невозможные даты и принимает високосную дату', () => {
    expect(parseCoordinationDay('2026-02-29')).toBeNull();
    expect(parseCoordinationDay('2026-11-31')).toBeNull();
    expect(parseCoordinationDay(['2026-11-30'])).toBeNull();
    expect(parseCoordinationDay('2028-02-29')).toBe('2028-02-29');
  });
});

describe('производственный календарь отчётов', () => {
  it('сб/вс нерабочие по умолчанию, строка-исключение переворачивает', () => {
    expect(isWorkingKey('2026-10-30', noOverrides)).toBe(true); // пятница
    expect(isWorkingKey('2026-10-31', noOverrides)).toBe(false); // суббота
    expect(isWorkingKey('2026-10-31', new Map([['2026-10-31', true]]))).toBe(true);
  });

  it('отчёт за пятницу сдаётся до 9:30 понедельника', () => {
    expect(nextWorkingKey('2026-10-30', noOverrides)).toBe('2026-11-02');
  });

  it('утренняя сводка берёт последний рабочий день с поправками календаря', () => {
    expect(previousWorkingKey('2026-11-23', noOverrides)).toBe('2026-11-20');
    const overrides = new Map([['2026-11-23', false], ['2026-11-21', true]]);
    expect(previousWorkingKey('2026-11-24', overrides)).toBe('2026-11-21');
  });

  it('статусы отчёта: вовремя / поздно / нет / срок не вышел', () => {
    // отчёт за чт 29.10, дедлайн пт 30.10 09:30 МСК = 06:30 UTC
    const onTime = new Date('2026-10-30T06:00:00Z');
    const late = new Date('2026-10-30T07:00:00Z');
    expect(reportState('2026-10-29', onTime, noOverrides, late)).toBe('ontime');
    expect(reportState('2026-10-29', late, noOverrides, late)).toBe('late');
    expect(reportState('2026-10-29', null, noOverrides, late)).toBe('none');
    expect(reportState('2026-10-29', null, noOverrides, onTime)).toBe('pending');
  });
});

describe('разнос плана текстом', () => {
  it('срезает нумерацию и маркеры, пустые строки выпадают', () => {
    const items = splitPlanText('1. Анализ тендеров\n2) Подготовка форм\n- Встреча с заказчиком\n\n* Отчёт по ГПР\n6, Прохождение инструктажа');
    expect(items).toEqual(['Анализ тендеров', 'Подготовка форм', 'Встреча с заказчиком', 'Отчёт по ГПР', 'Прохождение инструктажа']);
  });
});

describe('сопоставление отчёта с планом (эвристика)', () => {
  const plan = [
    { id: 'a', text: 'Проверить четыре шаблона для пилота' },
    { id: 'b', text: 'Подготовка отдельных форм для отчёта' },
    { id: 'c', text: 'Встреча с командой по плану обучения' },
  ];

  it('«выполнено» → done, «частично» → partial', () => {
    const res = heuristicMatch(plan, [
      '1. Проверить четыре шаблона для пилота — выполнено',
      '2. Подготовка отдельных форм для отчёта частично, доделаю завтра',
    ]);
    expect(res.find((r) => r.id === 'a')?.status).toBe('done');
    expect(res.find((r) => r.id === 'b')?.status).toBe('partial');
  });

  it('строка без соответствия в плане не ломает разбор', () => {
    const res = heuristicMatch(plan, ['совсем другая строка про что-то иное']);
    expect(res).toEqual([]);
  });

  it('«не выполнено» — НЕ выполнено (не путать с «выполнено»)', () => {
    const res = heuristicMatch(plan, ['Проверить четыре шаблона для пилота — не выполнено, перенос на 03.09']);
    expect(res.find((r) => r.id === 'a')?.status).toBe('none');
  });

  it('пометки их таблицы: «закрыто» → done, «в работе»/«+-» → partial', () => {
    const res = heuristicMatch(plan, [
      'Проверить четыре шаблона для пилота — закрыто',
      'Подготовка отдельных форм для отчёта (В РАБОТЕ)',
      'Встреча с командой по плану обучения +- обсудили, продолжим',
    ]);
    expect(res.find((r) => r.id === 'a')?.status).toBe('done');
    expect(res.find((r) => r.id === 'b')?.status).toBe('partial');
    expect(res.find((r) => r.id === 'c')?.status).toBe('partial');
  });
});
describe('результаты из отчёта Секретарю', () => {
  const items = [
    { id: '1', text: 'Проверить график' },
    { id: '2', text: 'Согласовать ведомость' },
    { id: '3', text: 'Провести встречу' },
  ];

  it('закрывает только подтверждённый пункт, переносит только с причиной', () => {
    const results = explicitReportMatches(items, [
      '1. Проверить график — выполнено',
      '2. Согласовать ведомость — не выполнено',
      '3. Провести встречу — переношу: ждём ответ',
    ].join('\n'));
    expect(results.map(({ status }) => status)).toEqual(['done', 'none', 'none']);
    expect(results[1]?.note).toBeUndefined();
    expect(results[2]?.note).toBe('ждём ответ');
  });

  it('не закрывает по упоминанию, при противоречии, дубликате названия или явной неполноте', () => {
    expect(explicitReportMatches(items, 'Проверить график')).toEqual([]);
    expect(explicitReportMatches(items, 'Проверить график — выполнено\nПроверить график — не выполнено')).toEqual([]);
    expect(explicitReportMatches([...items, { ...items[0]!, id: '4' }], 'Проверить график +')).toEqual([]);
    expect(explicitReportMatches(items, 'Проверить график — выполнено на 50%')[0]?.status).not.toBe('done');
  });
});
