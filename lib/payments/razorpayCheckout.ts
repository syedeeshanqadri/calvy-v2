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
  /** What Razorpay's page says the payment is for. Default: the booking fee. A plan's first period sets its own. */
  description?: string;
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
    description: (c.description ?? `Booking confirmation fee for ${c.businessName}`).slice(0, 250),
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

// ---- When the checkout window cannot open (ad blockers, Brave Shields) ----
/** Razorpay's hosted checkout: a plain form POST, so our page needs no third-party script. Same order, same signed result posted to callback_url. */
export const RAZORPAY_HOSTED = "https://api.razorpay.com/v1/checkout/embedded";
/** How long the checkout window has to show itself before the hosted page is used instead. */
export const CHECKOUT_OPEN_TIMEOUT_MS = 6_000;
/** If the browser has still not left our page this long after submitting the hosted form, that is blocked too. */
export const HOSTED_LEAVE_TIMEOUT_MS = 8_000;

export function razorpayHostedFields(c: RazorpayFeeCheckout, cancelUrl: string): Record<string, string> {
  const o = razorpayFeeOptions(c);
  return { key_id: c.keyId, order_id: c.razorpayOrderId, name: o.name, description: o.description, callback_url: c.callbackUrl, cancel_url: cancelUrl };
}
