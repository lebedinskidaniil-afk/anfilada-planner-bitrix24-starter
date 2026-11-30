BEGIN;

ALTER TABLE "day_plan" ADD COLUMN "reportSupplement" TEXT;

ALTER TABLE "coordination_week"
    ADD COLUMN "itemsReady" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "reportSupplement" TEXT,
    ADD COLUMN "reportAutomatic" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "CoordinationWeekItemStatus" AS ENUM ('PENDING', 'DONE', 'NOT_DONE', 'MOVED');

CREATE TABLE "coordination_week_item" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "weekStart" DATE NOT NULL,
    "text" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "CoordinationWeekItemStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "movedTo" DATE,
    "carriedFrom" DATE,
    "carriedFromId" TEXT,

    CONSTRAINT "coordination_week_item_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "coordination_week_item_ownerId_weekStart_fkey"
      FOREIGN KEY ("ownerId", "weekStart") REFERENCES "coordination_week"("ownerId", "weekStart")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "coordination_week_item_ownerId_weekStart_position_idx"
    ON "coordination_week_item"("ownerId", "weekStart", "position");
CREATE UNIQUE INDEX "coordination_week_item_carriedFromId_key"
    ON "coordination_week_item"("carriedFromId");

COMMIT;
