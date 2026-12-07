-- One reminder cadence per owner account: the last time ANY owner reminder (onboarding or verification) was queued.
ALTER TABLE "User" ADD COLUMN "lastOwnerReminderAt" TIMESTAMP(3);
-- Staff memberships of a business soft-deleted for not verifying in time are suspended (lib/verifyExpiry.ts); Admin → Restore clears it.
ALTER TABLE "TeamMember" ADD COLUMN "suspendedAt" TIMESTAMP(3);
