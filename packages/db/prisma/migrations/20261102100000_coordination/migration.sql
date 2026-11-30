-- «Координация»: дисциплина переносов, сдача отчётов, список наблюдаемых.

ALTER TYPE "ReminderSourceType" ADD VALUE IF NOT EXISTS 'COORDINATION';

ALTER TABLE "day_plan_item" ADD COLUMN "carriedFrom" DATE;
ALTER TABLE "day_plan_item" ADD COLUMN "moveCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "day_plan_item" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "day_plan_item" ADD COLUMN "cancelReason" TEXT;

ALTER TABLE "day_plan" ADD COLUMN "reportSubmittedAt" TIMESTAMP(3);

CREATE TABLE "deadline_shift" (
    "id" TEXT NOT NULL,
    "bitrixTaskId" INTEGER NOT NULL,
    "byUserId" INTEGER,
    "oldDeadline" TIMESTAMP(3),
    "newDeadline" TIMESTAMP(3),
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'PLANNER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deadline_shift_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "deadline_shift_bitrixTaskId_idx" ON "deadline_shift"("bitrixTaskId");
CREATE INDEX "deadline_shift_createdAt_idx" ON "deadline_shift"("createdAt");

CREATE TABLE "coordination_watch" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "watchedId" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coordination_watch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "coordination_watch_ownerId_watchedId_key" ON "coordination_watch"("ownerId", "watchedId");
CREATE INDEX "coordination_watch_ownerId_idx" ON "coordination_watch"("ownerId");
