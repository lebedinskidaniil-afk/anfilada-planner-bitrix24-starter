CREATE TABLE "coordination_week" (
    "ownerId" INTEGER NOT NULL,
    "weekStart" DATE NOT NULL,
    "planText" TEXT,
    "planSubmittedAt" TIMESTAMP(3),
    "reportText" TEXT,
    "reportSubmittedAt" TIMESTAMP(3),
    CONSTRAINT "coordination_week_pkey" PRIMARY KEY ("ownerId", "weekStart"),
    CONSTRAINT "coordination_week_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE
);
