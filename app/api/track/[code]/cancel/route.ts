import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { verifyTrackingCode } from "@/lib/tracking";
import { cancelByCustomer } from "@/lib/customerAppointments";

export const dynamic = "force-dynamic";

/**
 * "Can't come" on the tracking page. The signed tracking code is the credential (it is the private link the patient was sent), so no login is
 * needed. It is the same cancel as the customer's own: only a token still waiting, and the Rs 10 fee is kept for one free rebooking.
 */
async function POST_handler(req: NextRequest, props: { params: Promise<{ code: string }> }) {
  const { code } = await props.params;
  const ip = await rateLimit(`track-cancel:${clientIp(req)}`, 20, 60_000);
  const perCode = await rateLimit(`track-cancel-code:${code.slice(0, 80)}`, 5, 60_000);
  if (!ip.ok || !perCode.ok) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: { "Retry-After": String(Math.max(ip.retryAfter, perCode.retryAfter)) } });
  const id = verifyTrackingCode(code);
  if (!id) return NextResponse.json({ error: "This link is not valid." }, { status: 404 });
  const a = await prisma.appointment.findUnique({ where: { id }, select: { client: { select: { email: true } } } });
  if (!a?.client.email) return NextResponse.json({ error: "This link is not valid." }, { status: 404 });
  const r = await cancelByCustomer(a.client.email, id);
  if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status });
  return NextResponse.json({ ok: true, feeKept: r.feeKept });
}

export const POST = safeRoute(POST_handler);
