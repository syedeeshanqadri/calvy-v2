-- Clinics offer a free follow-up for 14 days by default (the queue screen already assumed it). New clinics get it when they pick the Clinic type.
UPDATE "Business" SET "followUpDays" = 14 WHERE "packId" = 'CLINIC' AND "followUpDays" = 0;
