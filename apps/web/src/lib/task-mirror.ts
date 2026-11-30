/**
 * Задача Битрикса → поля зеркала (веб-слой).
 *
 * Дублирует apps/worker/src/mapping.ts#taskToMirror: воркер — отдельное
 * приложение, его код отсюда не импортируется. При изменении схемы зеркала
 * править оба места (поля сверяются тестами воркера).
 */

import {
  STRATEGY_ENTITY_TYPE_ID,
  parseCrmBindingId,
  parseProductionObjectId,
  parseTaskDate,
  toInt,
  type BitrixTask,
} from '@planner/bitrix';
import type { Prisma } from '@planner/db';

export function taskToMirrorWeb(t: BitrixTask): Prisma.TaskMirrorUncheckedCreateInput {
  return {
    bitrixId: toInt(t.id),
    title: t.title ?? '',
    description: t.description || null,
    status: toInt(t.status, 2),
    priority: toInt(t.priority, 1),
    responsibleId: t.responsibleId ? toInt(t.responsibleId) : null,
    createdById: t.createdBy ? toInt(t.createdBy) : null,
    accompliceIds: (t.accomplices ?? []).map((x) => toInt(x)),
    auditorIds: (t.auditors ?? []).map((x) => toInt(x)),
    deadline: parseTaskDate(t.deadline),
    startDatePlan: parseTaskDate(t.startDatePlan),
    endDatePlan: parseTaskDate(t.endDatePlan),
    createdDate: parseTaskDate(t.createdDate),
    closedDate: parseTaskDate(t.closedDate),
    changedDate: parseTaskDate(t.changedDate),
    groupId: t.groupId && t.groupId !== '0' ? toInt(t.groupId) : null,
    stageId: t.stageId && t.stageId !== '0' ? toInt(t.stageId) : null,
    flowId: t.flowId ? toInt(t.flowId) : null,
    parentId: t.parentId ? toInt(t.parentId) : null,
    timeEstimateSec: toInt(t.timeEstimate),
    timeSpentSec: toInt(t.timeSpentInLogs),
    commentsCount: toInt(t.commentsCount),
    newCommentsCount: toInt(t.newCommentsCount),
    isFavorite: t.favorite === 'Y',
    tags: Array.isArray(t.tags) ? t.tags : [],
    objectId: parseProductionObjectId(t.ufCrmTask),
    strategicId: parseCrmBindingId(t.ufCrmTask, STRATEGY_ENTITY_TYPE_ID),
    lastSyncedAt: new Date(),
  };
}
