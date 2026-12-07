import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

// Live sites whose owner has not verified their email are visible but not indexed: noindex (meta + X-Robots-Tag) and not in the sitemap.
// Verifying (code, link, Google) makes them indexable and refreshes the sitemap. Who can see a site does not change (lib/publicSite.ts).

const db = vi.hoisted(() => ({ business: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/requestCache", () => ({ getSession: async () => null }));

import { isIndexable, isPubliclyLive, liveButHiddenFromSearch, publicSiteState, UNVERIFIED_BANNER_LINE, type PublicSiteInput } from "@/lib/publicSite";
import { tenantNoindex, clearSearchCache, SEARCH_CACHE_MS } from "@/lib/searchVisibility";
import { generateMetadata } from "@/app/[slug]/layout";

const at = new Date("2026-11-01T00:00:00Z");
const B = (o: { done?: boolean; suspended?: boolean; botCheck?: string | null; verified?: boolean }): PublicSiteInput => ({
  onboardingCompletedAt: o.done === false ? null : at,
  suspendedAt: o.suspended ? at : null,
  owner: { botCheck: o.botCheck ?? null, emailVerified: o.verified ? at : null },
});
const CASES: { label: string; b: PublicSiteInput; live: boolean; indexable: boolean }[] = [
  { label: "live, owner verified", b: B({ verified: true }), live: true, indexable: true },
  { label: "live, owner NOT verified (turnstile)", b: B({ botCheck: "turnstile" }), live: true, indexable: false },
  { label: "live, owner NOT verified (no mark)", b: B({}), live: true, indexable: false },
  { label: "fallback, verified", b: B({ botCheck: "fallback", verified: true }), live: true, indexable: true },
  { label: "held", b: B({ botCheck: "fallback" }), live: false, indexable: false },
  { label: "unpublished, verified", b: B({ done: false, verified: true }), live: false, indexable: false },
  { label: "suspended, verified", b: B({ suspended: true, verified: true }), live: false, indexable: false },
];

beforeEach(() => { db.business.findUnique.mockReset(); clearSearchCache(); });

describe("isIndexable sits on top of isPubliclyLive (who goes live does not change)", () => {
  for (const c of CASES) {
    it(`${c.label}: live=${c.live}, indexable=${c.indexable}`, () => {
      expect(isPubliclyLive(c.b)).toBe(c.live);
      expect(isIndexable(c.b)).toBe(c.indexable);
      expect(liveButHiddenFromSearch(c.b)).toBe(c.live && !c.indexable);
      if (c.indexable) expect(publicSiteState(c.b)).toBe("live");
    });
  }
  it("verifying the email is the only step from hidden to indexed", () => {
    const before = B({ botCheck: "turnstile" });
    const after = { ...before, owner: { ...before.owner!, emailVerified: at } };
    expect([isPubliclyLive(before), isIndexable(before)]).toEqual([true, false]);
    expect([isPubliclyLive(after), isIndexable(after)]).toEqual([true, true]);
  });
});

describe("meta robots (app/[slug]/layout.tsx generateMetadata)", () => {
  const meta = async (b: PublicSiteInput | null) => {
    db.business.findUnique.mockResolvedValue(b ? { ownerId: "o1", ...b } : null);
    return generateMetadata({ params: Promise.resolve({ slug: `m-${Math.random().toString(36).slice(2)}` }) });
  };
  it("live + unverified owner: noindex, nofollow", async () => {
    expect(await meta(B({}))).toEqual({ robots: { index: false, follow: false } });
  });
  it("live + verified owner: no robots override (indexed)", async () => {
    expect(await meta(B({ verified: true }))).toEqual({});
  });
  it("not public: nothing here (the 404 page carries its own noindex)", async () => {
    expect(await meta(B({ botCheck: "fallback" }))).toEqual({});
    expect(await meta(null)).toEqual({});
  });
});

describe("X-Robots-Tag (lib/searchVisibility.ts + proxy.ts)", () => {
  it("tenantNoindex follows isIndexable for every state", async () => {
    for (const c of CASES) {
      clearSearchCache();
      db.business.findUnique.mockResolvedValue(c.b);
      expect(await tenantNoindex("s"), c.label).toBe(!c.indexable);
    }
    clearSearchCache();
    db.business.findUnique.mockResolvedValue(null);
    expect(await tenantNoindex("unknown")).toBe(true);
  });
  it("cached for a minute, then read again (so a verification shows up)", async () => {
    db.business.findUnique.mockResolvedValue(B({}));
    expect(await tenantNoindex("glow", 1_000)).toBe(true);
    db.business.findUnique.mockResolvedValue(B({ verified: true }));
    expect(await tenantNoindex("glow", 1_000 + SEARCH_CACHE_MS - 1)).toBe(true);
    expect(await tenantNoindex("glow", 1_000 + SEARCH_CACHE_MS)).toBe(false);
    expect(db.business.findUnique).toHaveBeenCalledTimes(2);
  });
  it("a database error fails open (no header; the page's meta still applies)", async () => {
    db.business.findUnique.mockRejectedValue(new Error("db down"));
    expect(await tenantNoindex("glow")).toBe(false);
  });

  describe("proxy", () => {
    afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
    const run = async (b: PublicSiteInput | null, host = "glow.calvy.io", path = "/") => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "calvy.io");
      db.business.findUnique.mockResolvedValue(b);
      const { default: middleware } = await import("@/proxy");
      return (await middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }))) as Response;
    };
    it("live + unverified: the subdomain page carries X-Robots-Tag: noindex, nofollow", async () => {
      const res = await run(B({}));
      expect(res.headers.get("x-middleware-rewrite")).toContain("/glow");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });
    it("live + verified: no X-Robots-Tag", async () => {
      const res = await run(B({ verified: true }), "glow.calvy.io", "/book");
      expect(res.headers.get("x-middleware-rewrite")).toContain("/glow/book");
      expect(res.headers.get("x-robots-tag")).toBeNull();
    });
    it("calvy.io pages are untouched (no lookup)", async () => {
      const res = await run(B({}), "calvy.io", "/pricing");
      expect(res.headers.get("x-robots-tag")).toBeNull();
      expect(db.business.findUnique).not.toHaveBeenCalled();
    });
  });
});

