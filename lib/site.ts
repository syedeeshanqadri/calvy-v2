// Site-wide constants that appear in several places.

/**
 * Canonical public address of the marketing site: canonicals, sitemap, robots, Open Graph and JSON-LD all start from this one value.
 * Set SITE_URL (for example https://calvy.io) in the environment; until the real domain is live it falls back to NEXT_PUBLIC_APP_URL
 * (and then to https://calvy.io); a *.vercel.app address is never used (see canonicalSiteUrl). No trailing slash.
 */
export function canonicalSiteUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.SITE_URL || env.NEXT_PUBLIC_APP_URL || "https://calvy.io").replace(/\/+$/, "");
  // Staging (*.vercel.app) shares the database but must never be the canonical address: every canonical, OG url and sitemap entry points at calvy.io.
  try { if (new URL(raw).hostname.endsWith(".vercel.app")) return "https://calvy.io"; } catch { /* not a URL: fall through */ }
  return raw;
}
export const SITE_URL = canonicalSiteUrl();
/** The root domain of SITE_URL (calvy.io), used to build a business's canonical address even when this deployment is staging. */
export const CANONICAL_ROOT_DOMAIN = new URL(SITE_URL).host;

/** True for a *.vercel.app host (staging and previews): never indexed. */
export const isVercelHost = (host: string | null | undefined) => /(^|\.)vercel\.app$/i.test((host ?? "").replace(/:\d+$/, ""));

export const SITE_NAME = "Calvy";

/** Public contact address (footer, help, legal pages, push contact). Change it here only. */
export const SUPPORT_EMAIL = "support@calvy.io";
export const TEAM_EMAIL = "team@calvy.io";

/** The legal entity behind Calvy. Change the company name or address here only; the legal pages read these. */
export const CONTACT = {
  legalName: "Raybit Technologies Pvt Ltd",
  address: "174, Rajbagh, Srinagar",
  phone: "+91 60052 86335",
  phoneHref: "tel:+916005286335",
  whatsappHref: "https://wa.me/916005286335",
} as const;

/** Footer "Donate to plant a tree" link. */
export const PLANT_TREE_URL = "https://onetreeplanted.org/products/plant-trees";
