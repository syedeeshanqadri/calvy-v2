// The sign-up bot check when Cloudflare Turnstile cannot run in the visitor's browser (its script is blocked by Brave Shields or an ad-blocker): instead of
// losing a real person, sign-up goes through a fallback path and the account stays offline until its email is verified with a 6-digit code.
// A failed CHALLENGE (Turnstile ran and said "bot") never takes this path. The browser's claim "the script was blocked" cannot be proven, so every layer
// here is aimed at making a bot's use of it cheap to stop: a hidden honeypot field, a minimum fill time, stricter rate limits, and the email gate.
import { failureCode, type TurnstileClientReport } from "@/lib/turnstileMessages";

export const BOT_CHECK_TURNSTILE = "turnstile";
export const BOT_CHECK_FALLBACK = "fallback";

/** The hidden field a person never sees (a bot that fills every input fills it). Not a name browsers autofill. */
export const HONEYPOT_FIELD = "hp_company_url";
/** Under this many milliseconds from page load to submit is a bot. */
export const MIN_FILL_MS = 3_000;

/** Fallback sign-ups allowed per client address (burst and per day) and per email domain (per hour). */
export const FALLBACK_LIMITS = {
  ip: { limit: 3, windowMs: 10 * 60_000 },
  ipDay: { limit: 8, windowMs: 24 * 3_600_000 },
  domain: { limit: 10, windowMs: 3_600_000 },
} as const;

/** Is this a blocked or never-loaded script (eligible for the fallback), as opposed to a challenge that failed or timed out (not eligible)? */
export function fallbackEligible(client: TurnstileClientReport | undefined): boolean {
  return !!client && failureCode({ client }) === "blocked";
}

export type FallbackRefusal = "honeypot" | "too-fast" | "no-timing";

/** Pure check of the form signals: the honeypot must be empty and the form must have been open for at least MIN_FILL_MS (a missing timing counts as a bot). */
export function fallbackFormRefusal(p: { honeypot?: string | null; formMs?: number | null }): FallbackRefusal | null {
  if (p.honeypot && p.honeypot.trim() !== "") return "honeypot";
  if (typeof p.formMs !== "number" || !Number.isFinite(p.formMs)) return "no-timing";
  if (p.formMs < MIN_FILL_MS) return "too-fast";
  return null;
}

export const emailDomain = (email: string): string => (email.split("@")[1] ?? "").trim().toLowerCase();

/** Is this owner held offline (fallback sign-up, email not verified yet)? */
export const isHeldOffline = (u: { botCheck?: string | null; emailVerified?: Date | string | null } | null | undefined): boolean =>
  !!u && u.botCheck === BOT_CHECK_FALLBACK && !u.emailVerified;
