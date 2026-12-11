import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseBody, text, emailField } from "@/lib/validation/common";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { notify } from "@/lib/notifications/enqueue";
import { customerBookingCodeEmail } from "@/lib/notifications/events";
import { issueCustomerCode, consumeCustomerCode, codeIsWellFormed } from "@/lib/emailCode";
import { ensureCustomerAccount } from "@/lib/customerInvite";
import { tryNormalizeEmail } from "@/lib/email-normalize";
import { isPubliclyLive, PUBLIC_SITE_SELECT } from "@/lib/publicSite";
import { unlockedServiceIds } from "@/lib/bookingRulesDb";
import { setDeviceCookie } from "@/lib/verifiedDevice";
import { signVerifiedTicket } from "@/lib/verifiedLimits";
import { testTokenHookEnabled } from "@/lib/auth-http";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

// The inline email code on a booking page, for "returning customers only" services. A code goes to ANY well-formed address that asks, and only
// after the mailbox is proved does the answer say what it unlocks, so nobody can find out who has visited a business. Public: rate limited by
// requester and by address.
const base = { email: emailField, businessSlug: text(80).min(1) };

async function liveBusiness(slug: string) {
  const b = await prisma.business.findUnique({
    where: { slug },
    include: { owner: PUBLIC_SITE_SELECT.owner, services: { where: { isActive: true }, select: { id: true, name: true, returningOnly: true, qualifyingServiceIds: true } } },
  });
  return b && isPubliclyLive(b) ? b : null;
}

const tooMany = (retryAfter: number, error: string) => NextResponse.json({ error }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
const WAIT = "Please wait a few minutes before asking for another code.";

async function POST_handler(req: NextRequest) {
  const ip = await rateLimit(`booking-code-send:ip:${clientIp(req)}`, 10, 15 * 60_000);
  if (!ip.ok) return tooMany(ip.retryAfter, WAIT);
  const parsed = await parseBody(req, z.object(base));
  if (!parsed.ok) return parsed.res;
  const email = tryNormalizeEmail(parsed.data.email);
  if (!email) return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  const business = await liveBusiness(parsed.data.businessSlug);
  if (!business) return NextResponse.json({ error: "Business not found." }, { status: 404 });
  const mail = await rateLimit(`booking-code-send:email:${email}`, 3, 15 * 60_000);
  if (!mail.ok) return tooMany(mail.retryAfter, WAIT);

  await ensureCustomerAccount({ email, name: email.split("@")[0] });
  const customer = await prisma.customer.findUnique({ where: { email }, select: { id: true, name: true } });
  if (!customer) return NextResponse.json({ error: "Could not send the email. Try again." }, { status: 502 });
  const { code, id } = await issueCustomerCode(prisma, customer.id);
  try {
    await notify(customerBookingCodeEmail({ customerId: customer.id, to: email, name: customer.name, businessName: business.name, code, codeId: id }));
  } catch (err) {
    logger.error("[booking-code] email not queued", { err });
    return NextResponse.json({ error: "Could not send the email. Try again." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ...(testTokenHookEnabled() ? { devCode: code } : {}) });
}

const MESSAGES = {
  wrong: "That code is not right. Check the email and try again.",
  expired: "That code has expired. Send a new one.",
  locked: "Too many wrong tries. Send a new code.",
  none: "Send a code to your email first.",
} as const;

async function PUT_handler(req: NextRequest) {
  const parsed = await parseBody(req, z.object({ ...base, code: z.string().refine(codeIsWellFormed, "Enter the 6 digits from the email.") }));
  if (!parsed.ok) return parsed.res;
  const email = tryNormalizeEmail(parsed.data.email);
  const rl = await rateLimit(`booking-code-check:${clientIp(req)}:${email}`, 10, 15 * 60_000);
  if (!rl.ok) return tooMany(rl.retryAfter, "Too many tries. Please wait a few minutes.");
  const business = await liveBusiness(parsed.data.businessSlug);
  if (!business) return NextResponse.json({ error: "Business not found." }, { status: 404 });
  const customer = email ? await prisma.customer.findUnique({ where: { email }, select: { id: true } }) : null;
  const verdict = customer ? await consumeCustomerCode(prisma, customer.id, parsed.data.code) : "none";
  if (verdict !== "ok") return NextResponse.json({ error: MESSAGES[verdict], code: `code-${verdict}` }, { status: 400 });

  await setDeviceCookie(customer!.id);
  // The ticket works even where the browser drops the cookie.
  return NextResponse.json({ ok: true, verifiedTicket: signVerifiedTicket(customer!.id), unlocked: await unlockedServiceIds(prisma, business.id, email!, business.services) });
}

export const POST = safeRoute(POST_handler);
export const PUT = safeRoute(PUT_handler);
