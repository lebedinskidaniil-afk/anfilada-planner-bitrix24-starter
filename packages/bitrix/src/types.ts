

/* ------------------------------------------------------------------ */
/*  Пользователи                                                       */
/* ------------------------------------------------------------------ */

export interface BitrixUser {
  ID: string;
  ACTIVE: boolean;
  NAME: string;
  LAST_NAME: string;
  SECOND_NAME?: string;
  EMAIL?: string;
  WORK_POSITION?: string;
  PERSONAL_PHOTO?: string;
  PERSONAL_MOBILE?: string;
  PERSONAL_BIRTHDAY?: string;
  /** IANA-зона, например `Europe/Moscow` или `Asia/Riyadh`. */
  TIME_ZONE?: string;
  UF_DEPARTMENT?: number[];
  LAST_LOGIN?: string;
  IS_ONLINE?: 'Y' | 'N';
}

export interface BitrixProfile {
  ID: string;
  ADMIN: boolean;
  NAME: string;
  LAST_NAME: string;
  PERSONAL_GENDER?: string;
  PERSONAL_PHOTO?: string;
  TIME_ZONE?: string;
}

export interface BitrixDepartment {
  ID: string;
  NAME: string;
  SORT: number;
  PARENT?: string;
  UF_HEAD?: string;
}

/* ------------------------------------------------------------------ */
/*  Задачи                                                             */
/* ------------------------------------------------------------------ */

/** Статусы задач Битрикса. */
export const TaskStatus = {
  /** Новая, ещё не просмотрена ответственным */
  NEW: 1,
  /** Ждёт выполнения */
  PENDING: 2,
  /** Выполняется */
  IN_PROGRESS: 3,
  /** Ждёт контроля постановщика */
  SUPPOSEDLY_COMPLETED: 4,
  /** Завершена */
  COMPLETED: 5,
  /** Отложена */
  DEFERRED: 6,
  /** Отклонена */
  DECLINED: 7,
} as const;

export type TaskStatusValue = (typeof TaskStatus)[keyof typeof TaskStatus];

export const TaskPriority = {
  LOW: 0,
  NORMAL: 1,
  HIGH: 2,
} as const;

/**
 * Задача в ответе `tasks.task.list` / `tasks.task.get`.
 *
 * Поля в camelCase и строками — так их отдаёт портал.
 */
export interface BitrixTask {
  id: string;
  title: string;
  description?: string;
  /** Строковый код статуса, см. `TaskStatus`. */
  status: string;
  priority: string;
  responsibleId?: string;
  createdBy: string;
  changedBy?: string;
  closedBy?: string;
  /** ISO 8601 со смещением, например `2025-11-21T18:00:00+03:00`. */
  deadline?: string | null;
  createdDate?: string;
  changedDate?: string;
  closedDate?: string | null;
  startDatePlan?: string | null;
  endDatePlan?: string | null;
  dateStart?: string | null;
  activityDate?: string;
  /** `0` — задача вне проекта. */
  groupId?: string;
  stageId?: string;
  flowId?: string | null;
  parentId?: string | null;
  /** Привязки к CRM: ["D_516", "T402_47", …]; пусто — false или []. */
  ufCrmTask?: string[] | false;
  accomplices?: string[];
  auditors?: string[];
  commentsCount?: string;
  newCommentsCount?: string;
  timeEstimate?: string;
  timeSpentInLogs?: string;
  favorite?: string;
  mark?: string | null;
  allowChangeDeadline?: string;
  taskControl?: string;
  checklist?: BitrixChecklistItem[];
  tags?: string[];
  group?: BitrixTaskGroup | unknown[];
  creator?: BitrixTaskPerson;
  responsible?: BitrixTaskPerson;
  subStatus?: string;
}

export interface BitrixTaskPerson {
  id: string;
  name: string;
  link?: string;
  icon?: string;
  workPosition?: string;
}

export interface BitrixTaskGroup {
  id: string;
  name: string;
  opened?: string;
  members?: unknown;
  image?: string;
  additionalData?: unknown;
}

export interface BitrixChecklistItem {
  ID?: string;
  TITLE: string;
  IS_COMPLETE?: 'Y' | 'N';
  SORT_INDEX?: string;
  PARENT_ID?: string | null;
  TOGGLED_BY?: string;
  TOGGLED_DATE?: string;
}

/** Ответ `tasks.task.list`. */
export interface TaskListResult {
  tasks: BitrixTask[];
}

/** Ответ `tasks.task.get`. */
export interface TaskGetResult {
  task: BitrixTask;
}

/** Комментарий задачи (`task.commentitem.*`). */
export interface BitrixTaskComment {
  ID: string;
  AUTHOR_ID: string;
  AUTHOR_NAME?: string;
  POST_DATE: string;
  POST_MESSAGE: string;
  ATTACHED_OBJECTS?: unknown;
}

/* ------------------------------------------------------------------ */
/*  Календарь                                                          */
/* ------------------------------------------------------------------ */

export type CalendarSectionType = 'user' | 'group' | 'company_calendar' | 'location';

