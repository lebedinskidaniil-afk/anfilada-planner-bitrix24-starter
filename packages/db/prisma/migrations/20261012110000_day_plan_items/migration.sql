-- План на день списком: пункты без времени по умолчанию, время опционально.

CREATE TABLE "day_plan_item" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "text" TEXT NOT NULL,
    "minutes" INTEGER,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_plan_item_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "day_plan_item_ownerId_date_idx" ON "day_plan_item"("ownerId", "date");

ALTER TABLE "day_plan_item" ADD CONSTRAINT "day_plan_item_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
