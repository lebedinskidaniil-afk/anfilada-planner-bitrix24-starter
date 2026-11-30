BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "day_plan"
  ADD COLUMN "reportDraft" TEXT,
  ADD COLUMN "reportAutomatic" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE "day_plan_move" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "sourceDate" DATE NOT NULL,
    "destinationDate" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "day_plan_move_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "day_plan_move_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "day_plan_move_sourceDate_ownerId_idx" ON "day_plan_move"("sourceDate", "ownerId");
COMMIT;
