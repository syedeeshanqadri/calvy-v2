-- Pre-live hardening, item 2 (refunds): additive only.
-- A gateway refund that returns part of a payment gets its own status; plan invoices record what was refunded.

-- AlterEnum
ALTER TYPE "PayStatus" ADD VALUE 'PARTIALLY_REFUNDED';

-- AlterTable
ALTER TABLE "SubscriptionInvoice" ADD COLUMN     "refundedAt" TIMESTAMPTZ(3),
ADD COLUMN     "refundedMinor" INTEGER NOT NULL DEFAULT 0;
