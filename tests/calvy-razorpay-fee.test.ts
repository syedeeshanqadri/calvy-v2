import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";

const { db, settle, apply } = vi.hoisted(() => ({
  db: { payment: { findUnique: vi.fn(), findFirst: vi.fn() }, webhookEvent: { create: vi.fn() } },
  settle: vi.fn(),
  apply: vi.fn(async () => ({ result: "applied" })),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/onlinePayment", () => ({ settlePaidPayment: settle }));
vi.mock("@/lib/payments/events", () => ({ applyPaymentEvent: apply }));
vi.mock("@/lib/payments/db", () => ({ prismaPaymentEventStore: {} }));

import { createCalvyRazorpayProvider, receiptFor, verifyOrderSignature } from "@/lib/payments/calvyRazorpay";
import { handleCalvyFeeEvent, parseFeeEvent } from "@/lib/payments/calvyFeeEvents";
import { razorpayFeeOptions } from "@/lib/payments/razorpayCheckout";
import { paymentMode } from "@/lib/payments/mode";
import { calvyFeeGateway } from "@/lib/payments/calvyGateway";
import { paymentEnvProblems } from "@/lib/payments/envGuard";

const SECRET = "test_key_secret";
const sign = (o: string, p: string, s = SECRET) => createHmac("sha256", s).update(`${o}|${p}`).digest("hex");
const ORDER_ID = "calvy_cmxh9gszs0000abcdefghijkl_0123456789abcdef01";

function fakeFetch(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : null });
    const key = `${method} ${new URL(url).pathname}`;
    return new Response(JSON.stringify(routes[key] ?? { error: { description: "nope" } }), { status: key in routes ? 200 : 404 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const provider = (routes: Record<string, unknown>, over: { keyId?: string; apiBaseUrl?: string } = {}) => {
  const f = fakeFetch(routes);
  return { p: createCalvyRazorpayProvider({ keyId: over.keyId ?? "rzp_test_x", keySecret: SECRET, apiBaseUrl: over.apiBaseUrl }, f.impl), calls: f.calls };
};

beforeEach(() => vi.clearAllMocks());

describe("which gateway takes Calvy's fee", () => {
  it("Razorpay unless CALVY_PAYMENT_GATEWAY says cashfree; a typo stops the start", () => {
    expect(calvyFeeGateway({})).toBe("razorpay");
    expect(calvyFeeGateway({ CALVY_PAYMENT_GATEWAY: " Cashfree " })).toBe("cashfree");
    expect(paymentEnvProblems({ CALVY_PAYMENT_GATEWAY: "razorpya" }).join(" ")).toContain("CALVY_PAYMENT_GATEWAY");
    expect(paymentEnvProblems({ CALVY_PAYMENT_GATEWAY: "razorpay", RAZORPAY_KEY_ID: "rzp_test_a" })).toEqual([]);
  });
  it("LIVE only for an rzp_live_ key", () => {
    expect(paymentMode("RAZORPAY", null, { RAZORPAY_KEY_ID: "rzp_live_a" })).toBe("LIVE");
    expect(paymentMode("RAZORPAY", null, { RAZORPAY_KEY_ID: "rzp_test_a", CASHFREE_ENV: "production" })).toBe("SANDBOX");
  });
});

describe("Orders adapter", () => {
  it("creates an auto-capturing order, keeps our order id and stores Razorpay's", async () => {
    const { p, calls } = provider({ "POST /v1/orders": { id: "order_R1" } });
    const out = await p.createOrder({ orderId: ORDER_ID, amountMinor: 1000, currency: "INR" } as never);
    expect(out).toMatchObject({ providerOrderId: ORDER_ID, sessionId: "order_R1", gatewayRef: "order_R1" });
    expect(calls[0].body).toMatchObject({ amount: 1000, currency: "INR", receipt: receiptFor(ORDER_ID), notes: { calvyOrderId: ORDER_ID }, payment: { capture: "automatic" } });
    expect(receiptFor(ORDER_ID)).toHaveLength(40);
  });
  it("order state: paid is PAID, created and attempted are open", async () => {
    for (const [status, state] of [["paid", "PAID"], ["created", "ACTIVE"], ["attempted", "ACTIVE"]]) {
      const { p } = provider({ "GET /v1/orders/order_R1": { status } });
      expect(await p.getOrderState(ORDER_ID, "order_R1")).toBe(state);
    }
    await expect(provider({}).p.getOrderState(ORDER_ID, null)).rejects.toThrow("No Razorpay order id");
  });
  it("refunds the captured payment and reads refunds back", async () => {
    const { p } = provider({
      "GET /v1/orders/order_R1/payments": { items: [{ id: "pay_f", status: "failed" }, { id: "pay_ok", status: "captured" }] },
      "POST /v1/payments/pay_ok/refund": { id: "rfnd_1" },
      "GET /v1/payments/pay_ok/refunds": { items: [{ id: "rfnd_1", amount: 1000, status: "processed" }] },
    });
    expect(await p.refund({ providerOrderId: ORDER_ID, gatewayRef: "order_R1", refundId: "r1", amountMinor: 1000 })).toEqual({ refundRef: "rfnd_1" });
    expect(await p.listRefunds!(ORDER_ID, "order_R1")).toEqual([{ refundId: "rfnd_1", amountMinor: 1000, status: "SUCCESS" }]);
  });
  it("the stand-in address is honoured with test keys only", async () => {
    for (const [keyId, host] of [["rzp_test_x", "127.0.0.1:4010"], ["rzp_live_x", "api.razorpay.com"]]) {
      const { p, calls } = provider({ "GET /orders/order_R1": { status: "paid" }, "GET /v1/orders/order_R1": { status: "paid" } }, { keyId, apiBaseUrl: "http://127.0.0.1:4010" });
      await p.getOrderState(ORDER_ID, "order_R1");
      expect(new URL(calls[0].url).host).toBe(host);
    }
  });
  it("the checkout signature covers order_id|payment_id", () => {
    expect(verifyOrderSignature("order_R1", "pay_1", sign("order_R1", "pay_1"), SECRET)).toBe(true);
    expect(verifyOrderSignature("order_R1", "pay_2", sign("order_R1", "pay_1"), SECRET)).toBe(false);
    expect(verifyOrderSignature("order_R1", "pay_1", sign("order_R1", "pay_1", "other"), SECRET)).toBe(false);
    expect(verifyOrderSignature("order_R1", "pay_1", null, SECRET)).toBe(false);
  });
});

describe("checkout options", () => {
  const base = { keyId: "rzp_test_x", razorpayOrderId: "order_R1", amountMinor: 1000, currency: "INR", callbackUrl: "https://calvy.io/api/payments/razorpay/return?order_id=o", businessName: "Studio", holdExpiresAt: null };
  it("UPI first, other methods still offered, result posted to our endpoint", () => {
    const o = razorpayFeeOptions(base);
    expect(o).toMatchObject({ order_id: "order_R1", callback_url: base.callbackUrl, redirect: true });
    expect(o.config.display.sequence[0]).toBe("block.upi");
    expect(o.config.display.preferences.show_default_blocks).toBe(true);
    expect(o).not.toHaveProperty("timeout");
  });
  it("closes when the held slot lapses", () => {
    expect(razorpayFeeOptions({ ...base, holdExpiresAt: 600_000 }, 0)).toMatchObject({ timeout: 600 });
  });
});

describe("webhook events for fee orders", () => {
  const body = (event: string, entity: Record<string, unknown>) => JSON.stringify({ event, payload: { payment: { entity } } });
  const paid = parseFeeEvent(body("payment.captured", { id: "pay_1", order_id: "order_R1", amount: 1000, method: "upi" }))!;

  it("ignores events that carry no order (plan billing goes on as before)", () => {
    expect(parseFeeEvent(body("subscription.charged", { id: "pay_1", order_id: "order_x" }))).toBeNull();
    expect(parseFeeEvent(body("payment.captured", { id: "pay_1", amount: 1000 }))).toBeNull();
    expect(parseFeeEvent("not json")).toBeNull();
  });
  it("an order that is not a booking fee is handed on", async () => {
    db.payment.findFirst.mockResolvedValue(null);
    expect(await handleCalvyFeeEvent(paid, "rzp:e1")).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });
  it("matches Calvy's own Razorpay payments only, applies once and settles", async () => {
    db.payment.findFirst.mockResolvedValue({ id: "p1", providerOrderId: ORDER_ID, gatewayRef: "order_R1" });
    expect(await handleCalvyFeeEvent(paid, "rzp:e1")).toBe("applied");
    expect(db.payment.findFirst.mock.calls[0][0].where).toEqual({ provider: "RAZORPAY", gatewayId: null, gatewayRef: "order_R1" });
    expect(apply).toHaveBeenCalledWith({}, "RAZORPAY", expect.objectContaining({ kind: "PAID", providerOrderId: ORDER_ID, amountMinor: 1000 }), { gatewayId: null });
    expect(settle).toHaveBeenCalledWith("p1");
  });
  it("a failed attempt or a wrong amount never settles", async () => {
    db.payment.findFirst.mockResolvedValue({ id: "p1", providerOrderId: ORDER_ID, gatewayRef: "order_R1" });
    await handleCalvyFeeEvent({ ...paid, event: "payment.failed" }, "rzp:e2");
    apply.mockResolvedValueOnce({ result: "amount_mismatch" });
    await handleCalvyFeeEvent({ ...paid, amountMinor: 1 }, "rzp:e3");
    expect(settle).not.toHaveBeenCalled();
  });
});

describe("checkout return endpoint", () => {
  // The provider is cached with the fetch it was created with, so one stub serves every case and its answer is changed per call.
  const reply = { status: "captured", amount: 1000 };
  const call = async (fields: Record<string, string>, status = "captured", amount = 1000) => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_x";
    process.env.RAZORPAY_KEY_SECRET = SECRET;
    process.env.CALVY_PAYMENT_GATEWAY = "razorpay";
    process.env.NEXT_PUBLIC_APP_URL = "https://calvy.io";
    Object.assign(reply, { status, amount });
    vi.stubGlobal("fetch", (globalThis as { __rzp?: typeof fetch }).__rzp ??= (async () => new Response(JSON.stringify({ id: "pay_1", order_id: "order_R1", currency: "INR", method: "upi", ...reply }))) as typeof fetch);
    db.payment.findUnique.mockResolvedValue({ id: "p1", provider: "RAZORPAY", gatewayId: null, gatewayRef: "order_R1", amountMinor: 1000, currency: "INR" });
    const { POST } = await import("@/app/api/payments/razorpay/return/route");
    const res = await POST(new NextRequest("https://calvy.io/api/payments/razorpay/return?order_id=calvy_a1", { method: "POST", body: new URLSearchParams(fields), headers: { "content-type": "application/x-www-form-urlencoded" } }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://calvy.io/booking/return?order_id=calvy_a1");
  };
  const good = { razorpay_order_id: "order_R1", razorpay_payment_id: "pay_1", razorpay_signature: sign("order_R1", "pay_1") };

  it("a signed, captured payment of the right amount is recorded", async () => {
    await call(good);
    expect(apply).toHaveBeenCalledWith({}, "RAZORPAY", expect.objectContaining({ kind: "PAID", eventId: "callback:pay_1" }), { gatewayId: null });
    expect(settle).toHaveBeenCalledWith("p1");
  });
  it("a bad signature, another order, an uncaptured or short payment records nothing, and the customer still lands on the return page", async () => {
    await call({ ...good, razorpay_signature: "0".repeat(64) });
    await call({ ...good, razorpay_order_id: "order_R2", razorpay_signature: sign("order_R2", "pay_1") });
    await call(good, "authorized");
    await call(good, "captured", 100);
    await call({});
    expect(apply).not.toHaveBeenCalled();
  });
});
