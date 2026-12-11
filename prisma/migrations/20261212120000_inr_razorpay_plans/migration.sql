-- India plan billing on Razorpay: the first-period order, the mandate waiting to be authorised, and the "no mandate yet" flag. Additive only.
ALTER TABLE "Subscription" ADD COLUMN "firstOrderId" TEXT;
ALTER TABLE "Subscription" ADD COLUMN "pendingMandateId" TEXT;
ALTER TABLE "Subscription" ADD COLUMN "autoRenewPending" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Subscription_firstOrderId_key" ON "Subscription"("firstOrderId");
CREATE UNIQUE INDEX "Subscription_pendingMandateId_key" ON "Subscription"("pendingMandateId");
