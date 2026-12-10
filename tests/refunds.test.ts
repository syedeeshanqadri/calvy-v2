// Pre-live hardening item 2: refunds made at the gateway are recorded (status, refunded total, fee ledger), idempotently, from verified events only.
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: h.notify }));

import { applyInvoiceRefundTotal, addInvoiceRefund, applyRefundTotal, feeReversalDue, refundedTotal, statusAfterRefund, syncGatewayRefunds } from "@/lib/payments/refunds";
import { cashfreeSignature, parseCashfreeRefundWebhook, parseCashfreeWebhook } from "@/lib/payments/cashfree";
import { parseSubsWebhook, subsSignature } from "@/lib/subscriptions/cashfree";
import { parseRazorpayEvent } from "@/lib/subscriptions/razorpay";
import { createMockProvider } from "@/lib/payments/mock";
import { nextPayStatus } from "@/lib/payments/events";

describe("pure refund rules", () => {
  it("counts only SUCCESS refunds", () => {
    expect(refundedTotal([{ refundId: "a", amountMinor: 400, status: "SUCCESS" }, { refundId: "b", amountMinor: 300, status: "PENDING" }, { refundId: "c", amountMinor: 100, status: "CANCELLED" }])).toBe(400);
  });
  it("status: none keeps, part = PARTIALLY_REFUNDED, whole = REFUNDED", () => {
    expect(statusAfterRefund("PAID", 1000, 0)).toBe("PAID");
    expect(statusAfterRefund("PAID", 1000, 400)).toBe("PARTIALLY_REFUNDED");
    expect(statusAfterRefund("PARTIALLY_REFUNDED", 1000, 1000)).toBe("REFUNDED");
  });
  it("fee reversal: proportional, all on a full refund, never twice, nothing if never charged", () => {
    const base = { platformFeeMinor: 1000, amountMinor: 1000, charged: true, alreadyReversedMinor: 0 };
    expect(feeReversalDue({ ...base, refundedMinor: 250 })).toBe(250);
    expect(feeReversalDue({ ...base, refundedMinor: 1000 })).toBe(1000);
    expect(feeReversalDue({ ...base, refundedMinor: 1000, alreadyReversedMinor: 250 })).toBe(750);
    expect(feeReversalDue({ ...base, refundedMinor: 1000, alreadyReversedMinor: 1000 })).toBe(0);
    expect(feeReversalDue({ ...base, refundedMinor: 1000, charged: false })).toBe(0);
    expect(feeReversalDue({ ...base, platformFeeMinor: 0, refundedMinor: 1000 })).toBe(0);
  });
  it("a late webhook never moves a refunded payment back", () => {
    for (const s of ["PAID", "REFUNDED", "PARTIALLY_REFUNDED"] as const) expect(nextPayStatus(s, { kind: "FAILED" })).toBeNull();
  });
});

// A tiny in-memory stand-in for the parts of Prisma the refund code touches.
function fakeDb(p: { status: string; amountMinor: number; refundedMinor: number; platformFeeMinor: number }, charged = 1) {
  const pay = { id: "p1", businessId: "b1", appointmentId: "a1", gatewayId: null, currency: "INR", ...p };
  const entries: { kind: string; amountMinor: number }[] = [];
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    payment: { findUnique: vi.fn(async () => ({ ...pay })), update: vi.fn(async ({ data }: { data: Partial<typeof pay> }) => { Object.assign(pay, data); return pay; }) },
    platformFeeEntry: {
      count: vi.fn(async () => charged),
      aggregate: vi.fn(async () => ({ _sum: { amountMinor: entries.filter((e) => e.kind === "REFUNDED").reduce((n, e) => n + e.amountMinor, 0) || null } })),
      create: vi.fn(async ({ data }: { data: { kind: string; amountMinor: number } }) => { entries.push(data); return data; }),
    },
  };
  return { db: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx), payment: tx.payment } as never, pay, entries };
}

