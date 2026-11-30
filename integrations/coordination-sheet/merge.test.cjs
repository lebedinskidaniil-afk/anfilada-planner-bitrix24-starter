const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const sandbox = vm.createContext({
  SpreadsheetApp: { newRichTextValue: () => ({ setText: (value) => ({ build: () => ({ value }) }) }) },
});
vm.runInContext(readFileSync(join(__dirname, 'Code.gs'), 'utf8'), sandbox);

function workbook() {
  const rows = [];
  const sheet = {
    getLastRow: () => rows.length,
    getMaxRows: () => 100,
    setFrozenRows() {},
    getRange(start, _column, length) {
      return {
        getDisplayValues: () => rows.slice(start - 1, start - 1 + length).map((row) => row.slice()),
        setValues(values) {
          for (const [index, row] of values.entries()) {
            rows[start - 1 + index] = Array.from(row);
          }
        },
        setRichTextValues(values) { this.setValues(values.map((row) => row.map((rich) => rich.value))); },
      };
    },
  };
  return { rows, getSheetByName: () => sheet };
}

const counters = () => ({ written: 0, unchanged: 0, conflicts: 0 });
const plan = {
  userId: 123, name: 'Учебный пользователь', department: 'Демо', from: '2030-05-01',
  plan: '= строка плана хранится буквально', report: null,
};

test('повторный перенос и изменение отчёта обновляют ту же строку', () => {
  const book = workbook();
  const first = counters();
  sandbox.mergeRows(book, 'День', [plan], first);
  assert.equal(first.written, 1);
  assert.equal(book.rows[1][6], plan.plan);

  const again = counters();
  sandbox.mergeRows(book, 'День', [plan], again);
  assert.equal(again.unchanged, 1);
  assert.equal(book.rows.length, 2);

  const updated = counters();
  sandbox.mergeRows(book, 'День', [{ ...plan, report: 'Готово' }], updated);
  assert.equal(updated.written, 1);
  assert.equal(book.rows.length, 2);
  assert.equal(book.rows[1][7], 'Готово');
});

test('при дубликате существующего ключа обе строки остаются для сверки', () => {
  const book = workbook();
  sandbox.mergeRows(book, 'День', [plan], counters());
  book.rows.push([...book.rows[1]]);
  const result = counters();
  sandbox.mergeRows(book, 'День', [{ ...plan, report: 'Новая версия' }], result);
  assert.equal(result.conflicts, 1);
  assert.equal(book.rows[1][7], '');
  assert.equal(book.rows[2][7], '');
});
