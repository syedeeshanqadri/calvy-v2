import { withAuth } from "next-auth/middleware";
import { publicUrl } from "@/lib/publicUrl";
import { getToken } from "next-auth/jwt";
import { NextResponse, type NextRequest } from "next/server";
import { featureForApiPath, isFeatureEnabled } from "@/lib/flags";
import { canAccessOwnerArea, isCustomerToken } from "@/lib/customerAccess";
import { ALWAYS_OPEN, ROUTE_PERMISSIONS } from "@/lib/permissions";
import { accountBucket, csrfBlocked, ipBucket, skipsRateLimit } from "@/lib/apiGuard";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { BOUNCE_COOKIE, BOUNCE_WINDOW_S, PAY_RETURN_COOKIE, PAY_RETURN_MAX_AGE_S, SESSION_COOKIE_RE, SIGNED_OUT_HINT_COOKIE, decideLoginBounce } from "@/lib/loginBounce";
import { verifyGateForApi, unverifiedResponse } from "@/lib/verification";
import { tenantNoindex } from "@/lib/searchVisibility";
import { NOINDEX } from "@/lib/publicSite";
import { primaryAddressRedirect, ownerPreviewDecision, PREVIEW_COOKIE, PREVIEW_MAX_AGE_S } from "@/lib/primaryAddress";

function tooMany(retryAfter: number, requestId: string) {
  return NextResponse.json(
    { error: "Too many requests. Please try again later.", retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter), "x-request-id": requestId } },
  );
}

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "calvy.io";

function subdomainMiddleware(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  const url = req.nextUrl.clone();

  // Strip port for local dev (e.g. localhost:3000)
  const hostname = host.replace(/:\d+$/, "");

  // Detect subdomain: anything before the root domain that isn't "www"
  const isSubdomain =
    hostname !== ROOT_DOMAIN &&
    hostname !== `www.${ROOT_DOMAIN}` &&
    hostname.endsWith(`.${ROOT_DOMAIN}`);

  if (isSubdomain) {
    // Never rewrite API routes — they must stay at /api/* on the main domain
    if (url.pathname.startsWith("/api/")) return null;

    const slug = hostname.replace(`.${ROOT_DOMAIN}`, "");
    // Rewrite /<path> → /<slug>/<path> internally
    const path = url.pathname === "/" ? "" : url.pathname;
    url.pathname = `/${slug}${path}`;
    return { res: NextResponse.rewrite(url), slug };
  }

  return null;
}

/** The subdomain rewrite, with X-Robots-Tag when the site must not be indexed (lib/searchVisibility.ts, same rule as the page's meta). */
async function tenantRewrite(req: NextRequest): Promise<NextResponse | null> {
  const r = subdomainMiddleware(req);
  if (!r) return null;
  if (await tenantNoindex(r.slug)) r.res.headers.set("X-Robots-Tag", NOINDEX);
  return r.res;
}

// Auth middleware wraps only dashboard/admin routes
const authMiddleware = withAuth(
  function middleware(req) {
    const subdomain = subdomainMiddleware(req);
    if (subdomain) return subdomain.res;
    return NextResponse.next();
  },
  {
    pages: { signIn: "/login" },
    // A customer account is signed in, but never into the owner areas.
    callbacks: { authorized: ({ token }) => canAccessOwnerArea(token) },
  }
);

