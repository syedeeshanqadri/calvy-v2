// Razorpay Checkout options for Calvy's Rs 10 booking fee (pure; used by the platform's /pay page). UPI is shown first, every other method stays
// available. `redirect` + `callback_url`: Razorpay POSTs the result to our return endpoint, which verifies the signature server-side. Closing the
// window leaves the customer on /pay with a "Pay" button; `timeout` closes Checkout when the held slot lapses.
export const RAZORPAY_SDK = "https://checkout.razorpay.com/v1/checkout.js";

export interface RazorpayFeeCheckout {
  keyId: string;
  razorpayOrderId: string;
  amountMinor: number;
  currency: string;
  /** The platform return endpoint (absolute). */
  callbackUrl: string;
  businessName: string;
  /** Epoch ms when the held slot lapses, or null. */
  holdExpiresAt: number | null;
}

export function razorpayFeeOptions(c: RazorpayFeeCheckout, now = Date.now()) {
  const left = c.holdExpiresAt ? Math.floor((c.holdExpiresAt - now) / 1000) : null;
  return {
    key: c.keyId,
    order_id: c.razorpayOrderId,
    amount: c.amountMinor,
    currency: c.currency,
    name: "Calvy",
    description: `Booking confirmation fee for ${c.businessName}`.slice(0, 250),
    callback_url: c.callbackUrl,
    redirect: true,
    ...(left !== null ? { timeout: Math.max(30, left) } : {}),
    config: {
      display: {
        blocks: { upi: { name: "Pay with UPI", instruments: [{ method: "upi" }] } },
        sequence: ["block.upi"],
        preferences: { show_default_blocks: true },
      },
    },
  };
}
