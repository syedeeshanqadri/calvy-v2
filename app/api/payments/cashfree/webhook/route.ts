import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { parseCashfreeWebhook, parseCashfreeRefundWebhook } from "@/lib/payments/cashfree";
import { applyPaymentEvent } from "@/lib/payments/events";
import { prismaPaymentEventStore } from "@/lib/payments/db";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { settlePaidPayment } from "@/lib/onlinePayment";
import { getPaymentProvider } from "@/lib/payments";
import { syncGatewayRefunds } from "@/lib/payments/refunds";
import { calvyFeeGateway } from "@/lib/payments/calvyGateway";

export const dynamic = "force-dynamic";

// Cashfree payment webhooks. Verifies the signature over the raw body, applies the event once, then
// settles a paid payment (confirm the held booking, or refund a lapsed hold).
async function POST_handler(req: NextRequest) {
  // Dormant while Calvy's booking fee runs on Razorpay: nothing is read or applied, and 200 stops redelivery of old events.
  if (calvyFeeGateway() !== "cashfree") return NextResponse.json({ received: true, result: "dormant" });

  const secret = process.env.CASHFREE_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });

  const rawBody = await req.text();
  // Refund events first: they carry no payment, so the payment parser would not read them.
  const refund = parseCashfreeRefundWebhook(rawBody, req.headers, secret);
  if (refund) {
    if (!refund.providerOrderId) return NextResponse.json({ received: true, result: "no_order" });
    const payment = await prisma.payment.findFirst({ where: { provider: "CASHFREE", providerOrderId: refund.providerOrderId, gatewayId: null }, select: { id: true, providerOrderId: true, gatewayRef: true } });
    if (!payment) {
      logger.warn("[Cashfree] refund webhook for an unknown order", { orderId: refund.providerOrderId });
      return NextResponse.json({ received: true, result: "unknown_order" });
    }
    // The total is read back from Cashfree (absolute, idempotent); if that call fails, answer 500 so Cashfree retries.
    const provider = getPaymentProvider();
    if (!provider) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const out = await syncGatewayRefunds(prisma, payment, provider, `webhook:${refund.type}`);
    return NextResponse.json({ received: true, result: out.result });
  }

  const event = parseCashfreeWebhook(rawBody, req.headers, secret);
  if (!event) return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });

  // A paid event must carry the amount: without it the amount cannot be checked, so it is not applied here
  // (the customer's return page re-checks the order with Cashfree, which confirms a genuinely paid order).
  if (event.kind === "PAID" && event.amountMinor == null) {
    logger.warn("[Cashfree] paid webhook without an amount not applied", { orderId: event.providerOrderId });
    return NextResponse.json({ received: true, result: "missing_amount" });
  }

  const outcome = await applyPaymentEvent(prismaPaymentEventStore, "CASHFREE", event, { gatewayId: null });
  if (outcome.result === "amount_mismatch" || outcome.result === "unknown_order") {
    logger.warn("[Cashfree] webhook not applied", { result: outcome.result, orderId: event.providerOrderId, kind: event.kind });
  }
  if (event.kind === "PAID") {
    // Also on a redelivery: settling is idempotent and finishes work a crashed attempt left undone.
    const payment = await prisma.payment.findFirst({ where: { provider: "CASHFREE", providerOrderId: event.providerOrderId, gatewayId: null, status: "PAID" }, select: { id: true } });
    if (payment) await settlePaidPayment(payment.id);
  }
  // 200 for every verified event (including duplicates) so Cashfree stops retrying.
  return NextResponse.json({ received: true, result: outcome.result });
}

export const POST = safeRoute(POST_handler);