describe("verification refreshes the sitemap, and the banner says why", () => {
  it("every verify path (code, link, password reset, takeover, Google) calls announceSiteLiveIfReady, which refreshes the sitemap for a live site", () => {
    for (const p of ["app/api/account/verify/code/route.ts", "app/api/auth/verify-email/route.ts", "app/api/auth/reset-password/route.ts", "lib/ownerTakeover.ts", "lib/auth.ts"]) {
      expect(readFileSync(p, "utf8"), p).toContain("announceSiteLiveIfReady(");
    }
    expect(readFileSync("lib/siteLiveEmail.ts", "utf8")).toMatch(/isPubliclyLive\(b\)[\s\S]*invalidateSitemap\(\)/);
  });
  it("the sitemap, the meta and the header all use the same helper", () => {
    expect(readFileSync("lib/sitemapData.ts", "utf8")).toContain("rows.filter(isIndexable)");
    expect(readFileSync("app/[slug]/layout.tsx", "utf8")).toContain("liveButHiddenFromSearch(row)");
    expect(readFileSync("lib/searchVisibility.ts", "utf8")).toContain("!isIndexable(row)");
  });
  it("dashboard banner wording", () => {
    expect(UNVERIFIED_BANNER_LINE).toBe("Verify your email to appear on Google and unlock payments & WhatsApp");
    expect(readFileSync("components/auth/VerifyEmail.tsx", "utf8")).toContain("{UNVERIFIED_BANNER_LINE}.");
  });
});
