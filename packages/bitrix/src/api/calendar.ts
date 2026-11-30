/**
 * API календаря.
 *
 * Особенности, проверенные на портале:
 *   - даты в формате `DD.MM.YYYY HH:mm:ss` без указания зоны;
 *   - `RRULE` неповторяющегося события — пустая строка;
 *   - `calendar.event.get` не поддерживает `start`/пагинацию, выборка
 *     ограничивается окном `from`/`to`.
 */

import type { BitrixClient } from '../client.js';
import { formatCalendarDate, formatFilterDate } from '../dates.js';
import type {
  BitrixCalendarEvent,
  BitrixCalendarSection,
  CalendarAccessibility,
  CalendarSectionType,
} from '../types.js';

export interface EventGetOptions {
  type?: CalendarSectionType;
  ownerId: number;
  /** Начало окна выборки. */
  from: Date;
  /** Конец окна выборки. */
  to: Date;
  sectionId?: number | number[];
  /** `Y` — развернуть повторяющиеся события в отдельные вхождения. */
  expandRecurring?: boolean;
}

export interface EventAddOptions {
  type?: CalendarSectionType;
  ownerId: number;
  sectionId: number;
  name: string;
  from: Date;
  to: Date;
  /** IANA-зона, в которой записываем время. */
  timeZone: string;
  description?: string;
  location?: string;
  color?: string;
  skipTime?: boolean;
  accessibility?: 'busy' | 'quest' | 'free' | 'absent';
  importance?: 'low' | 'normal' | 'high';
  attendees?: number[];
  hostId?: number;
  /** Напоминания самого Битрикса, в минутах до начала. */
  remindMinutes?: number[];
  rrule?: {
    FREQ: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
    INTERVAL?: number;
    BYDAY?: string[];
    COUNT?: number;
    UNTIL?: Date;
  };
}

export class CalendarApi {
  constructor(private readonly client: BitrixClient) {}

  /* ---------------------------- Секции ---------------------------- */

  async getSections(
    ownerId: number,
    type: CalendarSectionType = 'user',
  ): Promise<BitrixCalendarSection[]> {
    const res = await this.client.call<BitrixCalendarSection[]>('calendar.section.get', {
      type,
      ownerId,
    });
    return res.result ?? [];
  }


  async getPrimarySection(ownerId: number): Promise<BitrixCalendarSection | null> {
    const sections = await this.getSections(ownerId, 'user');
    const own = sections.find(
      (s) => s.OWNER_ID === String(ownerId) && s.CAL_TYPE === 'user',
    );
    return own ?? sections[0] ?? null;
  }

  async addSection(
    ownerId: number,
    name: string,
    opts: { type?: CalendarSectionType; color?: string } = {},
  ): Promise<number> {
    const res = await this.client.call<number | string>('calendar.section.add', {
      type: opts.type ?? 'user',
      ownerId,
      name,
      ...(opts.color ? { color: opts.color } : {}),
    });
    return Number(res.result);
  }

  /* ---------------------------- События --------------------------- */

  async getEvents(opts: EventGetOptions): Promise<BitrixCalendarEvent[]> {
    const params: Record<string, unknown> = {
      type: opts.type ?? 'user',
      ownerId: opts.ownerId,
      from: formatFilterDate(opts.from),
      to: formatFilterDate(opts.to),
    };
    if (opts.sectionId !== undefined) params.section = opts.sectionId;

    const res = await this.client.call<BitrixCalendarEvent[]>('calendar.event.get', params);
    return res.result ?? [];
  }

  async getEventById(eventId: number): Promise<BitrixCalendarEvent | null> {
    const res = await this.client.call<BitrixCalendarEvent[] | BitrixCalendarEvent>(
      'calendar.event.getbyid',
      { id: eventId },
    );
    const result = res.result;
    if (Array.isArray(result)) return result[0] ?? null;
    return result ?? null;
  }

  async addEvent(opts: EventAddOptions): Promise<number> {
    const res = await this.client.call<number | string>(
      'calendar.event.add',
      this.buildEventParams(opts),
    );
    return Number(res.result);
  }

  async updateEvent(
    eventId: number,
    opts: EventAddOptions,
  ): Promise<number> {
    const res = await this.client.call<number | string>('calendar.event.update', {
      id: eventId,
      ...this.buildEventParams(opts),
    });
    return Number(res.result);
  }

  async deleteEvent(eventId: number): Promise<void> {
    await this.client.call('calendar.event.delete', { id: eventId });
  }

  private buildEventParams(opts: EventAddOptions): Record<string, unknown> {
    const params: Record<string, unknown> = {
      type: opts.type ?? 'user',
      ownerId: opts.ownerId,
      section: opts.sectionId,
      name: opts.name,
      from: formatCalendarDate(opts.from, opts.timeZone),
      to: formatCalendarDate(opts.to, opts.timeZone),
      // Зону передаём явно: без неё портал трактует время как зону владельца,
      // а у нас сотрудники в разных зонах (Europe/Moscow и Asia/Riyadh).
      timezone_from: opts.timeZone,
      timezone_to: opts.timeZone,
      skip_time: opts.skipTime ? 'Y' : 'N',
    };

    if (opts.description !== undefined) params.description = opts.description;
    if (opts.location !== undefined) params.location = opts.location;
    if (opts.color !== undefined) params.color = opts.color;
    if (opts.accessibility !== undefined) params.accessibility = opts.accessibility;
    if (opts.importance !== undefined) params.importance = opts.importance;
    if (opts.hostId !== undefined) params.host = opts.hostId;

    if (opts.attendees?.length) {
      params.attendees = opts.attendees;
      params.is_meeting = 'Y';
    }

    if (opts.remindMinutes?.length) {
      params.remind = opts.remindMinutes.map((count) => ({ type: 'min', count }));
    }

    if (opts.rrule) {
      const rrule: Record<string, unknown> = {
        FREQ: opts.rrule.FREQ,
        INTERVAL: opts.rrule.INTERVAL ?? 1,
      };
      if (opts.rrule.BYDAY?.length) rrule.BYDAY = opts.rrule.BYDAY;
      if (opts.rrule.COUNT !== undefined) rrule.COUNT = opts.rrule.COUNT;
      if (opts.rrule.UNTIL) {
        rrule.UNTIL = formatFilterDate(opts.rrule.UNTIL, opts.timeZone);
      }
      params.rrule = rrule;
    }

    return params;
  }

  /* -------------------------- Занятость --------------------------- */

  /** Свободно/занято по пользователям — для подбора слота встречи. */
  async getAccessibility(
    userIds: number[],
    from: Date,
    to: Date,
  ): Promise<CalendarAccessibility> {
    const res = await this.client.call<CalendarAccessibility>('calendar.accessibility.get', {
      users: userIds,
      from: formatFilterDate(from),
      to: formatFilterDate(to),
    });
    return res.result ?? {};
  }

  /** Статус участия в встрече. */
  async setMeetingStatus(eventId: number, status: 'Y' | 'N' | 'Q'): Promise<void> {
    await this.client.call('calendar.meeting.status.set', { eventId, status });
  }

  /** Настройки календаря пользователя: рабочие часы, начало недели. */
  async getUserSettings(userId?: number): Promise<Record<string, unknown>> {
    const res = await this.client.call<Record<string, unknown>>(
      'calendar.user.settings.get',
      userId !== undefined ? { userId } : {},
    );
    return res.result ?? {};
  }
}
