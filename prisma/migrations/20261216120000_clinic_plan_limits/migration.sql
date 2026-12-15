-- Clinic phase 1, step 2: per-role login caps and the India clinic fee are PlanConfig columns (editable in Admin > Plans). Additive; the UPDATEs only set the new columns.
-- AlterTable
ALTER TABLE "PlanConfig" ADD COLUMN     "clinicPlatformFeeMinorIN" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "maxDoctorLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "maxReceptionLogins" INTEGER NOT NULL DEFAULT 0;


UPDATE "PlanConfig" SET "maxDoctorLogins" = 6, "maxReceptionLogins" = 1 WHERE "planId" = 'free';
UPDATE "PlanConfig" SET "maxDoctorLogins" = 10, "maxReceptionLogins" = 3, "clinicPlatformFeeMinorIN" = 1000 WHERE "planId" = 'professional';
