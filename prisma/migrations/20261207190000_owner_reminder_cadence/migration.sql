-- One reminder cadence per owner account: the last time ANY owner reminder (onboarding or verification) was queued.
ALTER TABLE "User" ADD COLUMN "lastOwnerReminderAt" TIMESTAMP(3);
