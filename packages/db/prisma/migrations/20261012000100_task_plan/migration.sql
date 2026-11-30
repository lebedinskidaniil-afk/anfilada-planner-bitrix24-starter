-- Личный план задач на день (TaskPlan): замена общих колонок
-- task_mirror.plannedForDate / isTriaged на независимое планирование
-- каждым сотрудником.

CREATE TABLE "task_plan" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "bitrixTaskId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_plan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "task_plan_ownerId_bitrixTaskId_key" ON "task_plan"("ownerId", "bitrixTaskId");
CREATE INDEX "task_plan_ownerId_date_idx" ON "task_plan"("ownerId", "date");

ALTER TABLE "task_plan" ADD CONSTRAINT "task_plan_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_plan" ADD CONSTRAINT "task_plan_bitrixTaskId_fkey"
    FOREIGN KEY ("bitrixTaskId") REFERENCES "task_mirror"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;


-- единственному реальному пользователю функции до этой миграции.
