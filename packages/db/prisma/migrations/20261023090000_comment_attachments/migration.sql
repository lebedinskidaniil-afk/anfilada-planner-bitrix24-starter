-- Вложения комментариев (файлы в Диске Битрикса, метаданные у нас).
ALTER TABLE "comment" ADD COLUMN "attachments" JSONB;
