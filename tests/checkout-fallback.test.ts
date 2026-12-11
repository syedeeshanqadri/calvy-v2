import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { db, log } = vi.hoisted(() => ({ db: { payment: { updateMany: vi.fn(async () => ({ count: 1 })), count: vi.fn() } }, log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/logger", () => ({ logger: log }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: async () => ({ ok: true }), clientIp: () => "1.1.1.1" }));

import { POST } from "@/app/api/client-errors/checkout-fallback/route";
import { isCheckoutRendered, razorpayHostedFields, RAZORPAY_HOSTED } from "@/lib/payments/razorpayCheckout";

const send = (body: unknown) => POST(new NextRequest("https://calvy.io/api/client-errors/checkout-fallback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
beforeEach(() => vi.clearAllMocks());

describe("has the checkout window appeared?", () => {
  const frame = "https://api.razorpay.com";
  it("only the frame's own drawn/used messages count (as captured from Razorpay test mode)", () => {
    expect(isCheckoutRendered({ origin: frame, data: '{"source":"frame","id":"x","event":"render"}' })).toBe(true);
    expect(isCheckoutRendered({ origin: frame, data: { source: "frame", event: "submit", data: { method: "upi" } } })).toBe(true);
    expect(isCheckoutRendered({ origin: frame, data: '{"source":"frame","event":"load","data":{"origin":"v2-entry"}}' })).toBe(false);
    expect(isCheckoutRendered({ origin: "https://razorpay.com.evil.example", data: '{"source":"frame","event":"render"}' })).toBe(false);
    expect(isCheckoutRendered({ origin: frame, data: "not json" })).toBe(false);
    expect(isCheckoutRendered({ origin: "null", data: null })).toBe(false);
  });
});

describe("hosted page fields", () => {
  it("same order and return address, no script needed, no secrets", () => {
    const f = razorpayHostedFields({ keyId: "rzp_test_x", razorpayOrderId: "order_1", amountMinor: 1000, currency: "INR", callbackUrl: "https://calvy.io/api/payments/razorpay/return?order_id=o", businessName: "Clinic", holdExpiresAt: null }, "https://calvy.io/pay/o?t=1&back=1");
    expect(f).toEqual({ key_id: "rzp_test_x", order_id: "order_1", name: "Calvy", description: "Booking confirmation fee for Clinic", callback_url: "https://calvy.io/api/payments/razorpay/return?order_id=o", cancel_url: "https://calvy.io/pay/o?t=1&back=1" });
    expect(RAZORPAY_HOSTED).toBe("https://api.razorpay.com/v1/checkout/embedded");
  });
});

describe("the fallback log", () => {
  it("logs the reason and marks the unpaid Calvy fee order once", async () => {
    expect((await send({ orderId: "calvy_a1", reason: "timeout" })).status).toBe(200);
    expect(log.warn.mock.calls.map((c) => c[0])).toEqual(["[pay] timeout", "[pay] fallback-used"]);
    expect(db.payment.updateMany).toHaveBeenCalledWith({ where: { providerOrderId: "calvy_a1", provider: "RAZORPAY", gatewayId: null, status: "CREATED", checkoutFallback: null }, data: { checkoutFallback: "timeout" } });
  });
  it("an order it does not know is only logged; a fully blocked browser changes nothing", async () => {
    db.payment.updateMany.mockResolvedValueOnce({ count: 0 });
    await send({ orderId: "nope", reason: "script-blocked" });
    await send({ orderId: "calvy_a1", reason: "blocked" });
    expect(log.warn.mock.calls.map((c) => c[0])).toEqual(["[pay] script-blocked", "[pay] blocked"]);
    expect(db.payment.updateMany).toHaveBeenCalledTimes(1);
  });
  it("refuses anything else", async () => {
    expect((await send({ orderId: "../x", reason: "timeout" })).status).toBe(400);
    expect((await send({ orderId: "calvy_a1", reason: "because" })).status).toBe(400);
  });
});
