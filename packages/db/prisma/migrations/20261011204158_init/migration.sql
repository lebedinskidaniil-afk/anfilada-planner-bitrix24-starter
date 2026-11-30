-- CreateEnum
CREATE TYPE "AppRole" AS ENUM ('USER', 'MANAGER', 'ADMIN');

-- CreateEnum
CREATE TYPE "SeriesKind" AS ENUM ('MEETING', 'REPORT', 'RITUAL', 'CHECK');

-- CreateEnum
CREATE TYPE "ReminderChannel" AS ENUM ('BITRIX_BOT', 'BITRIX_NOTIFY', 'PUSH', 'EMAIL', 'TELEGRAM');

-- CreateEnum
CREATE TYPE "ReminderAnchor" AS ENUM ('START', 'END', 'DAY_START');

-- CreateEnum
CREATE TYPE "OccurrenceStatus" AS ENUM ('PLANNED', 'DONE', 'SKIPPED', 'MOVED');

-- CreateEnum
CREATE TYPE "ReminderJobStatus" AS ENUM ('PENDING', 'SENT', 'ACKED', 'FAILED', 'CANCELLED', 'SUPPRESSED');

-- CreateEnum
CREATE TYPE "ReminderSourceType" AS ENUM ('OCCURRENCE', 'TASK', 'DAY_PLAN');

