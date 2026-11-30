import { describe, expect, it } from 'vitest';

import { fmtAge, groupHanging, hangingKey, isPlusDone } from './coordination-hanging.js';

const open = (text: string, date: string) => ({ text, date, done: false, cancelled: false });
const done = (text: string, date: string) => ({ text, date, done: true, cancelled: false });

describe('висяки: группировка повторяющихся пунктов', () => {
  it('нумерация, регистр и пунктуация не различаются', () => {
    expect(hangingKey('3. Памятка по обучению!')).toBe(hangingKey('памятка ПО обучению'));
    expect(hangingKey('1) Встреча — обсудить, передать материалы')).toBe(hangingKey('Встреча обсудить передать материалы'));
  });

  it('пункт, кочующий по дням без решения, — один висяк с возрастом от первого появления', () => {
    const groups = groupHanging(
      [
        open('1. Памятка по обучению', '2026-10-05'),
        open('Памятка по обучению', '2026-10-20'),
        open('2) Памятка по обучению на объектах', '2026-10-06'),
        open('Памятка по обучению', '2026-11-02'),
      ],
      '2026-11-02',
    );
    // «…на объектах» — другая формулировка, отдельная группа
    const main = groups.find((g) => g.text === 'Памятка по обучению')!;
    expect(main.count).toBe(3);
    expect(main.firstKey).toBe('2026-10-05');
    expect(main.ageDays).toBe(28);
    expect(main.stale).toBe(false);
  });

  it('закрытый в последнем появлении пункт — не висяк', () => {
    const groups = groupHanging(
      [open('Сверка бюджета', '2026-10-10'), done('Сверка бюджета', '2026-10-15')],
      '2026-11-02',
    );
    expect(groups).toHaveLength(0);
  });

  it('пункт, выпавший из планов незакрытым, помечается stale', () => {
    const groups = groupHanging([open('Передать памятку группе', '2026-10-01'), open('Передать памятку группе', '2026-10-27')], '2026-11-02');
    expect(groups[0]!.stale).toBe(true);
    expect(groups[0]!.lastKey).toBe('2026-10-27');
  });

  it('вчерашний разовый пункт — не висяк (minAgeDays)', () => {
    expect(groupHanging([open('Позвонить подрядчику', '2026-11-01')], '2026-11-02')).toHaveLength(0);
  });

  it('старые сверху', () => {
    const groups = groupHanging(
      [
        open('Старый вопрос', '2026-10-05'),
        open('Старый вопрос', '2026-10-25'),
        open('Свежий вопрос', '2026-10-28'),
        open('Свежий вопрос', '2026-11-01'),
      ],
      '2026-11-02',
    );
    expect(groups.map((g) => g.text)).toEqual(['Старый вопрос', 'Свежий вопрос']);
  });

  it('пометки статуса в тексте не мешают группировке («не слово в слово, а логически»)', () => {
    expect(hangingKey('Учебный макет НЕ выполнено, ждём ответ')).toBe(hangingKey('Учебный макет'));
    expect(hangingKey('База знаний - в работе до 15:00')).toBe(hangingKey('База знаний'));
    const groups = groupHanging(
      [open('Учебный макет', '2026-10-27'), open('Учебный макет НЕ выполнено, ждём ответ', '2026-10-30')],
      '2026-11-02',
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.count).toBe(2);
  });

  it('одноразовая неотмеченная строка истории — не долг', () => {
    expect(groupHanging([open('Случайная строка из импорта', '2026-10-20')], '2026-11-02')).toHaveLength(0);
  });

  it('рутина, которая в иные дни выполнялась, — не долг', () => {
    const groups = groupHanging(
      [
        open('Вводное обучение — 50% времени', '2026-10-27'),
        done('Вводное обучение — 50% времени', '2026-10-29'),
        open('Вводное обучение — 50% времени', '2026-11-02'),
      ],
      '2026-11-02',
    );
    expect(groups).toHaveLength(0);
  });

  it('выпавший из планов давно (> MAX_STALE_DAYS) — архив, не показывается', () => {
    const groups = groupHanging(
      [open('Древний пункт', '2026-09-01'), open('Древний пункт', '2026-10-14')],
      '2026-11-02',
    );
    expect(groups).toHaveLength(0);
  });

  it('заголовки разделов — не долги: двоеточие, КАПС, дежурные рубрики', () => {
    expect(hangingKey('Нужно сделать новые сметы:')).toBe('');
    expect(hangingKey('БИБЛИОТЕКА')).toBe('');
    expect(hangingKey('ПАМЯТНИКИ 2.11')).toBe('');
    expect(hangingKey('Текущие вопросы')).toBe('');
    expect(hangingKey('Иные задачи')).toBe('');
    expect(hangingKey('Контроль работ')).toBe('');
  });

  it('чисто статусная строка — не долг', () => {
    expect(hangingKey('в работе до 15:00')).toBe('');
    expect(hangingKey('Ждем ОС от ГИПа')).toBe('');
  });

  it('самообъявленная рутина «(перманентно)» — не долг', () => {
    expect(hangingKey('проверка учебных заявок (перманентно)')).toBe('');
    expect(hangingKey('Проверка счетов — ежедневно')).toBe('');
  });

  it('их «+» в начале строки = выполнено, «+-» = частично (не выполнено)', () => {
    expect(isPlusDone('+Сформировать и направить письмо')).toBe(true);
    expect(isPlusDone('+-Сверка формы обучения')).toBe(false);
    const groups = groupHanging(
      [open('Сформировать и направить письмо', '2026-10-28'), open('+Сформировать и направить письмо', '2026-11-01')],
      '2026-11-02',
    );
    expect(groups).toHaveLength(0);
  });

  it('короткая рубрика, кочующая из плана в план (1–2 слова, 4+ раз), — заголовок, не долг', () => {
    const dates = ['2026-10-27', '2026-10-28', '2026-10-29', '2026-11-01'];
    expect(groupHanging(dates.map((d) => open('Учёба', d)), '2026-11-02')).toHaveLength(0);
    // Та же частота, но развёрнутая формулировка — настоящий долг.
    expect(groupHanging(dates.map((d) => open('Учёба: согласовать программу вводного занятия', d)), '2026-11-02')).toHaveLength(1);
  });
});

describe('возраст по-людски', () => {
  it('дни → недели → месяцы', () => {
    expect(fmtAge(5)).toBe('5 дн');
    expect(fmtAge(21)).toBe('3 нед');
    expect(fmtAge(65)).toBe('2 мес');
  });
});