export interface BitrixCalendarSection {
  ID: string;
  NAME: string;
  DESCRIPTION?: string;
  COLOR?: string;
  TEXT_COLOR?: string | null;
  CAL_TYPE: string;
  OWNER_ID: string;
  CREATED_BY: string;
  DATE_CREATE?: string;
  TIMESTAMP_X?: string;
  EXTERNAL_TYPE?: string;
  GAPI_CALENDAR_ID?: string | null;
  IS_COLLAB?: boolean;
  EXPORT?: { ALLOW?: boolean; PATH?: string; LINK?: string };
  ACCESS?: Record<string, number>;
  PERM?: {
    view_time?: boolean;
    view_title?: boolean;
    view_full?: boolean;
    add?: boolean;
    edit?: boolean;
    edit_section?: boolean;
    access?: boolean;
  };
}


export interface BitrixRRule {
  FREQ?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  INTERVAL?: number | string;
  /** Коды дней: MO, TU, WE, TH, FR, SA, SU. */
  BYDAY?: string | Record<string, string>;
  UNTIL?: string;
  COUNT?: number | string;
  /** Unix-время окончания серии. */
  UNTIL_TS?: number;
}

export interface BitrixCalendarEvent {
  ID: string;
  PARENT_ID?: string;
  NAME: string;
  DESCRIPTION?: string;
  /** Формат `DD.MM.YYYY HH:mm:ss` — не ISO. */
  DATE_FROM: string;
  DATE_TO: string;
  /** `Y` — событие на весь день, время в DATE_FROM игнорируется. */
  SKIP_TIME?: 'Y' | 'N';
  /** IANA-зона события. */
  TZ_FROM?: string;
  TZ_TO?: string;
  DATE_FROM_TS_UTC?: number;
  DATE_TO_TS_UTC?: number;
  SECTION_ID: string | string[];
  CAL_TYPE?: string;
  OWNER_ID?: string;
  CREATED_BY?: string;
  LOCATION?: string;
  COLOR?: string;
  ACCESSIBILITY?: 'busy' | 'quest' | 'free' | 'absent';
  IMPORTANCE?: 'low' | 'normal' | 'high';
  /** Пустая строка, если повторения нет. */
  RRULE?: BitrixRRule | string;
  EXDATE?: string;
  ATTENDEE_LIST?: BitrixEventAttendee[];
  ATTENDEES_CODES?: string[];
  MEETING_HOST?: string;
  IS_MEETING?: boolean | string;
  MEETING?: Record<string, unknown>;
  REMIND?: Array<{ type: string; count: number }>;
  DESCRIPTION_TYPE?: string;
  RECURRENCE_ID?: string | null;
  ORIGINAL_DATE_FROM?: string | null;
}

export interface BitrixEventAttendee {
  id: number | string;
  entryId?: number | string;
  status?: 'Y' | 'N' | 'Q' | 'H';
  name?: string;
  lastName?: string;
  url?: string;
  avatar?: string;
}

/** Ответ `calendar.accessibility.get`: занятость по пользователям. */
export type CalendarAccessibility = Record<
  string,
  Array<{ ID?: string; DATE_FROM: string; DATE_TO: string; NAME?: string }>
>;

/* ------------------------------------------------------------------ */
/*  Чат и уведомления                                                  */
/* ------------------------------------------------------------------ */

/** Типы уведомлений `im.notify.*`. */
export const NotifyType = {
  /** Персональное — от конкретного пользователя или бота */
  PERSONAL: 1,
  /** Системное — от портала, без автора */
  SYSTEM: 4,
} as const;

/** Кнопка в сообщении бота. */
export interface BotKeyboardButton {
  TEXT: string;
  /** Значение, которое придёт в событие ONIMBOTMESSAGEADD как command. */
  COMMAND?: string;
  COMMAND_PARAMS?: string;
  /** Внешняя ссылка вместо команды. */
  LINK?: string;
  BG_COLOR?: string;
  TEXT_COLOR?: string;
  DISPLAY?: 'LINE' | 'BLOCK';
  /** Скрыть клавиатуру после нажатия. */
  BLOCK?: 'Y' | 'N';
  /** `Y` — кнопка во всю ширину */
  WIDE?: 'Y' | 'N';
}

export interface BitrixBot {
  ID: number;
  NAME: string;
  CODE: string;
  OPENLINE: 'Y' | 'N';
  TYPE?: string;
}

/** Событие от бота (`ONIMBOTMESSAGEADD`). */
export interface BotMessageEvent {
  BOT_ID: string;
  DIALOG_ID: string;
  CHAT_TYPE?: string;
  USER_ID: string;
  MESSAGE_ID: string;
  MESSAGE: string;
  COMMAND?: string;
  COMMAND_PARAMS?: string;
  LANGUAGE?: string;
}

/* ------------------------------------------------------------------ */
/*  Вспомогательное                                                    */
/* ------------------------------------------------------------------ */

/** Числовое поле Битрикса приходит строкой — приводим безопасно. */
export function toInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    return Number.isNaN(n) ? fallback : n;
  }
  return fallback;
}

/** `Y`/`N`/`true`/`1` → boolean. */
export function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toUpperCase();
    return v === 'Y' || v === 'TRUE' || v === '1';
  }
  return false;
}

/** Есть ли у события реальное правило повторения. */
export function hasRecurrence(event: Pick<BitrixCalendarEvent, 'RRULE'>): boolean {
  const rrule = event.RRULE;
  if (!rrule) return false;
  if (typeof rrule === 'string') return rrule.trim().length > 0;
  return Boolean(rrule.FREQ);
}
