-- Делегирование планнера: ассистент ведёт планнер руководителя


CREATE TABLE "delegation" (
    "id" TEXT NOT NULL,
    "assistantId" INTEGER NOT NULL,
    "principalId" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delegation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "delegation_assistantId_principalId_key" ON "delegation"("assistantId", "principalId");
CREATE INDEX "delegation_assistantId_idx" ON "delegation"("assistantId");

ALTER TABLE "delegation" ADD CONSTRAINT "delegation_assistantId_fkey"
    FOREIGN KEY ("assistantId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_principalId_fkey"
    FOREIGN KEY ("principalId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
