import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { parseQuery } from "@/lib/validation/common";
import { loadReturn, ORDER_ID } from "@/lib/bookingReturn";

export const dynamic = "force-dynamic";

const query = z.object({ order_id: z.string().regex(ORDER_ID, "invalid order id") });

// Public: where a paid booking stands after checkout (the same answer the return page renders). Reconciles with
// the gateway so bookings confirm even before the webhook arrives. No personal data in the answer.
async function GET_handler(request: NextRequest) {
  const q = parseQuery(request.url, query);
  if (!q.ok) return q.res;
  const limit = await rateLimit(`payment-status:${clientIp(request)}`, 30, 60_000);
  if (!limit.ok) return NextResponse.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });

  const found = await loadReturn(q.data.order_id);
  if (!found) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  return NextResponse.json(found);
}

export const GET = safeRoute(GET_handler);
