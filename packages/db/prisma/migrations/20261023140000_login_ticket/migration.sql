-- Одноразовые билеты входа (обход блокировки сторонних cookies в iframe
-- и мобильном приложении Битрикс24).
CREATE TABLE "login_ticket" (
    "id" TEXT NOT NULL,
    "bitrixUserId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_ticket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "login_ticket_tokenHash_key" ON "login_ticket"("tokenHash");
CREATE INDEX "login_ticket_expiresAt_idx" ON "login_ticket"("expiresAt");
