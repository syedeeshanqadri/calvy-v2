import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { logger } from "@/lib/logger";
import { calvyFeeCheckout } from "@/lib/payments/payOrder";
import { verifyPayLink } from "@/lib/payments/payLaunch";
import { razorpayPayPageHtml } from "@/lib/payments/razorpayPayPage";
import { paymentBaseUrl } from "@/lib/paymentUrls";
import { publicUrl } from "@/lib/publicUrl";

export const dynamic = "force-dynamic";

/** Calvy's booking fee on Razorpay, served as plain HTML (lib/payments/razorpayPayPage.ts). Same signed link as /pay/<order>; never cached. */
async function GET_handler(req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const token = req.nextUrl.searchParams.get("t") ?? "";
  const claims = verifyPayLink(token, orderId);
  const checkout = claims ? await calvyFeeCheckout(orderId, claims.sessionId) : null;
  const link = `/pay/${encodeURIComponent(orderId)}`;
  // Anything else (expired link, paid, hold lapsed): /pay says where things stand.
  if (!checkout) return NextResponse.redirect(publicUrl(req, `${link}?t=${encodeURIComponent(token)}`), 303);

  const retryPath = `${link}/razorpay?t=${encodeURIComponent(token)}`;
  logger.info("[pay] page-served", { orderId, userAgent: (req.headers.get("user-agent") ?? "").slice(0, 160) });
  const html = razorpayPayPageHtml({ orderId, checkout, retryPath, cancelUrl: `${paymentBaseUrl()}${retryPath}&back=1`, cancelled: req.nextUrl.searchParams.get("back") === "1" });
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
}

export const GET = safeRoute(GET_handler);
