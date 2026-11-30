-- Стратегический офис: зеркало карточек смарт-процесса «Стратегические
-- решения» + мягкая ссылка задач на карточку.

CREATE TABLE "strategy_card" (
    "bitrixId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "stageId" TEXT,
    "assignedById" INTEGER,
    "createdById" INTEGER,
    "beginDate" TIMESTAMP(3),
    "closeDate" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "strategy_card_pkey" PRIMARY KEY ("bitrixId")
);

CREATE INDEX "strategy_card_closeDate_idx" ON "strategy_card"("closeDate");
CREATE INDEX "strategy_card_stageId_idx" ON "strategy_card"("stageId");

ALTER TABLE "task_mirror" ADD COLUMN "strategicId" INTEGER;
CREATE INDEX "task_mirror_strategicId_idx" ON "task_mirror"("strategicId");
