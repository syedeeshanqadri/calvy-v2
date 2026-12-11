// Calvy's Rs 10 booking fee on Razorpay: what a verified webhook (or the checkout callback) does to the Payment row. The Razorpay webhook endpoint
// is shared with plan billing, so this first asks "is this one of our fee orders?" (matched on Razorpay's order id, Payment.gatewayRef, among
// Calvy's own Razorpay payments only) and answers null when it is not, which sends the event on to the plan-billing handler.
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { applyPaymentEvent } from "@/lib/payments/events";
import { prismaPaymentEventStore } from "@/lib/payments/db";
import { settlePaidPayment } from "@/lib/onlinePayment";
import { syncGatewayRefunds } from "@/lib/payments/refunds";
import { getPaymentProvider } from "@/lib/payments";
import type { PaymentEvent } from "./provider";

export interface RazorpayFeeEvent {
  event: string;
  orderId: string | null;
  paymentId: string | null;
  amountMinor: number | null;
  method: string | null;
}

/** The parts of a (verified) Razorpay webhook body that matter for an order payment; null when it is not an order event at all. */
export function parseFeeEvent(rawBody: string): RazorpayFeeEvent | null {
  let j: { event?: unknown; payload?: { payment?: { entity?: Record<string, unknown> }; order?: { entity?: Record<string, unknown> } } };
  try { j = JSON.parse(rawBody); } catch { return null; }
  if (!j || typeof j.event !== "string") return null;
  if (!["payment.captured", "payment.failed", "order.paid", "refund.processed", "refund.failed"].includes(j.event)) return null;
  const p = j.payload?.payment?.entity;
  const o = j.payload?.order?.entity;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const orderId = str(p?.order_id) ?? str(o?.id);
  if (!orderId) return null;
  return { event: j.event, orderId, paymentId: str(p?.id), amountMinor: typeof p?.amount === "number" ? p.amount : null, method: str(p?.method) };
}

/** Apply a verified event to the fee payment it belongs to. null = not a Calvy fee order. Idempotent. Throws when a refund cannot be read back (so Razorpay retries). */
export async function handleCalvyFeeEvent(ev: RazorpayFeeEvent, eventId: string, db: PrismaClient = prisma): Promise<string | null> {
  const payment = await db.payment.findFirst({ where: { provider: "RAZORPAY", gatewayId: null, gatewayRef: ev.orderId }, select: { id: true, providerOrderId: true, gatewayRef: true } });
  if (!payment) return null;

  if (ev.event === "refund.processed") {
    const provider = getPaymentProvider();
    if (!provider || provider.name !== "RAZORPAY") throw new Error("Razorpay is not configured");
    return (await syncGatewayRefunds(db, payment, provider, "webhook:refund.processed")).result;
  }
  if (ev.event === "refund.failed") {
    logger.warn("[Razorpay] a refund of a booking fee failed", { paymentId: payment.id });
    return "refund_failed";
  }

  const kind: PaymentEvent["kind"] = ev.event === "payment.failed" ? "FAILED" : "PAID";
  if (kind === "PAID" && ev.amountMinor == null) {
    // Without an amount it cannot be checked; the return page and the reconciliation ask Razorpay about the order.
    logger.warn("[Razorpay] paid event without an amount not applied", { paymentId: payment.id });
    return "missing_amount";
  }
  const outcome = await applyPaymentEvent(prismaPaymentEventStore, "RAZORPAY", { eventId, kind, providerOrderId: payment.providerOrderId, amountMinor: ev.amountMinor, method: ev.method, paymentRef: ev.paymentId }, { gatewayId: null });
  if (outcome.result === "amount_mismatch") logger.warn("[Razorpay] fee webhook not applied: amount differs", { paymentId: payment.id });
  // Also on a redelivery: settling is idempotent and finishes work a crashed attempt left undone.
  if (kind === "PAID" && outcome.result !== "amount_mismatch") await settlePaidPayment(payment.id);
  return outcome.result;
}
