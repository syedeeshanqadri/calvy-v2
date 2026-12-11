// LIVE or SANDBOX for a payment, decided once when the row is created and stored (Payment.mode, SubscriptionInvoice.mode), so the Admin money
// pages can show real money apart from test money. Data only: nothing here changes how a payment is taken.
export type PayMode = "LIVE" | "SANDBOX";

/** Calvy's own booking fee: Razorpay by the key prefix (rzp_live_), Cashfree LIVE only when CASHFREE_ENV is exactly "production". A business's own gateway: its own LIVE/TEST mode. The mock is always SANDBOX. */
export function paymentMode(provider: string, gateway?: { mode?: string | null } | null, env: Record<string, string | undefined> = process.env): PayMode {
  if (provider === "MOCK") return "SANDBOX";
  if (gateway) return gateway.mode === "LIVE" ? "LIVE" : "SANDBOX";
  if (provider === "RAZORPAY") return (env.RAZORPAY_KEY_ID ?? "").startsWith("rzp_live_") ? "LIVE" : "SANDBOX";
  return provider === "CASHFREE" && env.CASHFREE_ENV === "production" ? "LIVE" : "SANDBOX";
}

/** A plan invoice: Cashfree by CASHFREE_ENV, Razorpay by the key prefix (rzp_live_). */
export function invoiceMode(gateway: string, env: Record<string, string | undefined> = process.env): PayMode {
  if (gateway === "RAZORPAY") return (env.RAZORPAY_KEY_ID ?? "").startsWith("rzp_live_") ? "LIVE" : "SANDBOX";
  return env.CASHFREE_ENV === "production" ? "LIVE" : "SANDBOX";
}
