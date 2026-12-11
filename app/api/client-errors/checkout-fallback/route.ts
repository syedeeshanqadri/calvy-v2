import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBody } from "@/lib/validation/common";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const schema = z.object({ orderId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), reason: z.enum(["script-blocked", "timeout", "blocked"]) });

/**
 * The booking-fee checkout window did not open in the customer's browser. Logs why ("[pay] ..."), and marks the payment so Admin can count how
 * often Razorpay's hosted page had to be used. Public (the customer is not signed in): strictly validated, rate limited, and all it can ever do
 * is set that one note, once, on an unpaid Calvy fee order.
 */
async function POST_handler(req: NextRequest) {
  const rl = await rateLimit(`checkout-fallback:${clientIp(req)}`, 20, 10 * 60_000);
  if (!rl.ok) return NextResponse.json({ ok: false }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  const parsed = await parseBody(req, schema);
  if (!parsed.ok) return parsed.res;
  const { orderId, reason } = parsed.data;
  const details = { orderId, userAgent: (req.headers.get("user-agent") ?? "").slice(0, 160) };
  logger.warn(`[pay] ${reason}`, details);
  if (reason !== "blocked") {
    const marked = await prisma.payment.updateMany({ where: { providerOrderId: orderId, provider: "RAZORPAY", gatewayId: null, status: "CREATED", checkoutFallback: null }, data: { checkoutFallback: reason } });
    if (marked.count) logger.warn("[pay] fallback-used", details);
  }
  return NextResponse.json({ ok: true });
}

export const POST = safeRoute(POST_handler);
