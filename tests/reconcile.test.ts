// Pre-live hardening item 3: the 15-minute reconciliation applies what lost webhooks would have, idempotently, and reports it.
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ notify: vi.fn(async () => undefined), warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: h.warn, info: vi.fn() } }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: h.notify }));

import { dailySummary, isDue, runReconciliation, sumCounts, type ReconcileDeps } from "@/lib/payments/reconcile";

const NOW = new Date("2026-12-10T06:00:00Z");
const min = (n: number) => new Date(NOW.getTime() - n * 60_000);

function fakeDb(opts: { payments?: unknown[]; subs?: unknown[]; charges?: unknown[]; overdue?: unknown[]; live?: unknown[]; recent?: unknown[]; lapsed?: unknown[]; monitor?: Record<string, Date | null>; runs?: { counts: unknown }[] } = {}) {
  const monitor: Record<string, Date | null> = { ...(opts.monitor ?? {}) };
  const runs: { job: string; counts: unknown }[] = [];
  const db = {
    cronMonitor: {
      findUnique: vi.fn(async ({ where }: { where: { job: string } }) => (where.job in monitor ? { lastSuccessAt: monitor[where.job], lastAlertAt: null, alertingSince: null } : null)),
      upsert: vi.fn(async ({ where, create, update }: { where: { job: string }; create: { lastSuccessAt?: Date }; update: { lastSuccessAt?: Date } }) => { monitor[where.job] = where.job in monitor ? (update.lastSuccessAt ?? monitor[where.job]) : (create.lastSuccessAt ?? null); }),
      updateMany: vi.fn(async ({ where, data }: { where: { job: string; lastSuccessAt: Date | null }; data: { lastSuccessAt: Date } }) => {
        const cur = monitor[where.job] ?? null;
        if ((cur?.getTime() ?? null) !== (where.lastSuccessAt?.getTime() ?? null)) return { count: 0 };
        monitor[where.job] = data.lastSuccessAt; return { count: 1 };
      }),
    },
    cronRun: {
      create: vi.fn(async ({ data }: { data: { job: string; counts: unknown } }) => { runs.push(data); }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async () => opts.runs ?? runs.filter((r) => r.job === "reconcile")),
    },
    payment: { findMany: vi.fn(async ({ where }: { where: { OR?: unknown; status?: unknown } }) => (where.OR ? opts.payments ?? [] : where.status === "EXPIRED" ? opts.lapsed ?? [] : opts.recent ?? [])) },
    subscription: {
      findMany: vi.fn(async ({ where }: { where: { state?: unknown; chargePaymentId?: unknown; billingMode?: unknown } }) =>
        where.state === "PENDING" ? opts.subs ?? [] : where.chargePaymentId ? opts.charges ?? [] : where.billingMode ? opts.overdue ?? [] : opts.live ?? []),
    },
  };
  return { db: db as never, monitor, runs };
}

const provider = (state: string) => ({ name: "CASHFREE", getOrderState: vi.fn(async () => state) }) as never;
function deps(over: Partial<ReconcileDeps> = {}): ReconcileDeps {
  return {
    providerFor: async () => provider("PAID"),
    applyPaid: vi.fn(async () => true), settle: vi.fn(async () => undefined), syncRefunds: vi.fn(async () => false),
    cashfreeSubscription: vi.fn(async () => "corrected" as const), razorpaySubscription: vi.fn(async () => "none" as const),
    cashfreeCharge: vi.fn(async () => "none" as const), cashfreeMandate: vi.fn(async () => "none" as const),
    disputes: vi.fn(async () => ({ checked: 0, corrected: 0 })), ...over,
  };
}
const pay = { id: "p1", provider: "CASHFREE", providerOrderId: "o1", gatewayId: null, gatewayRef: null };

