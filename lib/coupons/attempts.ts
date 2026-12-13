// Rate limit for typed coupon codes (guessing). Counted per IP and per account, 10 tries each in 10 minutes, then a plain refusal.
// Only requests that actually carry a code are counted; a booking or plan quote without one is never slowed.
import { NextResponse } from "next/server";
import { rateLimit as realRateLimit, clientIp, type RateLimitResult } from "@/lib/ratelimit";

export const COUPON_TRIES = 10;
export const COUPON_WINDOW_MS = 10 * 60_000;
export const COUPON_TOO_MANY = "Too many attempts, try again later.";

type Limiter = (key: string, limit: number, windowMs: number) => Promise<RateLimitResult>;

/** Pure part: spend one try for the IP and one for the account. `account` is an email or a business id (any stable id; lower-cased here). */
export async function couponAttempt(ip: string, account: string | null, limiter: Limiter = realRateLimit): Promise<RateLimitResult> {
  const byIp = await limiter(`coupon-try:ip:${ip}`, COUPON_TRIES, COUPON_WINDOW_MS);
  if (!byIp.ok) return byIp;
  if (!account) return byIp;
  return limiter(`coupon-try:acct:${account.trim().toLowerCase()}`, COUPON_TRIES, COUPON_WINDOW_MS);
}

/** For route handlers: null when allowed, else the 429 answer. Skip the call when no code was typed. */
export async function couponAttemptGate(req: Request, account: string | null): Promise<NextResponse | null> {
  const r = await couponAttempt(clientIp(req), account);
  if (r.ok) return null;
  return NextResponse.json({ error: COUPON_TOO_MANY, code: "COUPON_RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(r.retryAfter) } });
}
