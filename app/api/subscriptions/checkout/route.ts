import { couponAttemptGate } from "@/lib/coupons/attempts";
import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { accessSession } from "@/lib/access";
import { isFeatureEnabled } from "@/lib/flags";
import { parseBody } from "@/lib/validation/common";
import { rateLimit } from "@/lib/ratelimit";
import { prisma } from "@/lib/prisma";
import { startCheckout } from "@/lib/subscriptions/service";
import { getSubsClient } from "@/lib/subscriptions/cashfree";
import { PAYMENTS_BEING_SET_UP } from "@/lib/onboardingUpgrade";
import { billingCurrencyOf, billingGateway, startIntlCheckout } from "@/lib/subscriptions/razorpayService";
import { razorpayConfig } from "@/lib/subscriptions/razorpay";
import { PREMIUM_CLOSED_MESSAGE, checkoutAllowed, getLaunchLocks } from "@/lib/launchLocks";

export const dynamic = "force-dynamic";

const schema = z.object({ planId: z.enum(["professional", "business"]), interval: z.enum(["MONTHLY", "YEARLY"]), method: z.enum(["upi_card", "enach"]).default("upi_card"), couponCode: z.string().trim().max(40).optional() });

/** Start a new plan or an upgrade (immediate, with the prorated credit). India: the Cashfree session to open. International: the Razorpay subscription to open (or a payment link in the fallback mode). Owner only. */
async function POST_handler(req: NextRequest) {
  const session = await accessSession("owner");
  if (!session?.user?.businessId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const businessId = session.user.businessId;
  if (!isFeatureEnabled("onlinePayments")) return NextResponse.json({ error: "Plan payments are not available right now." }, { status: 503 });
  const limit = await rateLimit(`subs-checkout:${businessId}`, 10, 60 * 60_000);
  if (!limit.ok) return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;
  if (parsed.data.couponCode) { const tooMany = await couponAttemptGate(req, `b:${businessId}`); if (tooMany) return tooMany; }
  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { currency: true, plan: true } });
  if (!business) return NextResponse.json({ error: "Business not found." }, { status: 404 });
  // Launch lock: no NEW Premium checkout; a business already on a paid plan can still change or renew.
  if (!checkoutAllowed(await getLaunchLocks(prisma), business.plan)) return NextResponse.json({ error: PREMIUM_CLOSED_MESSAGE, code: "PREMIUM_CLOSED" }, { status: 403 });
  // Everyone is billed on Razorpay (rupees for India, dollars abroad); India can be pinned back to Cashfree with CALVY_INDIA_PLAN_GATEWAY=cashfree.
  if (billingGateway(business) === "RAZORPAY") {
    // India without Razorpay keys: the friendly "being set up" message, like the Cashfree path used to give.
    if (billingCurrencyOf(business) === "INR" && !razorpayConfig().ok) return NextResponse.json({ error: PAYMENTS_BEING_SET_UP }, { status: 503 });
    const x = await startIntlCheckout({ businessId, planId: parsed.data.planId, interval: parsed.data.interval, couponCode: parsed.data.couponCode });
    if (!x.ok) return NextResponse.json({ error: x.error }, { status: x.status });
    if (x.mode === "LINKS") return NextResponse.json({ gateway: "RAZORPAY", mode: "LINKS", subscriptionId: x.subscriptionId, url: x.url, quote: x.quote });
    // ORDER: step 1 of 2 (pay the first period on the plain hosted page). MANDATE / RECURRING: open the subscription checkout (shortUrl = Razorpay's own page, the fallback).
    if (x.mode === "ORDER") return NextResponse.json({ gateway: "RAZORPAY", mode: "ORDER", subscriptionId: x.subscriptionId, payUrl: x.payUrl, quote: x.quote });
    return NextResponse.json({ gateway: "RAZORPAY", mode: x.mode, subscriptionId: x.subscriptionId, razorpaySubscriptionId: x.razorpaySubscriptionId, shortUrl: x.shortUrl, keyId: x.keyId, quote: x.quote });
  }
  if (!getSubsClient()) return NextResponse.json({ error: PAYMENTS_BEING_SET_UP }, { status: 503 });
  const r = await startCheckout({ businessId, ...parsed.data });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ subscriptionId: r.subscriptionId, sessionId: r.sessionId, env: r.env, quote: r.quote, mandate: r.mandate });
}

export const POST = safeRoute(POST_handler);
