// Which gateway takes Calvy's OWN booking fee (the India Free-plan Rs 10). Razorpay only: Cashfree is disabled for new payments (step 34).
// The Cashfree code stays so historical records, existing Cashfree subscriptions and their webhooks remain readable. This is only about Calvy's
// money: a business's own connected gateway is never affected. CALVY_PAYMENT_GATEWAY is ignored now (any value means Razorpay).
export type CalvyGateway = "razorpay";

export function calvyFeeGateway(_env: Record<string, string | undefined> = process.env): CalvyGateway {
  return "razorpay";
}
