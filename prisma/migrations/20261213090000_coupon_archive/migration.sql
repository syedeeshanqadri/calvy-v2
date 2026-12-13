-- Coupon archive. Additive: one nullable column.
ALTER TABLE "Coupon" ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
