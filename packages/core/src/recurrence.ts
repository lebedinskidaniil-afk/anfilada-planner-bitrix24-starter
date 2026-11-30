

// «Двуликий» пакет rrule: Node ESM видит CJS-бандл (именованные экспорты не
// распознаются лексером — работает только default = module.exports), а
// бандлеры (webpack/vitest) берут ESM-сборку, где default отсутствует.
// Namespace-импорт с фоллбэком покрывает оба случая.
import * as rrulePkgNs from 'rrule';

const rrulePkg = (Reflect.get(rrulePkgNs, 'default') as typeof rrulePkgNs | undefined) ?? rrulePkgNs;
const { RRule, RRuleSet, rrulestr } = rrulePkg;
type RRule = InstanceType<typeof RRule>;
type RRuleSet = InstanceType<typeof RRuleSet>;

import { getZonedParts, toLocalDateKey, zonedTimeToUtc } from './timezone.js';

export interface SeriesDefinition {
  /** Строка RFC 5545 без префикса `RRULE:`, например `FREQ=WEEKLY;INTERVAL=2;BYDAY=WE`. */
  rrule?: string | null;
  /** Начало отсчёта серии (UTC-инстант). */
  dtStart: Date;
  /** Длительность вхождения в минутах. */
  durationMin: number;
  /** IANA-зона, в которой заданы правила. */
  timeZone: string;
  /** Явные даты вхождений поверх правила. */
  rdates?: readonly Date[];
  /** Исключённые даты. */
  exdates?: readonly Date[];
  /** Конец серии. */
  until?: Date | null;

  rdateOverridesDay?: boolean;
}

export interface OccurrenceCandidate {
  /** Время по правилу — ключ идемпотентности. */
  originalStartAt: Date;
  startAt: Date;
  endAt: Date;
  /** Откуда взялось вхождение: из правила или из явного списка. */
  source: 'rrule' | 'rdate';
}

/**
 * Развернуть правило в вхождения внутри окна.
 *
 * @param from начало окна (включительно)
 * @param to конец окна (исключительно)
 */
export function expandSeries(
  def: SeriesDefinition,
  from: Date,
  to: Date,
): OccurrenceCandidate[] {
  const excluded = new Set((def.exdates ?? []).map((d) => d.getTime()));
  const excludedDays = new Set(
    (def.exdates ?? []).map((d) => toLocalDateKey(d, def.timeZone)),
  );
  const overridesDay = def.rdateOverridesDay ?? true;

  const byTime = new Map<number, OccurrenceCandidate>();
  /** Локальные дни, занятые явными датами. */
  const rdateDays = new Set<string>();

  /* ---------------------- Явные даты ---------------------- */

  // Обрабатываем первыми: при совпадении с правилом явная дата важнее,
  // потому что именно она несёт фактическое время вхождения.
  for (const rdate of def.rdates ?? []) {
    const t = rdate.getTime();
    if (excluded.has(t)) continue;

    const dayKey = toLocalDateKey(rdate, def.timeZone);
    // Занимаем день, даже если сама дата вне окна выборки: иначе на границе
    // окна правило подставит своё время в уже переопределённый день.
    rdateDays.add(dayKey);

    if (rdate < from || rdate >= to) continue;
    if (def.until && rdate > def.until) continue;
    if (excludedDays.has(dayKey)) continue;

    byTime.set(t, {
      originalStartAt: rdate,
      startAt: rdate,
      endAt: new Date(t + def.durationMin * 60_000),
      source: 'rdate',
    });
  }

  /* ----------------------- Правило ------------------------ */

  if (def.rrule && def.rrule.trim()) {
    for (const start of expandRRule(def, from, to)) {
      const t = start.getTime();
      if (excluded.has(t)) continue;
      if (byTime.has(t)) continue; // этот момент уже занят

      const dayKey = toLocalDateKey(start, def.timeZone);
      if (excludedDays.has(dayKey)) continue;
      // Явная дата перекрывает весь день — см. `rdateOverridesDay`
      if (overridesDay && rdateDays.has(dayKey)) continue;

      byTime.set(t, {
        originalStartAt: start,
        startAt: start,
        endAt: new Date(t + def.durationMin * 60_000),
        source: 'rrule',
      });
    }
  }

  return [...byTime.values()].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime(),
  );
}

/**
 * Развернуть только RRULE.
 *
 * Библиотека `rrule` работает в UTC и не знает про зоны, поэтому делаем так:
 * раскладываем dtStart в локальные компоненты зоны правила, считаем серию в
 * «плавающем» времени, а каждое полученное локальное время переводим в UTC
 * через зону. Так «каждую среду в 15:00» остаётся 15:00 и после перехода на
 * летнее время — наивный расчёт в UTC сдвинул бы его на час.
 */
