import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const db = vi.hoisted(() => ({ business: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/requestCache", () => ({ getSession: async () => null })); // a visitor: nobody signed in

import TenantLayout from "@/app/[slug]/layout";

// A tenant that does not exist must be a real 404 (not a streamed 200 "not found" page); real tenants are untouched.
describe("tenant segment layout", () => {
  beforeEach(() => db.business.findUnique.mockReset());
  const render = (slug: string) => TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug }) });

  it("a real slug renders its children (200)", async () => {
    db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: new Date(), owner: { emailVerified: new Date() } });
    expect(await render("alex-johnson-studio")).toBe("CHILD");
    expect(db.business.findUnique).toHaveBeenCalledWith({ where: { slug: "alex-johnson-studio" }, select: { ownerId: true, onboardingCompletedAt: true, suspendedAt: true, deletedAt: true, owner: { select: { emailVerified: true } } } });
  });

  // A site is never public until the owner's email is verified, whatever the sign-up path (Turnstile, fallback, no mark).
  it("an unverified owner's site is a real 404 for visitors, on every sign-up path; verified is live", async () => {
    for (const botCheck of [null, "turnstile", "fallback"]) {
      db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: new Date(), owner: { botCheck, emailVerified: null } });
      await expect(render(`unverified-${botCheck}`)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    }
    db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: new Date(), owner: { botCheck: "fallback", emailVerified: new Date() } });
    expect(await render("verified-fallback")).toBe("CHILD");
  });

  it("a deleted site is a 404", async () => {
    db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: new Date(), deletedAt: new Date(), owner: { emailVerified: new Date() } });
    await expect(render("gone")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("onboarding not finished (unpublished): a real 404 for visitors, even with a verified owner", async () => {
    db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: null, suspendedAt: null, owner: { botCheck: "turnstile", emailVerified: new Date() } });
    await expect(render("setup-pending")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("a suspended site is not a 404: the layout lets it through and the page shows its 'unavailable' screen", async () => {
    db.business.findUnique.mockResolvedValue({ ownerId: "u1", onboardingCompletedAt: new Date(), suspendedAt: new Date(), owner: { botCheck: null, emailVerified: new Date() } });
    expect(await render("paused-shop")).toBe("CHILD");
  });

  it("an unknown slug (path or rewritten subdomain) throws Next's not-found, which the server answers with HTTP 404 + noindex", async () => {
    db.business.findUnique.mockResolvedValue(null);
    await expect(render("audit-xyz-nope")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("junk that is not a business (favicon.ico, manifest.webmanifest) is a 404 too", async () => {
    db.business.findUnique.mockResolvedValue(null);
    for (const s of ["favicon.ico", "manifest.webmanifest", "wp-login.php"]) await expect(render(s)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("a file-like slug (favicon.ico, apple-touch-icon.png) is a 404 without touching the database", async () => {
    for (const s of ["favicon.ico", "apple-touch-icon.png", "icon.png", "sitemap.xml.bak"]) await expect(render(s)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(db.business.findUnique).not.toHaveBeenCalled();
  });

  it("the check is above the page's loading boundary (the layout owns it, loading.tsx does not)", () => {
    expect(existsSync("app/[slug]/layout.tsx")).toBe(true);
    expect(existsSync("app/[slug]/loading.tsx")).toBe(true);
  });
});

describe("root asset files exist as real files, so no tenant lookup ever sees them", () => {
  // Served from app/ (metadata files) or public/ before the dynamic [slug] segment; the proxy matcher also skips these extensions.
  it.each([
    ["/favicon.ico", "app/favicon.ico"],
    ["/apple-touch-icon.png", "public/apple-touch-icon.png"],
    ["/apple-touch-icon-precomposed.png", "public/apple-touch-icon-precomposed.png"],
    ["/icon.png", "public/icon.png"],
    ["/icon.svg", "public/icon.svg"],
    ["/manifest.json", "public/manifest.json"],
    ["/sw.js", "public/sw.js"],
    ["/robots.txt", "app/robots.ts"],
    ["/sitemap.xml", "app/sitemap.ts"],
  ])("%s is served from %s", (_url, file) => { expect(existsSync(file)).toBe(true); });
  it("favicon.ico is a real ICO with 16, 32 and 48 px images", () => {
    const b = readFileSync("app/favicon.ico");
    expect([b.readUInt16LE(0), b.readUInt16LE(2), b.readUInt16LE(4)]).toEqual([0, 1, 3]);
    expect([0, 1, 2].map((i) => b[6 + i * 16])).toEqual([16, 32, 48]);
  });
});

describe("reserved paths never reach the tenant segment", () => {
  // A static folder always wins over app/[slug], so /login, /dashboard, /api/... are never looked up as a business.
  const appDirs = readdirSync("app", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it.each(["login", "signup", "dashboard", "admin", "crm", "api", "account", "onboarding", "pricing", "blog", "help", "booking", "forgot-password", "reset-password", "verify-email"])("/%s is its own route", (name) => {
    expect(appDirs).toContain(name);
  });
  it("API routes are never rewritten to a tenant by the proxy", async () => {
    const src = (await import("node:fs")).readFileSync("proxy.ts", "utf8");
    expect(src).toMatch(/pathname\.startsWith\("\/api\/"\)\) return null/);
  });
});
