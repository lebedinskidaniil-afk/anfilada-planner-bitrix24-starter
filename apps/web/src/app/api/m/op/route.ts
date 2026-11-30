/** Мобильное API: быстрые операции (галочки, план, статусы, перенос). */

import { DAY_REPORT_TEXT_LIMIT, prisma, saveDayReportDraft, validDayReportDate } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { intakeOwnReport } from '../../../../lib/coordination-intake.js';
import { atLocalMinutes, TZ } from '../../../../lib/msk.js';
import {
  opAddPlanItems,
  opCancelPlanItem,
  opCompleteOccurrence,
  opCompleteTask,
  opCreateTaskReminder,
  opDeletePlanItem,
  opMovePlanItem,
  opPlanTaskForDay,
  opReopenTask,
  opSetDayIntention,
  opSetTaskAccomplices,
  opSetTaskDeadline,
  opSetTaskResponsible,
  opSetTaskStatus,
  opSkipOccurrence,
  opTogglePlanItem,
} from '../../../../lib/planner-ops.js';

export const dynamic = 'force-dynamic';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: 'нужен JSON' }, { status: 400 });

  const op = String(body.op ?? '');
  const taskId = Number(body.taskId ?? 0);
  const day = DAY_RE.test(String(body.day ?? '')) ? String(body.day) : null;

  const auditTask = async (action: string) => {
    await prisma.auditLog
      .create({ data: { actorId: ctx.realUserId, action, entityType: 'task', entityId: String(taskId) } })
      .catch(() => undefined);
  };

  switch (op) {
    case 'completeTask':
      if (!taskId) break;
      await opCompleteTask(taskId);
      await auditTask('task.complete');
      return Response.json({ ok: true });
    case 'reopenTask':
      if (!taskId) break;
      await opReopenTask(taskId);
      await auditTask('task.reopen');
      return Response.json({ ok: true });
    case 'setStatus': {
      if (!taskId) break;
      const ok = await opSetTaskStatus(taskId, Number(body.status));
      if (ok) await auditTask('task.status');
      return Response.json({ ok });
    }
    case 'planTask':
      if (!taskId) break;
      await opPlanTaskForDay(ctx.userId, taskId, day);
      return Response.json({ ok: true });
    case 'togglePlan':
      await opTogglePlanItem(ctx.userId, String(body.id ?? ''));
      return Response.json({ ok: true });
    case 'deletePlan':
      if (!(await opDeletePlanItem(ctx.userId, String(body.id ?? '')))) {
        return Response.json({ error: 'Пункт уже сохранён. Уберите его из плана с причиной.' }, { status: 409 });
      }
      return Response.json({ ok: true });
    case 'addPlan': {
      if (!day) break;
      const text = String(body.text ?? '').trim();
      if (!text) break;
      const minutes = Number.isInteger(body.minutes) ? Number(body.minutes) : null;
      await opAddPlanItems(ctx.userId, day, [{ text, minutes }]);
      return Response.json({ ok: true });
    }
    case 'completeOcc': {
      const ok = await opCompleteOccurrence(ctx.userId, String(body.occurrenceId ?? ''));
      return Response.json({ ok });
    }
    case 'skipOcc': {
      const ok = await opSkipOccurrence(ctx.userId, String(body.occurrenceId ?? ''));
      return Response.json({ ok });
    }
    case 'setIntention':
      if (!day) break;
      await opSetDayIntention(ctx.userId, day, String(body.text ?? ''));
      return Response.json({ ok: true });
    case 'setDeadline': {
      if (!taskId) break;
      const iso = typeof body.deadline === 'string' ? body.deadline : null;
      const d = iso ? new Date(iso) : null;
      if (d && Number.isNaN(d.getTime())) break;
      const ok = await opSetTaskDeadline(taskId, d, {
        byUserId: ctx.realUserId,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
      });
      if (!ok) {
        return Response.json({ error: 'перенос срока — только с причиной' }, { status: 400 });
      }
      await auditTask('task.deadline');
      return Response.json({ ok: true });
    }
    case 'movePlan': {
      if (!DAY_RE.test(String(body.to ?? ''))) break;
      const ok = await opMovePlanItem(
        ctx.userId,
        String(body.id ?? ''),
        String(body.to),
        String(body.reason ?? ''),
        ctx.realUserId,
      );
      if (!ok) return Response.json({ error: 'Перенос не выполнен. Проверьте дату, причину и состояние пункта.' }, { status: 400 });
      return Response.json({ ok: true });
    }
    case 'cancelPlan': {
      const ok = await opCancelPlanItem(
        ctx.userId,
        String(body.id ?? ''),
        String(body.reason ?? ''),
        ctx.realUserId,
      );
      if (!ok) return Response.json({ error: 'Отмена не выполнена. Проверьте причину и состояние пункта.' }, { status: 400 });
      return Response.json({ ok: true });
    }
    case 'saveReportDraft':
    case 'submitReport': {
      if (!day) break;
      const note = String(body.note ?? '');
      if (!validDayReportDate(day) || note.trim().length > DAY_REPORT_TEXT_LIMIT) {
        return Response.json({ error: 'Укажите сегодняшнюю или прошедшую дату и текст до 20 000 символов.' }, { status: 400 });
      }
      const rawMood = Number(body.mood);
      const mood = Number.isInteger(rawMood) && rawMood >= 1 && rawMood <= 3 ? rawMood : null;
      if (op === 'saveReportDraft') {
        await saveDayReportDraft(prisma, ctx.userId, day, note, mood);
        return Response.json({ ok: true });
      }
      const result = await intakeOwnReport(ctx.userId, day, note, mood, body.includePlanFacts === true);
      return Response.json({ ...result, ok: result.submitted }, { status: result.submitted ? 200 : 400 });
    }
    case 'setResponsible': {
      if (!taskId) break;
      const ok = await opSetTaskResponsible(taskId, Number(body.responsibleId));
      if (ok) await auditTask('task.responsible');
      return Response.json({ ok });
    }
    case 'setAccomplices': {
      if (!taskId || !Array.isArray(body.ids)) break;
      await opSetTaskAccomplices(taskId, (body.ids as unknown[]).map(Number));
      await auditTask('task.accomplices');
      return Response.json({ ok: true });
    }
    case 'remind': {
      if (!taskId || !day) break;
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(body.time ?? ''));
      if (!m) break;
      const fireAt = atLocalMinutes(day, Number(m[1]) * 60 + Number(m[2]), TZ);
      // Напоминание — лично тому, кто смотрит (real), даже в делегировании.
      const ok = await opCreateTaskReminder(ctx.realUserId, taskId, fireAt);
      return Response.json({ ok });
    }
  }
  return Response.json({ error: 'неизвестная операция или неверные параметры' }, { status: 400 });
}