function expandRRule(def: SeriesDefinition, from: Date, to: Date): Date[] {
  const localStart = getZonedParts(def.dtStart, def.timeZone);

  // «Плавающий» dtStart: те же цифры, но как UTC — чтобы rrule считал
  // последовательность, не вмешивая смещение зоны.
  const floatingStart = new Date(
    Date.UTC(
      localStart.year,
      localStart.month - 1,
      localStart.day,
      localStart.hour,
      localStart.minute,
      localStart.second,
    ),
  );

  const options: Partial<ConstructorParameters<typeof RRule>[0]> = {
    dtstart: floatingStart,
  };

  let rule: RRule | RRuleSet;
  try {
    rule = rrulestr(`DTSTART:${toICalUtc(floatingStart)}\nRRULE:${def.rrule!.trim()}`, {
      forceset: false,
    });
  } catch (err) {
    throw new Error(
      `Не разобрано правило повторения "${def.rrule}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  void options;

  // Окно запрашиваем с запасом в сутки с каждой стороны: смещение зоны может
  // перенести вхождение через границу окна.
  const fromLocal = toFloating(from, def.timeZone, -1);
  const toLocal = toFloating(to, def.timeZone, 1);

  const floating = rule.between(fromLocal, toLocal, true);

  const out: Date[] = [];
  for (const f of floating) {
    // Обратный перевод: локальные цифры → UTC через зону
    const utc = zonedTimeToUtc(
      {
        year: f.getUTCFullYear(),
        month: f.getUTCMonth() + 1,
        day: f.getUTCDate(),
        hour: f.getUTCHours(),
        minute: f.getUTCMinutes(),
        second: f.getUTCSeconds(),
      },
      def.timeZone,
    );
    if (utc < from || utc >= to) continue;
    if (def.until && utc > def.until) continue;
    out.push(utc);
  }
  return out;
}

/** UTC-инстант → «плавающие» компоненты зоны, со сдвигом в сутках. */
function toFloating(date: Date, timeZone: string, dayShift: number): Date {
  const p = getZonedParts(date, timeZone);
  return new Date(
    Date.UTC(p.year, p.month - 1, p.day + dayShift, p.hour, p.minute, p.second),
  );
}

function toICalUtc(d: Date): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/* ------------------------------------------------------------------ */
/*  Готовые пресеты правил                                             */
/* ------------------------------------------------------------------ */

export const RRULE_PRESETS = {
  /** Каждый рабочий день. */
  everyWorkday: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  /** Каждую неделю в заданный день. */
  weekly: (day: WeekdayCode) => `FREQ=WEEKLY;BYDAY=${day}`,
  /** Раз в две недели — ритм встреч с собственниками. */
  biweekly: (day: WeekdayCode) => `FREQ=WEEKLY;INTERVAL=2;BYDAY=${day}`,
  /** Каждый месяц N-го числа. */
  monthlyOnDay: (day: number) => `FREQ=MONTHLY;BYMONTHDAY=${day}`,
  /** Последний рабочий день месяца — типовая дата сдачи отчёта. */
  lastWorkdayOfMonth: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
  /** N-й заданный день недели в месяце: (2, 'TU') — второй вторник. */
  nthWeekdayOfMonth: (n: number, day: WeekdayCode) =>
    `FREQ=MONTHLY;BYDAY=${n > 0 ? n : n}${day}`,
  /** Раз в квартал. */
  quarterly: 'FREQ=MONTHLY;INTERVAL=3',
} as const;

export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

const WEEKDAY_NAMES_RU: Record<WeekdayCode, string> = {
  MO: 'понедельник',
  TU: 'вторник',
  WE: 'среда',
  TH: 'четверг',
  FR: 'пятница',
  SA: 'суббота',
  SU: 'воскресенье',
};


export function describeRRule(rrule: string | null | undefined): string {
  if (!rrule?.trim()) return 'по списку дат';

  const parts = new Map<string, string>();
  for (const chunk of rrule.split(';')) {
    const [k, v] = chunk.split('=');
    if (k && v) parts.set(k.toUpperCase(), v);
  }

  const freq = parts.get('FREQ');
  const interval = Number(parts.get('INTERVAL') ?? 1);
  const byday = parts.get('BYDAY');
  const bymonthday = parts.get('BYMONTHDAY');
  const bysetpos = parts.get('BYSETPOS');

  const days = byday
    ?.split(',')
    .map((d) => {
      const code = d.replace(/^-?\d+/, '') as WeekdayCode;
      return WEEKDAY_NAMES_RU[code] ?? d;
    })
    .join(', ');

  switch (freq) {
    case 'DAILY':
      return interval === 1 ? 'каждый день' : `каждые ${interval} дня`;
    case 'WEEKLY': {
      const base =
        interval === 1
          ? 'каждую неделю'
          : interval === 2
            ? 'раз в 2 недели'
            : `каждые ${interval} недели`;
      return days ? `${base}, ${days}` : base;
    }
    case 'MONTHLY': {
      if (bysetpos === '-1' && byday) return 'последний рабочий день месяца';
      if (bymonthday) return `каждый месяц, ${bymonthday}-го числа`;
      if (days) return `каждый месяц, ${days}`;
      return interval === 3 ? 'раз в квартал' : 'каждый месяц';
    }
    case 'YEARLY':
      return 'раз в год';
    default:
      return rrule;
  }
}
