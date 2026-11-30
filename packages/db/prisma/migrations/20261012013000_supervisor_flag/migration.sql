-- Супервизор: право открывать планнер любого сотрудника
-- (исполнительный директор видит планнеры команды на выбор).

ALTER TABLE "bitrix_user" ADD COLUMN "canViewAllPlanners" BOOLEAN NOT NULL DEFAULT false;
