-- CreateTable
CREATE TABLE "CronRun" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "counts" JSONB NOT NULL,

    CONSTRAINT "CronRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CronMonitor" (
    "job" TEXT NOT NULL,
    "lastSuccessAt" TIMESTAMPTZ(3),
    "lastAlertAt" TIMESTAMPTZ(3),
    "alertingSince" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CronMonitor_pkey" PRIMARY KEY ("job")
);

-- CreateIndex
CREATE INDEX "CronRun_job_finishedAt_idx" ON "CronRun"("job", "finishedAt");

