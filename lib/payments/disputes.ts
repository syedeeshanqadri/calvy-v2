// Razorpay disputes (chargebacks) on payments Calvy itself received. A safety net: they are recorded and shown in Admin → Payments so the team
// can answer them in the Razorpay dashboard in time. Calvy issues no refunds, and nothing here moves money or changes a booking or a plan.
import type { PrismaClient } from "@prisma/client";

export type DisputeStatus = "OPEN" | "UNDER_REVIEW" | "WON" | "LOST" | "CLOSED";
export const DISPUTE_STATUSES: DisputeStatus[] = ["OPEN", "UNDER_REVIEW", "WON", "LOST", "CLOSED"];
const TERMINAL = new Set<DisputeStatus>(["WON", "LOST", "CLOSED"]);
export const isTerminalDispute = (s: string) => TERMINAL.has(s as DisputeStatus);

export interface ParsedDispute {
  id: string; paymentId: string; amountMinor: number; currency: string; reason: string | null; phase: string | null;
  status: DisputeStatus; respondBy: Date | null; event: string;
}

/** Razorpay's dispute status words → ours. Unknown words stay OPEN (visible, never silently dropped). */
export function disputeStatusOf(raw: unknown, event?: string): DisputeStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "won" || event === "payment.dispute.won") return "WON";
  if (s === "lost" || event === "payment.dispute.lost") return "LOST";
  if (s === "closed" || event === "payment.dispute.closed") return "CLOSED";
  if (s === "under_review" || event === "payment.dispute.under_review") return "UNDER_REVIEW";
  return "OPEN";
}

/** One dispute entity (from a webhook or from the API), or null when it is not shaped like one. */
export function parseDisputeEntity(d: any, event = "api"): ParsedDispute | null {
  if (!d || typeof d.id !== "string" || typeof d.payment_id !== "string") return null;
  const amount = typeof d.amount === "number" ? d.amount : Number(d.amount);
  if (!Number.isFinite(amount)) return null;
  const respond = typeof d.respond_by === "number" ? new Date(d.respond_by * 1000) : null;
  return {
    id: d.id.slice(0, 100), paymentId: d.payment_id.slice(0, 100), amountMinor: Math.round(amount), currency: String(d.currency ?? "INR").toUpperCase().slice(0, 8),
    reason: typeof d.reason_code === "string" ? d.reason_code.slice(0, 120) : null, phase: typeof d.phase === "string" ? d.phase.slice(0, 40) : null,
    status: disputeStatusOf(d.status, event), respondBy: respond && !Number.isNaN(respond.getTime()) ? respond : null, event,
  };
}

/** A verified webhook body → a dispute, only for payment.dispute.* events. */
export function parseDisputeEvent(rawBody: string): ParsedDispute | null {
  let j: any;
  try { j = JSON.parse(rawBody); } catch { return null; }
  if (!j || typeof j.event !== "string" || !j.event.startsWith("payment.dispute.")) return null;
  return parseDisputeEntity(j.payload?.dispute?.entity, j.event);
}

/**
 * Save or update the dispute (one row per gateway id). Returns "created", "updated" or "unchanged". A finished dispute (won, lost, closed) is
 * never moved back to open by a late or repeated event.
 */
export async function recordDispute(db: PrismaClient, d: ParsedDispute): Promise<"created" | "updated" | "unchanged"> {
  const existing = await db.paymentDispute.findUnique({ where: { providerDisputeId: d.id } });
  if (existing) {
    if (isTerminalDispute(existing.status) && !isTerminalDispute(d.status)) return "unchanged";
    const same = existing.status === d.status && existing.phase === d.phase && existing.amountMinor === d.amountMinor && (existing.respondBy?.getTime() ?? null) === (d.respondBy?.getTime() ?? null);
    if (same) return "unchanged";
    await db.paymentDispute.update({ where: { id: existing.id }, data: { status: d.status, phase: d.phase, amountMinor: d.amountMinor, reason: d.reason ?? existing.reason, respondBy: d.respondBy, lastEvent: d.event } });
    return "updated";
  }
  // Which payment of ours is it? A booking fee carries the gateway payment id in paymentRef; a plan payment in the invoice's paymentKey.
  const fee = await db.payment.findFirst({ where: { paymentRef: d.paymentId }, select: { id: true, businessId: true } });
  const inv = fee ? null : await db.subscriptionInvoice.findFirst({ where: { paymentKey: d.paymentId }, select: { businessId: true } });
  try {
    await db.paymentDispute.create({
      data: { providerDisputeId: d.id, providerPaymentId: d.paymentId, paymentId: fee?.id ?? null, businessId: fee?.businessId ?? inv?.businessId ?? null, amountMinor: d.amountMinor, currency: d.currency, reason: d.reason, phase: d.phase, status: d.status, respondBy: d.respondBy, lastEvent: d.event },
    });
  } catch (e: any) {
    if (e?.code === "P2002") return "unchanged"; // two deliveries at once: the other one saved it
    throw e;
  }
  return "created";
}
