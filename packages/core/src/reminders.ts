

import {
  addCalendarDays,
  isWeekend,
  toDateKey,
  WorkCalendar,
  type DateKey,
} from './calendar-days.js';
import {
  atLocalMinutes,
  getZonedParts,
  minutesSinceMidnight,
  toLocalDateKey,
} from './timezone.js';

export type ReminderAnchor = 'START' | 'END' | 'DAY_START';

export interface ReminderRule {
  id: string;
  /**
   * Смещение в минутах, отрицательное — до события.
   *
   * Для якоря `DAY_START` смещение трактуется в сутках: −4320 минут
   * (−3 суток) означает «за три дня», а не «за 72 часа». Так удобнее
   * хранить одно поле на все якоря.
   */
  offsetMinutes: number;
  anchor: ReminderAnchor;
  /** Считать смещение в рабочих днях, пропуская выходные и праздники. */
  useWorkingDays: boolean;
}

export interface ReminderContext {
  /** Зона получателя. */
  timeZone: string;
  /** Начало рабочего дня, минут от полуночи. */
  workDayStartMin: number;
  workDayEndMin: number;
  /** Тихие часы: окно, в которое отправлять нельзя. */
  quietHoursStartMin: number;
  quietHoursEndMin: number;
  /** Можно ли напоминать в выходные и праздники. */
  notifyOnWeekends: boolean;
  calendar: WorkCalendar;
  /**
   * Минимальный запас до начала события.
   *
   * Если расчёт дал время позже этого порога (например, событие в 08:00, а
   * рабочий день начинается в 09:00), напоминание сдвигается на
   * `startAt − minLeadMinutes`, чтобы не приходить уже после начала.
   */
  minLeadMinutes?: number;
}

export type ReminderSkipReason =
  | 'past'
  | 'after_event'
  | 'outside_series'
  | 'no_working_day';

export interface ReminderSchedule {
  ruleId: string;
  /** Рассчитанный момент отправки (UTC). */
  fireAt: Date;
  /** Сдвинуто относительно наивного расчёта и почему. */
  adjustments: string[];
}

export interface ReminderSkipped {
  ruleId: string;
  reason: ReminderSkipReason;
  /** Что получилось при наивном расчёте — для диагностики. */
  attemptedAt: Date | null;
}

export interface ReminderComputation {
  scheduled: ReminderSchedule[];
  skipped: ReminderSkipped[];
}

const MINUTES_PER_DAY = 1440;

/**
 * Рассчитать моменты отправки для всех ступеней одного вхождения.
 *
 * @param now текущий момент — всё, что раньше, попадает в `skipped`.
 *   Передаётся явно, а не берётся из `Date.now()`, чтобы расчёт был
 *   воспроизводим в тестах.
 */
export function computeReminders(
  occurrence: { startAt: Date; endAt: Date },
  rules: readonly ReminderRule[],
  ctx: ReminderContext,
  now: Date,
): ReminderComputation {
  const scheduled: ReminderSchedule[] = [];
  const skipped: ReminderSkipped[] = [];

  for (const rule of rules) {
    const result = computeOne(occurrence, rule, ctx, now);
    if ('fireAt' in result) scheduled.push(result);
    else skipped.push(result);
  }

  scheduled.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
  return { scheduled, skipped };
}

function computeOne(
  occurrence: { startAt: Date; endAt: Date },
  rule: ReminderRule,
  ctx: ReminderContext,
  now: Date,
): ReminderSchedule | ReminderSkipped {
  const adjustments: string[] = [];
  let fireAt: Date;

  /* ------------------- Наивный расчёт по якорю ------------------- */

  switch (rule.anchor) {
    case 'START':
      fireAt = new Date(occurrence.startAt.getTime() + rule.offsetMinutes * 60_000);
      break;

    case 'END':
      fireAt = new Date(occurrence.endAt.getTime() + rule.offsetMinutes * 60_000);
      break;

    case 'DAY_START': {
      // Смещение в сутках, а не в минутах: «за три дня» = −3 суток.
      const dayShift = Math.round(rule.offsetMinutes / MINUTES_PER_DAY);
      const eventDay = toLocalDateKey(occurrence.startAt, ctx.timeZone);

      let targetDay: DateKey;
      if (rule.useWorkingDays && dayShift !== 0) {
        targetDay = ctx.calendar.addWorkingDays(eventDay, dayShift);
        adjustments.push(
          `смещение ${dayShift} в рабочих днях: ${eventDay} → ${targetDay}`,
        );
      } else {
        targetDay = addCalendarDays(eventDay, dayShift);
      }

      fireAt = atLocalMinutes(targetDay, ctx.workDayStartMin, ctx.timeZone);
      break;
    }
  }

  /* ------------- Выходные, праздники и тихие часы ---------------- */

  const shifted = applyDeliveryWindow(fireAt, ctx, adjustments);
  if (!shifted) {
    return { ruleId: rule.id, reason: 'no_working_day', attemptedAt: fireAt };
  }
  fireAt = shifted;

  /* ---------------------- Проверки осмысленности ----------------- */

  const minLead = ctx.minLeadMinutes ?? 15;
  const latestUseful = new Date(occurrence.startAt.getTime() - minLead * 60_000);

  if (fireAt > latestUseful) {
    // Типичный случай: событие в 08:00, рабочий день с 09:00 — напоминание
    // «в начале дня» оказалось бы уже после начала встречи.
    if (latestUseful <= now) {
      return { ruleId: rule.id, reason: 'after_event', attemptedAt: fireAt };
    }
    adjustments.push(
      `сдвинуто к началу события: было ${fireAt.toISOString()}, стало ${latestUseful.toISOString()}`,
    );
    fireAt = latestUseful;
  }

  if (fireAt <= now) {
    return { ruleId: rule.id, reason: 'past', attemptedAt: fireAt };
  }

  return { ruleId: rule.id, fireAt, adjustments };
}

