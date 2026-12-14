// CSRF protection for plain HTML form posts (the no-JavaScript sign-in, sign-up and code forms: app/api/form/*).
//  1. Same site: the Origin header (else Referer, else Sec-Fetch-Site) must be one of our own addresses. A form post with none of the three is refused.
//  2. Token: a cookie only this browser holds (set by /api/form/csrf, an HttpOnly cookie) and a hidden field in the page that is an HMAC of it.
//     A page on another site can neither read our page to get the field nor set our cookie, so a forged post cannot match.
// The token is bound to the browser and to the secret, not to the signed-in user, so the same one serves the sign-in form (no session yet).
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { publicOrigin } from "@/lib/publicUrl";

export const CSRF_COOKIE = "calvy_form_csrf";
export const CSRF_COOKIE_SECURE = "__Host-calvy_form_csrf";
export const CSRF_MAX_AGE_S = 8 * 3600;

const secret = () => process.env.NEXTAUTH_SECRET ?? "";

export const newCsrfCookieValue = (): string => randomBytes(32).toString("base64url");

/** The value the page puts in its hidden field for this browser's cookie. */
export function csrfFieldFor(cookieValue: string, key = secret()): string {
  return createHmac("sha256", key).update(`form-csrf|${cookieValue}`).digest("base64url");
}

export function csrfOk(cookieValue: string | undefined | null, field: unknown, key = secret()): boolean {
  if (!cookieValue || typeof field !== "string" || !key) return false;
  const a = Buffer.from(field), b = Buffer.from(csrfFieldFor(cookieValue, key));
  return a.length === b.length && timingSafeEqual(a, b);
}

export const csrfCookieName = (secure: boolean): string => (secure ? CSRF_COOKIE_SECURE : CSRF_COOKIE);

/** Is the request from a page of ours? Origin first; Referer when Origin is missing; Sec-Fetch-Site last. Nothing at all is refused. */
export function sameSitePost(h: { origin: string | null; referer: string | null; secFetchSite: string | null; host: string | null }, ownOrigin: string): boolean {
  const own = new URL(ownOrigin);
  const fromUrl = (u: string): boolean => {
    try { const x = new URL(u); return x.host === own.host || x.host === (h.host ?? "").toLowerCase(); } catch { return false; }
  };
  if (h.origin && h.origin !== "null") return fromUrl(h.origin);
  if (h.origin === "null") return h.secFetchSite === "same-origin"; // a page of ours with Referrer-Policy: no-referrer
  if (h.referer) return fromUrl(h.referer);
  return h.secFetchSite === "same-origin";
}

/** Pure part of the whole check, for tests: same-site headers and the token. */
export function formPostAllowed(p: { headers: { origin: string | null; referer: string | null; secFetchSite: string | null; host: string | null }; ownOrigin: string; cookieValue: string | undefined | null; field: unknown; key?: string }): boolean {
  return sameSitePost(p.headers, p.ownOrigin) && csrfOk(p.cookieValue, p.field, p.key);
}

/** For the route handlers: the form's fields, or null when the post is not allowed. */
export async function readFormPost(req: Request & { cookies?: { get(name: string): { value: string } | undefined } }): Promise<FormData | null> {
  const host = req.headers.get("host");
  const own = publicOrigin(host);
  const secure = new URL(own).protocol === "https:";
  let form: FormData;
  try { form = await req.formData(); } catch { return null; }
  const cookieValue = req.cookies?.get(csrfCookieName(secure))?.value
    ?? (req.headers.get("cookie") ?? "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === csrfCookieName(secure))?.[1];
  const ok = formPostAllowed({
    headers: { origin: req.headers.get("origin"), referer: req.headers.get("referer"), secFetchSite: req.headers.get("sec-fetch-site"), host },
    ownOrigin: own, cookieValue, field: form.get("csrf"),
  });
  return ok ? form : null;
}
