// Which gateway takes Calvy's OWN booking fee (the India Free-plan Rs 10). CALVY_PAYMENT_GATEWAY: "razorpay" (the default) or "cashfree" (the
// dormant fallback). This is only about Calvy's money: a business's own connected gateway is never affected. Plan billing does not read it yet.
export type CalvyGateway = "razorpay" | "cashfree";

export function calvyFeeGateway(env: Record<string, string | undefined> = process.env): CalvyGateway {
  return env.CALVY_PAYMENT_GATEWAY?.trim().toLowerCase() === "cashfree" ? "cashfree" : "razorpay";
}
