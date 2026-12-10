import { createHmac, timingSafeEqual } from "node:crypto";
import {
  PaymentProviderError, type CreateOrderInput, type CreatedOrder, type OrderState, type PaymentEvent,
  type PaymentEventKind, type PaymentProvider, type RefundInput,
} from "./provider";

// Cashfree Payment Gateway, API version 2023-08-01.
// Docs: https://www.cashfree.com/docs/api-reference/payments/latest/orders/create
const API_VERSION = "2023-08-01";
const BASE_URL = { sandbox: "https://sandbox.cashfree.com/pg", production: "https://api.cashfree.com/pg" } as const;

export interface CashfreeConfig {
  appId: string;
  secretKey: string;
  env: "sandbox" | "production";
  /** Tests only, sandbox only (see createCashfreeProvider). */
  apiBaseUrl?: string;
}

/** Minor units -> Cashfree amount (rupees, 2 decimals). */
export const toGatewayAmount = (minor: number) => Math.round(minor) / 100;

/** The order body Cashfree receives (exported for tests). */
export function buildOrderBody(input: CreateOrderInput) {
  return {
    order_id: input.orderId,
    order_amount: toGatewayAmount(input.amountMinor),
    order_currency: input.currency.toUpperCase(),
    customer_details: {
      customer_id: input.customer.id,
      customer_name: input.customer.name,
      customer_email: input.customer.email,
      customer_phone: input.customer.phone,
    },
    order_meta: {
      return_url: input.returnUrl,
      ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
    },
    ...(input.expiresAt ? { order_expiry_time: input.expiresAt.toISOString() } : {}),
    ...(input.note ? { order_note: input.note.slice(0, 200) } : {}),
    ...(input.tags ? { order_tags: input.tags } : {}),
  };
}

/** Cashfree webhook signature: base64(HMAC-SHA256(timestamp + rawBody, secretKey)). */
export function cashfreeSignature(timestamp: string, rawBody: string, secretKey: string): string {
  return createHmac("sha256", secretKey).update(timestamp + rawBody).digest("base64");
}

const EVENT_KIND: Record<string, PaymentEventKind> = {
  PAYMENT_SUCCESS_WEBHOOK: "PAID",
  PAYMENT_FAILED_WEBHOOK: "FAILED",
  PAYMENT_USER_DROPPED_WEBHOOK: "DROPPED",
};

/** Verify and normalise a Cashfree payment webhook; null when the signature does not match. */
export const CASHFREE_TOLERANCE_MS = 10 * 60_000;

