-- Clinic phase 1, step 1 (expand only, nothing reads these yet): queue control, check-in state, per-session max tokens / booking close, running-late and close-day stamps, doctor visit notes, login kind.
-- CreateEnum
CREATE TYPE "QueueControl" AS ENUM ('RECEPTION', 'DOCTORS', 'BOTH');

-- CreateEnum
CREATE TYPE "CheckInState" AS ENUM ('NOT_ARRIVED', 'ON_THE_WAY', 'ARRIVED');

-- CreateEnum
CREATE TYPE "TeamKind" AS ENUM ('OTHER', 'DOCTOR', 'RECEPTION');

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN     "checkIn" "CheckInState";

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "doctorNotesForReception" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "queueControl" "QueueControl" NOT NULL DEFAULT 'BOTH';

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "kind" "TeamKind" NOT NULL DEFAULT 'OTHER';

-- AlterTable
ALTER TABLE "TokenSession" ADD COLUMN     "bookingClosesMin" INTEGER,
ADD COLUMN     "maxTokens" INTEGER;

-- CreateTable
CREATE TABLE "SessionDay" (
    "id" TEXT NOT NULL,
    "tokenSessionId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMPTZ(3),
    "closedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitNote" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "staffId" TEXT,
    "body" TEXT NOT NULL,
    "authorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisitNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SessionDay_tokenSessionId_date_key" ON "SessionDay"("tokenSessionId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "VisitNote_appointmentId_key" ON "VisitNote"("appointmentId");

-- CreateIndex
CREATE INDEX "VisitNote_businessId_staffId_idx" ON "VisitNote"("businessId", "staffId");

-- AddForeignKey
ALTER TABLE "SessionDay" ADD CONSTRAINT "SessionDay_tokenSessionId_fkey" FOREIGN KEY ("tokenSessionId") REFERENCES "TokenSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitNote" ADD CONSTRAINT "VisitNote_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

