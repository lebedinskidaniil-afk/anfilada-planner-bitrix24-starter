/**
 * Планировщик: материализация вхождений и расчёт напоминаний.
 *
 * Один проход (каждые 5 минут):
 *   1. активные серии → expandSeries() на горизонт → upsert Occurrence;
 *   2. по каждому будущему PLANNED-вхождению → computeReminders() →
 *      upsert ReminderJob + отложенное задание в BullMQ;
 *   3. реконсиляция: устаревшие PENDING отменяются (и строка, и задание
 *      в очереди) — иначе после переноса встречи придут оба напоминания;
 *   4. выключенные серии: их будущие нетронутые вхождения удаляются,
 *      задания отменяются.
 *
 * Материализация и планирование нарочно в одном задании: раздельные тики
 * создавали бы гонку «вхождение уже есть, напоминаний ещё нет» на целый
 * интервал.
 */

import {
  buildTemplateVars,
  computeReminders,
  expandSeries,
  renderTemplate,
  WorkCalendar,
} from '@planner/core';
import { prisma } from '@planner/db';

import { env } from '../env.js';
import {
  staleJobIds,
  toHolidayEntry,
  toReminderContext,
  toReminderRule,
} from '../mapping.js';

export interface PlanStats {
  seriesProcessed: number;
  occurrencesUpserted: number;
  remindersPlanned: number;
  remindersCancelled: number;
}

