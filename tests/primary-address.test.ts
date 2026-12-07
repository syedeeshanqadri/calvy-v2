import { describe, it, expect, vi, afterEach } from "vitest";
import { readdirSync } from "node:fs";
import { NextRequest } from "next/server";
import { primaryAddressRedirect, NOT_A_TENANT, ownerPreviewDecision, ownerPreviewHref, PREVIEW_COOKIE } from "@/lib/primaryAddress";

// Production: <slug>.calvy.io is the only public address; calvy.io/<slug>/... is a 301 there (path and query kept).
// Staging (*.vercel.app), previews and localhost keep /<slug> with no redirect.
const PROD = "calvy.io";
const r = (pathname: string, opts: { host?: string; search?: string; root?: string } = {}) =>
  primaryAddressRedirect({ host: opts.host ?? "calvy.io", pathname, search: opts.search ?? "", rootDomain: opts.root ?? PROD });

describe("primaryAddressRedirect (production, root calvy.io)", () => {
  it("calvy.io/alex-johnson-studio -> https://alex-johnson-studio.calvy.io", () => {
    expect(r("/alex-johnson-studio")).toBe("https://alex-johnson-studio.calvy.io");
  });
  it("keeps the path and the query", () => {
    expect(r("/alex-johnson-studio/book", { search: "?service=cut&ref=qr" })).toBe("https://alex-johnson-studio.calvy.io/book?service=cut&ref=qr");
    expect(r("/alex-johnson-studio/book-now")).toBe("https://alex-johnson-studio.calvy.io/book-now");
    expect(r("/alex-johnson-studio/")).toBe("https://alex-johnson-studio.calvy.io/");
    expect(r("/glow-salon-2/book", { search: "service=x" })).toBe("https://glow-salon-2.calvy.io/book?service=x");
  });
  it("works from www.calvy.io and with a port on the host", () => {
    expect(r("/junaid", { host: "www.calvy.io" })).toBe("https://junaid.calvy.io");
    expect(r("/junaid", { host: "calvy.io:443" })).toBe("https://junaid.calvy.io");
    expect(r("/junaid", { host: "CALVY.IO" })).toBe("https://junaid.calvy.io");
    expect(r("/junaid", { root: "https://calvy.io/" })).toBe("https://junaid.calvy.io");
  });
  it("never on a tenant subdomain (no loops) or a host we do not own", () => {
    expect(r("/", { host: "junaid.calvy.io" })).toBeNull();
    expect(r("/book", { host: "junaid.calvy.io" })).toBeNull();
    expect(r("/junaid", { host: "junaid.calvy.io" })).toBeNull();
    expect(r("/junaid", { host: "evil.example" })).toBeNull();
    expect(r("/junaid", { host: "" })).toBeNull();
  });
  it("never for app routes, static folders, files or things that cannot be a slug", () => {
    for (const p of ["/", "/dashboard", "/dashboard/billing", "/login", "/signup", "/onboarding/live", "/pricing", "/in/pricing", "/blog/some-post", "/help/x",
      "/for/salons", "/booking/ABC123", "/account/bookings", "/admin", "/crm", "/api/availability", "/_next/static/x.js", "/uploads/a.mp3", "/sounds/ding.mp3",
      "/marketing/hero.mp4", "/imgz/a", "/icons/x", "/blog-covers/a", "/favicon.ico", "/robots.txt", "/sitemap.xml", "/opengraph-image", "/twitter-image",
      "/Junaid", "/ab", "/a_b_c", "/x".padEnd(43, "x"), "/book", "/www", "/auth/magic"]) {
      expect(r(p), p).toBeNull();
    }
  });
  it("every top-level route in app/ and folder in public/ is never treated as a business", () => {
    const appRoutes = readdirSync("app", { withFileTypes: true })
      .map((d) => (d.isDirectory() ? d.name : d.name.replace(/\.(tsx?|png|ico)$/, "")))
      .filter((n) => !n.startsWith("[") && !n.startsWith("(") && !n.includes("."));
    const publicFolders = readdirSync("public", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const n of [...appRoutes, ...publicFolders]) {
      if (["layout", "page", "error", "global-error", "not-found", "globals"].includes(n)) continue; // files, not routes
      expect(NOT_A_TENANT.has(n) || r(`/${n}`) === null, n).toBe(true);
    }
  });
});

describe("primaryAddressRedirect: no redirect where subdomains do not exist", () => {
  it("staging and previews on *.vercel.app", () => {
    expect(r("/alex-johnson-studio", { host: "calvy-v2.vercel.app", root: "calvy-v2.vercel.app" })).toBeNull();
    expect(r("/alex-johnson-studio/book", { host: "calvy-v2-git-x.vercel.app", root: "calvy-v2.vercel.app" })).toBeNull();
    // Even if a staging deployment were given root calvy.io by mistake, its own host is not calvy.io: no redirect away from staging.
    expect(r("/alex-johnson-studio", { host: "calvy-v2.vercel.app", root: PROD })).toBeNull();
  });
  it("localhost and IPs", () => {
    expect(r("/alex-johnson-studio", { host: "localhost:3000", root: "localhost" })).toBeNull();
    expect(r("/alex-johnson-studio", { host: "localhost:3000", root: "localhost:3000" })).toBeNull();
    expect(r("/alex-johnson-studio", { host: "127.0.0.1:3000", root: "127.0.0.1" })).toBeNull();
    expect(r("/alex-johnson-studio", { host: "2.24.158.4", root: "2.24.158.4" })).toBeNull();
  });
});

