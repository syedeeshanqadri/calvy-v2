// Refunds made at the gateway (pre-live hardening item 2). A refund made in the Cashfree or Razorpay dashboard used to be invisible to Calvy:
// the Payment stayed PAID, and the Rs 10 stayed in the fee revenue. Now the refund webhooks, and the reconciliation (lib/payments/reconcile.ts),
// bring Calvy up to date:
//   - Payment.refundedMinor is ABSOLUTE: it is set to what the gateway says was refunded (the sum of SUCCESS refunds of the order), never added
//     up from events. So a redelivered webhook, the reconciliation, and a refund Calvy made itself (lib/onlinePayment.ts refundPayment) can all
//     report the same refund without counting it twice. It only ever goes up.
//   - Payment.status becomes PARTIALLY_REFUNDED, or REFUNDED once the whole amount is back.
//   - The platform fee ledger gets a REFUNDED entry for the part of Calvy's fee that went back, so Admin fee revenue nets it out. A fee that was
//     already reversed (for example by refundPayment) is never reversed twice: the ledger is summed, not guessed.
// Calvy issues NO refunds by policy (the Rs 10 fee and plan fees are non-refundable; business payments are the business's own). So anything
// recorded here is an exception: a gateway auto-refund or a chargeback. It is tracked as a safety net and the team is emailed (alertTeam).
// Plan invoices (SubscriptionInvoice) record refunds on refundedMinor the same way; the plan itself is NOT changed by a refund (an admin decides).
import { Prisma, type PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications/enqueue";
import { TEAM_EMAIL } from "@/lib/site";
import type { GatewayRefund, PaymentProvider } from "./provider";

type Db = PrismaClient | Prisma.TransactionClient;

/** Email the team: a refund or chargeback is never expected, so every one is looked at. One email per payment and refunded total. Never throws. */
export async function alertTeam(what: string, ref: string, fields: Record<string, string>): Promise<void> {
  try {
    await notify({
      event: "platform.alert", audience: "PLATFORM", subjectId: `refund-${ref}`, version: fields["Refunded in total"] ?? "1", recipient: TEAM_EMAIL, template: "form_notification",
      payload: { title: `Auto-refund or chargeback: ${what}`, fields: { ...fields, "Why you are seeing this": "Calvy issues no refunds. The gateway refunded this itself (auto-refund) or the customer's bank reversed it (chargeback). Check the payment in the gateway dashboard." }, at: new Date().toUTCString() },
    });
  } catch (err) {
    logger.error("[Refunds] team alert not queued", { err, ref });
  }
}
const TX = { timeout: 15_000, maxWait: 10_000 } as const;

export type RefundableStatus = "CREATED" | "PAID" | "FAILED" | "EXPIRED" | "REFUNDED" | "PARTIALLY_REFUNDED";

/** Pure: what the gateway has actually returned: the SUCCESS refunds only (pending, cancelled or on-hold ones are not money back). */
export function refundedTotal(refunds: GatewayRefund[]): number {
  return refunds.filter((r) => r.status === "SUCCESS").reduce((n, r) => n + Math.max(0, r.amountMinor), 0);
}

/** Pure: the status for a refund total. Whole amount back = REFUNDED; some = PARTIALLY_REFUNDED; none keeps the status it had. */
export function statusAfterRefund(current: RefundableStatus, amountMinor: number, refundedMinor: number): RefundableStatus {
  if (refundedMinor <= 0) return current;
  return refundedMinor >= amountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
}

/**
 * Pure: how much of Calvy's fee still has to be reversed in the ledger. The fee is refunded in proportion to the money returned (all of it when
 * the whole payment is refunded), only when the fee was charged at all, and minus what was reversed already.
 */
export function feeReversalDue(i: { platformFeeMinor: number; amountMinor: number; refundedMinor: number; charged: boolean; alreadyReversedMinor: number }): number {
  if (!i.charged || i.platformFeeMinor <= 0 || i.amountMinor <= 0) return 0;
  const target = i.refundedMinor >= i.amountMinor ? i.platformFeeMinor : Math.min(i.platformFeeMinor, Math.floor((i.platformFeeMinor * i.refundedMinor) / i.amountMinor));
  return Math.max(0, target - i.alreadyReversedMinor);
}

export type RefundOutcome =
  | { result: "unknown_payment" }
  | { result: "unchanged"; paymentId: string; status: RefundableStatus; refundedMinor: number }
  | { result: "applied"; gatewayId: string | null; currency: string; amountMinor: number; paymentId: string; from: RefundableStatus; to: RefundableStatus; refundedMinor: number; deltaMinor: number; feeReversedMinor: number };

/**
 * Set a payment's refunded total (absolute, never lowered) and everything that follows from it, under the same per-payment lock the other refund
 * and settle code uses. Safe to repeat: the second call finds nothing to change.
 */
export async function applyRefundTotal(db: PrismaClient, paymentId: string, totalRefundedMinor: number, source: string): Promise<RefundOutcome> {
  const out = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"payment:" + paymentId}, 0))`;
    const p = await tx.payment.findUnique({ where: { id: paymentId }, select: { id: true, status: true, amountMinor: true, refundedMinor: true, platformFeeMinor: true, businessId: true, appointmentId: true, gatewayId: true, currency: true } });
    if (!p) return { result: "unknown_payment" as const };
    const total = Math.min(Math.max(0, Math.round(totalRefundedMinor)), p.amountMinor);
    if (total <= p.refundedMinor) return { result: "unchanged" as const, paymentId: p.id, status: p.status as RefundableStatus, refundedMinor: p.refundedMinor };
    const to = statusAfterRefund(p.status as RefundableStatus, p.amountMinor, total);
    await tx.payment.update({ where: { id: p.id }, data: { refundedMinor: total, status: to } });
    const [charged, reversed] = await Promise.all([
      tx.platformFeeEntry.count({ where: { paymentId: p.id, kind: "CHARGED" } }),
      tx.platformFeeEntry.aggregate({ where: { paymentId: p.id, kind: "REFUNDED" }, _sum: { amountMinor: true } }),
    ]);
    const feeDue = feeReversalDue({ platformFeeMinor: p.platformFeeMinor, amountMinor: p.amountMinor, refundedMinor: total, charged: charged > 0, alreadyReversedMinor: reversed._sum.amountMinor ?? 0 });
    if (feeDue > 0) await tx.platformFeeEntry.create({ data: { businessId: p.businessId, appointmentId: p.appointmentId, paymentId: p.id, kind: "REFUNDED", amountMinor: feeDue } });
    return { result: "applied" as const, gatewayId: p.gatewayId, currency: p.currency, amountMinor: p.amountMinor, paymentId: p.id, from: p.status as RefundableStatus, to, refundedMinor: total, deltaMinor: total - p.refundedMinor, feeReversedMinor: feeDue };
  }, TX);
  if (out.result === "applied") logger.warn("[Refunds] gateway refund recorded", { source, paymentId, from: out.from, to: out.to, refundedMinor: out.refundedMinor, deltaMinor: out.deltaMinor, feeReversedMinor: out.feeReversedMinor });
  // Calvy's own money only (the Rs 10): a business's own gateway refunds are the business's matter.
  if (out.result === "applied" && out.gatewayId === null) {
    await alertTeam("confirmation fee", paymentId, { "Payment": paymentId, "Source": source, "Refunded in total": `${out.refundedMinor / 100} ${out.currency} of ${out.amountMinor / 100}`, "Status now": out.to });
  }
  return out;
}

/**
 * Ask the gateway what it has refunded for this payment's order and apply the total. Throws when the gateway cannot be reached (the webhook then
 * answers 500 so the gateway retries; the reconciliation just tries again later).
 */
export async function syncGatewayRefunds(db: PrismaClient, payment: { id: string; providerOrderId: string; gatewayRef?: string | null }, provider: PaymentProvider, source: string): Promise<RefundOutcome | { result: "no_refund_api" }> {
  if (!provider.listRefunds) return { result: "no_refund_api" };
  const refunds = await provider.listRefunds(payment.providerOrderId, payment.gatewayRef);
  return applyRefundTotal(db, payment.id, refundedTotal(refunds), source);
}

// ── Plan invoices (Calvy's own billing) ──

export type InvoiceRefundOutcome = { result: "unknown_invoice" } | { result: "unchanged"; refundedMinor: number } | { result: "applied"; invoiceNumber: string; refundedMinor: number; deltaMinor: number };

/** Razorpay: the payment's absolute amount_refunded. Never lowered, capped at what the invoice charged. */
export async function applyInvoiceRefundTotal(db: Db, paymentKey: string, totalRefundedMinor: number, source: string, now = new Date()): Promise<InvoiceRefundOutcome> {
  const inv = await db.subscriptionInvoice.findUnique({ where: { paymentKey }, select: { id: true, number: true, amountMinor: true, refundedMinor: true } });
  if (!inv) return { result: "unknown_invoice" };
  const total = Math.min(Math.max(0, Math.round(totalRefundedMinor)), inv.amountMinor);
  if (total <= inv.refundedMinor) return { result: "unchanged", refundedMinor: inv.refundedMinor };
  // Conditional on what we read: two deliveries racing apply once.
  const claimed = await db.subscriptionInvoice.updateMany({ where: { id: inv.id, refundedMinor: { lt: total } }, data: { refundedMinor: total, refundedAt: now } });
  if (claimed.count !== 1) return { result: "unchanged", refundedMinor: inv.refundedMinor };
  logger.warn("[Refunds] plan payment refund recorded", { source, invoice: inv.number, refundedMinor: total, deltaMinor: total - inv.refundedMinor });
  await alertTeam("plan payment", inv.number, { "Invoice": inv.number, "Source": source, "Refunded in total": `${total / 100} of ${inv.amountMinor / 100}` });
  return { result: "applied", invoiceNumber: inv.number, refundedMinor: total, deltaMinor: total - inv.refundedMinor };
}

/**
 * Cashfree Subscriptions refund event: it names the refund and the payment, not the subscription, and there is no list to read a total from, so
 * the amount is added once per refund id. The caller records the event id (WebhookEvent) first, which is what makes a redelivery a no-op.
 */
export async function addInvoiceRefund(db: Db, paymentKey: string, refundMinor: number, source: string, now = new Date()): Promise<InvoiceRefundOutcome> {
  const inv = await db.subscriptionInvoice.findUnique({ where: { paymentKey }, select: { id: true, number: true, amountMinor: true, refundedMinor: true } });
  if (!inv) return { result: "unknown_invoice" };
  const total = Math.min(inv.refundedMinor + Math.max(0, Math.round(refundMinor)), inv.amountMinor);
  if (total <= inv.refundedMinor) return { result: "unchanged", refundedMinor: inv.refundedMinor };
  const claimed = await db.subscriptionInvoice.updateMany({ where: { id: inv.id, refundedMinor: inv.refundedMinor }, data: { refundedMinor: total, refundedAt: now } });
  if (claimed.count !== 1) return { result: "unchanged", refundedMinor: inv.refundedMinor };
  logger.warn("[Refunds] plan payment refund recorded", { source, invoice: inv.number, refundedMinor: total, deltaMinor: total - inv.refundedMinor });
  await alertTeam("plan payment", inv.number, { "Invoice": inv.number, "Source": source, "Refunded in total": `${total / 100} of ${inv.amountMinor / 100}` });
  return { result: "applied", invoiceNumber: inv.number, refundedMinor: total, deltaMinor: total - inv.refundedMinor };
}
