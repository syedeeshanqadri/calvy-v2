-- Payment disputes (Razorpay chargebacks) raised against payments Calvy itself received. Additive: one new table.
CREATE TABLE "PaymentDispute" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
    "providerDisputeId" TEXT NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "paymentId" TEXT,
    "businessId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" TEXT,
    "phase" TEXT,
    "status" TEXT NOT NULL,
    "respondBy" TIMESTAMPTZ(3),
    "lastEvent" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentDispute_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentDispute_providerDisputeId_key" ON "PaymentDispute"("providerDisputeId");
CREATE INDEX "PaymentDispute_status_createdAt_idx" ON "PaymentDispute"("status", "createdAt");
CREATE INDEX "PaymentDispute_providerPaymentId_idx" ON "PaymentDispute"("providerPaymentId");