describe("proxy.ts answers 301 on production and nothing on staging", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  const run = async (root: string, url: string, host: string, cookie?: string) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", root);
    const { default: middleware } = await import("@/proxy");
    const req = new NextRequest(url, { headers: { host, ...(cookie ? { cookie } : {}) } });
    return middleware(req) as Promise<Response>;
  };
  it("calvy.io/alex-johnson-studio/book?x=1 -> 301 https://alex-johnson-studio.calvy.io/book?x=1", async () => {
    const res = await run("calvy.io", "https://calvy.io/alex-johnson-studio/book?x=1", "calvy.io");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://alex-johnson-studio.calvy.io/book?x=1");
  });
  it("calvy.io/alex-johnson-studio -> 301 to the subdomain root", async () => {
    const res = await run("calvy.io", "https://calvy.io/alex-johnson-studio", "calvy.io");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://alex-johnson-studio.calvy.io/");
  });
  it("staging (calvy-v2.vercel.app/alex-johnson-studio) is not redirected", async () => {
    const res = await run("calvy-v2.vercel.app", "https://calvy-v2.vercel.app/alex-johnson-studio", "calvy-v2.vercel.app");
    expect(res.status).not.toBe(301);
    expect(res.headers.get("location")).toBeNull();
  });
  it("localhost is not redirected", async () => {
    const res = await run("localhost", "http://localhost:3000/alex-johnson-studio", "localhost:3000");
    expect(res.status).not.toBe(301);
  });
  it("the subdomain itself is served (rewritten), not redirected", async () => {
    const res = await run("calvy.io", "https://alex-johnson-studio.calvy.io/book", "alex-johnson-studio.calvy.io");
    expect(res.status).not.toBe(301);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/alex-johnson-studio/book");
  });
  it("app pages on calvy.io are untouched", async () => {
    const res = await run("calvy.io", "https://calvy.io/pricing", "calvy.io");
    expect(res.status).not.toBe(301);
  });
});

describe("owner preview: a signed-in owner stays on calvy.io/<slug> (where the session is)", () => {
  it("ownerPreviewDecision", () => {
    expect(ownerPreviewHref("glow")).toBe("/glow?preview=1");
    expect(ownerPreviewDecision({ pathname: "/glow", search: "?preview=1", signedIn: false })).toEqual({ action: "none" });
    expect(ownerPreviewDecision({ pathname: "/glow", search: "?preview=1", signedIn: true })).toEqual({ action: "start", slug: "glow", location: "/glow" });
    expect(ownerPreviewDecision({ pathname: "/glow/book", search: "?service=x&preview=1", signedIn: true })).toEqual({ action: "start", slug: "glow", location: "/glow/book?service=x" });
    expect(ownerPreviewDecision({ pathname: "/glow/book", search: "", signedIn: true, previewCookie: "glow" })).toEqual({ action: "keep" });
    expect(ownerPreviewDecision({ pathname: "/other", search: "", signedIn: true, previewCookie: "glow" })).toEqual({ action: "none" }); // cookie is per slug
    expect(ownerPreviewDecision({ pathname: "/glow", search: "", signedIn: false, previewCookie: "glow" })).toEqual({ action: "none" }); // signed out: 301 again
    expect(ownerPreviewDecision({ pathname: "/dashboard", search: "?preview=1", signedIn: true })).toEqual({ action: "none" });
  });
});

describe("proxy.ts: owner preview on production", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  const run = async (url: string, cookie?: string) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "calvy.io");
    const { default: middleware } = await import("@/proxy");
    return middleware(new NextRequest(url, { headers: { host: "calvy.io", ...(cookie ? { cookie } : {}) } })) as Promise<Response>;
  };
  const SESSION = "__Secure-next-auth.session-token=abc";
  it("signed out: ?preview=1 is still the 301 to the subdomain (where it is a 404 until public)", async () => {
    const res = await run("https://calvy.io/glow?preview=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://glow.calvy.io/?preview=1");
  });
  it("signed in: ?preview=1 -> 302 to the clean path with a per-slug preview cookie", async () => {
    const res = await run("https://calvy.io/glow?preview=1", SESSION);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://calvy.io/glow");
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toContain(`${PREVIEW_COOKIE}=glow`);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Max-Age=3600/);
  });
  it("signed in with the cookie: calvy.io/glow/book is served on the path (no 301)", async () => {
    const res = await run("https://calvy.io/glow/book", `${SESSION}; ${PREVIEW_COOKIE}=glow`);
    expect(res.status).not.toBe(301);
    expect(res.headers.get("location")).toBeNull();
  });
  it("the cookie for one slug does not keep another business on the path", async () => {
    const res = await run("https://calvy.io/other-shop", `${SESSION}; ${PREVIEW_COOKIE}=glow`);
    expect(res.status).toBe(301);
  });
});
