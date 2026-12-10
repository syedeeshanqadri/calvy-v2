-- Additive: which side of the gateway (LIVE or SANDBOX) took each Calvy payment and plan invoice, for the Admin money pages.
-- Every existing row is SANDBOX: nothing has been taken live yet.
ALTER TABLE "Payment" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'SANDBOX';
ALTER TABLE "SubscriptionInvoice" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'SANDBOX';
