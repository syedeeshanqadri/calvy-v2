// Shared helpers for the plain-form auth routes (app/api/form/*). They do not repeat any sign-in or sign-up logic: they call the same route handlers and
// the same NextAuth providers the JavaScript pages use, with a request built from the form, and turn the answer into a redirect.
import { createHash, randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { publicUrl, publicOrigin } from "@/lib/publicUrl";

/** A 303 to a page of ours with a short, fixed code in the query (never a typed value, never a secret). */
export function formRedirect(req: Request, path: string, params: Record<string, string> = {}): NextResponse {
  const u = publicUrl(req, path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = NextResponse.redirect(u, 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

/** The headers a called route needs to see the same client (rate limits by address) and the same session cookies. */
export function forwardHeaders(req: Request, extra: Record<string, string> = {}): Headers {
  const h = new Headers(extra);
  for (const k of ["host", "x-forwarded-for", "x-real-ip", "x-forwarded-proto", "user-agent", "cookie", "cf-connecting-ip"]) {
    const v = req.headers.get(k);
    if (v) h.set(k, v);
  }
  return h;
}

export interface NextAuthResult { ok: boolean; error: string | null; setCookies: string[] }

/** This server, from inside: the request's own port on the loopback address (the public address would go out through the proxy and back). */
function loopbackOrigin(req: Request): string {
  let port = process.env.PORT ?? "3000";
  try { port = new URL(req.url).port || port; } catch { /* keep the default */ }
  return `http://127.0.0.1:${port}`;
}

/**
 * Sign in through NextAuth's own callback route (same providers, callbacks and session cookie as the JavaScript pages), called from inside the server.
 * NextAuth runs its own CSRF check on its callbacks, so a token and its cookie are made here for this one call; they never leave the server.
 * `provider` is "credentials", "magic-link" or "signup-ticket". The caller's address is passed on, so the sign-in rate limits see the real client.
 */
export async function signInWithNextAuth(req: Request, provider: string, fields: Record<string, string>): Promise<NextAuthResult> {
  const secret = process.env.NEXTAUTH_SECRET ?? "";
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(`${token}${secret}`).digest("hex");
  const origin = publicOrigin(req.headers.get("host"));
  const secure = new URL(origin).protocol === "https:";
  const cookieName = secure ? "__Host-next-auth.csrf-token" : "next-auth.csrf-token";
  const headers = forwardHeaders(req, { "content-type": "application/x-www-form-urlencoded" });
  headers.delete("host");
  headers.set("cookie", `${cookieName}=${token}|${hash}`);
  const body = new URLSearchParams({ ...fields, csrfToken: token, callbackUrl: `${origin}/dashboard`, json: "true" });
  const res = await fetch(`${loopbackOrigin(req)}/api/auth/callback/${provider}`, { method: "POST", headers, body, redirect: "manual", cache: "no-store" });
  const setCookies = res.headers.getSetCookie().filter((c) => !/csrf-token=/.test(c));
  let url = "";
  try { url = String(((await res.json()) as { url?: string }).url ?? ""); } catch { /* no body */ }
  let error: string | null = null;
  try { error = new URL(url, origin).searchParams.get("error"); } catch { /* none */ }
  const signedIn = setCookies.some((c) => /session-token=[^;]+/.test(c));
  return { ok: signedIn && !error, error: error ?? (signedIn ? null : "CredentialsSignin"), setCookies };
}

export function withCookies(res: NextResponse, setCookies: string[]): NextResponse {
  for (const c of setCookies) res.headers.append("set-cookie", c);
  return res;
}
