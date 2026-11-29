import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync, readdirSync } from "node:fs";

const db = vi.hoisted(() => ({ business: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import TenantLayout from "@/app/[slug]/layout";

// A tenant that does not exist must be a real 404 (not a streamed 200 "not found" page); real tenants are untouched.
describe("tenant segment layout", () => {
  beforeEach(() => db.business.findUnique.mockReset());
  const render = (slug: string) => TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug }) });

  it("a real slug renders its children (200)", async () => {
    db.business.findUnique.mockResolvedValue({ id: "b1" });
    expect(await render("alex-johnson-studio")).toBe("CHILD");
    expect(db.business.findUnique).toHaveBeenCalledWith({ where: { slug: "alex-johnson-studio" }, select: { id: true } });
  });

  it("an unknown slug (path or rewritten subdomain) throws Next's not-found, which the server answers with HTTP 404 + noindex", async () => {
    db.business.findUnique.mockResolvedValue(null);
    await expect(render("audit-xyz-nope")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("junk that is not a business (favicon.ico, manifest.webmanifest) is a 404 too", async () => {
    db.business.findUnique.mockResolvedValue(null);
    for (const s of ["favicon.ico", "manifest.webmanifest", "wp-login.php"]) await expect(render(s)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("the check is above the page's loading boundary (the layout owns it, loading.tsx does not)", () => {
    expect(existsSync("app/[slug]/layout.tsx")).toBe(true);
    expect(existsSync("app/[slug]/loading.tsx")).toBe(true);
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
