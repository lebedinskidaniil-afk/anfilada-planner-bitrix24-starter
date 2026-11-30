

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      throw new Error(`Неизвестная таймзона: "${timeZone}"`);
    }
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** Разложить UTC-инстант на компоненты в указанной зоне. */
export function getZonedParts(date: Date, timeZone: string): DateParts {
  const parts = getFormatter(timeZone).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  const hour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    // Некоторые окружения отдают 24 вместо 0 для полуночи
    hour: hour === 24 ? 0 : hour,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Смещение зоны от UTC в минутах на указанный момент (с учётом перехода на летнее время). */
export function getUtcOffsetMinutes(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const actual = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((asUtc - actual) / 60_000);
}

/**
 * Собрать UTC-инстант из локальных компонентов зоны.
 *
 * Два прохода — из-за переходов на летнее время: первое приближение может
 * попасть в другое смещение, чем итоговый момент.
 */
export function zonedTimeToUtc(parts: DateParts, timeZone: string): Date {
  const naiveUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );

  let guess = new Date(naiveUtc);
  for (let i = 0; i < 2; i++) {
    const offset = getUtcOffsetMinutes(guess, timeZone);
    const corrected = new Date(naiveUtc - offset * 60_000);
    if (corrected.getTime() === guess.getTime()) break;
    guess = corrected;
  }
  return guess;
}

/* ------------------------------------------------------------------ */
/*  Удобные производные                                               */
/* ------------------------------------------------------------------ */

/** Дата без времени в зоне пользователя как `YYYY-MM-DD`. */
export function toLocalDateKey(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Минуты от локальной полуночи. */
export function minutesSinceMidnight(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  return p.hour * 60 + p.minute;
}

/**
 * Момент, соответствующий указанной минуте от полуночи заданной локальной даты.
 *
 * Так считается «в начале рабочего дня»: дата плюс `workDayStartMin`.
 */
export function atLocalMinutes(
  dateKey: string,
  minutesFromMidnight: number,
  timeZone: string,
): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const hour = Math.floor(minutesFromMidnight / 60);
  const minute = minutesFromMidnight % 60;
  return zonedTimeToUtc(
    { year: y!, month: m!, day: d!, hour, minute, second: 0 },
    timeZone,
  );
}

/** Начало локальных суток как UTC-инстант. */
export function startOfLocalDay(date: Date, timeZone: string): Date {
  return atLocalMinutes(toLocalDateKey(date, timeZone), 0, timeZone);
}

/** Форматирование времени `ЧЧ:ММ` в зоне пользователя. */
export function formatLocalTime(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** Форматирование даты `ДД.ММ.ГГГГ` в зоне пользователя. */
export function formatLocalDate(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(p.day)}.${pad(p.month)}.${pad(p.year, 4)}`;
}
