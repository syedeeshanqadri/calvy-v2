// Breaks the /dashboard <-> /login redirect loop of a dead session cookie.
//
// proxy.ts sends a visitor who already has a session cookie from /login to /dashboard, but it can only read the cookie (getToken does not run the
// jwt callback). The server pages DO run it, and it throws "SessionRevoked" for a session opened by a sign-up ticket once the account's password
// was set or the email was verified from another device (lib/auth.ts). The page then finds no session and redirects to /login, which sends the
// visitor straight back: an endless reload. So the proxy counts those bounces in a short-lived cookie; the third one within the window means the
// cookie is dead: it is deleted and the login page is shown.

export const BOUNCE_COOKIE = "calvy_login_bounce";
export const BOUNCE_WINDOW_S = 10;
export const BOUNCE_LIMIT = 3;
/** Read by the login page (so not httpOnly): the address of the session that was just dropped, to pre-fill "Send me a sign-in link". */
export const SIGNED_OUT_HINT_COOKIE = "calvy_signed_out_hint";
/** Every cookie that can carry the NextAuth session (plain, secure-prefixed, and chunked variants). */
export const SESSION_COOKIE_RE = /^(__Secure-)?next-auth\.session-token(\.\d+)?$/;

/** Set (60 s) by the payment-return endpoints and the proxy's POST-to-GET hop: while it is there, the guard never deletes the session cookie. */
export const PAY_RETURN_COOKIE = "calvy_pay_return";
export const PAY_RETURN_MAX_AGE_S = 60;

export type BounceDecision =
  | { action: "redirect"; cookie: string }
  | { action: "clear" }
  | { action: "show" };

/** Cookie value is "count.firstBounceMs". */
export function parseBounce(raw: string | undefined, now: number): { count: number; since: number } {
  const m = /^(\d{1,3})\.(\d{10,15})$/.exec(raw ?? "");
  if (!m) return { count: 0, since: now };
  const since = Number(m[2]);
  return now - since > BOUNCE_WINDOW_S * 1000 ? { count: 0, since: now } : { count: Number(m[1]), since };
}

/** For a visitor with a session cookie who asked for /login or /signup. */
export function decideLoginBounce(raw: string | undefined, now: number, paymentReturn = false): BounceDecision {
  const { count, since } = parseBounce(raw, now);
  // Just back from a payment: if the pages keep refusing the session, show the sign-in page, but never delete the cookie (it may be fine).
  if (count + 1 >= BOUNCE_LIMIT) return paymentReturn ? { action: "show" } : { action: "clear" };
  return { action: "redirect", cookie: `${count + 1}.${since}` };
}
