-- Additive: tabel SyncJob baru. Tidak mengubah tabel lain.
-- Rollback: docs/migration/sync-job-rollback.sql

CREATE TYPE "SyncJobKind" AS ENUM ('RTS_SYNC', 'INPUT_MENGANTAR_PULL', 'SCALEV_SYNC', 'MENGANTAR_PICKUP_SYNC');

CREATE TYPE "SyncJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');

CREATE TYPE "SyncJobTrigger" AS ENUM ('MANUAL', 'CRON');

CREATE TABLE "SyncJob" (
    "id" TEXT NOT NULL,
    "kind" "SyncJobKind" NOT NULL,
    "status" "SyncJobStatus" NOT NULL,
    "trigger" "SyncJobTrigger" NOT NULL,
    "triggeredById" TEXT,
    "progress" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SyncJob_kind_status_idx" ON "SyncJob"("kind", "status");
