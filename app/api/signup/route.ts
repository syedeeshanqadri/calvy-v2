import { safeRoute } from "@/lib/api";
import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { createBusinessForUser } from "@/lib/createBusiness";
import { verifyByFrom } from "@/lib/verifyDeadline";
import { sendFormNotification } from "@/lib/email";
import { logger } from "@/lib/logger";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { parseRefCookie } from "@/lib/calvyBadge";
import { parseBody } from "@/lib/validation/common";
import { signupSchema } from "@/lib/validation/public";
import { detectRegion, detectCountry, currencyFor } from "@/lib/onboarding";
import { checkTurnstile, TURNSTILE_MESSAGES } from "@/lib/turnstile";
import { BOT_CHECK_FALLBACK, BOT_CHECK_TURNSTILE, FALLBACK_LIMITS, browserLabel, emailDomain, fallbackDetail, fallbackFormRefusal } from "@/lib/botCheck";
import { SIGNUP_DEVICE_COOKIE, signupDeviceCookieOptions, signupDeviceValue } from "@/lib/signupDevice";
import { upsertSignupLead } from "@/lib/leads";
import { signTicket } from "@/lib/signedTicket";
import { SIGNUP_TICKET_PURPOSE, SIGNUP_TICKET_TTL_MS } from "@/lib/signupTicket";

export const dynamic = 'force-dynamic';

/**
 * Passwordless sign-up with no email step: name, business name, email, phone (India). The owner is signed in at once with a one-time ticket and goes
 * straight into onboarding; the email stays unverified until they use a link (the "set your password" email sent when onboarding finishes, a sign-in
 * link, or Google). An invisible Turnstile check and the rate limit stand in front of it.
 */
/** The fallback gates: hidden field + fill time, then the stricter limits (per address, per day, per email domain). Returns why it is refused, or null. */
async function fallbackRefusal(p: { ip: string; email: string; honeypot?: string; formMs?: number }): Promise<"honeypot" | "too-fast" | "no-timing" | "rate-limited" | null> {
  const form = fallbackFormRefusal({ honeypot: p.honeypot, formMs: p.formMs });
  if (form) return form;
  const L = FALLBACK_LIMITS;
  const [a, b, c, d] = await Promise.all([
    rateLimit(`signup-fallback:${p.ip}`, L.ip.limit, L.ip.windowMs),
    rateLimit(`signup-fallback-day:${p.ip}`, L.ipDay.limit, L.ipDay.windowMs),
    rateLimit(`signup-fallback-domain:${emailDomain(p.email)}`, L.domain.limit, L.domain.windowMs),
    rateLimit(`signup-fallback-email:${p.email.trim().toLowerCase()}`, L.email.limit, L.email.windowMs),
  ]);
  return a.ok && b.ok && c.ok && d.ok ? null : "rate-limited";
}

