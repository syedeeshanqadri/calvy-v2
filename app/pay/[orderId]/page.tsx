import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { verifyPayLink } from "@/lib/payments/payLaunch";
import { paymentBaseUrl } from "@/lib/paymentUrls";
import { PayLauncher } from "./PayLauncher";
import { RazorpayLauncher } from "./RazorpayLauncher";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Secure payment", robots: { index: false, follow: false } };

/**
 * The platform's checkout page (https://calvy.io/pay/<order>?t=<signed link>). Cashfree and Calvy's Razorpay checkout run ONLY here, on a
 * whitelisted domain, whatever tenant site the booking was made on (lib/payments/payLaunch.ts). A bad, expired or other-order link shows a plain message; an order that is no
 * longer waiting for payment goes to /booking/return, which shows where the booking stands.
 */
export default async function PayPage({ params, searchParams }: { params: Promise<{ orderId: string }>; searchParams: Promise<{ t?: string | string[]; back?: string }> }) {
  const { orderId } = await params;
  const { t, back } = await searchParams;
  const claims = verifyPayLink(Array.isArray(t) ? t[0] : t, orderId);
  if (!claims) return <Message title="This payment link has expired" body="Go back to the booking page and press Pay again. Your slot is only held for a short time." />;

  const payment = await prisma.payment.findUnique({
    where: { providerOrderId: orderId },
    select: { provider: true, status: true, gatewayId: true, gatewayRef: true, amountMinor: true, currency: true, appointment: { select: { status: true, holdExpiresAt: true, business: { select: { name: true } } } } },
  });
  // A business's own Razorpay never comes here (it is a redirect link): only Calvy's own fee does.
  const calvyRazorpay = payment?.provider === "RAZORPAY" && !payment.gatewayId && payment.gatewayRef === claims.sessionId;
  if (!payment || (payment.provider !== "CASHFREE" && !calvyRazorpay)) return <Message title="We couldn't find this payment" body="Go back to the booking page and try again." />;
  const holdLapsed = !!payment.appointment?.holdExpiresAt && payment.appointment.holdExpiresAt <= new Date();
  if (payment.status !== "CREATED" || holdLapsed) redirect(`/booking/return?order_id=${encodeURIComponent(orderId)}`);

  if (calvyRazorpay) {
    const keyId = (process.env.RAZORPAY_KEY_ID ?? "").trim();
    return (
      <RazorpayLauncher orderId={orderId} cancelled={back === "1"} checkout={{
        keyId, razorpayOrderId: claims.sessionId, amountMinor: payment.amountMinor, currency: payment.currency,
        callbackUrl: `${paymentBaseUrl()}/api/payments/razorpay/return?order_id=${encodeURIComponent(orderId)}`,
        businessName: payment.appointment?.business.name ?? "your booking",
        holdExpiresAt: payment.appointment?.holdExpiresAt?.getTime() ?? null,
      }} />
    );
  }
  return <PayLauncher orderId={orderId} sessionId={claims.sessionId} env={claims.env} />;
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="min-h-screen bg-[#f8f7f4] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-xl border border-[#e8e6e0] space-y-3 text-center">
        <h1 className="font-syne font-bold text-xl">{title}</h1>
        <p className="text-sm text-[#6b6b80]">{body}</p>
        <Link href="/" className="inline-block text-sm font-semibold underline">Calvy home</Link>
      </div>
    </div>
  );
}
