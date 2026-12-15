import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { logger } from "@/lib/logger";
import { accessSession } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { razorpayPayPageHtml } from "@/lib/payments/razorpayPayPage";
import { paymentBaseUrl } from "@/lib/paymentUrls";
import { publicUrl } from "@/lib/publicUrl";
import { planName } from "@/lib/subscriptions/rules";
import { razorpayConfig } from "@/lib/subscriptions/razorpay";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Step 1 of an India plan with a discounted first period: the first period is a one-off Razorpay order, taken on the same plain-HTML page as the booking
 * fee (no React, nothing needed from our scripts; Brave and ad blockers get Razorpay's hosted page). Owner only, and only their own pending plan.
 */
async function GET_handler(req: NextRequest, { params }: { params: Promise<{ subscriptionId: string }> }) {
  const { subscriptionId } = await params;
  const session = await accessSession("owner");
  const back = (q = "") => NextResponse.redirect(publicUrl(req, `/dashboard/billing${q}`), 303);
  if (!session?.user?.businessId || !ID.test(subscriptionId)) return back();
  const sub = await prisma.subscription.findFirst({ where: { id: subscriptionId, businessId: session.user.businessId, gateway: "RAZORPAY", state: "PENDING", firstOrderId: { not: null } }, select: { firstOrderId: true, firstChargeMinor: true, currency: true, planId: true, interval: true } });
  const cfg = razorpayConfig();
  // Paid, expired or not theirs: Billing says where things stand.
  if (!sub?.firstOrderId || !cfg.ok) return back(`?plan_order=${encodeURIComponent(subscriptionId)}`);
  const path = `/pay/plan/${encodeURIComponent(subscriptionId)}`;
  const checkout = {
    keyId: cfg.config.keyId, razorpayOrderId: sub.firstOrderId, amountMinor: sub.firstChargeMinor, currency: sub.currency,
    callbackUrl: `${paymentBaseUrl()}/api/subscriptions/razorpay/return?sub=${encodeURIComponent(subscriptionId)}`,
    businessName: "Calvy", holdExpiresAt: null,
    description: `Calvy ${planName(sub.planId, sub.currency)}, first ${sub.interval === "YEARLY" ? "year" : "month"}`,
  };
  logger.info("[pay] plan-page-served", { subscriptionId, userAgent: (req.headers.get("user-agent") ?? "").slice(0, 160) });
  const html = razorpayPayPageHtml({
    orderId: subscriptionId, checkout, retryPath: path, cancelUrl: `${paymentBaseUrl()}${path}?back=1`, cancelled: req.nextUrl.searchParams.get("back") === "1",
    checkLink: { href: `/dashboard/billing?plan_order=${encodeURIComponent(subscriptionId)}`, intro: "Already paid?", label: "Check your plan" },
  });
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
}

export const GET = safeRoute(GET_handler);