async function POST_handler(req: NextRequest) {
  const ip = clientIp(req);
  const rl = await rateLimit(`signup:${ip}`, 5, 60_000);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many signup attempts. Please try again in a minute." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  const parsed = await parseBody(req, signupSchema);
  if (!parsed.ok) return parsed.res;
  const { name, businessName, email, phone, timezone, turnstileToken, turnstileClient, hp_company_url, formMs, noJs } = parsed.data;
  // A plain-form sign-up (no JavaScript) cannot run Turnstile: it always takes the fallback path below, with all of its gates.
  const bot: Awaited<ReturnType<typeof checkTurnstile>> = noJs ? { ok: false, reason: "client-blocked", code: "blocked" } : await checkTurnstile(turnstileToken, ip, { client: turnstileClient });
  let botCheck: string | null = bot.ok && !bot.skipped ? BOT_CHECK_TURNSTILE : null;
  let fallbackWhy: string | null = null; // why Turnstile could not run, kept on the lead and in the team email (the log is lost on redeploy)
  if (!bot.ok && bot.reason === "client-blocked") {
    // The Turnstile script never ran in this browser (blocked): the fallback path, with its own gates. This is the attempt's one [turnstile] line.
    const refusal = await fallbackRefusal({ ip, email, honeypot: hp_company_url, formMs });
    if (refusal) {
      logger.warn("[turnstile] fallback refused", { why: refusal, client: turnstileClient ?? null });
      return NextResponse.json({ error: refusal === "rate-limited" ? "Too many sign-ups from this connection. Please try again later." : "We could not confirm you are not a robot. Please reload the page and try again.", code: "turnstile-fallback-refused" }, { status: refusal === "rate-limited" ? 429 : 400 });
    }
    fallbackWhy = noJs ? `no JavaScript · ${browserLabel(req.headers.get("user-agent"))}` : fallbackDetail(turnstileClient, req.headers.get("user-agent"), turnstileClient?.brave);
    logger.warn("[turnstile] fallback", { client: turnstileClient ?? (noJs ? { reason: "no-javascript" } : null), domain: emailDomain(email), detail: fallbackWhy });
    botCheck = BOT_CHECK_FALLBACK;
  } else if (!bot.ok) {
    return NextResponse.json({ error: TURNSTILE_MESSAGES[bot.code], code: `turnstile-${bot.code}` }, { status: 400 });
  }
  const region = detectRegion(timezone);
  const country = detectCountry(timezone);

  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (existing?.disabledAt) {
    return NextResponse.json({ error: "An account with this email was deleted because the email was not verified in time. To restore it, write to support@calvy.io within 30 days of the deletion." }, { status: 409 });
  }
  if (existing) {
    return NextResponse.json({ error: "An account with this email already exists. Sign in with Google, or choose \"Email me a sign-in link\" on the sign-in page." }, { status: 409 });
  }

  // Came from a business's "Bookings by Calvy" link? The cookie (set by components/RefCapture) says which site; first touch wins.
  const referral = parseRefCookie(req.cookies.get("calvy_ref")?.value);
  const user = await prisma.user.create({ data: { name, email, verifyBy: verifyByFrom(), ...(botCheck ? { botCheck } : {}), ...(referral ? { signupRef: referral.ref, signupSource: referral.source } : {}) } }); // no password yet, email not verified yet
  await createBusinessForUser({
    ownerId: user.id,
    ownerName: name,
    ownerEmail: email,
    businessName,
    currency: currencyFor(region, country),
    region,
    timezone,
    phone,
    onboardingStep: 1, // the business type is asked first (the pack is OTHER until then)
    welcome: false,
  });

  // A lead for the team (Admin → Leads), so an owner who never finishes onboarding is not lost. The reminders and the "set your password" email follow
  // from onboarding state, not from here.
  await upsertSignupLead(prisma, { id: user.id, name, email }, { phone: phone ?? null, step: 1, ...(fallbackWhy ? { notes: `Bot check: fallback (${fallbackWhy})` } : {}) }).catch((err) => logger.error("[signup] lead not saved", { err }));

  after(() => sendFormNotification({
    title: "New signup",
    fields: { Name: name, Email: email, Phone: phone ?? "-", Business: businessName, Region: region, ...(fallbackWhy ? { "Bot check": `fallback: ${fallbackWhy}` } : {}) },
  }));

  const secret = process.env.NEXTAUTH_SECRET ?? "";
  const res = NextResponse.json(
    {
      message: "Account created.",
      ticket: signTicket(SIGNUP_TICKET_PURPOSE, user.id, secret, SIGNUP_TICKET_TTL_MS),
    },
    { status: 201 },
  );
  // Marks this browser as the one that made the account, so a later verification from here is not treated as someone else taking it over.
  res.cookies.set(SIGNUP_DEVICE_COOKIE, signupDeviceValue(user.id, secret), signupDeviceCookieOptions());
  return res;
}

export const POST = safeRoute(POST_handler);
