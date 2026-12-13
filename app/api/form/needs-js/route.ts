import { NextRequest, NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { publicUrl } from "@/lib/publicUrl";

export const dynamic = "force-dynamic";

/**
 * Every sign-in, sign-up, code and password form posts here when its script has not taken over (JavaScript blocked, or the click came before the
 * page finished loading). The point is that a password, a code or an email address can never travel in a URL: the form is a POST, nothing in the body is
 * read or stored, and the answer is a redirect to a page that says what to do. (Accounts without JavaScript come in a later step.)
 * The same-site check for form posts is the proxy's (Origin/Host); this answers 303 to a fixed page, so there is nothing to forge.
 */
async function POST_handler(req: NextRequest) {
  let back = "/login";
  try {
    const ref = req.headers.get("referer");
    if (ref) { const u = new URL(ref); if (u.host === req.nextUrl.host && /^\/[A-Za-z0-9/_-]{0,80}$/.test(u.pathname)) back = u.pathname; }
  } catch { /* no usable referer: back to the sign-in page */ }
  const target = publicUrl(req, "/needs-javascript");
  target.searchParams.set("back", back);
  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const POST = safeRoute(POST_handler);