describe("applyRefundTotal", () => {
  it("partial refund -> PARTIALLY_REFUNDED and a proportional fee reversal; repeating changes nothing", async () => {
    const { db, pay, entries } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 1000 });
    const a = await applyRefundTotal(db, "p1", 400, "t");
    expect(a).toMatchObject({ result: "applied", to: "PARTIALLY_REFUNDED", feeReversedMinor: 400 });
    expect(pay).toMatchObject({ status: "PARTIALLY_REFUNDED", refundedMinor: 400 });
    expect((await applyRefundTotal(db, "p1", 400, "t")).result).toBe("unchanged");
    expect(entries).toEqual([{ businessId: "b1", appointmentId: "a1", paymentId: "p1", kind: "REFUNDED", amountMinor: 400 }]);
  });
  it("the rest later -> REFUNDED and only the remaining fee is reversed", async () => {
    const { db, pay, entries } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 1000 });
    await applyRefundTotal(db, "p1", 400, "t");
    const b = await applyRefundTotal(db, "p1", 1000, "t");
    expect(b).toMatchObject({ result: "applied", to: "REFUNDED", deltaMinor: 600, feeReversedMinor: 600 });
    expect(pay.status).toBe("REFUNDED");
    expect(entries.reduce((n, e) => n + e.amountMinor, 0)).toBe(1000);
  });
  it("never lowers the total, and caps at the payment amount", async () => {
    const { db, pay } = fakeDb({ status: "PARTIALLY_REFUNDED", amountMinor: 1000, refundedMinor: 600, platformFeeMinor: 0 });
    expect((await applyRefundTotal(db, "p1", 100, "t")).result).toBe("unchanged");
    await applyRefundTotal(db, "p1", 99999, "t");
    expect(pay).toMatchObject({ refundedMinor: 1000, status: "REFUNDED" });
  });
  it("no fee entry when the fee was never charged (a lapsed hold)", async () => {
    const { db, entries } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 1000 }, 0);
    await applyRefundTotal(db, "p1", 1000, "t");
    expect(entries).toHaveLength(0);
  });
});

describe("the team is emailed", () => {
  it("once per new refund total of a Calvy-fee payment, never for a repeat", async () => {
    h.notify.mockClear();
    const { db } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 1000 });
    await applyRefundTotal(db, "p1", 1000, "webhook:REFUND_STATUS_WEBHOOK");
    await applyRefundTotal(db, "p1", 1000, "reconcile");
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ recipient: "team@calvy.io", event: "platform.alert" }));
  });
});

describe("syncGatewayRefunds with the mock gateway", () => {
  it("reads the refund list back (a dashboard refund) and applies the SUCCESS total once", async () => {
    const provider = createMockProvider();
    await provider.createOrder({ orderId: "o1", amountMinor: 1000, currency: "INR", customer: { id: "c", name: "n", email: "delivered@resend.dev", phone: "9999999999" }, returnUrl: "https://calvy.io/booking/return" } as never);
    provider.simulateDashboardRefund("o1", 300);
    provider.simulateDashboardRefund("o1", 200, "PENDING");
    const { db, pay } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 1000 });
    const out = await syncGatewayRefunds(db, { id: "p1", providerOrderId: "o1" }, provider, "t");
    expect(out).toMatchObject({ result: "applied", refundedMinor: 300 });
    expect(pay.status).toBe("PARTIALLY_REFUNDED");
    expect((await syncGatewayRefunds(db, { id: "p1", providerOrderId: "o1" }, provider, "t")).result).toBe("unchanged");
  });
  it("a gateway outage throws (so the webhook answers 500 and is retried)", async () => {
    const { db } = fakeDb({ status: "PAID", amountMinor: 1000, refundedMinor: 0, platformFeeMinor: 0 });
    const provider = { listRefunds: async () => { throw new Error("down"); } } as never;
    await expect(syncGatewayRefunds(db, { id: "p1", providerOrderId: "o1" }, provider, "t")).rejects.toThrow("down");
  });
});

