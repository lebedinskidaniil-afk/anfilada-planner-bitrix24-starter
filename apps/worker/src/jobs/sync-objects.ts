import { PRODUCTION_ENTITY_TYPE_ID, STRATEGY_ENTITY_TYPE_ID, toInt } from '@planner/bitrix';
import { prisma } from '@planner/db';

import { bitrix } from '../bitrix.js';

export interface SyncObjectsStats {
  upserted: number;
  markedDeleted: number;
}

function parseIso(s: string | undefined): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

type CardData = {
  title: string;
  stageId: string | null;
  assignedById: number | null;
  beginDate: Date | null;
  closeDate: Date | null;
  lastSyncedAt: Date;
  deletedAt: null;
};

async function syncEntity(
  entityTypeId: number,
  upsert: (bitrixId: number, data: CardData, createdById: number | null) => Promise<void>,
  markGone: (seen: number[], now: Date) => Promise<number>,
  now: Date,
  stats: SyncObjectsStats,
): Promise<void> {
  if (entityTypeId <= 0) return;
  const seen: number[] = [];
  for await (const items of bitrix.crm.iterateItems(entityTypeId, [
    'id',
    'title',
    'stageId',
    'assignedById',
    'createdBy',
    'begindate',
    'closedate',
  ])) {
    for (const it of items) {
      const bitrixId = toInt(it.id);
      if (!bitrixId) continue;
      await upsert(
        bitrixId,
        {
          title: it.title ?? `Элемент #${bitrixId}`,
          stageId: it.stageId ?? null,
          assignedById: it.assignedById ? toInt(it.assignedById) : null,
          beginDate: parseIso(it.begindate),
          closeDate: parseIso(it.closedate),
          lastSyncedAt: now,
          deletedAt: null,
        },
        it.createdBy ? toInt(it.createdBy) : null,
      );
      seen.push(bitrixId);
      stats.upserted++;
    }
  }
  if (seen.length > 0) stats.markedDeleted += await markGone(seen, now);
}

export async function runSyncObjectsTick(now = new Date()): Promise<SyncObjectsStats> {
  const stats: SyncObjectsStats = { upserted: 0, markedDeleted: 0 };

  await syncEntity(
    PRODUCTION_ENTITY_TYPE_ID,
    async (bitrixId, data) => {
      await prisma.productionObject.upsert({
        where: { bitrixId },
        create: { bitrixId, ...data },
        update: data,
      });
    },
    async (seen, at) =>
      (
        await prisma.productionObject.updateMany({
          where: { deletedAt: null, bitrixId: { notIn: seen } },
          data: { deletedAt: at },
        })
      ).count,
    now,
    stats,
  );

  await syncEntity(
    STRATEGY_ENTITY_TYPE_ID,
    async (bitrixId, data, createdById) => {
      await prisma.strategyCard.upsert({
        where: { bitrixId },
        create: { bitrixId, createdById, ...data },
        update: { createdById, ...data },
      });
    },
    async (seen, at) =>
      (
        await prisma.strategyCard.updateMany({
          where: { deletedAt: null, bitrixId: { notIn: seen } },
          data: { deletedAt: at },
        })
      ).count,
    now,
    stats,
  );

  return stats;
}
