-- История чата с ИИ-секретарём: серверное хранение, переживает вкладку.

CREATE TABLE "secretary_message" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "secretary_message_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "secretary_message_ownerId_createdAt_idx" ON "secretary_message"("ownerId", "createdAt");

ALTER TABLE "secretary_message" ADD CONSTRAINT "secretary_message_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
