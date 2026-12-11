-- Booking rules. Additive: new columns have defaults, and EmailVerifyCode.userId only becomes optional (old code always writes it).
ALTER TABLE "Business" ADD COLUMN "allowMultiService" BOOLEAN;

ALTER TABLE "Service" ADD COLUMN "returningOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Service" ADD COLUMN "exclusive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Service" ADD COLUMN "qualifyingServiceIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "EmailVerifyCode" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "EmailVerifyCode" ADD COLUMN "customerId" TEXT;
CREATE UNIQUE INDEX "EmailVerifyCode_customerId_key" ON "EmailVerifyCode"("customerId");
ALTER TABLE "EmailVerifyCode" ADD CONSTRAINT "EmailVerifyCode_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
