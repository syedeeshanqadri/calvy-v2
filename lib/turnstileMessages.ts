// Pure, browser-safe parts of the Turnstile handling (shared by the sign-up form and the server): what each failure means and what the visitor is told.
/** What the browser reports when it could not get a token (sent with the sign-up request, or on its own to /api/client-errors/turnstile). */
export type TurnstileClientReport = { reason: "timeout" | "script-failed" | "not-loaded" | "widget-error"; code?: string; waitedMs?: number };

/** The few outcomes the visitor sees, each with its own advice. */
export type TurnstileFailureCode = "timeout" | "blocked" | "challenge" | "expired";

export const TURNSTILE_MESSAGES: Record<TurnstileFailureCode, string> = {
  timeout: "The security check took too long to finish. Check your connection and try again.",
  blocked: "The security check could not load, so we cannot confirm you are not a robot. Try again without a VPN or ad-blocker (in Brave, turn Shields down for calvy.io).",
  challenge: "We could not confirm you are not a robot. Please try again. If it keeps happening, try another browser, or turn off a VPN or ad-blocker.",
  expired: "The security check expired. Please try again.",
};

/**
 * Widget error codes (Cloudflare "Client-side errors"): 3xxxxx and 6xxxxx are a challenge that did not complete (what automation and some blockers
 * cause); 1xxxxx, 2xxxxx and 4xxxxx mean it could not start or reach Cloudflare (network, blocker, configuration).
 */
export function classifyWidgetCode(code: string | undefined): TurnstileFailureCode {
  const c = String(code ?? "");
  if (/^[36]\d{5}$/.test(c)) return "challenge";
  if (/^[124]\d{5}$/.test(c)) return "blocked";
  return "challenge";
}

/** Which message the visitor gets, from what the browser reported (no token) or what Cloudflare answered (a token it refused). */
export function failureCode(opts: { client?: TurnstileClientReport; errorCodes?: string[] }): TurnstileFailureCode {
  if (opts.errorCodes?.includes("timeout-or-duplicate")) return "expired";
  if (opts.errorCodes?.length) return "challenge";
  const r = opts.client;
  if (!r) return "challenge";
  if (r.reason === "timeout") return "timeout";
  if (r.reason === "script-failed" || r.reason === "not-loaded") return "blocked";
  return classifyWidgetCode(r.code);
}

