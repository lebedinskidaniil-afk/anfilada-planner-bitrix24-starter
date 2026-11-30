const SHEET_HEADERS = ['Ключ', 'ID сотрудника', 'Сотрудник', 'Направление', 'Начало', 'Конец', 'План', 'Отчёт'];
const MOSCOW = 'Europe/Moscow';

function installPlannerSync() {
  const handlers = ['syncPlannerDaily', 'syncPlannerWeekly'];
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (handlers.includes(trigger.getHandlerFunction())) ScriptApp.deleteTrigger(trigger);
  }
  ScriptApp.newTrigger('syncPlannerDaily').timeBased().everyDays(1).atHour(10).nearMinute(0).inTimezone(MOSCOW).create();
  const weekly = (day, hour) => ScriptApp.newTrigger('syncPlannerWeekly').timeBased().everyWeeks(1)
    .onWeekDay(day).atHour(hour).nearMinute(0).inTimezone(MOSCOW).create();
  weekly(ScriptApp.WeekDay.WEDNESDAY, 20);
  weekly(ScriptApp.WeekDay.THURSDAY, 10);
}

function syncPlannerDaily() { return syncPlanner('daily'); }
function syncPlannerWeekly() { return syncPlanner('weekly'); }
function syncPlannerAll() { return syncPlanner('all'); }

function doPost(request) {
  try {
    const { timestamp, signature } = JSON.parse(request.postData.contents);
    const token = PropertiesService.getScriptProperties().getProperty('PLANNER_SYNC_TOKEN');
    if (!/^[a-f0-9]{64}$/.test(token || '') || typeof signature !== 'string'
        || !Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 60000) return reply({ status: 'unauthorized' });
    const expected = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(
      `planner-coordination-refresh:v1:${timestamp}`, token
    )).replace(/=+$/, '');
    let delta = signature.length ^ expected.length;
    for (let i = 0; i < expected.length; i++) delta |= expected.charCodeAt(i) ^ (signature.charCodeAt(i) || 0);
    if (delta) return reply({ status: 'unauthorized' });
    return reply(syncPlanner('all'));
  } catch (_) {
    return reply({ status: 'error' });
  }
}

function reply(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function syncPlanner(kind) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1500)) return { status: 'busy' };
  try {
    const props = PropertiesService.getScriptProperties();
    const origin = props.getProperty('PLANNER_ORIGIN');
    const token = props.getProperty('PLANNER_SYNC_TOKEN');
    const workbookId = props.getProperty('PLANNER_WORKBOOK_ID');
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin || '') || !/^[a-f0-9]{64}$/.test(token || '') || !workbookId) {
      throw new Error('Заполните PLANNER_ORIGIN, PLANNER_SYNC_TOKEN, PLANNER_WORKBOOK_ID в свойствах скрипта.');
    }
    const response = UrlFetchApp.fetch(origin + '/api/integrations/coordination-sheet', {
      headers: { Authorization: 'Bearer ' + token }, followRedirects: false, muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) throw new Error('Планнер ответил HTTP ' + response.getResponseCode());
    const data = JSON.parse(response.getContentText());
    if (data.version !== 1 || !Array.isArray(data.daily) || !Array.isArray(data.weekly)) throw new Error('Неизвестный формат выгрузки.');
    const book = SpreadsheetApp.openById(workbookId);
    const counts = { status: 'ok', written: 0, unchanged: 0, conflicts: 0 };
    if (kind !== 'weekly') mergeRows(book, 'День', data.daily, counts);
    if (kind !== 'daily') mergeRows(book, 'Неделя', data.weekly, counts);
    SpreadsheetApp.flush();
    return counts;
  } finally {
    lock.releaseLock();
  }
}

function mergeRows(book, tab, entries, counts) {
  const sheet = book.getSheetByName(tab) || book.insertSheet(tab);
  const width = SHEET_HEADERS.length;
  if (!sheet.getLastRow()) {
    sheet.getRange(1, 1, 1, width).setValues([SHEET_HEADERS]);
    sheet.setFrozenRows(1);
  }
  const raw = sheet.getRange(1, 1, sheet.getLastRow(), width).getDisplayValues();
  const header = raw.shift();
  if (header.join('\t') !== SHEET_HEADERS.join('\t')) throw new Error('Неверные заголовки вкладки ' + tab);
  const indices = new Map();
  const duplicateKeys = new Set();
  for (const [index, row] of raw.entries()) {
    if (!row[0]) continue;
    if (indices.has(row[0])) duplicateKeys.add(row[0]);
    indices.set(row[0], index);
  }
  const text = (value) => String(value ?? '').slice(0, 49000);
  // Значения записываются как текст, даже когда заголовок пункта начинается с «=».
  const values = (row) => row.map((value) => SpreadsheetApp.newRichTextValue().setText(value).build());
  const append = [];
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.userId) || entry.userId < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(entry.from)) continue;
    if (!entry.plan && !entry.report) continue;
    const row = [entry.userId + ':' + entry.from, entry.userId, entry.name, entry.department,
      entry.from, entry.to || entry.from, entry.plan, entry.report].map(text);
    if (duplicateKeys.has(row[0])) { counts.conflicts++; continue; }
    const found = indices.get(row[0]);
    if (found === undefined) {
      indices.set(row[0], raw.length + append.length);
      append.push(row);
      counts.written++;
    } else if (found >= raw.length) {
      append[found - raw.length] = row;
    } else if (row.every((value, index) => value === raw[found][index])) {
      counts.unchanged++;
    } else {
      sheet.getRange(found + 2, 1, 1, width).setRichTextValues([values(row)]);
      counts.written++;
    }
  }
  if (append.length) {
    const last = sheet.getLastRow();
    if (last + append.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), last + append.length - sheet.getMaxRows());
    sheet.getRange(last + 1, 1, append.length, width).setRichTextValues(append.map(values));
  }
}