describe("Cashfree refund webhook: signature and shape", () => {
  const secret = "cf_test_secret";
  const body = JSON.stringify({ type: "REFUND_STATUS_WEBHOOK", data: { refund: { order_id: "o1", refund_id: "r1", refund_status: "SUCCESS" } } });
  const signed = (raw: string, ts = String(Date.now())) => new Headers({ "x-webhook-timestamp": ts, "x-webhook-signature": cashfreeSignature(ts, raw, secret) });
  it("verified -> order id and refund id", () => {
    expect(parseCashfreeRefundWebhook(body, signed(body), secret)).toMatchObject({ providerOrderId: "o1", refundId: "r1", status: "SUCCESS" });
  });
  it("wrong signature, tampered body, or old timestamp -> null", () => {
    expect(parseCashfreeRefundWebhook(body, signed(body), "other")).toBeNull();
    expect(parseCashfreeRefundWebhook(body.replace("o1", "o2"), signed(body), secret)).toBeNull();
    expect(parseCashfreeRefundWebhook(body, signed(body, String(Date.now() - 3_600_000)), secret)).toBeNull();
  });
  it("a payment event is not a refund event, and the payment parser does not read refunds as payments", () => {
    const pay = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "o1" }, payment: { cf_payment_id: 1, payment_amount: 10 } } });
    expect(parseCashfreeRefundWebhook(pay, signed(pay), secret)).toBeNull();
    expect(parseCashfreeWebhook(body, signed(body), secret)).toBeNull();
  });
});

describe("Cashfree Subscriptions refund event", () => {
  const secret = "subs_secret";
  const ev = (d: Record<string, unknown>) => {
    const raw = JSON.stringify({ type: "SUBSCRIPTION_REFUND_STATUS", data: d });
    const ts = String(Math.floor(Date.now() / 1000));
    return parseSubsWebhook(raw, new Headers({ "x-webhook-timestamp": ts, "x-webhook-signature": subsSignature(ts, raw, secret) }), [secret]);
  };
  it("a successful refund names the payment and the refund amount", () => {
    expect(ev({ payment_id: "pay1", refund_id: "rf1", refund_amount: 99.5, refund_status: "SUCCESS" })).toMatchObject({ kind: "REFUND", paymentId: "pay1", amountMinor: 9950, eventId: "SUBSCRIPTION_REFUND_STATUS:rf1:SUCCESS" });
  });
  it("pending/failed refunds are not acted on", () => {
    expect(ev({ payment_id: "pay1", refund_id: "rf1", refund_amount: 99.5, refund_status: "PENDING" })?.kind).toBe("OTHER");
  });
  it("adding by refund keeps the invoice's refunded total capped and claims conditionally", async () => {
    let inv = { id: "i1", number: "INV-1", amountMinor: 10000, refundedMinor: 0 };
    const db = {
      subscriptionInvoice: {
        findUnique: async () => ({ ...inv }),
        updateMany: async ({ where, data }: { where: { refundedMinor: number | { lt: number } }; data: { refundedMinor: number } }) => {
          const ok = typeof where.refundedMinor === "number" ? inv.refundedMinor === where.refundedMinor : inv.refundedMinor < where.refundedMinor.lt;
          if (ok) inv = { ...inv, refundedMinor: data.refundedMinor };
          return { count: ok ? 1 : 0 };
        },
      },
    } as never;
    expect((await addInvoiceRefund(db, "pay1", 4000, "t")).result).toBe("applied");
    expect((await addInvoiceRefund(db, "pay1", 9000, "t"))).toMatchObject({ refundedMinor: 10000 });
    expect((await applyInvoiceRefundTotal(db, "pay1", 10000, "t")).result).toBe("unchanged");
  });
});

describe("Razorpay refund event", () => {
  it("refund.processed gives the payment and its absolute refunded total", () => {
    const raw = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_1", amount: 500 } }, payment: { entity: { id: "pay_1", amount: 2000, currency: "USD", status: "refunded", amount_refunded: 500 } } } });
    expect(parseRazorpayEvent(raw)).toMatchObject({ kind: "REFUND", payment: { id: "pay_1", amountRefundedMinor: 500 } });
  });
  it("without the payment entity the id comes from the refund (the total is then read from Razorpay)", () => {
    const raw = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_1", amount: 500 } } } });
    expect(parseRazorpayEvent(raw)).toMatchObject({ kind: "REFUND", payment: { id: "pay_1", amountRefundedMinor: null } });
  });
  it("refund.created and refund.failed are not money back", () => {
    for (const event of ["refund.created", "refund.failed"]) expect(parseRazorpayEvent(JSON.stringify({ event, payload: { refund: { entity: { id: "r", payment_id: "p" } } } }))?.kind).toBe("OTHER");
  });
});
