// Payment gateway interface. Implementations: mock.ts (tests, dev without keys) and cashfree.ts.
// Money is in integer minor units; adapters convert to the gateway's format.

export type ProviderName = "MOCK" | "CASHFREE" | "RAZORPAY" | "PHONEPE" | "PAYU" | "CCAVENUE" | "PAYTM" | "STRIPE" | "PAYPAL";

export interface CreateOrderInput {
  /** Our order id (also the gateway's order_id): unique, [A-Za-z0-9_-], max 45 chars. */
  orderId: string;
  amountMinor: number;
  currency: string;
  customer: { id: string; name: string; email: string; phone: string };
  /** Where the customer lands after checkout. Cashfree replaces {order_id}. */
  returnUrl: string;
  /** Webhook URL for this order (defaults to the one set in the gateway dashboard). */
  notifyUrl?: string;
  note?: string;
  tags?: Record<string, string>;
  /** When the gateway stops accepting payment for this order (set to the hold expiry). */
  expiresAt?: Date;
}

export interface CreatedOrder {
  providerOrderId: string;
  /** Token the checkout page needs (Cashfree payment_session_id). For redirect gateways it is the hosted payment page URL. */
  sessionId: string;
  /** The gateway's own id for the order when it differs from ours (Razorpay payment link id, PhonePe orderId). */
  gatewayRef?: string;
  /** True when sessionId is a URL to send the customer to (Razorpay, PhonePe, Stripe, PayPal) instead of a Cashfree SDK session. */
  redirect?: boolean;
  /** PayU, CCAvenue and Paytm take the customer to their page with a form POST: the browser submits these fields to `url`. */
  post?: { url: string; fields: Record<string, string> };
  expiresAt: Date | null;
}

export type OrderState = "ACTIVE" | "PAID" | "EXPIRED" | "TERMINATED" | "UNKNOWN";

export interface RefundInput {
  providerOrderId: string;
  gatewayRef?: string | null;
  /** Our refund id: unique per refund, makes retries safe. */
  refundId: string;
  amountMinor: number;
  note?: string;
}

/** One refund the gateway knows about for an order (what its refund list API returns). Only SUCCESS counts as money returned. */
export interface GatewayRefund {
  refundId: string;
  amountMinor: number;
  /** The gateway's own status text, upper-cased (Cashfree: SUCCESS, PENDING, CANCELLED, ...). */
  status: string;
}

export type PaymentEventKind = "PAID" | "FAILED" | "DROPPED" | "OTHER";

/** A verified gateway webhook, normalised. */
export interface PaymentEvent {
  /** Stable id for idempotency (the same event delivered twice has the same id). */
  eventId: string;
  kind: PaymentEventKind;
  providerOrderId: string;
  amountMinor: number | null;
  method: string | null;
  /** Gateway's payment reference. */
  paymentRef: string | null;
}

export interface PaymentProvider {
  readonly name: ProviderName;
  createOrder(input: CreateOrderInput): Promise<CreatedOrder>;
  getOrderState(providerOrderId: string, gatewayRef?: string | null): Promise<OrderState>;
  /** A real, lightweight call that proves the credentials work (used by "Verify" in Settings). */
  verify?(): Promise<{ ok: true } | { ok: false; reason: string }>;
  refund(input: RefundInput): Promise<{ refundRef: string }>;
  /** Every refund of this order, including ones made in the gateway dashboard (the refund webhooks and the reconciliation read it: the total is absolute, so repeats are harmless). */
  listRefunds?(providerOrderId: string, gatewayRef?: string | null): Promise<GatewayRefund[]>;
  /** Returns the normalised event, or null when the signature is missing or wrong. May be async (PayPal verifies with a call). */
  verifyWebhook(rawBody: string, headers: Headers): PaymentEvent | null | Promise<PaymentEvent | null>;
}

export class PaymentProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "PaymentProviderError";
  }
}
