import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

// Search visibility follows the one rule (lib/publicSite.ts isPubliclyLive). Live implies the owner's email is verified, so every live site is
// indexed; anything not live (unverified, unfinished, suspended, deleted, unknown) carries noindex (X-Robots-Tag, and the 404 / preview meta)
// and is not in the sitemap. Verifying (code, link, Google) publishes and refreshes the sitemap.

const db = vi.hoisted(() => ({ business: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/requestCache", () => ({ getSession: async () => null }));

import { isPubliclyLive, publicSiteState, unverifiedBannerLine, type PublicSiteInput } from "@/lib/publicSite";
import { tenantNoindex, clearSearchCache, SEARCH_CACHE_MS } from "@/lib/searchVisibility";

const at = new Date("2026-11-01T00:00:00Z");
const B = (o: { done?: boolean; suspended?: boolean; botCheck?: string | null; verified?: boolean }): PublicSiteInput => ({
  onboardingCompletedAt: o.done === false ? null : at,
  suspendedAt: o.suspended ? at : null,
  owner: { botCheck: o.botCheck ?? null, emailVerified: o.verified ? at : null } as PublicSiteInput["owner"],
});
const CASES: { label: string; b: PublicSiteInput; live: boolean }[] = [
  { label: "finished, owner verified", b: B({ verified: true }), live: true },
  { label: "finished, owner NOT verified (turnstile)", b: B({ botCheck: "turnstile" }), live: false },
  { label: "finished, owner NOT verified (no mark)", b: B({}), live: false },
  { label: "fallback, verified", b: B({ botCheck: "fallback", verified: true }), live: true },
  { label: "fallback, NOT verified", b: B({ botCheck: "fallback" }), live: false },
  { label: "unpublished, verified", b: B({ done: false, verified: true }), live: false },
  { label: "suspended, verified", b: B({ suspended: true, verified: true }), live: false },
];

beforeEach(() => { db.business.findUnique.mockReset(); clearSearchCache(); });

describe("live implies verified: no separate 'indexable' distinction", () => {
  for (const c of CASES) {
    it(`${c.label}: live=${c.live}`, () => {
      expect(isPubliclyLive(c.b)).toBe(c.live);
      if (c.live) expect(c.b.owner?.emailVerified).toBeTruthy();
    });
  }
  it("verifying the email is what makes a finished site live", () => {
    const before = B({ botCheck: "turnstile" });
    const after = { ...before, owner: { ...before.owner!, emailVerified: at } };
    expect([publicSiteState(before), publicSiteState(after)]).toEqual(["unverified", "live"]);
  });
  it("lib/publicSite.ts no longer has isIndexable / liveButHiddenFromSearch", () => {
    const src = readFileSync("lib/publicSite.ts", "utf8");
    expect(src).not.toMatch(/isIndexable|liveButHiddenFromSearch/);
  });
});

describe("X-Robots-Tag (lib/searchVisibility.ts + proxy.ts)", () => {
  it("tenantNoindex follows isPubliclyLive for every state", async () => {
    for (const c of CASES) {
      clearSearchCache();
      db.business.findUnique.mockResolvedValue(c.b);
      expect(await tenantNoindex("s"), c.label).toBe(!c.live);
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
    it("unverified: the subdomain answer carries X-Robots-Tag: noindex, nofollow", async () => {
      const res = await run(B({}));
      expect(res.headers.get("x-middleware-rewrite")).toContain("/glow");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });
    it("live (verified): no X-Robots-Tag", async () => {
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
  it("the sitemap and the header use the same helper", () => {
    expect(readFileSync("lib/sitemapData.ts", "utf8")).toContain("rows.filter(isPubliclyLive)");
    expect(readFileSync("lib/searchVisibility.ts", "utf8")).toContain("!isPubliclyLive(row)");
  });
  it("dashboard banner: a countdown to deletion once there is a deadline", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    expect(unverifiedBannerLine(new Date("2026-12-14T12:00:00Z"), now)).toBe("Verify your email to publish your site — your account will be deleted in 7 days if not verified");
    expect(unverifiedBannerLine(new Date("2026-12-08T11:00:00Z"), now)).toBe("Verify your email to publish your site — your account will be deleted in 1 day if not verified");
    expect(unverifiedBannerLine(new Date("2026-12-07T10:00:00Z"), now)).toBe("Verify your email to publish your site — your account will be deleted today if not verified");
    // Owners from before the rule (no deadline yet): no deletion claim.
    expect(unverifiedBannerLine(null, now)).toBe("Verify your email to publish your site");
    const banner = readFileSync("components/auth/VerifyCodeStep.tsx", "utf8");
    expect(banner).toContain('data-testid="verify-banner"');
    expect(banner).toContain("<VerifyCodeBox");
    expect(banner).not.toMatch(/aria-label="Dismiss"|localStorage/); // persistent: no close button, nothing remembered
});
});
