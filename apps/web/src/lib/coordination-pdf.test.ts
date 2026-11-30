import { describe, expect, it } from 'vitest';
import { renderCoordinationPdf } from './coordination-pdf.js';

const row = {
  name: 'Пример Сотрудник',
  dept: 'Проектирование',
  intention: null,
  items: [{ ownerId: 1, text: 'Проверить рабочие чертежи', minutes: null, isDone: false, cancelledAt: null, cancelReason: null }],
  report: { submittedAt: new Date('2026-11-25T06:00:00Z'), state: 'ontime' as const, text: 'Проверены рабочие чертежи' },
};
const date = { planKey: '2026-11-25', reportKey: '2026-11-24' } as const;
const pageCount = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/\/Type \/Page\b/g)].length;

describe('PDF для координации', () => {
  it('расходует отдельный лист на отчёты обычной команды', async () => {
    const pdf = await renderCoordinationPdf({ ...date, rows: Array.from({ length: 11 }, () => row) });
    expect(pageCount(pdf)).toBe(2);
  });

  it('продолжает описание, которое длиннее листа', async () => {
    const long = 'Подробности согласования рабочих чертежей. '.repeat(400);
    const pdf = await renderCoordinationPdf({
      ...date,
      rows: [{ ...row, items: [{ ...row.items[0]!, text: long }], report: { ...row.report, text: long } }],
    });
    expect(pageCount(pdf)).toBeGreaterThan(2);
  });
});