/** The signature check shared by payment and refund webhooks: present, fresh (the timestamp is signed, so a captured request cannot be replayed later) and correct. */
export function cashfreeSignatureOk(rawBody: string, headers: Headers, secretKey: string, nowMs: number = Date.now()): boolean {
  const signature = headers.get("x-webhook-signature");
  const timestamp = headers.get("x-webhook-timestamp");
  if (!signature || !timestamp) return false;
  // Cashfree sends epoch milliseconds (seconds are accepted too).
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  if (Math.abs(nowMs - tsMs) > CASHFREE_TOLERANCE_MS) return false;
  const expected = Buffer.from(cashfreeSignature(timestamp, rawBody, secretKey));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** A verified Cashfree refund webhook (REFUND_STATUS_WEBHOOK, or AUTO_REFUND_STATUS_WEBHOOK for a refund Cashfree made itself). Only the order id is used: the total refunded is read back from Cashfree, never added up from events. */
export interface CashfreeRefundEvent { type: string; providerOrderId: string; refundId: string | null; status: string | null }

/**
 * Verify and read a refund webhook. Null when the signature is wrong, or the event is not a refund event (the payment parser handles those).
 * `providerOrderId` is "" when a verified refund event carries no order id (nothing to apply).
 */
export function parseCashfreeRefundWebhook(rawBody: string, headers: Headers, secretKey: string, nowMs: number = Date.now()): CashfreeRefundEvent | null {
  let body: { type?: string; data?: { refund?: Record<string, unknown>; auto_refund?: Record<string, unknown> } };
  try { body = JSON.parse(rawBody); } catch { return null; }
  if (body.type !== "REFUND_STATUS_WEBHOOK" && body.type !== "AUTO_REFUND_STATUS_WEBHOOK") return null;
  if (!cashfreeSignatureOk(rawBody, headers, secretKey, nowMs)) return null;
  const r = (body.data?.refund ?? body.data?.auto_refund ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : null);
  return { type: body.type, providerOrderId: str(r.order_id) ?? "", refundId: str(r.refund_id) ?? str(r.cf_refund_id), status: str(r.refund_status)?.toUpperCase() ?? null };
}

export function parseCashfreeWebhook(rawBody: string, headers: Headers, secretKey: string, nowMs: number = Date.now()): PaymentEvent | null {
  if (!cashfreeSignatureOk(rawBody, headers, secretKey, nowMs)) return null;
  let body: {
    type?: string;
    data?: {
      order?: { order_id?: string };
      payment?: { cf_payment_id?: string | number; payment_amount?: number; payment_group?: string };
    };
  };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const orderId = body.data?.order?.order_id;
  if (!orderId) return null;
  const type = body.type ?? "UNKNOWN";
  const payment = body.data?.payment;
  const paymentRef = payment?.cf_payment_id != null ? String(payment.cf_payment_id) : null;
  return {
    // Retries resend the same payment + type, so this pair identifies the event.
    eventId: `${type}:${paymentRef ?? orderId}`,
    kind: EVENT_KIND[type] ?? "OTHER",
    providerOrderId: orderId,
    amountMinor: typeof payment?.payment_amount === "number" ? Math.round(payment.payment_amount * 100) : null,
    method: payment?.payment_group ?? null,
    paymentRef,
  };
}

const ORDER_STATES: Record<string, OrderState> = { ACTIVE: "ACTIVE", PAID: "PAID", EXPIRED: "EXPIRED", TERMINATED: "TERMINATED" };

export function createCashfreeProvider(config: CashfreeConfig, fetchImpl: typeof fetch = fetch): PaymentProvider {
  // Tests only: a stand-in Cashfree server (the e2e suite). Honoured in SANDBOX mode only, so no override can ever redirect live-key traffic.
  const base = config.env === "sandbox" && config.apiBaseUrl ? config.apiBaseUrl.replace(/\/+$/, "") : BASE_URL[config.env];

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        "x-client-id": config.appId,
        "x-client-secret": config.secretKey,
        "x-api-version": API_VERSION,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    // Never include request headers (credentials) in errors.
    if (!res.ok) throw new PaymentProviderError(`Cashfree ${method} ${path.split("/")[1]} failed: ${data.message ?? res.status}`, res.status);
    return data as T;
  }

  return {
    name: "CASHFREE",

    async createOrder(input): Promise<CreatedOrder> {
      const r = await call<{ order_id: string; payment_session_id: string; order_expiry_time?: string }>("POST", "/orders", buildOrderBody(input));
      return {
        providerOrderId: r.order_id,
        sessionId: r.payment_session_id,
        expiresAt: r.order_expiry_time ? new Date(r.order_expiry_time) : null,
      };
    },

    async getOrderState(providerOrderId) {
      const r = await call<{ order_status?: string }>("GET", `/orders/${encodeURIComponent(providerOrderId)}`);
      return ORDER_STATES[r.order_status ?? ""] ?? "UNKNOWN";
    },

    async refund(input: RefundInput) {
      const r = await call<{ cf_refund_id?: string | number; refund_id: string }>(
        "POST",
        `/orders/${encodeURIComponent(input.providerOrderId)}/refunds`,
        { refund_amount: toGatewayAmount(input.amountMinor), refund_id: input.refundId, ...(input.note ? { refund_note: input.note.slice(0, 100) } : {}) },
      );
      return { refundRef: String(r.cf_refund_id ?? r.refund_id) };
    },

    async listRefunds(providerOrderId) {
      const r = await call<Array<{ refund_id?: string; cf_refund_id?: string | number; refund_amount?: number; refund_status?: string }>>("GET", `/orders/${encodeURIComponent(providerOrderId)}/refunds`);
      if (!Array.isArray(r)) throw new PaymentProviderError("Cashfree refund list was not a list");
      return r.map((x) => ({ refundId: String(x.refund_id ?? x.cf_refund_id ?? ""), amountMinor: Math.round((typeof x.refund_amount === "number" ? x.refund_amount : 0) * 100), status: String(x.refund_status ?? "").toUpperCase() }));
    },

    verifyWebhook(rawBody, headers) {
      return parseCashfreeWebhook(rawBody, headers, config.secretKey);
    },

    async verify() {
      try {
        // Looks up an order that does not exist: "not found" proves the keys were accepted, 401/403 means they were not.
        await call("GET", "/orders/calvy_verify_probe");
        return { ok: true };
      } catch (e) {
        const status = e instanceof PaymentProviderError ? e.status : undefined;
        if (status === 404) return { ok: true };
        if (status === 401 || status === 403) return { ok: false, reason: "Cashfree rejected these keys. Check the App ID and Secret Key, and that they are for the right mode (test or live)." };
        return { ok: false, reason: e instanceof PaymentProviderError ? e.message : "Could not reach Cashfree. Try again in a moment." };
      }
    },
  };
}