-- CreateEnum
CREATE TYPE "DayPlanStatus" AS ENUM ('DRAFT', 'COMMITTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "NoteKind" AS ENUM ('FREE', 'DAILY', 'MEETING_MINUTES', 'REPORT_DRAFT', 'WEEKLY_PLAN');

-- CreateEnum
CREATE TYPE "CommentTarget" AS ENUM ('TASK', 'OCCURRENCE', 'NOTE', 'TIME_BLOCK', 'DAY_PLAN', 'SERIES');

-- CreateEnum
CREATE TYPE "SyncState" AS ENUM ('LOCAL_ONLY', 'SYNCED', 'PENDING_PUSH', 'FAILED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED', 'DEAD');

-- CreateEnum
CREATE TYPE "PrintDocType" AS ENUM ('DAY_PLAN', 'WEEK_PLAN', 'MONTH_PLAN', 'AGENDA', 'MEETING_MINUTES', 'OWNERS_REPORT', 'TASK_LIST', 'WEEKLY_REVIEW');

-- CreateEnum
CREATE TYPE "PrintJobStatus" AS ENUM ('PENDING', 'RENDERING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "portal_config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "domain" TEXT NOT NULL,
    "botId" INTEGER,
    "botClientId" TEXT,
    "botAppToken" TEXT,
    "botCommandIds" JSONB NOT NULL DEFAULT '{}',
    "appInstalled" BOOLEAN NOT NULL DEFAULT false,
    "appInstalledAt" TIMESTAMP(3),
    "boundPlacements" JSONB NOT NULL DEFAULT '[]',
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "portal_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bitrix_auth" (
    "id" SERIAL NOT NULL,
    "bitrixUserId" INTEGER NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "scope" TEXT,
    "memberId" TEXT,
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bitrix_auth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "bitrixUserId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "inIframe" BOOLEAN NOT NULL DEFAULT false,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bitrix_user" (
    "bitrixId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "secondName" TEXT,
    "email" TEXT,
    "workPosition" TEXT,
    "photoUrl" TEXT,
    "mobile" TEXT,
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "departmentIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "isPortalAdmin" BOOLEAN NOT NULL DEFAULT false,
    "appRole" "AppRole" NOT NULL DEFAULT 'USER',
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bitrix_user_pkey" PRIMARY KEY ("bitrixId")
);

-- CreateTable
CREATE TABLE "department" (
    "bitrixId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" INTEGER,
    "headId" INTEGER,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "department_pkey" PRIMARY KEY ("bitrixId")
);

-- CreateTable
CREATE TABLE "user_settings" (
    "bitrixUserId" INTEGER NOT NULL,
    "workDayStartMin" INTEGER NOT NULL DEFAULT 540,
    "workDayEndMin" INTEGER NOT NULL DEFAULT 1080,
    "weekStartsOn" INTEGER NOT NULL DEFAULT 1,
    "quietHoursStartMin" INTEGER NOT NULL DEFAULT 1320,
    "quietHoursEndMin" INTEGER NOT NULL DEFAULT 480,
    "notifyOnWeekends" BOOLEAN NOT NULL DEFAULT false,
    "countWorkingDaysByDefault" BOOLEAN NOT NULL DEFAULT true,
    "defaultChannels" "ReminderChannel"[] DEFAULT ARRAY['BITRIX_BOT']::"ReminderChannel"[],
    "dailyDigestMin" INTEGER DEFAULT 540,
    "eveningReviewMin" INTEGER DEFAULT 1080,
    "digestEnabled" BOOLEAN NOT NULL DEFAULT true,
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "theme" TEXT NOT NULL DEFAULT 'brutal',
    "themeFollowSystem" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_settings_pkey" PRIMARY KEY ("bitrixUserId")
);

-- CreateTable
CREATE TABLE "holiday" (
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "isWorkingDay" BOOLEAN NOT NULL DEFAULT false,
    "year" INTEGER NOT NULL,

    CONSTRAINT "holiday_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "series" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "kind" "SeriesKind" NOT NULL DEFAULT 'MEETING',
    "rrule" TEXT,
    "dtStart" TIMESTAMP(3) NOT NULL,
    "durationMin" INTEGER NOT NULL DEFAULT 60,
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
    "rdates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "exdates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "until" TIMESTAMP(3),
    "location" TEXT,
    "attendeeIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "color" TEXT NOT NULL DEFAULT '#000000',
    "syncToBitrixCalendar" BOOLEAN NOT NULL DEFAULT false,
    "bitrixSectionId" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "setupHint" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "series_reminder" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "offsetMinutes" INTEGER NOT NULL,
    "anchor" "ReminderAnchor" NOT NULL DEFAULT 'START',
    "useWorkingDays" BOOLEAN NOT NULL DEFAULT false,
    "channel" "ReminderChannel" NOT NULL DEFAULT 'BITRIX_BOT',
    "template" TEXT NOT NULL,
    "requiresConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "repeatAfterMin" INTEGER,
    "escalateToIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "escalateAfterMin" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "series_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "occurrence" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "originalStartAt" TIMESTAMP(3) NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "status" "OccurrenceStatus" NOT NULL DEFAULT 'PLANNED',
    "completedAt" TIMESTAMP(3),
    "statusNote" TEXT,
    "bitrixEventId" INTEGER,
    "titleOverride" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "occurrence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder_job" (
    "id" TEXT NOT NULL,
    "sourceType" "ReminderSourceType" NOT NULL DEFAULT 'OCCURRENCE',
    "sourceId" TEXT NOT NULL,
    "occurrenceId" TEXT,
    "seriesReminderId" TEXT,
    "recipientId" INTEGER NOT NULL,
    "sentToId" INTEGER,
    "fireAt" TIMESTAMP(3) NOT NULL,
    "channel" "ReminderChannel" NOT NULL,
    "message" TEXT NOT NULL,
    "status" "ReminderJobStatus" NOT NULL DEFAULT 'PENDING',
    "sentAt" TIMESTAMP(3),
    "ackAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "bitrixMessageId" INTEGER,
    "queueJobId" TEXT,
    "awaitingAck" BOOLEAN NOT NULL DEFAULT false,
    "escalatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reminder_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "day_plan" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "status" "DayPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "intention" TEXT,
    "plannedMin" INTEGER NOT NULL DEFAULT 0,
    "committedAt" TIMESTAMP(3),
    "shutdownNote" TEXT,
    "mood" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_block" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "color" TEXT,
    "notes" TEXT,
    "bitrixTaskId" INTEGER,
    "occurrenceId" TEXT,
    "dayPlanId" TEXT,
    "plannedMin" INTEGER,
    "actualMin" INTEGER,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "time_block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "bodyMarkdown" TEXT NOT NULL DEFAULT '',
    "kind" "NoteKind" NOT NULL DEFAULT 'FREE',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "bitrixTaskId" INTEGER,
    "occurrenceId" TEXT,
    "seriesId" TEXT,
    "dayPlanId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment" (
    "id" TEXT NOT NULL,
    "authorId" INTEGER NOT NULL,
    "target" "CommentTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "bitrixCommentId" INTEGER,
    "bitrixTaskId" INTEGER,
    "syncState" "SyncState" NOT NULL DEFAULT 'LOCAL_ONLY',
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_mirror" (
    "bitrixId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "responsibleId" INTEGER,
    "createdById" INTEGER,
    "accompliceIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "auditorIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "deadline" TIMESTAMP(3),
    "startDatePlan" TIMESTAMP(3),
    "endDatePlan" TIMESTAMP(3),
    "createdDate" TIMESTAMP(3),
    "closedDate" TIMESTAMP(3),
    "changedDate" TIMESTAMP(3),
    "groupId" INTEGER,
    "stageId" INTEGER,
    "flowId" INTEGER,
    "parentId" INTEGER,
    "timeEstimateSec" INTEGER NOT NULL DEFAULT 0,
    "timeSpentSec" INTEGER NOT NULL DEFAULT 0,
    "commentsCount" INTEGER NOT NULL DEFAULT 0,
    "newCommentsCount" INTEGER NOT NULL DEFAULT 0,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "plannedForDate" DATE,
    "isTriaged" BOOLEAN NOT NULL DEFAULT false,
    "localNote" TEXT,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_mirror_pkey" PRIMARY KEY ("bitrixId")
);

-- CreateTable
CREATE TABLE "task_checklist_item" (
    "id" TEXT NOT NULL,
    "bitrixTaskId" INTEGER NOT NULL,
    "bitrixItemId" INTEGER,
    "title" TEXT NOT NULL,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "sortIndex" INTEGER NOT NULL DEFAULT 0,
    "parentItemId" INTEGER,

    CONSTRAINT "task_checklist_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_section_mirror" (
    "bitrixId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "calType" TEXT NOT NULL,
    "color" TEXT,
    "canWrite" BOOLEAN NOT NULL DEFAULT false,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calendar_section_mirror_pkey" PRIMARY KEY ("bitrixId")
);

-- CreateTable
CREATE TABLE "calendar_event_mirror" (
    "bitrixId" INTEGER NOT NULL,
    "parentId" INTEGER,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "isAllDay" BOOLEAN NOT NULL DEFAULT false,
    "timeZone" TEXT NOT NULL DEFAULT 'Europe/Moscow',
    "sectionId" INTEGER NOT NULL,
    "ownerId" INTEGER,
    "location" TEXT,
    "color" TEXT,
    "accessibility" TEXT,
    "importance" TEXT,
    "rruleRaw" JSONB,
    "hasRecurrence" BOOLEAN NOT NULL DEFAULT false,
    "attendeeIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "isMeeting" BOOLEAN NOT NULL DEFAULT false,
    "createdFromOccurrenceId" TEXT,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_event_mirror_pkey" PRIMARY KEY ("bitrixId")
);

-- CreateTable
CREATE TABLE "outbox_event" (
    "id" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "asUserId" INTEGER,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 6,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "result" JSONB,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_cursor" (
    "entity" TEXT NOT NULL,
    "lastChangedDate" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "backfillDone" BOOLEAN NOT NULL DEFAULT false,
    "backfillCursor" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sync_cursor_pkey" PRIMARY KEY ("entity")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "actorId" INTEGER,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "changes" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_thread" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "title" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'app',
    "bitrixDialogId" TEXT,
    "model" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_thread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_message" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "toolCalls" JSONB,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_client" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecretHash" TEXT,
    "clientName" TEXT NOT NULL,
    "redirectUris" TEXT[],
    "grantTypes" TEXT[] DEFAULT ARRAY['authorization_code', 'refresh_token']::TEXT[],
    "scopes" TEXT[] DEFAULT ARRAY['planner:read', 'planner:write']::TEXT[],
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_auth_code" (
    "code" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "bitrixUserId" INTEGER NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "scopes" TEXT[],
    "codeChallenge" TEXT NOT NULL,
    "codeChallengeMethod" TEXT NOT NULL DEFAULT 'S256',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_auth_code_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "mcp_token" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "refreshTokenHash" TEXT,
    "clientId" TEXT NOT NULL,
    "bitrixUserId" INTEGER NOT NULL,
    "scopes" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_token_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "print_job" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "docType" "PrintDocType" NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "status" "PrintJobStatus" NOT NULL DEFAULT 'PENDING',
    "filePath" TEXT,
    "fileSize" INTEGER,
    "renderToken" TEXT,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "print_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bitrix_auth_bitrixUserId_key" ON "bitrix_auth"("bitrixUserId");

-- CreateIndex
CREATE INDEX "bitrix_auth_expiresAt_idx" ON "bitrix_auth"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "session_tokenHash_key" ON "session"("tokenHash");

-- CreateIndex
CREATE INDEX "session_bitrixUserId_idx" ON "session"("bitrixUserId");

-- CreateIndex
CREATE INDEX "session_expiresAt_idx" ON "session"("expiresAt");

-- CreateIndex
CREATE INDEX "bitrix_user_isActive_idx" ON "bitrix_user"("isActive");

-- CreateIndex
CREATE INDEX "holiday_year_idx" ON "holiday"("year");

-- CreateIndex
CREATE INDEX "series_ownerId_isActive_idx" ON "series"("ownerId", "isActive");

-- CreateIndex
CREATE INDEX "series_reminder_seriesId_idx" ON "series_reminder"("seriesId");

-- CreateIndex
CREATE INDEX "occurrence_startAt_idx" ON "occurrence"("startAt");

-- CreateIndex
CREATE INDEX "occurrence_status_startAt_idx" ON "occurrence"("status", "startAt");

-- CreateIndex
CREATE UNIQUE INDEX "occurrence_seriesId_originalStartAt_key" ON "occurrence"("seriesId", "originalStartAt");

-- CreateIndex
CREATE INDEX "reminder_job_status_fireAt_idx" ON "reminder_job"("status", "fireAt");

-- CreateIndex
CREATE INDEX "reminder_job_recipientId_fireAt_idx" ON "reminder_job"("recipientId", "fireAt");

-- CreateIndex
CREATE INDEX "reminder_job_awaitingAck_fireAt_idx" ON "reminder_job"("awaitingAck", "fireAt");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_job_sourceType_sourceId_seriesReminderId_fireAt_key" ON "reminder_job"("sourceType", "sourceId", "seriesReminderId", "fireAt");

-- CreateIndex
CREATE INDEX "day_plan_date_idx" ON "day_plan"("date");

-- CreateIndex
CREATE UNIQUE INDEX "day_plan_ownerId_date_key" ON "day_plan"("ownerId", "date");

-- CreateIndex
CREATE INDEX "time_block_ownerId_startAt_idx" ON "time_block"("ownerId", "startAt");

-- CreateIndex
CREATE INDEX "time_block_bitrixTaskId_idx" ON "time_block"("bitrixTaskId");

-- CreateIndex
CREATE INDEX "note_ownerId_updatedAt_idx" ON "note"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "note_bitrixTaskId_idx" ON "note"("bitrixTaskId");

-- CreateIndex
CREATE INDEX "note_kind_idx" ON "note"("kind");

-- CreateIndex
CREATE INDEX "comment_target_targetId_createdAt_idx" ON "comment"("target", "targetId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "comment_bitrixTaskId_bitrixCommentId_key" ON "comment"("bitrixTaskId", "bitrixCommentId");

-- CreateIndex
CREATE INDEX "task_mirror_responsibleId_status_idx" ON "task_mirror"("responsibleId", "status");

-- CreateIndex
CREATE INDEX "task_mirror_deadline_idx" ON "task_mirror"("deadline");

-- CreateIndex
CREATE INDEX "task_mirror_changedDate_idx" ON "task_mirror"("changedDate");

-- CreateIndex
CREATE INDEX "task_mirror_plannedForDate_idx" ON "task_mirror"("plannedForDate");

-- CreateIndex
CREATE INDEX "task_mirror_groupId_idx" ON "task_mirror"("groupId");

-- CreateIndex
CREATE INDEX "task_checklist_item_bitrixTaskId_idx" ON "task_checklist_item"("bitrixTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "task_checklist_item_bitrixTaskId_bitrixItemId_key" ON "task_checklist_item"("bitrixTaskId", "bitrixItemId");

-- CreateIndex
CREATE INDEX "calendar_section_mirror_ownerId_idx" ON "calendar_section_mirror"("ownerId");

-- CreateIndex
CREATE INDEX "calendar_event_mirror_ownerId_startAt_idx" ON "calendar_event_mirror"("ownerId", "startAt");

-- CreateIndex
CREATE INDEX "calendar_event_mirror_startAt_endAt_idx" ON "calendar_event_mirror"("startAt", "endAt");

-- CreateIndex
CREATE INDEX "calendar_event_mirror_sectionId_idx" ON "calendar_event_mirror"("sectionId");

-- CreateIndex
CREATE INDEX "outbox_event_status_nextAttemptAt_idx" ON "outbox_event"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "outbox_event_entityType_entityId_idx" ON "outbox_event"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_log_entityType_entityId_createdAt_idx" ON "audit_log"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_log_actorId_createdAt_idx" ON "audit_log"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_thread_ownerId_updatedAt_idx" ON "ai_thread"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "ai_thread_bitrixDialogId_idx" ON "ai_thread"("bitrixDialogId");

-- CreateIndex
CREATE INDEX "ai_message_threadId_createdAt_idx" ON "ai_message"("threadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_client_clientId_key" ON "mcp_client"("clientId");

-- CreateIndex
CREATE INDEX "mcp_auth_code_expiresAt_idx" ON "mcp_auth_code"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_token_tokenHash_key" ON "mcp_token"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_token_refreshTokenHash_key" ON "mcp_token"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "mcp_token_bitrixUserId_idx" ON "mcp_token"("bitrixUserId");

-- CreateIndex
CREATE INDEX "mcp_token_expiresAt_idx" ON "mcp_token"("expiresAt");

-- CreateIndex
CREATE INDEX "print_job_ownerId_createdAt_idx" ON "print_job"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "print_job_status_idx" ON "print_job"("status");

-- AddForeignKey
ALTER TABLE "bitrix_auth" ADD CONSTRAINT "bitrix_auth_bitrixUserId_fkey" FOREIGN KEY ("bitrixUserId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_bitrixUserId_fkey" FOREIGN KEY ("bitrixUserId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_bitrixUserId_fkey" FOREIGN KEY ("bitrixUserId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series_reminder" ADD CONSTRAINT "series_reminder_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "series"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "occurrence" ADD CONSTRAINT "occurrence_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "series"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_job" ADD CONSTRAINT "reminder_job_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_job" ADD CONSTRAINT "reminder_job_seriesReminderId_fkey" FOREIGN KEY ("seriesReminderId") REFERENCES "series_reminder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_plan" ADD CONSTRAINT "day_plan_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_block" ADD CONSTRAINT "time_block_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_block" ADD CONSTRAINT "time_block_bitrixTaskId_fkey" FOREIGN KEY ("bitrixTaskId") REFERENCES "task_mirror"("bitrixId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_block" ADD CONSTRAINT "time_block_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_block" ADD CONSTRAINT "time_block_dayPlanId_fkey" FOREIGN KEY ("dayPlanId") REFERENCES "day_plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_bitrixTaskId_fkey" FOREIGN KEY ("bitrixTaskId") REFERENCES "task_mirror"("bitrixId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note" ADD CONSTRAINT "note_dayPlanId_fkey" FOREIGN KEY ("dayPlanId") REFERENCES "day_plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_bitrixTaskId_fkey" FOREIGN KEY ("bitrixTaskId") REFERENCES "task_mirror"("bitrixId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_mirror" ADD CONSTRAINT "task_mirror_responsibleId_fkey" FOREIGN KEY ("responsibleId") REFERENCES "bitrix_user"("bitrixId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_checklist_item" ADD CONSTRAINT "task_checklist_item_bitrixTaskId_fkey" FOREIGN KEY ("bitrixTaskId") REFERENCES "task_mirror"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_event_mirror" ADD CONSTRAINT "calendar_event_mirror_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "calendar_section_mirror"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "bitrix_user"("bitrixId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_thread" ADD CONSTRAINT "ai_thread_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_message" ADD CONSTRAINT "ai_message_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ai_thread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_auth_code" ADD CONSTRAINT "mcp_auth_code_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "mcp_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_token" ADD CONSTRAINT "mcp_token_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "mcp_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_token" ADD CONSTRAINT "mcp_token_bitrixUserId_fkey" FOREIGN KEY ("bitrixUserId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "bitrix_user"("bitrixId") ON DELETE CASCADE ON UPDATE CASCADE;