describe("schedule", () => {
  it("isDue: never run, or 15 minutes ago", () => {
    expect(isDue(null, 15 * 60_000, NOW)).toBe(true);
    expect(isDue(min(14), 15 * 60_000, NOW)).toBe(false);
    expect(isDue(min(15), 15 * 60_000, NOW)).toBe(true);
  });
  it("skips (returns null, touches nothing) when it ran under 15 minutes ago", async () => {
    const { db } = fakeDb({ monitor: { reconcile: min(5) }, payments: [pay] });
    const d = deps();
    expect(await runReconciliation(db, d, NOW)).toBeNull();
    expect(d.applyPaid).not.toHaveBeenCalled();
  });
  it("two overlapping calls: only one wins the claim", async () => {
    const { db } = fakeDb({ payments: [pay] });
    const d = deps();
    const [a, b] = await Promise.all([runReconciliation(db, d, NOW), runReconciliation(db, d, NOW)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });
});

describe("payments pending more than 10 minutes", () => {
  it("paid at the gateway -> applied, settled, counted and logged", async () => {
    const { db } = fakeDb({ payments: [pay] });
    const d = deps();
    const c = await runReconciliation(db, d, NOW);
    expect(c).toMatchObject({ paymentsChecked: 1, paymentsCorrected: 1, errors: 0 });
    expect(d.applyPaid).toHaveBeenCalledWith(pay);
    expect(d.settle).toHaveBeenCalledWith("p1");
    expect(h.warn).toHaveBeenCalledWith(expect.stringContaining("[Reconcile] corrected"), expect.objectContaining({ paymentId: "p1" }));
  });
  it("still unpaid at the gateway -> nothing applied", async () => {
    const { db } = fakeDb({ payments: [pay] });
    const d = deps({ providerFor: async () => provider("ACTIVE") });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ paymentsChecked: 1, paymentsCorrected: 0 });
    expect(d.applyPaid).not.toHaveBeenCalled();
  });
  it("already applied (the webhook got there first) -> settled again, not counted as a correction", async () => {
    const { db } = fakeDb({ payments: [pay] });
    const d = deps({ applyPaid: vi.fn(async () => false) });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ paymentsCorrected: 0 });
    expect(d.settle).toHaveBeenCalled();
  });
  it("a gateway error is counted and the rest still run", async () => {
    const { db } = fakeDb({ payments: [pay, { ...pay, id: "p2", providerOrderId: "o2" }], subs: [{ id: "s1", gateway: "CASHFREE", cashfreeSubscriptionId: "c1", rzpSubscriptionId: null }] });
    let n = 0;
    const d = deps({ providerFor: async () => ({ name: "CASHFREE", getOrderState: async () => { if (n++ === 0) throw new Error("gateway down"); return "PAID"; } }) as never });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ errors: 1, paymentsCorrected: 1, subscriptionsCorrected: 1 });
  });
});

describe("pending subscriptions", () => {
  it("routes by gateway and counts corrections", async () => {
    const { db } = fakeDb({ subs: [
      { id: "s1", gateway: "CASHFREE", cashfreeSubscriptionId: "c1", rzpSubscriptionId: null },
      { id: "s2", gateway: "RAZORPAY", cashfreeSubscriptionId: "c2", rzpSubscriptionId: "sub_r2" },
      { id: "s3", gateway: "RAZORPAY", cashfreeSubscriptionId: "c3", rzpSubscriptionId: null },
    ] });
    const d = deps();
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ subscriptionsChecked: 2, subscriptionsCorrected: 1 });
    expect(d.cashfreeSubscription).toHaveBeenCalledWith("c1");
    expect(d.razorpaySubscription).toHaveBeenCalledWith("sub_r2");
  });
});

describe("renewal charges and mandates", () => {
  it("unconfirmed Cashfree charges are polled and counted; Razorpay overdue renewals use the Razorpay reconcile", async () => {
    const { db } = fakeDb({ charges: [{ id: "s1", cashfreeSubscriptionId: "c1" }], overdue: [{ id: "s2", rzpSubscriptionId: "sub_r2" }] });
    const d = deps({ cashfreeCharge: vi.fn(async () => "corrected" as const), razorpaySubscription: vi.fn(async () => "corrected" as const) });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ renewalsChecked: 2, renewalsCorrected: 2 });
    expect(d.cashfreeCharge).toHaveBeenCalledWith("c1");
    expect(d.razorpaySubscription).toHaveBeenCalledWith("sub_r2");
  });
  it("the mandate check runs once a day, by gateway", async () => {
    const live = [{ id: "s1", gateway: "CASHFREE", cashfreeSubscriptionId: "c1", rzpSubscriptionId: null }, { id: "s2", gateway: "RAZORPAY", cashfreeSubscriptionId: "c2", rzpSubscriptionId: "sub_r2" }];
    const { db } = fakeDb({ live });
    const d = deps({ cashfreeMandate: vi.fn(async () => "corrected" as const) });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ mandatesChecked: 2, mandatesCorrected: 1 });
    expect(d.cashfreeMandate).toHaveBeenCalledWith("c1");
    expect(d.razorpaySubscription).toHaveBeenCalledWith("sub_r2");
    expect(await runReconciliation(db, d, new Date(NOW.getTime() + 16 * 60_000))).toMatchObject({ mandatesChecked: 0 });
  });
  it("a correction emails the team at once; a clean run does not", async () => {
    h.notify.mockClear();
    await runReconciliation(fakeDb({ charges: [{ id: "s1", cashfreeSubscriptionId: "c1" }] }).db, deps({ cashfreeCharge: vi.fn(async () => "corrected" as const) }), NOW);
    expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ recipient: "team@calvy.io", subjectId: "reconcile-correction" }));
    h.notify.mockClear();
    await runReconciliation(fakeDb({ charges: [{ id: "s1", cashfreeSubscriptionId: "c1" }] }).db, deps(), NOW);
    expect(h.notify).not.toHaveBeenCalled();
  });
});

