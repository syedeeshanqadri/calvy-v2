import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { publicUrl } from "@/lib/publicUrl";
import { CSRF_MAX_AGE_S, csrfCookieName, newCsrfCookieValue } from "@/lib/formCsrf";

export const dynamic = "force-dynamic";

/**
 * A page with a plain form cannot set a cookie while it renders, so on a browser's first visit it sends it here: this sets the form-token cookie
 * (HttpOnly, this site only) and returns to the same page. It reads and stores nothing; the token itself is an HMAC the page derives from the cookie.
 */
async function GET_handler(req: NextRequest) {
  const next = req.nextUrl.searchParams.get("next") ?? "/login";
  const safe = /^\/[A-Za-z0-9/_-]{0,80}(\?[A-Za-z0-9=&_%.-]{0,300})?$/.test(next) && !next.startsWith("//") ? next : "/login";
  const target = publicUrl(req, safe);
  const secure = target.protocol === "https:";
  const res = NextResponse.redirect(target, 303);
  res.cookies.set(csrfCookieName(secure), newCsrfCookieValue(), { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: CSRF_MAX_AGE_S });
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const GET = safeRoute(GET_handler);
