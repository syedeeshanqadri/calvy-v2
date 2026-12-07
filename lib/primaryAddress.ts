// The primary public address of a business site. On production (a real root domain such as calvy.io, with wildcard DNS), <slug>.calvy.io is the
// ONLY public address: calvy.io/<slug>/... answers 301 -> https://<slug>.calvy.io/... (path and query kept), so canonicals, shared links and search
// engines all converge on the subdomain. On hosts that cannot do subdomains (*.vercel.app staging and previews, localhost, an IP), sites stay at
// /<slug> and nothing redirects. Edge-safe (no Node APIs): proxy.ts calls it on every page request.
import { RESERVED_SLUGS, SLUG_MAX, SLUG_MIN } from "@/lib/slugs";
import { usesTenantSubdomains } from "@/lib/siteBase";

/**
 * Top-level folders of public/ that are not in RESERVED_SLUGS (files served as-is, e.g. /uploads/x.mp3, /sounds/ding.mp3). Never a tenant.
 * tests/primary-address.test.ts checks that every top-level entry of app/ and public/ is covered by NOT_A_TENANT.
 */
export const PUBLIC_FOLDERS: readonly string[] = ["blog-covers", "icons", "imgz", "marketing", "sounds", "uploads"];

/** First path segments that are app routes, framework paths or static folders, never a business. */
export const NOT_A_TENANT: ReadonlySet<string> = new Set([...RESERVED_SLUGS, ...PUBLIC_FOLDERS, "opengraph-image", "twitter-image"]);

const SLUG_SHAPE = new RegExp(`^[a-z0-9-]{${SLUG_MIN},${SLUG_MAX}}$`);

const normRoot = (rootDomain: string) => rootDomain.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "").toLowerCase();

/**
 * Where calvy.io/<slug>/<rest>?<query> must permanently redirect, or null when this request is not a path-style tenant address on the root
 * domain of a subdomain-capable deployment. The proxy answers with a 301 to the returned URL.
 */
export function primaryAddressRedirect(req: { host: string | null | undefined; pathname: string; search?: string; rootDomain: string }): string | null {
  const root = normRoot(req.rootDomain);
  if (!usesTenantSubdomains(root)) return null; // staging (*.vercel.app), localhost, IPs: sites live at /<slug>
  const hostname = (req.host ?? "").replace(/:\d+$/, "").toLowerCase();
  if (hostname !== root && hostname !== `www.${root}`) return null; // already on a subdomain, or a host we do not own
  const m = /^\/([^/]+)(\/.*)?$/.exec(req.pathname);
  if (!m) return null; // "/" (the home page)
  const first = m[1];
  if (!SLUG_SHAPE.test(first) || NOT_A_TENANT.has(first)) return null; // app routes, files, anything that cannot be a slug
  const rest = m[2] ?? "";
  const search = req.search && req.search !== "?" ? (req.search.startsWith("?") ? req.search : `?${req.search}`) : "";
  return `https://${first}.${root}${rest}${search}`;
}

/**
 * Owner preview of a site that is not public yet (lib/publicSite.ts: held or unpublished). Session cookies are host-only on calvy.io, so the
 * subdomain never sees who is signed in: the owner previews at calvy.io/<slug>. A preview link is /<slug>?preview=1; for a signed-in browser the
 * proxy answers it with a 302 to the same address without the query and a one-hour cookie naming that slug, and while the cookie and a session
 * are present, calvy.io/<slug>/... is not redirected to the subdomain. This only skips a redirect: the tenant layout decides who may see the
 * site (its owner only); anyone else still gets the 404.
 */
export const PREVIEW_COOKIE = "calvy_preview";
export const PREVIEW_PARAM = "preview";
export const PREVIEW_MAX_AGE_S = 3600;

/** The link that opens the owner's preview (relative: it is used from the dashboard and the wizard, which live on the root domain). */
export const ownerPreviewHref = (slug: string) => `/${slug}?${PREVIEW_PARAM}=1`;

export type PreviewDecision = { action: "none" } | { action: "keep" } | { action: "start"; slug: string; location: string };

/** What the proxy does with a calvy.io/<slug>/... request that would otherwise be a 301 (see above). */
export function ownerPreviewDecision(req: { pathname: string; search?: string; signedIn: boolean; previewCookie?: string | null }): PreviewDecision {
  if (!req.signedIn) return { action: "none" };
  const m = /^\/([^/]+)(\/.*)?$/.exec(req.pathname);
  if (!m || !SLUG_SHAPE.test(m[1]) || NOT_A_TENANT.has(m[1])) return { action: "none" };
  const params = new URLSearchParams(req.search ?? "");
  if (params.get(PREVIEW_PARAM) === "1") {
    params.delete(PREVIEW_PARAM);
    const q = params.toString();
    return { action: "start", slug: m[1], location: `${req.pathname}${q ? `?${q}` : ""}` };
  }
  return req.previewCookie === m[1] ? { action: "keep" } : { action: "none" };
}