export default async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/")) {
    // Request id for log correlation: keep a sane caller-supplied one, else mint one.
    const incoming = req.headers.get("x-request-id");
    const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();

    // CSRF: a browser write must come from our own origin (or a tenant subdomain). Webhooks, cron and NextAuth are exempt.
    if (csrfBlocked({
      method: req.method, pathname,
      origin: req.headers.get("origin"), secFetchSite: req.headers.get("sec-fetch-site"),
      host: req.headers.get("host"), rootDomain: ROOT_DOMAIN,
    })) {
      return NextResponse.json({ error: "Cross-site request refused." }, { status: 403, headers: { "x-request-id": requestId } });
    }

    // Broad rate limits under the route-specific ones: per IP for everything, per account for writes.
    if (!skipsRateLimit(pathname)) {
      const ip = clientIp(req);
      const b = ipBucket(pathname, ip);
      const hit = await rateLimit(b.key, b.limit, b.windowMs);
      if (!hit.ok) return tooMany(hit.retryAfter, requestId);
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && (req.cookies.has("next-auth.session-token") || req.cookies.has("__Secure-next-auth.session-token"))) {
        const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET }).catch(() => null);
        if (typeof token?.uid === "string") {
          const a = accountBucket(token.uid);
          const ah = await rateLimit(a.key, a.limit, a.windowMs);
          if (!ah.ok) return tooMany(ah.retryAfter, requestId);
        }
      }
    }

    // Feature-flag guard: API entry points of disabled features return 404.
    const flag = featureForApiPath(pathname);
    if (flag && !isFeatureEnabled(flag)) {
      return NextResponse.json({ error: "Not found" }, { status: 404, headers: { "x-request-id": requestId } });
    }

    // Calvy admin view-as: a read-only view-as refuses EVERY write here, in front of every route (also routes that are
    // not wrapped in safeRoute), and acting never reaches owner-only areas. Only requests carrying the admin cookie
    // cost anything; the rule itself lives in lib/admin/guard.ts (viewAsBlock).
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.cookies.get("calvy_admin")?.value) {
      const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
      if (token?.sa && typeof token.uid === "string") {
        const { viewAsForToken } = await import("@/lib/admin/viewAs");
        const { viewAsBlock } = await import("@/lib/admin/guard");
        const v = await viewAsForToken(token.uid, req.cookies.get("calvy_admin")?.value).catch(() => null);
        const blocked = viewAsBlock(v?.mode, req.method, pathname);
        if (blocked) return blocked;
      }
    }

    // "Verify your email to continue": gateway changes, WhatsApp connection and data exports are refused for an owner who signed up by email and has
    // not verified it yet. Done here, in front of the routes, so no gateway or billing file changes. Only a token that says unverified costs a lookup.
    const gate = verifyGateForApi(req.method, pathname);
    if (gate) {
      const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET }).catch(() => null);
      if (token && token.ev === false && !isCustomerToken(token) && typeof token.uid === "string") {
        const { ownerEmailVerified } = await import("@/lib/verification");
        if (!(await ownerEmailVerified(token.uid).catch(() => true))) return unverifiedResponse(gate);
      }
    }

    // API routes skip auth middleware and subdomain rewrites.
    const headers = new Headers(req.headers);
    headers.set("x-request-id", requestId);
    return NextResponse.next({ request: { headers }, headers: { "x-request-id": requestId } });
  }

  // A gateway can send the customer back with a cross-site POST to a PAGE (pages cannot take one; the browser also withholds the Lax session cookie
  // on it, which looked like a sign-out). Turn it into a plain GET of the same address with a 303: nothing in the body is read, the query is kept,
  // and the GET carries the session cookie normally. New plan payments use /api/subscriptions/return; this also covers returns already in flight.
  if (req.method === "POST" && (pathname === "/dashboard/billing" || pathname === "/booking/return")) {
    const res = NextResponse.redirect(publicUrl(req, pathname + req.nextUrl.search), 303);
    res.headers.set("Cache-Control", "private, no-store");
    res.cookies.set(PAY_RETURN_COOKIE, "1", { path: "/", maxAge: PAY_RETURN_MAX_AGE_S, httpOnly: true, sameSite: "lax", secure: publicUrl(req, "/").protocol === "https:" });
    return res;
  }

  // Primary address: on production, calvy.io/<slug>/... is a 301 to https://<slug>.calvy.io/... (path and query kept). Staging, previews and
  // localhost keep /<slug> (lib/primaryAddress.ts). App routes and static folders are never treated as a business.
  const primary = primaryAddressRedirect({ host: req.headers.get("host"), pathname, search: req.nextUrl.search, rootDomain: ROOT_DOMAIN });
  if (primary) {
    // Owner preview of a site that is not public yet (lib/primaryAddress.ts): a signed-in browser stays on calvy.io/<slug>, where its session is.
    const preview = ownerPreviewDecision({
      pathname, search: req.nextUrl.search, previewCookie: req.cookies.get(PREVIEW_COOKIE)?.value,
      signedIn: req.cookies.getAll().some((c) => SESSION_COOKIE_RE.test(c.name)),
    });
    if (preview.action === "start") {
      const res = NextResponse.redirect(publicUrl(req, preview.location), 302);
      res.cookies.set(PREVIEW_COOKIE, preview.slug, { path: "/", maxAge: PREVIEW_MAX_AGE_S, httpOnly: true, sameSite: "lax", secure: publicUrl(req, "/").protocol === "https:" });
      res.headers.set("Cache-Control", "private, no-store");
      return res;
    }
    if (preview.action !== "keep") return NextResponse.redirect(primary, 301);
  }

  // Already-authenticated users should never see the auth pages — send them
  // straight to the dashboard (which itself routes to onboarding if needed).
  if (pathname === "/login" || pathname === "/signup") {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (token) {
      // A session the server pages reject (revoked) would bounce /dashboard -> /login -> /dashboard forever: after a few quick bounces, drop the dead cookie.
      const decision = decideLoginBounce(req.cookies.get(BOUNCE_COOKIE)?.value, Date.now(), req.cookies.has(PAY_RETURN_COOKIE));
      if (decision.action === "show") return NextResponse.next();
      if (decision.action === "clear") {
        const res = NextResponse.redirect(publicUrl(req, "/login?session=ended"));
        // The login page shows why, and pre-fills the address for the sign-in link (a short-lived cookie, so the email never goes into a URL or a log).
        if (typeof token.email === "string") res.cookies.set(SIGNED_OUT_HINT_COOKIE, encodeURIComponent(token.email), { path: "/login", maxAge: 600, sameSite: "lax", secure: publicUrl(req, "/").protocol === "https:" });
        for (const c of req.cookies.getAll()) if (SESSION_COOKIE_RE.test(c.name)) res.cookies.set(c.name, "", { path: "/", maxAge: 0, httpOnly: true, secure: c.name.startsWith("__Secure-"), sameSite: "lax" });
        res.cookies.set(BOUNCE_COOKIE, "", { path: "/", maxAge: 0 });
        return res;
      }
      const res = NextResponse.redirect(publicUrl(req, isCustomerToken(token) ? "/account" : "/dashboard"));
      res.cookies.set(BOUNCE_COOKIE, decision.cookie, { path: "/", maxAge: BOUNCE_WINDOW_S, httpOnly: true, sameSite: "lax", secure: publicUrl(req, "/").protocol === "https:" });
      return res;
    }
    return NextResponse.next();
  }

  // Apply auth only for dashboard/crm routes on main domain. /admin is NOT redirected to login: its layout answers
  // everyone who is not a signed-in super admin with the same 404 as a page that does not exist (lib/admin/auth.ts).
  if (
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/crm")
  ) {
    // Team members: only the pages that some permission can open. The page itself then checks the exact
    // permission against the database (lib/access.ts); this is the coarse first wall for owner-only areas.
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (token?.role === "member") {
      const listed = pathname === "/dashboard" || ALWAYS_OPEN.includes(pathname) || ROUTE_PERMISSIONS.some((r) => pathname === r.prefix || pathname.startsWith(r.prefix + "/"));
      if (!listed) {
        return NextResponse.redirect(publicUrl(req, "/dashboard"));
      }
    }
    const res = await authMiddleware(req as Parameters<typeof authMiddleware>[0], {} as Parameters<typeof authMiddleware>[1]);
    // next-auth builds its sign-in redirect from the request's own (internal) address.
    const location = res?.headers.get("location");
    if (location?.startsWith(req.nextUrl.origin)) res!.headers.set("location", publicUrl(req, location.slice(req.nextUrl.origin.length)).href);
    return res;
  }

  // For all other routes, only handle subdomain rewriting
  const rewrite = await tenantRewrite(req);
  if (rewrite) return rewrite;

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Match everything except Next.js internals and static files
    // Static-file extensions are skipped for pages only: /api/* ALWAYS runs through this file, so `/api/x.png` cannot dodge the guards.
    "/((?!_next/static|_next/image|favicon.ico|(?!api/).*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)).*)",
  ],
};
