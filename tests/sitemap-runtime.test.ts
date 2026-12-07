import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";

// The sitemap is generated at request time from the real database (never at `next build`, where the Docker build has only a dummy database),
// cached for an hour under the "sitemap" tag, and invalidated when a site goes live, is suspended / unsuspended, or changes its content.

const db = vi.hoisted(() => ({ post: { findMany: vi.fn() }, business: { findMany: vi.fn() } }));
const nextCache = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  // Pass-through: the test checks the cache settings separately.
  unstable_cache: vi.fn((fn: (...a: unknown[]) => unknown, keys: string[], opts: unknown) => Object.assign((...a: unknown[]) => fn(...a), { keys, opts })),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next/cache", () => nextCache);
// SITE_URL is read at import time; CI sets NEXT_PUBLIC_APP_URL to localhost, so pin the production address before the imports below.
const hadSiteUrl = vi.hoisted(() => { const had = process.env.SITE_URL; process.env.SITE_URL = "https://calvy.io"; return had; });
afterAll(() => { if (hadSiteUrl === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = hadSiteUrl; });

import { readSitemapData, getSitemapData, invalidateSitemap, SITEMAP_TAG, SITEMAP_REVALIDATE_S } from "@/lib/sitemapData";
import sitemap from "@/app/sitemap";

const at = new Date("2026-12-01T10:00:00Z");
const biz = (slug: string, owner: { botCheck: string | null; emailVerified: Date | null }, suspendedAt: Date | null = null, onboardingCompletedAt: Date | null = at) => ({ slug, updatedAt: at, onboardingCompletedAt, suspendedAt, owner });

beforeEach(() => { vi.clearAllMocks(); db.post.findMany.mockResolvedValue([]); });

describe("readSitemapData: only public sites with services", () => {
  it("lists indexable sites only; leaves out unverified owners, held, unpublished and suspended ones", async () => {
    db.business.findMany.mockResolvedValue([
      biz("live-one", { botCheck: "turnstile", emailVerified: null }),
      biz("no-mark", { botCheck: null, emailVerified: null }),
      biz("held", { botCheck: "fallback", emailVerified: null }),
      biz("verified-fallback", { botCheck: "fallback", emailVerified: at }),
      biz("paused", { botCheck: null, emailVerified: at }, at),
      biz("setup-pending", { botCheck: "turnstile", emailVerified: at }, null, null),
    ]);
    const d = await readSitemapData();
    // Live but the owner's email is not verified ("live-one", "no-mark"): visible, but not listed until verified (lib/publicSite.ts isIndexable).
    expect(d.businesses.map((b) => b.slug)).toEqual(["verified-fallback"]);
    expect(d.businesses[0].updatedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(db.business.findMany.mock.calls[0][0].where).toEqual({ services: { some: { isActive: true } } });
  });
});

describe("caching and invalidation", () => {
  it("cached for an hour under the 'sitemap' tag", () => {
    const meta = getSitemapData as unknown as { keys: string[]; opts: { revalidate: number; tags: string[] } };
    expect(SITEMAP_REVALIDATE_S).toBe(3600);
    expect(meta.opts).toEqual({ revalidate: 3600, tags: [SITEMAP_TAG] });
  });
  it("invalidateSitemap drops the tag with no stale copy, and never throws", () => {
    invalidateSitemap();
    expect(nextCache.revalidateTag).toHaveBeenCalledWith("sitemap", { expire: 0 });
    nextCache.revalidateTag.mockImplementationOnce(() => { throw new Error("outside a request"); });
    expect(() => invalidateSitemap()).not.toThrow();
  });
  it("is invalidated when a site goes live, is suspended or unsuspended, or changes content", () => {
    const src = (p: string) => readFileSync(p, "utf8");
    expect(src("lib/siteLiveEmail.ts")).toMatch(/invalidateSitemap\(\);[^\n]*\n\s*await notify\(ownerLive/);
    const admin = src("lib/admin/actions.ts");
    expect(admin).toMatch(/case "suspend":[\s\S]*?invalidateSitemap\(\)[\s\S]*?case "unsuspend":[\s\S]*?invalidateSitemap\(\)/);
    expect(src("lib/revalidateSite.ts")).toContain("invalidateSitemap()");
  });
});

describe("app/sitemap.ts is runtime only", () => {
  const src = readFileSync("app/sitemap.ts", "utf8");
  it("is dynamic (never prerendered at build) and has no build-time revalidate", () => {
    expect(src).toContain('export const dynamic = "force-dynamic"');
    expect(src).not.toMatch(/export const revalidate/);
    expect(src).not.toContain("prisma."); // the database read lives in lib/sitemapData.ts, behind the cache
  });
  it("lists live businesses by subdomain", async () => {
    db.business.findMany.mockResolvedValue([biz("alex-johnson-studio", { botCheck: null, emailVerified: at }), biz("held", { botCheck: "fallback", emailVerified: null })]);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain("https://alex-johnson-studio.calvy.io");
    expect(urls.some((u) => u.includes("held"))).toBe(false);
    expect(urls.some((u) => /calvy\.io\/alex-johnson-studio/.test(u))).toBe(false); // never the path address
  });
  it("database down: still answers with the static routes (and does not cache the failure)", async () => {
    db.business.findMany.mockRejectedValue(new Error("db down"));
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain("https://calvy.io/pricing");
    expect(urls.some((u) => u.endsWith(".calvy.io"))).toBe(false);
  });
});
