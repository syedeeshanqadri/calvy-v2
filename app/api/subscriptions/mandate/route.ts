import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { accessSession } from "@/lib/access";
import { rateLimit } from "@/lib/ratelimit";
import { publicUrl } from "@/lib/publicUrl";
import { startMandate } from "@/lib/subscriptions/razorpayService";

export const dynamic = "force-dynamic";

/**
 * "Finish setting up auto-renew" (India): create or reuse the Razorpay mandate for the plan the owner is on. A script asking for JSON gets what it needs to
 * open Razorpay's checkout window; a plain form post (no JavaScript, or scripts blocked) is sent to our waiting page, which links to Razorpay's own hosted page for
 * the same mandate and returns to Billing by itself, so this works in every browser. Owner only.
 */
async function POST_handler(req: NextRequest) {
  const wantsJson = (req.headers.get("accept") ?? "").includes("application/json");
  const session = await accessSession("owner");
  const fail = (error: string, status: number) => (wantsJson ? NextResponse.json({ error }, { status }) : NextResponse.redirect(publicUrl(req, `/dashboard/billing?mandate_error=${encodeURIComponent(error.slice(0, 120))}`), 303));
  if (!session?.user?.businessId) return wantsJson ? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) : NextResponse.redirect(publicUrl(req, "/login"), 303);
  const limit = await rateLimit(`subs-mandate:${session.user.businessId}`, 15, 60 * 60_000);
  if (!limit.ok) return fail("Too many attempts. Please try again later.", 429);
  const r = await startMandate({ businessId: session.user.businessId });
  if (!r.ok) return fail(r.error, r.status);
  if (wantsJson) return NextResponse.json({ razorpaySubscriptionId: r.razorpaySubscriptionId, keyId: r.keyId, shortUrl: r.shortUrl });
  // Razorpay's own page cannot send anyone back, so the owner waits on OUR page (it links to Razorpay's page and moves on by itself once authorised).
  const res = NextResponse.redirect(publicUrl(req, `/dashboard/billing/approve?id=${encodeURIComponent(r.razorpaySubscriptionId)}`), 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const POST = safeRoute(POST_handler);
