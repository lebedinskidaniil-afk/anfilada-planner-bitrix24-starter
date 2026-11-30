-- Русский полнотекстовый поиск по блокноту.
--
-- Prisma не умеет объявлять GIN-индекс по выражению to_tsvector
-- декларативно (флаг в комментарии модели Note), поэтому индекс
-- добавляется отдельной raw-миграцией.
--
-- Конфигурация 'russian' встроена в PostgreSQL и не зависит от локали
-- кластера: стемминг русских слов работает и на C-локали.

CREATE INDEX IF NOT EXISTS "note_fts_russian_idx" ON "note"
  USING GIN (to_tsvector('russian', coalesce("title", '') || ' ' || coalesce("bodyMarkdown", '')));
