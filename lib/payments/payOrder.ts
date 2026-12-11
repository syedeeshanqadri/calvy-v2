// The one test for "is this link a Calvy booking fee still waiting to be paid on Razorpay?", shared by /pay/[orderId] and its Razorpay page so the
// two can never disagree (and bounce the customer between each other).
import { prisma } from "@/lib/prisma";
import { paymentBaseUrl } from "@/lib/paymentUrls";
import type { RazorpayFeeCheckout } from "@/lib/payments/razorpayCheckout";

export async function calvyFeeCheckout(orderId: string, sessionId: string): Promise<RazorpayFeeCheckout | null> {
  const payment = await prisma.payment.findUnique({
    where: { providerOrderId: orderId },
    select: { provider: true, status: true, gatewayId: true, gatewayRef: true, amountMinor: true, currency: true, appointment: { select: { holdExpiresAt: true, business: { select: { name: true } } } } },
  });
  // A business's own Razorpay never comes here (it is a redirect link): only Calvy's own fee does.
  if (!payment || payment.provider !== "RAZORPAY" || payment.gatewayId || payment.gatewayRef !== sessionId || payment.status !== "CREATED") return null;
  const holdExpiresAt = payment.appointment?.holdExpiresAt ?? null;
  if (holdExpiresAt && holdExpiresAt <= new Date()) return null;
  return {
    keyId: (process.env.RAZORPAY_KEY_ID ?? "").trim(),
    razorpayOrderId: sessionId,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    callbackUrl: `${paymentBaseUrl()}/api/payments/razorpay/return?order_id=${encodeURIComponent(orderId)}`,
    businessName: payment.appointment?.business.name ?? "your booking",
    holdExpiresAt: holdExpiresAt?.getTime() ?? null,
  };
}
