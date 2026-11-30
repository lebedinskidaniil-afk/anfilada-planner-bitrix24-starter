-- Напоминания по получателю: ассистент (делегирование) получает свою копию
-- напоминаний руководителя. recipientId входит в ключ идемпотентности.

DROP INDEX "reminder_job_sourceType_sourceId_seriesReminderId_fireAt_key";

CREATE UNIQUE INDEX "reminder_job_sourceType_sourceId_seriesReminderId_fireAt_rec_key"
  ON "reminder_job"("sourceType", "sourceId", "seriesReminderId", "fireAt", "recipientId");
