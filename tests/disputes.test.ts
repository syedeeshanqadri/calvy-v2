import { describe, it, expect, vi } from "vitest";
import { disputeStatusOf, isTerminalDispute, parseDisputeEntity, parseDisputeEvent, recordDispute } from "@/lib/payments/disputes";
import { mismatchesOf } from "@/lib/admin/reconcileMismatches";

const entity = { id: "disp_1", payment_id: "pay_1", amount: 1000, currency: "INR", reason_code: "goods_or_services_not_provided", phase: "chargeback", status: "open", respond_by: 1800000000 };
const body = (event: string, e: object = entity) => JSON.stringify({ event, payload: { dispute: { entity: e } } });

describe("parsing", () => {
  it("reads a dispute webhook; the event name can set the status", () => {
    expect(parseDisputeEvent(body("payment.dispute.created"))).toMatchObject({ id: "disp_1", paymentId: "pay_1", amountMinor: 1000, currency: "INR", status: "OPEN", phase: "chargeback" });
    expect(parseDisputeEvent(body("payment.dispute.won"))?.status).toBe("WON");
    expect(parseDisputeEvent(body("payment.dispute.lost", { ...entity, status: "lost" }))?.status).toBe("LOST");
    expect(parseDisputeEvent(body("payment.dispute.under_review"))?.status).toBe("UNDER_REVIEW");
    expect(parseDisputeEvent(body("payment.dispute.created"))?.respondBy?.getTime()).toBe(1800000000 * 1000);
  });
  it("ignores other events, junk and entities without ids", () => {
    expect(parseDisputeEvent(body("payment.captured"))).toBeNull();
    expect(parseDisputeEvent("not json")).toBeNull();
    expect(parseDisputeEvent(body("payment.dispute.created", { amount: 5 }))).toBeNull();
    expect(parseDisputeEntity({ id: "d", payment_id: "p", amount: "abc" })).toBeNull();
  });
  it("status words: unknown stays open, finished ones are terminal", () => {
    expect(disputeStatusOf("weird")).toBe("OPEN");
    expect(["WON", "LOST", "CLOSED"].every(isTerminalDispute)).toBe(true);
    expect(isTerminalDispute("OPEN")).toBe(false);
  });
});

function fakeDb(existing: Record<string, unknown> | null = null) {
  const created: any[] = [], updated: any[] = [];
  return {
    created, updated,
    db: {
      paymentDispute: {
        findUnique: vi.fn(async () => existing), create: vi.fn(async ({ data }: any) => { created.push(data); }), update: vi.fn(async ({ data }: any) => { updated.push(data); }),
      },
      payment: { findFirst: vi.fn(async () => ({ id: "pay_row", businessId: "biz1" })) },
      subscriptionInvoice: { findFirst: vi.fn(async () => null) },
    } as never,
  };
}

describe("recordDispute", () => {
  it("creates a row and links the payment and business we know", async () => {
    const f = fakeDb();
    expect(await recordDispute(f.db, parseDisputeEvent(body("payment.dispute.created"))!)).toBe("created");
    expect(f.created[0]).toMatchObject({ providerDisputeId: "disp_1", providerPaymentId: "pay_1", paymentId: "pay_row", businessId: "biz1", status: "OPEN" });
  });
  it("updates when the status moves, and a repeat is unchanged", async () => {
    const open = { id: "r", status: "OPEN", phase: "chargeback", amountMinor: 1000, respondBy: new Date(1800000000 * 1000), reason: "x" };
    const f = fakeDb(open);
    expect(await recordDispute(f.db, parseDisputeEvent(body("payment.dispute.won"))!)).toBe("updated");
    expect(f.updated[0]).toMatchObject({ status: "WON", lastEvent: "payment.dispute.won" });
    const same = fakeDb(open);
    expect(await recordDispute(same.db, parseDisputeEvent(body("payment.dispute.created"))!)).toBe("unchanged");
  });
  it("a finished dispute is never reopened by a late event", async () => {
    const f = fakeDb({ id: "r", status: "LOST", phase: "chargeback", amountMinor: 1000, respondBy: null });
    expect(await recordDispute(f.db, parseDisputeEvent(body("payment.dispute.created"))!)).toBe("unchanged");
    expect(f.updated).toHaveLength(0);
  });
});

describe("admin mismatches", () => {
  const zero = { paymentsChecked: 5, paymentsCorrected: 0, subscriptionsChecked: 2, subscriptionsCorrected: 0, refundsChecked: 0, refundsCorrected: 0, renewalsChecked: 0, renewalsCorrected: 0, mandatesChecked: 0, mandatesCorrected: 0, disputesChecked: 3, disputesCorrected: 0, errors: 0 };
  it("none when all matched; lists only what was corrected, plus errors", () => {
    expect(mismatchesOf(zero)).toEqual([]);
    expect(mismatchesOf({ ...zero, disputesCorrected: 1, errors: 2 })).toEqual([{ label: "Disputes", corrected: 1, checked: 3 }, { label: "Gateway or database errors", corrected: 2, checked: 0 }]);
  });
});
