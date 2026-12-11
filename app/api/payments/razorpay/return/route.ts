import { safeRoute } from "@/lib/api";
import { publicUrl } from "@/lib/publicUrl";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getPaymentProvider } from "@/lib/payments";
import { applyPaymentEvent } from "@/lib/payments/events";
import { prismaPaymentEventStore } from "@/lib/payments/db";
import { settlePaidPayment } from "@/lib/onlinePayment";
import { verifyOrderSignature, type CalvyRazorpayProvider } from "@/lib/payments/calvyRazorpay";

export const dynamic = "force-dynamic";

// Where Razorpay Checkout sends the customer back after the Rs 10 fee (a cross-site POST; no session involved). Nothing posted is believed on its
// own: the signature (HMAC of "order_id|payment_id" with the key secret) must match the order on record, and the payment's status and amount are
// read from Razorpay. Whatever happens, the customer gets a 303 to /booking/return, which shows where the booking stands (and re-checks it).
const ORDER = /^[A-Za-z0-9_-]{1,64}$/;

async function apply(req: NextRequest, orderId: string): Promise<void> {
  const form = await req.formData().catch(() => null);
  const get = (k: string) => { const v = form?.get(k); return typeof v === "string" ? v : ""; };
  const paymentId = get("razorpay_payment_id"), rzpOrderId = get("razorpay_order_id"), signature = get("razorpay_signature");
  if (!paymentId || !rzpOrderId || !signature) return; // closed or failed checkout: the return page says so
  const payment = await prisma.payment.findUnique({ where: { providerOrderId: orderId }, select: { id: true, provider: true, gatewayId: true, gatewayRef: true, amountMinor: true, currency: true } });
  if (!payment || payment.provider !== "RAZORPAY" || payment.gatewayId || payment.gatewayRef !== rzpOrderId) return;
  const secret = (process.env.RAZORPAY_KEY_SECRET ?? "").trim();
  if (!verifyOrderSignature(rzpOrderId, paymentId, signature, secret)) { logger.warn("[Razorpay] checkout return with a bad signature", { orderId }); return; }
  const provider = getPaymentProvider();
  if (!provider || provider.name !== "RAZORPAY") return;
  const paid = await (provider as CalvyRazorpayProvider).fetchPayment(paymentId);
  if (paid.orderId !== rzpOrderId || paid.status !== "captured" || paid.amountMinor !== payment.amountMinor || paid.currency !== payment.currency) return;
  const out = await applyPaymentEvent(prismaPaymentEventStore, "RAZORPAY", { eventId: `callback:${paymentId}`, kind: "PAID", providerOrderId: orderId, amountMinor: paid.amountMinor, method: paid.method, paymentRef: paymentId }, { gatewayId: null });
  // Confirm the held booking now: the customer may close the tab before the return page loads. Idempotent.
  if (out.result !== "amount_mismatch") await settlePaidPayment(payment.id);
}

async function POST_handler(req: NextRequest) {
  const orderId = req.nextUrl.searchParams.get("order_id") ?? "";
  const target = publicUrl(req, "/booking/return");
  if (ORDER.test(orderId)) {
    target.searchParams.set("order_id", orderId);
    // The return page settles the booking; a gateway hiccup here must never strand the customer.
    await apply(req, orderId).catch((err) => logger.error("[Razorpay] checkout return could not be applied", { err, orderId }));
  }
  return NextResponse.redirect(target, 303);
}

export const POST = safeRoute(POST_handler);
