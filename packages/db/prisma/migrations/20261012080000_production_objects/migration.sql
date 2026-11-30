-- Объекты производства (смарт-процесс «Производство»)
-- и привязка задач к объектам из UF_CRM_TASK ("T<hex>_<id>").

CREATE TABLE "production_object" (
    "bitrixId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "stageId" TEXT,
    "assignedById" INTEGER,
    "beginDate" TIMESTAMP(3),
    "closeDate" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "production_object_pkey" PRIMARY KEY ("bitrixId")
);

CREATE INDEX "production_object_closeDate_idx" ON "production_object"("closeDate");

-- Мягкая ссылка без FK: синк задач может опередить синк объектов.
ALTER TABLE "task_mirror" ADD COLUMN "objectId" INTEGER;
CREATE INDEX "task_mirror_objectId_idx" ON "task_mirror"("objectId");
