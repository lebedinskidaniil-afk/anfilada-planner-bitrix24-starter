

/** Нерабочие праздничные дни по ТК РФ, статья 112. Эти даты фиксированы законом. */
const STATUTORY_HOLIDAYS: ReadonlyArray<{ month: number; day: number; name: string }> = [
  { month: 1, day: 1, name: 'Новогодние каникулы' },
  { month: 1, day: 2, name: 'Новогодние каникулы' },
  { month: 1, day: 3, name: 'Новогодние каникулы' },
  { month: 1, day: 4, name: 'Новогодние каникулы' },
  { month: 1, day: 5, name: 'Новогодние каникулы' },
  { month: 1, day: 6, name: 'Новогодние каникулы' },
  { month: 1, day: 7, name: 'Рождество Христово' },
  { month: 1, day: 8, name: 'Новогодние каникулы' },
  { month: 2, day: 23, name: 'День защитника Отечества' },
  { month: 3, day: 8, name: 'Международный женский день' },
  { month: 5, day: 1, name: 'Праздник Весны и Труда' },
  { month: 5, day: 9, name: 'День Победы' },
  { month: 6, day: 12, name: 'День России' },
  { month: 11, day: 4, name: 'День народного единства' },
];

export interface HolidayEntry {
  /** `YYYY-MM-DD`. */
  date: string;
  name: string;
  /** Рабочий день, перенесённый на выходную дату (бывает в предпраздничные субботы). */
  isWorkingDay: boolean;
}

/**
 * Переносы выходных на конкретный год.
 *
 * Правительство ежегодно издаёт постановление о переносах, и предсказать их
 * формулой нельзя: даты каждый год решаются отдельно. Поэтому таблица
 * заполняется по официальному документу, а не вычисляется.
 *
 * Пока таблица пуста: переносы на 2026–2027 нужно внести из постановления.
 * Без них расчёт всё равно корректен в основном — праздники по ТК и выходные
 * учитываются, — но отдельные перенесённые дни могут отличаться от
 * официального календаря. Это помечено в документации как открытый пункт.
 */
const TRANSFERS: Readonly<Record<number, readonly HolidayEntry[]>> = {
  // Пример формата для заполнения:
  // 2026: [{ date: '2026-05-11', name: 'Перенос с 9 мая', isWorkingDay: false }],
};

/* ------------------------------------------------------------------ */
/*  Работа с датами без времени                                        */
/* ------------------------------------------------------------------ */

/** Дата без времени как `YYYY-MM-DD`. Ключ для сравнения и таблиц. */
export type DateKey = string;

export function toDateKey(parts: { year: number; month: number; day: number }): DateKey {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function parseDateKey(key: DateKey): { year: number; month: number; day: number } {
  const [y, m, d] = key.split('-');
  return { year: Number(y), month: Number(m), day: Number(d) };
}

/** Сдвинуть дату на N календарных дней. */
export function addCalendarDays(key: DateKey, days: number): DateKey {
  const { year, month, day } = parseDateKey(key);
  // UTC-полдень: исключает краевые эффекты перехода на летнее время
  const d = new Date(Date.UTC(year, month - 1, day, 12));
  d.setUTCDate(d.getUTCDate() + days);
  return toDateKey({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  });
}

/** День недели по ISO: 1 — понедельник, 7 — воскресенье. */
export function isoWeekday(key: DateKey): number {
  const { year, month, day } = parseDateKey(key);
  const js = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function isWeekend(key: DateKey): boolean {
  const wd = isoWeekday(key);
  return wd === 6 || wd === 7;
}

/* ------------------------------------------------------------------ */
/*  Календарь                                                          */
/* ------------------------------------------------------------------ */

/**
 * Производственный календарь.
 *
 * Собирается из праздников по ТК плюс переносы. Переносы можно
 * переопределить — именно так таблица `Holiday` из БД попадает в расчёт.
 */
export class WorkCalendar {
  private readonly holidays = new Map<DateKey, HolidayEntry>();

  /**
   * @param overrides записи из БД — перекрывают встроенную таблицу.
   *   Это способ внести официальные переносы, не меняя код.
   */
  constructor(overrides: readonly HolidayEntry[] = []) {
    // Праздники по ТК на разумный диапазон лет
    for (let year = 2024; year <= 2035; year++) {
      for (const h of STATUTORY_HOLIDAYS) {
        const key = toDateKey({ year, month: h.month, day: h.day });
        this.holidays.set(key, { date: key, name: h.name, isWorkingDay: false });
      }
      for (const t of TRANSFERS[year] ?? []) {
        this.holidays.set(t.date, t);
      }
    }
    for (const o of overrides) {
      this.holidays.set(o.date, o);
    }
  }

  getHoliday(key: DateKey): HolidayEntry | undefined {
    return this.holidays.get(key);
  }

  /**
   * Рабочий ли день.
   *
   * Порядок проверок важен: перенесённый рабочий день может попасть на
   * субботу, и тогда выходной по календарю всё равно рабочий.
   */
  isWorkingDay(key: DateKey): boolean {
    const entry = this.holidays.get(key);
    if (entry) return entry.isWorkingDay;
    return !isWeekend(key);
  }

  isNonWorkingDay(key: DateKey): boolean {
    return !this.isWorkingDay(key);
  }

  /** Ближайший рабочий день, начиная с указанного (включительно). */
  nextWorkingDay(key: DateKey, direction: 1 | -1 = 1): DateKey {
    let cursor = key;
    // Ограничение шагов: защита от бесконечного цикла на испорченных данных
    for (let i = 0; i < 400; i++) {
      if (this.isWorkingDay(cursor)) return cursor;
      cursor = addCalendarDays(cursor, direction);
    }
    throw new Error(`Не найден рабочий день от ${key} в направлении ${direction}`);
  }

  /**
   * Сдвинуть на N рабочих дней.
   *
   * Отрицательное N — назад. Начальная дата не считается шагом даже если она
   * рабочая: «за 3 рабочих дня до среды 21.10» — это 16.10, а не 19.10.
   */
  addWorkingDays(key: DateKey, days: number): DateKey {
    if (days === 0) return key;
    const step: 1 | -1 = days > 0 ? 1 : -1;
    let remaining = Math.abs(days);
    let cursor = key;

    while (remaining > 0) {
      cursor = addCalendarDays(cursor, step);
      if (this.isWorkingDay(cursor)) remaining -= 1;
    }
    return cursor;
  }

  /** Сколько рабочих дней между датами (конец не включается). */
  countWorkingDays(from: DateKey, to: DateKey): number {
    if (from === to) return 0;
    const forward = from < to;
    let count = 0;
    let cursor = from;
    while (cursor !== to) {
      cursor = addCalendarDays(cursor, forward ? 1 : -1);
      if (this.isWorkingDay(cursor)) count += 1;
    }
    return forward ? count : -count;
  }
}

/** Календарь по умолчанию — без переопределений из БД. */
export const defaultWorkCalendar = new WorkCalendar();
