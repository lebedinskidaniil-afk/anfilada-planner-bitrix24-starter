/**
 * «Висяки» — пункты плана, которые тянутся днями/неделями/месяцами без
 * решения. В их таблице один и тот же пункт кочует из ячейки в ячейку,
 * пока не сделан; здесь повторы группируются по нормализованному тексту.
 *
 * Группа «висит», если её ПОСЛЕДНЕЕ появление не выполнено и не отменено.
 * Возраст — от первого появления: «сколько уже тянется». Пункт, который
 * пропал из планов, но так и не был закрыт, — главный кандидат на
 * «случайно потеряли» (stale).
 */

export interface HangingSource {
  text: string;
  /** Ключ дня YYYY-MM-DD. */
  date: string;
  done: boolean;
  cancelled: boolean;
}

export interface HangingGroup {
  /** Формулировка последнего появления. */
  text: string;
  firstKey: string;
  lastKey: string;
  /** Сколько раз пункт встречался в планах. */
  count: number;
  /** Дней с первого появления по сегодня. */
  ageDays: number;
  /** Последнее появление раньше сегодняшнего дня: пункт выпал из планов, но не решён. */
  stale: boolean;
}

/**
 * Пометки статуса, которые их таблица пишет ПРЯМО в текст пункта
 * («Учебный макет НЕ выполнено, ждём ответ»). Для группировки текст
 * обрезается до первой пометки — иначе один и тот же пункт в разные
 * дни «слово в слово» не совпадает и каждый день плодит новый ключ.
 */
const STATUS_CUT =
  /(?:^|[\s,.;:()—–-])(не\s?выполнен(?!и)|выполнен(?!и)|сделан|частичн|в работе|выполняется|в процессе|на контроле|перенос|перенесен|готово|закрыт(?![ьи])|отменен|не\s?актуальн|решен(?!и)|закрою|ждем|жду|\+{1,2}(?![\wа-я]))/i;

/** Самообъявленная рутина: «контроль работ (перманентно)» — не долг. */
const ROUTINE_MARK = /перманент|постоянн|ежедневн|еженедельн/i;

/** Дежурные рубрики их планов — не задачи. */
const RUBRIC_STOP = new Set([
  'текущие вопросы',
  'текущие задачи',
  'иные задачи',
  'прочие задачи',
  'другие задачи',
  'иное',
  'контроль работ',
  'штаб',
  'общее',
  'разное',
  'прочее',
  'совещание',
  'планерка',
  'отчет за неделю',
]);

/** Их конвенция: «+» в начале строки = выполнено («+-» — частично, НЕ выполнено). */
export const isPlusDone = (text: string): boolean => /^\s*\+(?!-)/.test(text);

/**
 * Ключ группировки: регистр, ё, нумерация, пунктуация и пометки статуса не
 * различаются. Пустой ключ = строка-шум, в долги не попадает: заголовок
 * раздела («Нужно сделать новые сметы:», «БИБЛИОТЕКА»), чисто статусная
 * строка («в работе до 15:00»), рутина и дежурные рубрики.
 */
export function hangingKey(text: string): string {
  let t = text.replace(/^\s*\++-?\s*/, '');
  const m = STATUS_CUT.exec(t);
  if (m) {
    // Пометка в самом начале — это строка-статус, а не задача.
    if (m.index < 6) return '';
    t = t.slice(0, m.index);
  }
  const head = t.trim();
  if (head.endsWith(':')) return '';
  if (head.length > 0 && !/[a-zа-яё]/.test(head)) return '';
  if (ROUTINE_MARK.test(text)) return '';
  const key = t
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^[\s\d.,)\-*•·]+/, '')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim()
    .slice(0, 120);
  if (RUBRIC_STOP.has(key)) return '';
  return key;
}

const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Выпавший из планов пункт старше этого — архив, а не рабочий долг. */
const MAX_STALE_DAYS = 10;

/**
 * Группы-висяки, старые сверху. minAgeDays отсекает вчерашний шум.
 *
 * Долг — это пункт, который:
 * - появлялся в планах МИНИМУМ ДВАЖДЫ (одноразовая неотмеченная строка
 *   истории — не долг, а шум импорта);
 * - НИ РАЗУ не был выполнен (если в иные дни отмечался сделанным — это
 *   повторяющаяся рутина, а не зависшее обещание); «+» в начале строки
 *   считается выполнением — их конвенция;
 * - не короткая рубрика, кочующая из плана в план («Учёба», «Встречи»:
 *   1–2 слова и 4+ повторов — это заголовок раздела, не задача);
 * - последний раз встречался недавно (выпал больше MAX_STALE_DAYS назад —
 *   это архив, им место в разборе истории, не на экране долгов).
 */
export function groupHanging(
  items: HangingSource[],
  today: string,
  minAgeDays = 2,
): HangingGroup[] {
  const map = new Map<string, HangingSource[]>();
  for (const it of items) {
    const k = hangingKey(it.text);
    if (k.length < 4) continue;
    const list = map.get(k) ?? [];
    list.push(it);
    map.set(k, list);
  }
  const out: HangingGroup[] = [];
  for (const [key, list] of map) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = list[list.length - 1]!;
    if (last.done || last.cancelled || isPlusDone(last.text)) continue;
    if (list.length < 2) continue;
    if (list.some((it) => it.done || it.cancelled || isPlusDone(it.text))) continue;
    if (key.split(' ').length <= 2 && list.length >= 4) continue;
    if (dayDiff(last.date, today) > MAX_STALE_DAYS) continue;
    const first = list[0]!;
    const age = dayDiff(first.date, today);
    if (age < minAgeDays) continue;
    out.push({
      text: last.text,
      firstKey: first.date,
      lastKey: last.date,
      count: list.length,
      ageDays: age,
      stale: last.date < today,
    });
  }
  out.sort((a, b) => b.ageDays - a.ageDays || b.count - a.count);
  return out;
}

/** «12 дн» / «3 нед» / «2 мес» — возраст по-людски. */
export function fmtAge(days: number): string {
  if (days < 14) return `${days} дн`;
  if (days < 60) return `${Math.round(days / 7)} нед`;
  return `${Math.round(days / 30)} мес`;
}
