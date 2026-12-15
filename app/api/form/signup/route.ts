import { NextRequest } from "next/server";
import { safeRoute } from "@/lib/api";
import { readFormPost } from "@/lib/formCsrf";
import { formRedirect, forwardHeaders, signInWithNextAuth, withCookies } from "@/lib/formAuth";
import { publicOrigin } from "@/lib/publicUrl";
import { verifyTicket } from "@/lib/signedTicket";
import { SIGNUP_FORM_PURPOSE, SIGNUP_DRAFT_COOKIE } from "@/lib/signupFormStamp";
import { POST as signUp } from "@/app/api/signup/route";

export const dynamic = "force-dynamic";

/**
 * Sign-up from a plain form (no JavaScript, so no Turnstile). It takes the fallback bot-check path inside /api/signup (`noJs`): hidden field, a fill time
 * measured from a signed page stamp, limits per address, per day, per email domain and per email, and the account stays offline until the
 * 6-digit email code is entered. The bot check is never skipped. Then the same NextAuth ticket sign-in as the JavaScript page, and on to /verify-code.
 */
async function POST_handler(req: NextRequest) {
  const form = await readFormPost(req);
  if (!form) return formRedirect(req, "/signup", { e: "csrf" });
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const started = Number(verifyTicket(SIGNUP_FORM_PURPOSE, text("ft"), process.env.NEXTAUTH_SECRET ?? ""));
  const formMs = Number.isFinite(started) && started > 0 ? Math.max(0, Date.now() - started) : undefined; // no valid stamp = no timing = refused as a bot
  const body = {
    name: text("name"), businessName: text("businessName"), email: text("email"), phone: text("phone"), timezone: text("timezone") || "UTC",
    noJs: true, hp_company_url: text("hp_company_url"), ...(formMs === undefined ? {} : { formMs }),
  };
  const res = await signUp(new NextRequest(`${publicOrigin(req.headers.get("host"))}/api/signup`, { method: "POST", headers: forwardHeaders(req, { "content-type": "application/json" }), body: JSON.stringify(body) }));
  const data = (await res.json().catch(() => ({}))) as { ticket?: string; code?: string };
  if (res.status !== 201 || !data.ticket) {
    const e = res.status === 409 ? "exists" : res.status === 429 ? "rate" : data.code === "turnstile-fallback-refused" ? "bot" : "invalid";
    // Keep what the person typed (never a password: there is none here) in a short-lived cookie for /signup only, so the form comes back filled in. Never in the URL.
    const out = formRedirect(req, "/signup", { e });
    const draft = { name: text("name"), businessName: text("businessName"), email: text("email"), phone: text("phone"), timezone: text("timezone") };
    out.cookies.set(SIGNUP_DRAFT_COOKIE, encodeURIComponent(JSON.stringify(draft)).slice(0, 1500), { httpOnly: true, sameSite: "lax", path: "/signup", maxAge: 300, secure: publicOrigin(req.headers.get("host")).startsWith("https:") });
    return out;
  }
  const signed = await signInWithNextAuth(req, "signup-ticket", { ticket: data.ticket });
  const out = formRedirect(req, signed.ok ? "/verify-code" : "/login", signed.ok ? { welcome: "1" } : { e: "signedup" });
  return withCookies(out, [...res.headers.getSetCookie(), ...signed.setCookies]);
}

export const POST = safeRoute(POST_handler);