export async function runPlanTick(now = new Date()): Promise<PlanStats> {
  const stats: PlanStats = {
    seriesProcessed: 0,
    occurrencesUpserted: 0,
    remindersPlanned: 0,
    remindersCancelled: 0,
  };

  const holidays = await prisma.holiday.findMany();
  const calendar = new WorkCalendar(holidays.map(toHolidayEntry));

  // Делегирования: ассистент получает СВОЮ копию каждого напоминания

  const delegations = await prisma.delegation.findMany({
    select: { assistantId: true, principalId: true },
  });
  const assistantsOf = new Map<number, number[]>();
  for (const d of delegations) {
    if (!assistantsOf.has(d.principalId)) assistantsOf.set(d.principalId, []);
    assistantsOf.get(d.principalId)!.push(d.assistantId);
  }

  const horizonMs = env.OCCURRENCE_HORIZON_DAYS * 86_400_000;
  const to = new Date(now.getTime() + horizonMs);

  const series = await prisma.series.findMany({
    include: {
      reminders: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
      owner: { include: { settings: true } },
    },
  });

  for (const s of series) {
    if (!s.isActive) {
      await deactivateSeries(s.id, now, stats);
      continue;
    }
    stats.seriesProcessed++;

    /* ---------------- 1. Материализация вхождений ---------------- */

    const candidates = expandSeries(
      {
        rrule: s.rrule,
        dtStart: s.dtStart,
        durationMin: s.durationMin,
        timeZone: s.timeZone,
        rdates: s.rdates,
        exdates: s.exdates,
        until: s.until,
      },
      now,
      to,
    );

    for (const c of candidates) {
      const existing = await prisma.occurrence.findUnique({
        where: { seriesId_originalStartAt: { seriesId: s.id, originalStartAt: c.originalStartAt } },
        select: { id: true, status: true },
      });
      if (!existing) {
        await prisma.occurrence.create({
          data: {
            seriesId: s.id,
            originalStartAt: c.originalStartAt,
            startAt: c.startAt,
            endAt: c.endAt,
          },
        });
        stats.occurrencesUpserted++;
      } else if (existing.status === 'PLANNED') {
        // Перенесённые/закрытые вхождения правило не перетирает:
        // их судьбой управляет пользователь, а не генератор.
        await prisma.occurrence.update({
          where: { id: existing.id },
          data: { startAt: c.startAt, endAt: c.endAt },
        });
      }
    }

    // Вхождения, выпавшие из правила (добавили exdate, сузили until):
    // будущие PLANNED без следа в кандидатах отменяем вместе с напоминаниями.
    const validKeys = new Set(candidates.map((c) => c.originalStartAt.getTime()));
    const orphans = await prisma.occurrence.findMany({
      where: { seriesId: s.id, status: 'PLANNED', startAt: { gte: now } },
      select: { id: true, originalStartAt: true },
    });
    for (const o of orphans) {
      if (validKeys.has(o.originalStartAt.getTime())) continue;
      await cancelPendingJobs({ occurrenceId: o.id }, 'вхождение исключено из серии', stats);
      await prisma.occurrence.update({
        where: { id: o.id },
        data: { status: 'SKIPPED', statusNote: 'исключено из правила серии' },
      });
    }

    /* ---------------- 2. Планирование напоминаний ---------------- */

    if (s.reminders.length === 0) continue;

    const ctx = toReminderContext(
      { timeZone: s.owner.timeZone, settings: s.owner.settings },
      calendar,
    );
    const rules = s.reminders.map(toReminderRule);

    // MOVED тоже планируем: перенос из интерфейса отзывает старые
    // напоминания, и новые должны посчитаться от нового времени.
    const occurrences = await prisma.occurrence.findMany({
      where: { seriesId: s.id, status: { in: ['PLANNED', 'MOVED'] }, startAt: { gte: now } },
    });

    for (const occ of occurrences) {
      const { scheduled } = computeReminders(occ, rules, ctx, now);

      const desired: Array<{ seriesReminderId: string; fireAt: Date }> = [];
      for (const rem of scheduled) {
        const step = s.reminders.find((r) => r.id === rem.ruleId)!;
        desired.push({ seriesReminderId: step.id, fireAt: rem.fireAt });

        const message = renderTemplate(
          step.template,
          buildTemplateVars(occ, s.title, rem.fireAt, ctx.timeZone),
        );

        // Получатели: владелец + его ассистенты (копия с пометкой, чей планнер).
        const recipients: Array<{ id: number; text: string }> = [
          { id: s.ownerId, text: message },
          ...(assistantsOf.get(s.ownerId) ?? []).map((a) => ({
            id: a,
            text: `👤 [B]Планнер: ${s.owner.name}[/B]\n${message}`,
          })),
        ];

        // Отправку подхватит опрос БД (send-loop): отдельной постановки
        // в очередь нет, строка PENDING и есть «задание».
        for (const r of recipients) {
          const existing = await prisma.reminderJob.findUnique({
            where: {
              reminder_idempotency: {
                sourceType: 'OCCURRENCE',
                sourceId: occ.id,
                seriesReminderId: step.id,
                fireAt: rem.fireAt,
                recipientId: r.id,
              },
            },
            select: { id: true, status: true },
          });
          if (!existing) {
            await prisma.reminderJob.create({
              data: {
                sourceType: 'OCCURRENCE',
                sourceId: occ.id,
                occurrenceId: occ.id,
                seriesReminderId: step.id,
                recipientId: r.id,
                fireAt: rem.fireAt,
                channel: step.channel,
                message: r.text,
              },
            });
            stats.remindersPlanned++;
          } else if (existing.status === 'PENDING') {
            // Текст мог поменяться (правка шаблона) — обновляем, пока не отправлено.
            await prisma.reminderJob.update({
              where: { id: existing.id },
              data: { message: r.text },
            });
          }
        }
      }

      /* ---------------- 3. Реконсиляция ---------------- */

      const pending = await prisma.reminderJob.findMany({
        where: { occurrenceId: occ.id, status: 'PENDING' },
        select: { id: true, seriesReminderId: true, fireAt: true },
      });
      const stale = staleJobIds(pending, desired);
      for (const id of stale) {
        await cancelJob(id, 'пересчёт сдвинул время напоминания');
        stats.remindersCancelled++;
      }
    }
  }

  return stats;
}

/* ------------------------------------------------------------------ */

/** Выключенная серия: снять напоминания, убрать будущие нетронутые вхождения. */
async function deactivateSeries(seriesId: string, now: Date, stats: PlanStats): Promise<void> {
  const future = await prisma.occurrence.findMany({
    where: { seriesId, status: 'PLANNED', startAt: { gte: now } },
    select: { id: true },
  });
  for (const o of future) {
    await cancelPendingJobs({ occurrenceId: o.id }, 'серия выключена', stats);
  }
  if (future.length > 0) {
    await prisma.occurrence.deleteMany({
      where: { id: { in: future.map((o) => o.id) } },
    });
  }
}

async function cancelPendingJobs(
  where: { occurrenceId: string },
  note: string,
  stats: PlanStats,
): Promise<void> {
  const jobs = await prisma.reminderJob.findMany({
    where: { ...where, status: 'PENDING' },
    select: { id: true },
  });
  for (const j of jobs) {
    await cancelJob(j.id, note);
    stats.remindersCancelled++;
  }
}

async function cancelJob(reminderJobId: string, note: string): Promise<void> {
  await prisma.reminderJob.update({
    where: { id: reminderJobId },
    data: { status: 'CANCELLED', lastError: note },
  });
}