/**
 * Привести момент к допустимому окну доставки.
 *
 * Два правила подряд, порядок важен:
 *   1. Выходной или праздник, если напоминать в них нельзя → ближайший
 *      рабочий день. Сдвигаем **назад**: напомнить раньше полезно,
 *      напомнить позже — поздно.
 *   2. Тихие часы → ближайшее разрешённое время. Здесь сдвигаем **вперёд**,
 *      к началу рабочего дня: ночью всё равно никто не прочитает.
 */
function applyDeliveryWindow(
  fireAt: Date,
  ctx: ReminderContext,
  adjustments: string[],
): Date | null {
  let current = fireAt;

  /* ---- 1. Нерабочие дни ---- */

  if (!ctx.notifyOnWeekends) {
    const dayKey = toLocalDateKey(current, ctx.timeZone);
    if (ctx.calendar.isNonWorkingDay(dayKey)) {
      let cursor = dayKey;
      let found: DateKey | null = null;
      for (let i = 0; i < 30; i++) {
        cursor = addCalendarDays(cursor, -1);
        if (ctx.calendar.isWorkingDay(cursor)) {
          found = cursor;
          break;
        }
      }
      if (!found) return null;

      const reason = isWeekend(dayKey) ? 'выходной' : 'праздник';
      adjustments.push(`${dayKey} — ${reason}, сдвинуто назад на ${found}`);
      // Переносим на начало рабочего дня найденной даты
      current = atLocalMinutes(found, ctx.workDayStartMin, ctx.timeZone);
    }
  }

  /* ---- 2. Тихие часы ---- */

  const minutes = minutesSinceMidnight(current, ctx.timeZone);
  if (isInQuietHours(minutes, ctx.quietHoursStartMin, ctx.quietHoursEndMin)) {
    const dayKey = toLocalDateKey(current, ctx.timeZone);
    // Если попали в ночь до полуночи — переносим на утро следующего дня,
    // если после полуночи — на утро того же дня.
    const nextDay = minutes >= ctx.quietHoursStartMin ? addCalendarDays(dayKey, 1) : dayKey;
    const wakeMinutes = Math.max(ctx.quietHoursEndMin, ctx.workDayStartMin);

    let targetDay = nextDay;
    if (!ctx.notifyOnWeekends && ctx.calendar.isNonWorkingDay(targetDay)) {
      targetDay = ctx.calendar.nextWorkingDay(targetDay, 1);
    }

    const moved = atLocalMinutes(targetDay, wakeMinutes, ctx.timeZone);
    adjustments.push(
      `попало в тихие часы, сдвинуто на ${targetDay} ${formatMinutes(wakeMinutes)}`,
    );
    current = moved;
  }

  return current;
}

/** Попадает ли минута в окно тихих часов (окно может пересекать полночь). */
export function isInQuietHours(
  minutes: number,
  startMin: number,
  endMin: number,
): boolean {
  if (startMin === endMin) return false;
  // Окно через полночь: 22:00–08:00
  if (startMin > endMin) return minutes >= startMin || minutes < endMin;
  return minutes >= startMin && minutes < endMin;
}

