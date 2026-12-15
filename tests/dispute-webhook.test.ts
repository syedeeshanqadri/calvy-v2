import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";

const record = vi.hoisted(() => vi.fn());
const alert = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/payments/disputes", async (orig) => ({ ...(await orig<typeof import("@/lib/payments/disputes")>()), recordDispute: record }));
vi.mock("@/lib/payments/disputeAlert", () => ({ notifyNewDispute: alert }));
vi.mock("@/lib/payments/calvyFeeEvents", () => ({ handleCalvyFeeEvent: vi.fn(), parseFeeEvent: vi.fn(() => null) }));
vi.mock("@/lib/subscriptions/razorpayService", () => ({ handlePlanOrderEvent: vi.fn(), handleRazorpayEvent: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { POST } from "@/app/api/billing/razorpay/webhook/route";

const SECRET = "whsec_test";
const body = JSON.stringify({ event: "payment.dispute.created", payload: { dispute: { entity: { id: "disp_1", payment_id: "pay_1", amount: 1000, currency: "INR", status: "open", phase: "chargeback" } } } });
const post = (b: string, sig: string | null = createHmac("sha256", SECRET).update(b).digest("hex")) =>
  POST(new NextRequest("http://localhost/api/billing/razorpay/webhook", { method: "POST", body: b, headers: sig ? { "x-razorpay-signature": sig } : {} }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RAZORPAY_KEY_ID = "rzp_test_a"; process.env.RAZORPAY_KEY_SECRET = "s"; process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
});

describe("Razorpay dispute webhook", () => {
  it("records a signed dispute and alerts the team once, on creation only", async () => {
    record.mockResolvedValueOnce("created");
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ result: "dispute_created" });
    expect(record).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    record.mockResolvedValueOnce("unchanged");
    await post(body);
    expect(alert).toHaveBeenCalledTimes(1);
  });
  it("refuses an unsigned or wrongly signed call and records nothing", async () => {
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, "forged")).status).toBe(401);
    expect(record).not.toHaveBeenCalled();
  });
  it("a failure to save answers 500 so Razorpay retries", async () => {
    record.mockRejectedValueOnce(new Error("db down"));
    expect((await post(body)).status).toBe(500);
  });
});
