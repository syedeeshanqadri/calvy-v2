import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { db, log } = vi.hoisted(() => ({ db: { payment: { updateMany: vi.fn(async () => ({ count: 1 })), count: vi.fn() } }, log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/logger", () => ({ logger: log }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: async () => ({ ok: true }), clientIp: () => "1.1.1.1" }));

import { POST } from "@/app/api/client-errors/checkout-fallback/route";
import { razorpayHostedFields, RAZORPAY_HOSTED } from "@/lib/payments/razorpayCheckout";
import { razorpayPayPageHtml } from "@/lib/payments/razorpayPayPage";

const send = (body: unknown) => POST(new NextRequest("https://calvy.io/api/client-errors/checkout-fallback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
beforeEach(() => vi.clearAllMocks());

describe("hosted page fields", () => {
  it("same order and return address, no script needed, no secrets", () => {
    const f = razorpayHostedFields({ keyId: "rzp_test_x", razorpayOrderId: "order_1", amountMinor: 1000, currency: "INR", callbackUrl: "https://calvy.io/api/payments/razorpay/return?order_id=o", businessName: "Clinic", holdExpiresAt: null }, "https://calvy.io/pay/o?t=1&back=1");
    expect(f).toEqual({ key_id: "rzp_test_x", order_id: "order_1", name: "Calvy", description: "Booking confirmation fee for Clinic", callback_url: "https://calvy.io/api/payments/razorpay/return?order_id=o", cancel_url: "https://calvy.io/pay/o?t=1&back=1" });
    expect(RAZORPAY_HOSTED).toBe("https://api.razorpay.com/v1/checkout/embedded");
  });
});

describe("the plain-HTML pay page", () => {
  const now = Date.UTC(2026, 11, 11, 10, 0, 0);
  const evil = `</script><script>alert(1)</script>"'&`;
  const html = razorpayPayPageHtml({ orderId: "calvy_a1", cancelled: false, now, retryPath: "/pay/calvy_a1/razorpay?t=x", cancelUrl: "https://calvy.io/pay/calvy_a1/razorpay?t=x&back=1",
    checkout: { keyId: "rzp_test_x", razorpayOrderId: "order_1", amountMinor: 1000, currency: "INR", callbackUrl: "https://calvy.io/api/payments/razorpay/return?order_id=calvy_a1", businessName: evil, holdExpiresAt: now + 16 * 60_000 } });
  const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));

  it("carries a form that needs no script at all, and loads no third-party file by itself", () => {
    expect(html).toContain('<form id="hosted" method="post" action="https://api.razorpay.com/v1/checkout/embedded">');
    expect(html).toContain('name="order_id" value="order_1"');
    expect(html).toContain("Continue to payment");
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).toContain("animation:gone 0s linear 6000ms forwards");
    expect(html).toContain('<strong id="left">15:00</strong>');
  });
  it("a business name cannot break out of the script or the form", () => {
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("<script>alert");
    expect(() => new Function(script)).not.toThrow(); // the inline script parses
    const config = JSON.parse(script.slice("var C = ".length, script.indexOf(";\n(function")));
    expect(config.options.description).toContain(evil.slice(0, 20));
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
  it("a window that showed is only logged; the customer's own button press counts", async () => {
    await send({ orderId: "calvy_a1", reason: "rendered" });
    expect(db.payment.updateMany).not.toHaveBeenCalled();
    await send({ orderId: "calvy_a1", reason: "manual" });
    expect(db.payment.updateMany).toHaveBeenCalledTimes(1);
  });
  it("refuses anything else", async () => {
    expect((await send({ orderId: "../x", reason: "timeout" })).status).toBe(400);
    expect((await send({ orderId: "calvy_a1", reason: "because" })).status).toBe(400);
  });
});