function formatMinutes(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/*  Готовые наборы ступеней                                            */
/* ------------------------------------------------------------------ */

/** Смещение в минутах для N суток — чтобы в коде не было магических чисел. */
export function days(n: number): number {
  return n * MINUTES_PER_DAY;
}

export function hours(n: number): number {
  return n * 60;
}


export const REMINDER_PRESETS = {
  /**
   * Встреча с собственниками: «за три дня начни готовить отчёт».
   * Плюс напоминание за день, утром в день встречи и за час.
   */
  ownersMeeting: (useWorkingDays: boolean): Omit<ReminderRule, 'id'>[] => [
    { offsetMinutes: days(-3), anchor: 'DAY_START', useWorkingDays },
    { offsetMinutes: days(-1), anchor: 'DAY_START', useWorkingDays: false },
    { offsetMinutes: 0, anchor: 'DAY_START', useWorkingDays: false },
    { offsetMinutes: hours(-1), anchor: 'START', useWorkingDays: false },
  ],

  /**
   * Месячный письменный отчёт: «за неделю начни готовить»
   * и «за день — завтра нужно отправить».
   */
  monthlyReport: (useWorkingDays: boolean): Omit<ReminderRule, 'id'>[] => [
    { offsetMinutes: days(-7), anchor: 'DAY_START', useWorkingDays },
    { offsetMinutes: days(-1), anchor: 'DAY_START', useWorkingDays: false },
  ],

  /** Регулярное совещание: только в день, в начале дня. */
  recurringMeeting: (): Omit<ReminderRule, 'id'>[] => [
    { offsetMinutes: 0, anchor: 'DAY_START', useWorkingDays: false },
  ],

  /** Ритуал вроде «в среду запросить планы у команды». */
  ritual: (): Omit<ReminderRule, 'id'>[] => [
    { offsetMinutes: 0, anchor: 'DAY_START', useWorkingDays: false },
  ],
} as const;

/* ------------------------------------------------------------------ */
/*  Шаблоны текста                                                     */
/* ------------------------------------------------------------------ */

export interface TemplateVars {
  /// Индексная подпись нужна, потому что `renderTemplate` ищет подстановки
  /// по имени из текста шаблона, а не по фиксированному набору полей.
  [key: string]: string | number | undefined;
  title: string;
  /** Сколько дней осталось до события. */
  daysLeft: number;
  /** Время события `ЧЧ:ММ` в зоне получателя. */
  time: string;
  /** Дата события `ДД.ММ.ГГГГ`. */
  date: string;
  location?: string;
  attendees?: string;
  recipientName?: string;
}


export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = vars[key];
    if (value === undefined || value === null || value === '') return match;
    return String(value);
  });
}

/** Склонение «день / дня / дней» — иначе сообщения читаются неграмотно. */
export function pluralizeDays(n: number): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return 'дней';
  if (last === 1) return 'день';
  if (last >= 2 && last <= 4) return 'дня';
  return 'дней';
}

/** Готовые тексты под ступени из ТЗ. */
/**
 * Тексты с разметкой Битрикса ([B]жирный[/B], переносы строк) и эмодзи
 * по смыслу: заголовок → детали → действие. В вебе разметка счищается
 * перед показом.
 */
export const MESSAGE_TEMPLATES = {
  ownersMeetingPrepare:
    '📊 [B]Встреча с собственниками[/B] — {{date}} в [B]{{time}}[/B]\nЧерез {{daysLeft}} {{daysWord}}. Пора начинать готовить отчёт.',
  ownersMeetingTomorrow:
    '📊 [B]Завтра встреча с собственниками[/B]\n{{date}}, начало в [B]{{time}}[/B]. Отчёт готов? Повестку и материалы — отправить сегодня.',
  ownersMeetingToday: '📊 [B]Сегодня встреча с собственниками[/B]\nНачало в [B]{{time}}[/B].',
  ownersMeetingSoon: '📊 [B]Через час[/B] — встреча с собственниками\nНачало в [B]{{time}}[/B].',

  reportPrepareWeek:
    '📝 [B]Письменный отчёт собственникам[/B] — через неделю, {{date}}\nПора начинать готовить.',
  reportTomorrow: '📝 [B]Завтра — письменный отчёт собственникам[/B]\nОтправить до [B]{{time}}[/B].',

  meetingToday: '📅 [B]Сегодня в {{time}}[/B] — {{title}}',
  ritualToday: '✅ [B]На сегодня:[/B] {{title}}',
} as const;

/** Удобный конструктор переменных шаблона из вхождения. */
export function buildTemplateVars(
  occurrence: { startAt: Date },
  title: string,
  fireAt: Date,
  timeZone: string,
  extra: { location?: string; attendees?: string; recipientName?: string } = {},
): TemplateVars {
  const startParts = getZonedParts(occurrence.startAt, timeZone);
  const fireParts = getZonedParts(fireAt, timeZone);

  const startKey = toDateKey(startParts);
  const fireKey = toDateKey(fireParts);
  const daysLeft = Math.round(
    (Date.parse(`${startKey}T12:00:00Z`) - Date.parse(`${fireKey}T12:00:00Z`)) /
      86_400_000,
  );

  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    title,
    daysLeft,
    // Готовое склонение, чтобы шаблону не приходилось угадывать:
    // «через 3 дня», но «через 5 дней».
    daysWord: pluralizeDays(daysLeft),
    time: `${pad(startParts.hour)}:${pad(startParts.minute)}`,
    date: `${pad(startParts.day)}.${pad(startParts.month)}.${startParts.year}`,
    ...extra,
  };
}
