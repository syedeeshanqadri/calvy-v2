// CALVY'S OWN Razorpay account, Orders API: the India Free-plan Rs 10 booking fee. (A business's own Razorpay account is ./razorpay.ts, a
// different thing: Payment Links with the business's keys.) Docs: https://razorpay.com/docs/api/orders/
//
// Ids: Payment.providerOrderId stays OUR order id (it keys the public return page); Razorpay's order_... id is stored in Payment.gatewayRef and is
// what every call and webhook here is matched on. Razorpay's `receipt` takes at most 40 characters, so it carries the tail of our id and the full
// id travels in `notes`. Orders never expire at Razorpay: Checkout gets a timeout equal to the remaining hold, and a payment that still arrives
// late follows the normal rule for a lapsed hold (lib/onlinePayment.ts).
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  PaymentProviderError, type CreateOrderInput, type CreatedOrder, type GatewayRefund, type OrderState, type PaymentEvent, type PaymentProvider, type RefundInput,
} from "./provider";

const BASE = "https://api.razorpay.com/v1";

export interface CalvyRazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret?: string | null;
  /** Tests only, test keys only: a stand-in Razorpay server (the e2e suite). */
  apiBaseUrl?: string;
}

const hmac = (secret: string, message: string) => createHmac("sha256", secret).update(message).digest("hex");
function equal(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Checkout success for an ORDER: HMAC-SHA256 of "order_id|payment_id" with the key secret. */
export function verifyOrderSignature(orderId: string, paymentId: string, signature: string | null | undefined, keySecret: string): boolean {
  if (!signature || !orderId || !paymentId || !keySecret) return false;
  return equal(hmac(keySecret, `${orderId}|${paymentId}`), signature.trim().toLowerCase());
}

export const receiptFor = (orderId: string) => orderId.slice(-40);

export interface RazorpayPaymentInfo { id: string; orderId: string | null; amountMinor: number; currency: string; status: string; method: string | null }

export interface CalvyRazorpayProvider extends PaymentProvider {
  fetchPayment(paymentId: string): Promise<RazorpayPaymentInfo>;
}

export function createCalvyRazorpayProvider(config: CalvyRazorpayConfig, fetchImpl: typeof fetch = fetch): CalvyRazorpayProvider {
  // Honoured with test keys only, so no override can ever redirect live-key traffic.
  const base = config.apiBaseUrl && config.keyId.startsWith("rzp_test_") ? config.apiBaseUrl.replace(/\/+$/, "") : BASE;
  const auth = "Basic " + Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64");

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: { description?: string } };
    // Never include request headers (credentials) in errors.
    if (!res.ok) throw new PaymentProviderError(`Razorpay ${method} ${path.split("/")[1]?.split("?")[0]} failed: ${data.error?.description ?? res.status}`, res.status);
    return data as T;
  }

  const needRef = (ref: string | null | undefined): string => {
    if (!ref || !ref.startsWith("order_")) throw new PaymentProviderError("No Razorpay order id for this payment");
    return ref;
  };
  const paymentsOf = async (ref: string) => (await call<{ items?: { id: string; status: string; amount: number }[] }>("GET", `/orders/${encodeURIComponent(ref)}/payments`)).items ?? [];

  return {
    name: "RAZORPAY",

    async createOrder(input: CreateOrderInput): Promise<CreatedOrder> {
      const r = await call<{ id: string }>("POST", "/orders", {
        amount: Math.round(input.amountMinor),
        currency: input.currency.toUpperCase(),
        receipt: receiptFor(input.orderId),
        notes: { calvyOrderId: input.orderId, ...(input.tags ?? {}) },
        // Capture as soon as it is authorised: an authorised-but-uncaptured payment would be returned by Razorpay days later.
        payment: { capture: "automatic", capture_options: { automatic_expiry_period: 30, refund_speed: "normal" } },
      });
      return { providerOrderId: input.orderId, sessionId: r.id, gatewayRef: r.id, expiresAt: input.expiresAt ?? null };
    },

    async getOrderState(_providerOrderId: string, gatewayRef?: string | null): Promise<OrderState> {
      const r = await call<{ status?: string }>("GET", `/orders/${encodeURIComponent(needRef(gatewayRef))}`);
      // "paid" means a payment was captured; "created" and "attempted" are still open.
      return r.status === "paid" ? "PAID" : r.status === "created" || r.status === "attempted" ? "ACTIVE" : "UNKNOWN";
    },

    async refund(input: RefundInput) {
      const paid = (await paymentsOf(needRef(input.gatewayRef))).find((p) => p.status === "captured");
      if (!paid) throw new PaymentProviderError("No captured payment to refund");
      const r = await call<{ id: string }>("POST", `/payments/${encodeURIComponent(paid.id)}/refund`, { amount: Math.round(input.amountMinor), receipt: input.refundId.slice(0, 40), notes: { reason: (input.note ?? "").slice(0, 200) } });
      return { refundRef: r.id };
    },

    async listRefunds(_providerOrderId: string, gatewayRef?: string | null): Promise<GatewayRefund[]> {
      const out: GatewayRefund[] = [];
      for (const p of await paymentsOf(needRef(gatewayRef))) {
        if (p.status !== "captured" && p.status !== "refunded") continue;
        const r = await call<{ items?: { id: string; amount: number; status?: string }[] }>("GET", `/payments/${encodeURIComponent(p.id)}/refunds`);
        // Razorpay says "processed" for money actually returned: Calvy's word for that is SUCCESS.
        for (const x of r.items ?? []) out.push({ refundId: x.id, amountMinor: x.amount, status: x.status === "processed" ? "SUCCESS" : String(x.status ?? "").toUpperCase() });
      }
      return out;
    },

    async fetchPayment(paymentId: string): Promise<RazorpayPaymentInfo> {
      const p = await call<{ id: string; order_id?: string; amount: number; currency: string; status: string; method?: string }>("GET", `/payments/${encodeURIComponent(paymentId)}`);
      return { id: p.id, orderId: p.order_id ?? null, amountMinor: p.amount, currency: String(p.currency).toUpperCase(), status: p.status, method: p.method ?? null };
    },

    // Calvy's Razorpay events arrive on one endpoint (/api/billing/razorpay/webhook), which verifies the signature itself (lib/payments/calvyFeeEvents.ts).
    verifyWebhook(): PaymentEvent | null {
      return null;
    },
  };
}
