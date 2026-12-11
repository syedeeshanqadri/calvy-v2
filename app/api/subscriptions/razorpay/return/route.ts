import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { publicUrl } from "@/lib/publicUrl";
import { PAY_RETURN_COOKIE, PAY_RETURN_MAX_AGE_S } from "@/lib/loginBounce";
import { verifyOrderSignature } from "@/lib/payments/calvyRazorpay";
import { razorpayConfig } from "@/lib/subscriptions/razorpay";
import { fetchPlanPayment } from "@/lib/subscriptions/razorpayOrder";
import { applyPlanOrderPayment } from "@/lib/subscriptions/razorpayService";

export const dynamic = "force-dynamic";

// Where Razorpay's hosted checkout sends the owner back after the first period of an India plan (a cross-site POST, so no session cookie arrives and
// none is needed). Nothing posted is believed on its own: the signature must match the order on record and the payment is read from Razorpay. Whatever
// happens the owner gets a 303 to Billing, which re-checks with Razorpay itself, and the payment-return cookie keeps the login-loop guard off their session.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

async function apply(req: NextRequest, subscriptionId: string) {
  const form = await req.formData().catch(() => null);
  const get = (k: string) => { const v = form?.get(k); return typeof v === "string" ? v : ""; };
  const paymentId = get("razorpay_payment_id"), orderId = get("razorpay_order_id"), signature = get("razorpay_signature");
  const cfg = razorpayConfig();
  if (!paymentId || !orderId || !signature || !cfg.ok) return;
  const sub = await prisma.subscription.findFirst({ where: { id: subscriptionId, firstOrderId: orderId, gateway: "RAZORPAY" }, select: { id: true } });
  if (!sub) return;
  if (!verifyOrderSignature(orderId, paymentId, signature, cfg.config.keySecret)) { logger.warn("[Razorpay] plan checkout return with a bad signature", { subscriptionId }); return; }
  const paid = await fetchPlanPayment(paymentId, cfg.config);
  if (paid) await applyPlanOrderPayment(orderId, paid);
}

async function handler(req: NextRequest) {
  const sub = req.nextUrl.searchParams.get("sub") ?? "";
  const target = publicUrl(req, "/dashboard/billing");
  if (ID.test(sub)) {
    target.searchParams.set("plan_order", sub);
    if (req.method === "POST") await apply(req, sub).catch((err) => logger.error("[Razorpay] plan checkout return could not be applied", { err, subscriptionId: sub }));
  }
  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "private, no-store");
  res.cookies.set(PAY_RETURN_COOKIE, "1", { path: "/", maxAge: PAY_RETURN_MAX_AGE_S, httpOnly: true, sameSite: "lax", secure: target.protocol === "https:" });
  return res;
}

export const POST = safeRoute(handler);
export const GET = safeRoute(handler);