describe("Razorpay rows the hold sweep already marked EXPIRED", () => {
  const row = { id: "p9", provider: "RAZORPAY", providerOrderId: "o9", gatewayId: null, gatewayRef: "order_9" };
  const razorpay = (state: string) => (async () => ({ name: "RAZORPAY", getOrderState: async () => state })) as never;
  it("are still asked about, and a lost payment is applied and settled", async () => {
    const { db } = fakeDb({ lapsed: [row] });
    const d = deps({ providerFor: razorpay("PAID") });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ paymentsChecked: 1, paymentsCorrected: 1 });
    expect(d.settle).toHaveBeenCalledWith("p9");
  });
  it("an abandoned checkout stays expired", async () => {
    const { db } = fakeDb({ lapsed: [row] });
    const d = deps({ providerFor: razorpay("ACTIVE") });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ paymentsChecked: 1, paymentsCorrected: 0 });
    expect(d.applyPaid).not.toHaveBeenCalled();
  });
});

describe("daily refund sweep", () => {
  it("runs once a day: counts a refund that was missing", async () => {
    const { db } = fakeDb({ recent: [{ id: "p1", provider: "CASHFREE", providerOrderId: "o1", gatewayRef: null }] });
    const d = deps({ syncRefunds: vi.fn(async () => true) });
    expect(await runReconciliation(db, d, NOW)).toMatchObject({ refundsChecked: 1, refundsCorrected: 1 });
    expect(await runReconciliation(db, d, new Date(NOW.getTime() + 16 * 60_000))).toMatchObject({ refundsChecked: 0 });
  });
});

describe("daily summary", () => {
  it("sums the runs", () => {
    expect(sumCounts([{ counts: { paymentsCorrected: 1, errors: 2 } }, { counts: { paymentsCorrected: 2, refundsChecked: 5 } }, { counts: null }])).toMatchObject({ paymentsCorrected: 3, errors: 2, refundsChecked: 5 });
  });
  it("emails the team when something was corrected, once a day", async () => {
    h.notify.mockClear();
    const { db } = fakeDb({ runs: [{ counts: { paymentsCorrected: 1 } }] });
    expect(await dailySummary(db, NOW)).toBe("sent");
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(await dailySummary(db, new Date(NOW.getTime() + HOUR_MS))).toBe("skipped");
  });
  it("a quiet day is only logged", async () => {
    h.notify.mockClear();
    const { db } = fakeDb({ runs: [{ counts: { paymentsChecked: 4 } }] });
    expect(await dailySummary(db, NOW)).toBe("logged");
    expect(h.notify).not.toHaveBeenCalled();
  });
});
const HOUR_MS = 3_600_000;

describe("disputes", () => {
  it("counts what was looked at and what was missing here, and one failing check is an error, not a crash", async () => {
    const { db } = fakeDb({});
    const c = await runReconciliation(db, deps({ disputes: vi.fn(async () => ({ checked: 2, corrected: 1 })) }), NOW);
    expect(c).toMatchObject({ disputesChecked: 2, disputesCorrected: 1, errors: 0 });
    const { db: db2 } = fakeDb({});
    const c2 = await runReconciliation(db2, deps({ disputes: vi.fn(async () => { throw new Error("gateway down"); }) }), NOW);
    expect(c2).toMatchObject({ disputesChecked: 0, errors: 1 });
  });
  it("Razorpay not configured (null) is neither checked nor an error", async () => {
    const { db } = fakeDb({});
    expect(await runReconciliation(db, deps({ disputes: vi.fn(async () => null) }), NOW)).toMatchObject({ disputesChecked: 0, disputesCorrected: 0, errors: 0 });
  });
});
