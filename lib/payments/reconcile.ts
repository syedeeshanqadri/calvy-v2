// Reconciliation (pre-live hardening item 3). Webhooks can be lost (a deploy, an outage, a gateway that gives up after its retries). Every 15
// minutes, on the production cron only, this asks the gateways what they know and applies the SAME transitions the webhooks would, idempotently:
//   - Payments still CREATED after 10 minutes: if the gateway says the order is paid, apply PAID and settle (confirm the booking / refund a lapsed hold).
//   - Subscriptions still PENDING after 10 minutes (Cashfree and Razorpay): fetch them and apply authorised / paid / halted / ended.
//   - Renewal charges Calvy raised that no webhook confirmed after 15 minutes: Cashfree's payment status is read and applied (period + invoice, or dunning);
//     Razorpay subscriptions whose paid period ended without a recorded charge are re-read the same way.
//   - Once a day: every live subscription's mandate is re-read (Cashfree: cancelled/ended; Razorpay: charged/halted/cancelled), like the Status Changed webhooks.
//   - Once a day: re-read the refunds of recent Calvy-fee payments, so a lost refund webhook is caught within a day.
// Every correction is logged ("[Reconcile] corrected ...") and counted. A failing gateway call is counted as an error, never thrown: one bad row
// or one gateway outage must not stop the rest. The numbers are kept in CronRun (job "reconcile"), and once a day a summary is logged and, when
// anything was corrected or failed, emailed to the team.
import type { PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications/enqueue";
import { TEAM_EMAIL } from "@/lib/site";
import { recordCronRun } from "@/lib/cronHeartbeat";
import type { PaymentProvider } from "./provider";

const MIN = 60_000;
const HOUR = 60 * MIN;
export const RECONCILE_JOB = "reconcile";
export const RECONCILE_SUMMARY_JOB = "reconcile-summary";
export const RECONCILE_REFUNDS_JOB = "reconcile-refunds";
export const RECONCILE_MANDATES_JOB = "reconcile-mandates";
/** A raised charge is looked at once it has been unconfirmed this long. */
export const CHARGE_MIN_AGE_MS = 15 * MIN;
export const RECONCILE_EVERY_MS = 15 * MIN;
/** Only a payment/subscription this old is looked at: younger ones are still in the customer's hands (the return page and the webhook handle them). */
export const RECONCILE_MIN_AGE_MS = 10 * MIN;
/** ...and not older than this: an order older than that has expired at the gateway. */
export const RECONCILE_MAX_AGE_MS = 3 * 24 * HOUR;
export const REFUND_SWEEP_EVERY_MS = 23 * HOUR;
export const SUMMARY_EVERY_MS = 23 * HOUR;
const BATCH = 100;

export interface ReconcileCounts {
  paymentsChecked: number; paymentsCorrected: number;
  subscriptionsChecked: number; subscriptionsCorrected: number;
  refundsChecked: number; refundsCorrected: number;
  renewalsChecked: number; renewalsCorrected: number;
  mandatesChecked: number; mandatesCorrected: number;
  disputesChecked: number; disputesCorrected: number;
  errors: number;
}
const zero = (): ReconcileCounts => ({ paymentsChecked: 0, paymentsCorrected: 0, subscriptionsChecked: 0, subscriptionsCorrected: 0, refundsChecked: 0, refundsCorrected: 0, renewalsChecked: 0, renewalsCorrected: 0, mandatesChecked: 0, mandatesCorrected: 0, disputesChecked: 0, disputesCorrected: 0, errors: 0 });

/** Everything that touches a gateway or applies a transition, injectable so the tests need no network. */
export interface ReconcileDeps {
  providerFor(payment: { gatewayId: string | null }): Promise<PaymentProvider | null>;
  /** Apply a PAID event for an order the gateway says is paid; true when the payment actually changed. */
  applyPaid(payment: { id: string; provider: string; providerOrderId: string; gatewayId: string | null }): Promise<boolean>;
  settle(paymentId: string): Promise<unknown>;
  syncRefunds(payment: { id: string; providerOrderId: string; gatewayRef: string | null }, provider: PaymentProvider): Promise<boolean>;
  cashfreeSubscription(cfSubscriptionId: string): Promise<"corrected" | "none">;
  razorpaySubscription(rzpSubscriptionId: string): Promise<"corrected" | "none">;
  /** A raised Cashfree renewal charge: read its payment status and apply success or failure. */
  cashfreeCharge(cfSubscriptionId: string): Promise<"corrected" | "none">;
  /** Cashfree mandate status: apply cancelled/ended. */
  cashfreeMandate(cfSubscriptionId: string): Promise<"corrected" | "none">;
  /** Razorpay's recent disputes, each saved or brought up to date; how many were looked at and how many were missing or out of date here. Null when Razorpay is not configured. */
  disputes(): Promise<{ checked: number; corrected: number } | null>;
}

/** Pure: is a job due? Never run, or last run at least `every` ago. */
export function isDue(lastAt: Date | null | undefined, every: number, now: Date): boolean {
  return !lastAt || now.getTime() - lastAt.getTime() >= every;
}

async function claim(db: PrismaClient, job: string, every: number, now: Date): Promise<boolean> {
  const m = await db.cronMonitor.findUnique({ where: { job }, select: { lastSuccessAt: true } });
  if (!isDue(m?.lastSuccessAt, every, now)) return false;
  if (!m) await db.cronMonitor.upsert({ where: { job }, create: { job }, update: {} });
  // Conditional on what we read: two servers (or two overlapping cron calls) start one run between them.
  const claimed = await db.cronMonitor.updateMany({ where: { job, lastSuccessAt: m?.lastSuccessAt ?? null }, data: { lastSuccessAt: now } });
  return claimed.count === 1;
}

async function each<T>(items: T[], c: ReconcileCounts, run: (item: T) => Promise<void>) {
  for (const item of items) {
    try { await run(item); } catch (err) { c.errors++; logger.error("[Reconcile] check failed", { err }); }
  }
}

/** One reconciliation pass. Returns null when it is not due yet (the cron calls this every 2 minutes; it runs every 15). */
export async function runReconciliation(db: PrismaClient, deps: ReconcileDeps, now = new Date()): Promise<ReconcileCounts | null> {
  if (!(await claim(db, RECONCILE_JOB, RECONCILE_EVERY_MS, now))) return null;
  const startedAt = new Date();
  const c = zero();
  const old = new Date(now.getTime() - RECONCILE_MIN_AGE_MS);
  const young = new Date(now.getTime() - RECONCILE_MAX_AGE_MS);

  // 1. Payments still pending.
  const pending = await db.payment.findMany({
    // Razorpay lets the customer retry on the same order after a failed attempt, so those are looked at too.
    where: { createdAt: { lte: old, gte: young }, OR: [{ status: "CREATED" }, { status: "FAILED", provider: "RAZORPAY", gatewayId: null }] }, orderBy: { createdAt: "asc" }, take: BATCH,
    select: { id: true, provider: true, providerOrderId: true, gatewayId: true, gatewayRef: true },
  });
  // The hold sweep marks an unpaid row EXPIRED after 16 minutes, but a Razorpay order itself never expires: a payment whose webhook was lost
  // would be hidden behind that status. Ask about those too, newest first.
  const lapsed = await db.payment.findMany({
    where: { createdAt: { lte: old, gte: young }, status: "EXPIRED", provider: "RAZORPAY", gatewayId: null }, orderBy: { createdAt: "desc" }, take: BATCH,
    select: { id: true, provider: true, providerOrderId: true, gatewayId: true, gatewayRef: true },
  });
  await each([...pending, ...lapsed], c, async (p) => {
    const provider = await deps.providerFor(p);
    if (!provider || provider.name !== p.provider) return;
    c.paymentsChecked++;
    const state = await provider.getOrderState(p.providerOrderId, p.gatewayRef);
    if (state !== "PAID") return;
    if (await deps.applyPaid(p)) {
      c.paymentsCorrected++;
      logger.warn("[Reconcile] corrected: payment was paid at the gateway but still pending here", { paymentId: p.id, provider: p.provider });
    }
    await deps.settle(p.id);
  });

  // 2. Subscriptions still pending.
  const subs = await db.subscription.findMany({
    where: { state: "PENDING", createdAt: { lte: old, gte: young } }, orderBy: { createdAt: "asc" }, take: BATCH,
    select: { id: true, gateway: true, cashfreeSubscriptionId: true, rzpSubscriptionId: true },
  });
  await each(subs, c, async (s) => {
    const result = s.gateway === "RAZORPAY"
      ? (s.rzpSubscriptionId ? await deps.razorpaySubscription(s.rzpSubscriptionId) : null)
      : (s.cashfreeSubscriptionId ? await deps.cashfreeSubscription(s.cashfreeSubscriptionId) : null);
    if (result === null) return;
    c.subscriptionsChecked++;
    if (result === "corrected") {
      c.subscriptionsCorrected++;
      logger.warn("[Reconcile] corrected: subscription state brought up to date from the gateway", { subscriptionId: s.id, gateway: s.gateway });
    }
  });

  // 3. Renewal charges: Cashfree charges Calvy raised and no webhook confirmed; Razorpay subscriptions whose paid period ended with no charge recorded.
  const charges = await db.subscription.findMany({
    where: { gateway: "CASHFREE", state: { in: ["ACTIVE", "AUTHORISED", "PAST_DUE"] }, chargePaymentId: { not: null }, chargeRaisedAt: { lte: new Date(now.getTime() - CHARGE_MIN_AGE_MS), gte: new Date(now.getTime() - 30 * 24 * HOUR) } },
    orderBy: { chargeRaisedAt: "asc" }, take: BATCH, select: { id: true, cashfreeSubscriptionId: true },
  });
  await each(charges, c, async (s) => {
    c.renewalsChecked++;
    if ((await deps.cashfreeCharge(s.cashfreeSubscriptionId)) === "corrected") { c.renewalsCorrected++; logger.warn("[Reconcile] corrected: a renewal charge result (webhook) was missing", { subscriptionId: s.id, gateway: "CASHFREE" }); }
  });
  const overdue = await db.subscription.findMany({
    where: { gateway: "RAZORPAY", billingMode: "RECURRING", state: { in: ["ACTIVE", "PAST_DUE"] }, rzpSubscriptionId: { not: null }, currentPeriodEnd: { lte: new Date(now.getTime() - CHARGE_MIN_AGE_MS), gte: new Date(now.getTime() - RECONCILE_MAX_AGE_MS) } },
    orderBy: { currentPeriodEnd: "asc" }, take: BATCH, select: { id: true, rzpSubscriptionId: true },
  });
  await each(overdue, c, async (s) => {
    c.renewalsChecked++;
    if ((await deps.razorpaySubscription(s.rzpSubscriptionId!)) === "corrected") { c.renewalsCorrected++; logger.warn("[Reconcile] corrected: a renewal charge (webhook) was missing", { subscriptionId: s.id, gateway: "RAZORPAY" }); }
  });

  // 4. Once a day: every live subscription's mandate, like the Status Changed / halted / cancelled webhooks.
  if (await claim(db, RECONCILE_MANDATES_JOB, REFUND_SWEEP_EVERY_MS, now)) {
    const live = await db.subscription.findMany({
      where: { state: { in: ["ACTIVE", "AUTHORISED", "PAST_DUE"] } }, orderBy: { updatedAt: "asc" }, take: 200,
      select: { id: true, gateway: true, cashfreeSubscriptionId: true, rzpSubscriptionId: true },
    });
    await each(live, c, async (s) => {
      const r = s.gateway === "RAZORPAY" ? (s.rzpSubscriptionId ? await deps.razorpaySubscription(s.rzpSubscriptionId) : null) : await deps.cashfreeMandate(s.cashfreeSubscriptionId);
      if (r === null) return;
      c.mandatesChecked++;
      if (r === "corrected") { c.mandatesCorrected++; logger.warn("[Reconcile] corrected: a subscription status change (webhook) was missing", { subscriptionId: s.id, gateway: s.gateway }); }
    });
  }

  // 5. Once a day: refunds of recent Calvy-fee payments.
  if (await claim(db, RECONCILE_REFUNDS_JOB, REFUND_SWEEP_EVERY_MS, now)) {
    const recent = await db.payment.findMany({
      where: { gatewayId: null, status: { in: ["PAID", "PARTIALLY_REFUNDED"] }, createdAt: { gte: new Date(now.getTime() - 30 * 24 * HOUR) } },
      orderBy: { createdAt: "desc" }, take: 200, select: { id: true, provider: true, providerOrderId: true, gatewayRef: true },
    });
    const provider = recent.length ? await deps.providerFor({ gatewayId: null }) : null;
    if (provider) {
      // Only payments of the gateway that is active now: older ones from a retired gateway are history.
      await each(recent.filter((p) => p.provider === provider.name), c, async (p) => {
        c.refundsChecked++;
        if (await deps.syncRefunds(p, provider)) { c.refundsCorrected++; logger.warn("[Reconcile] corrected: a refund made at the gateway was missing here", { paymentId: p.id }); }
      });
    }
  }

  // 6. Disputes (chargebacks): any Razorpay raised that the webhook did not record, or whose status moved.
  try {
    const d = await deps.disputes();
    if (d) {
      c.disputesChecked += d.checked; c.disputesCorrected += d.corrected;
      if (d.corrected) logger.warn("[Reconcile] corrected: a dispute (webhook) was missing or out of date", { count: d.corrected });
    }
  } catch (err) { c.errors++; logger.error("[Reconcile] dispute check failed", { err }); }

  await alertCorrections(c, now).catch((err) => logger.error("[Reconcile] correction alert failed", { err }));
  await recordCronRun(db, RECONCILE_JOB, startedAt, { ...c }, now).catch((err) => logger.error("[Reconcile] heartbeat not recorded", { err }));
  // recordCronRun stamps lastSuccessAt = now, which is what claim() reads for the next run.
  await dailySummary(db, now).catch((err) => logger.error("[Reconcile] daily summary failed", { err }));
  return c;
}

const correctedOf = (t: ReconcileCounts) => t.paymentsCorrected + t.subscriptionsCorrected + t.refundsCorrected + t.renewalsCorrected + t.mandatesCorrected + t.disputesCorrected;

/** A correction means a webhook was missed (or not applied): tell the team now, not only in the daily summary. One email per run that corrected something. */
async function alertCorrections(c: ReconcileCounts, now: Date): Promise<void> {
  const n = correctedOf(c);
  if (n === 0) return;
  await notify({
    event: "platform.alert", audience: "PLATFORM", subjectId: "reconcile-correction", version: now.toISOString(), recipient: TEAM_EMAIL, template: "form_notification",
    payload: {
      title: `A payment webhook was missed: the reconciliation made ${n} correction${n === 1 ? "" : "s"}`,
      fields: {
        "Payments": String(c.paymentsCorrected), "Plan sign-ups": String(c.subscriptionsCorrected), "Renewal charges": String(c.renewalsCorrected),
        "Subscription status changes (cancelled / ended / halted)": String(c.mandatesCorrected), "Refunds": String(c.refundsCorrected), "Disputes": String(c.disputesCorrected),
        "What to do": "Nothing is lost: the state was brought up to date from the gateway. If this repeats, check that the webhook URL and events are registered in the gateway dashboard and delivering (docs/payments-prelive.md).",
      },
      at: now.toUTCString(),
    },
  });
}

/** Pure: add up the runs of a period. */
export function sumCounts(rows: { counts: unknown }[]): ReconcileCounts {
  const t = zero();
  for (const r of rows) {
    const c = (r.counts ?? {}) as Partial<Record<keyof ReconcileCounts, unknown>>;
    for (const k of Object.keys(t) as (keyof ReconcileCounts)[]) if (typeof c[k] === "number") t[k] += c[k] as number;
  }
  return t;
}

/** Once a day: log the totals of the last 24 hours, and email the team when anything was corrected or failed (quiet days stay quiet). */
export async function dailySummary(db: PrismaClient, now = new Date()): Promise<"sent" | "logged" | "skipped"> {
  if (!(await claim(db, RECONCILE_SUMMARY_JOB, SUMMARY_EVERY_MS, now))) return "skipped";
  const rows = await db.cronRun.findMany({ where: { job: RECONCILE_JOB, finishedAt: { gte: new Date(now.getTime() - 24 * HOUR) } }, select: { counts: true } });
  const t = sumCounts(rows);
  const corrected = correctedOf(t);
  logger.info("[Reconcile] daily summary", { runs: rows.length, ...t });
  if (corrected === 0 && t.errors === 0) return "logged";
  await notify({
    event: "platform.alert", audience: "PLATFORM", subjectId: "reconcile-daily", version: now.toISOString().slice(0, 10), recipient: TEAM_EMAIL, template: "form_notification",
    payload: {
      title: `Payments reconciliation: ${corrected} correction${corrected === 1 ? "" : "s"}, ${t.errors} error${t.errors === 1 ? "" : "s"} in the last 24 hours`,
      fields: {
        "Runs": String(rows.length),
        "Payments corrected / checked": `${t.paymentsCorrected} / ${t.paymentsChecked}`,
        "Plan subscriptions corrected / checked": `${t.subscriptionsCorrected} / ${t.subscriptionsChecked}`,
        "Renewal charges corrected / checked": `${t.renewalsCorrected} / ${t.renewalsChecked}`,
        "Subscription status changes corrected / checked": `${t.mandatesCorrected} / ${t.mandatesChecked}`,
        "Refunds corrected / checked": `${t.refundsCorrected} / ${t.refundsChecked}`,
        "Disputes corrected / checked": `${t.disputesCorrected} / ${t.disputesChecked}`,
        "Errors (gateway or database)": String(t.errors),
        "What a correction means": "A gateway event (webhook) did not reach us or was not applied; the reconciliation fixed it. Several a day means the webhook URL or events need checking in the gateway dashboard.",
      },
      at: now.toUTCString(),
    },
  });
  return "sent";
}
