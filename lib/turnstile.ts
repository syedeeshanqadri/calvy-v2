// Cloudflare Turnstile (invisible bot check) for sign-up. Keys: TURNSTILE_SITE_KEY (shown to the browser) and TURNSTILE_SECRET_KEY (server only).
// Not set in development: the check is skipped. Not set in PRODUCTION: it FAILS OPEN (sign-up must never be locked out by a missing env var), but it
// is loud: one logger.error per server boot and one email to team@calvy.io per day, until the keys are added.
import { logger } from "@/lib/logger";
import { failureCode, type TurnstileClientReport, type TurnstileFailureCode } from "@/lib/turnstileMessages";
import { notify } from "@/lib/notifications/enqueue";

const TEAM_EMAIL = "team@calvy.io";
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

let warnedThisBoot = false;
export function resetTurnstileWarning() { warnedThisBoot = false; }

export const turnstileSiteKey = (): string | null => process.env.TURNSTILE_SITE_KEY || null;

async function warnMissingKeys(now = new Date()) {
  if (!warnedThisBoot) {
    warnedThisBoot = true;
    logger.error("[turnstile] TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY are not set in production: sign-up is running WITHOUT the bot check (failing open)");
  }
  try {
    const day = now.toISOString().slice(0, 10);
    await notify({
      event: "platform.alert", audience: "PLATFORM", subjectId: "turnstile-keys-missing", version: day, recipient: TEAM_EMAIL, template: "form_notification",
      payload: { title: "Sign-up bot check is OFF in production", fields: { Problem: "TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY are not set, so sign-up is protected only by the rate limit.", Fix: "Add both keys in Vercel (Production) and redeploy." }, at: now.toUTCString() },
    });
  } catch (err) {
    logger.error("[turnstile] daily alert not queued", { err });
  }
}

export type TurnstileResult = { ok: true; skipped?: "no-keys-dev" | "no-keys-prod" } | { ok: false; reason: "missing-token" | "failed" | "client-blocked" };

/** Pure decision for "are the keys there": the check runs only when both are set. */
export function turnstileConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.TURNSTILE_SECRET_KEY && !!env.TURNSTILE_SITE_KEY;
}

export { TURNSTILE_MESSAGES, classifyWidgetCode, failureCode } from "@/lib/turnstileMessages";
export type { TurnstileClientReport, TurnstileFailureCode } from "@/lib/turnstileMessages";

export type TurnstileCheck =
  | { ok: true; skipped?: "no-keys-dev" | "no-keys-prod" }
  | { ok: false; reason: "missing-token" | "failed" | "client-blocked"; code: TurnstileFailureCode; errorCodes?: string[]; hostname?: string };

/**
 * The same check as verifyTurnstile, with the detail needed to understand a failure. Logs (never the secret, the token or any key): the proof-present
 * flag (named so the logger's token redaction does not hide it), Cloudflare's error-codes and hostname, the address we sent as remoteip is NOT logged (only whether one was sent), and what the browser reported.
 */
export async function checkTurnstile(token: string | null | undefined, ip: string | null, opts: { fetcher?: typeof fetch; client?: TurnstileClientReport } = {}): Promise<TurnstileCheck> {
  const fetcher = opts.fetcher ?? fetch;
  if (!turnstileConfigured()) {
    if (process.env.NODE_ENV === "production") { await warnMissingKeys(); return { ok: true, skipped: "no-keys-prod" }; }
    return { ok: true, skipped: "no-keys-dev" };
  }
  if (!token) {
    const code = failureCode({ client: opts.client });
    // The script itself was blocked or never loaded (not a failed challenge): the caller decides on the fallback path and writes the one log line.
    if (code === "blocked") return { ok: false, reason: "client-blocked", code };
    logger.warn("[turnstile] sign-up refused: the browser sent no token", { proofPresent: false, client: opts.client ?? null, shownAs: code });
    return { ok: false, reason: "missing-token", code };
  }
  try {
    const res = await fetcher(VERIFY_URL, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY as string, response: token, ...(ip ? { remoteip: ip } : {}) }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; hostname?: string; "error-codes"?: string[]; action?: string };
    const errorCodes = Array.isArray(json["error-codes"]) ? json["error-codes"].filter((c) => typeof c === "string").slice(0, 10) : [];
    if (json.success === true) {
      logger.info("[turnstile] verified", { proofPresent: true, hostname: json.hostname ?? null });
      return { ok: true };
    }
    const code = failureCode({ errorCodes });
    logger.warn("[turnstile] siteverify refused the token", { proofPresent: true, httpStatus: res.status, errorCodes, hostname: json.hostname ?? null, remoteipSent: !!ip, shownAs: code });
    return { ok: false, reason: "failed", code, errorCodes, ...(json.hostname ? { hostname: json.hostname } : {}) };
  } catch (err) {
    // Cloudflare unreachable: do not lock people out of sign-up; the rate limit still applies.
    logger.error("[turnstile] verify call failed, letting the request through", { err });
    return { ok: true };
  }
}

export async function verifyTurnstile(token: string | null | undefined, ip: string | null, fetcher: typeof fetch = fetch): Promise<TurnstileResult> {
  const r = await checkTurnstile(token, ip, { fetcher });
  return r.ok ? (r.skipped ? { ok: true, skipped: r.skipped } : { ok: true }) : { ok: false, reason: r.reason };
}
