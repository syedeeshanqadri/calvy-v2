-- Why the booking-fee checkout window could not open in the customer's browser and Razorpay's hosted page was used instead. Additive.
ALTER TABLE "Payment" ADD COLUMN "checkoutFallback" TEXT;
