// Production listens on 0.0.0.0:3000 behind the proxy, so request.url carries that address. Every redirect must name a public one (bug of
// 2026-12-11: a customer who had just paid was sent to http://0.0.0.0:3000/booking/return).
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const { db, token } = vi.hoisted(() => ({
  db: { payment: { findUnique: vi.fn(async () => null) }, business: { findUnique: vi.fn(async () => null) }, user: { findUnique: vi.fn(async () => null) } },
  token: { value: null as Record<string, unknown> | null },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: async () => ({ ok: true }), clientIp: () => "1.1.1.1" }));
vi.mock("@/lib/customerSession", () => ({ getCustomer: async () => null }));
vi.mock("next-auth/jwt", () => ({ getToken: async () => token.value }));

import { publicOrigin } from "@/lib/publicUrl";

const ENV = { NEXT_PUBLIC_APP_URL: "https://calvy.io", NEXT_PUBLIC_ROOT_DOMAIN: "calvy.io" };
const INTERNAL = "0.0.0.0:3000";
const request = (path: string, init: { method?: string; host?: string } = {}) =>
  new NextRequest(`http://${INTERNAL}${path}`, { method: init.method ?? "GET", headers: { host: init.host ?? INTERNAL } });

beforeEach(() => {
  token.value = null;
  Object.assign(process.env, ENV, { NEXTAUTH_SECRET: "test" });
});

describe("publicOrigin", () => {
  it("uses the app URL for the internal address, unknown hosts and nonsense", () => {
    for (const h of [INTERNAL, "localhost:3000", "evil.example", "calvy.io.evil.example", "evil.example/calvy.io", "", null]) expect(publicOrigin(h, ENV), String(h)).toBe("https://calvy.io");
  });
  it("keeps our own addresses, without a port", () => {
    expect(publicOrigin("clinic.calvy.io", ENV)).toBe("https://clinic.calvy.io");
    expect(publicOrigin("www.calvy.io", ENV)).toBe("https://www.calvy.io");
    expect(publicOrigin("calvy.io:3000", ENV)).toBe("https://calvy.io");
  });
  it("keeps the port in development and CI, and the preview address on Vercel", () => {
    const local = { NEXT_PUBLIC_APP_URL: "http://localhost:3000", NEXT_PUBLIC_ROOT_DOMAIN: "localhost" };
    expect(publicOrigin("studio.localhost:3000", local)).toBe("http://studio.localhost:3000");
    expect(publicOrigin(INTERNAL, local)).toBe("http://localhost:3000");
    expect(publicOrigin("x.vercel.app", { VERCEL_ENV: "preview", VERCEL_URL: "x.vercel.app" })).toBe("https://x.vercel.app");
  });
  it("an empty app URL never throws", () => {
    expect(publicOrigin(INTERNAL, { NEXT_PUBLIC_APP_URL: "" })).toBe("http://localhost:3000");
  });
});

describe("every redirecting route, called on the internal address", () => {
  const cases: [string, string, "GET" | "POST", string][] = [
    ["payments/return", "/api/payments/return?order_id=calvy_a", "POST", "/booking/return?order_id=calvy_a"],
    ["payments/razorpay/return", "/api/payments/razorpay/return?order_id=calvy_a", "POST", "/booking/return?order_id=calvy_a"],
    ["subscriptions/return", "/api/subscriptions/return?subscription_id=calvy_sub_a", "POST", "/dashboard/billing"],
    ["auth/verify-email", "/api/auth/verify-email", "GET", "/login?error=invalid-token"],
    ["unsubscribe", "/api/unsubscribe?x=1", "GET", "/unsubscribe?x=1"],
    ["unsubscribe/onboarding", "/api/unsubscribe/onboarding?l=1", "GET", "/unsubscribe/onboarding?l=1"],
    ["customer/book-again", "/api/customer/book-again?business=x", "GET", "/account/login"],
    ["customer/follow-up", "/api/customer/follow-up?appointment=x", "GET", "/account/login"],
    ["customer/member-link/open", "/api/customer/member-link/open?business=x", "GET", "/account/login"],
  ];
  it.each(cases)("%s redirects to https://calvy.io", async (route, path, method, to) => {
    const mod = await import(`@/app/api/${route}/route`);
    const res = await mod[method](request(path, { method }));
    expect(res.headers.get("location")).toMatch(/^https:\/\/calvy\.io\//);
    expect(res.headers.get("location")).toContain(`https://calvy.io${to}`);
  });
});

describe("proxy redirects", () => {
  const run = async (path: string, init: { method?: string; host?: string } = {}) => {
    const proxy = (await import("@/proxy")).default as (r: NextRequest) => Promise<Response>;
    return (await proxy(request(path, init))).headers.get("location");
  };
  it("a gateway's POST back to a page", async () => {
    expect(await run("/booking/return?order_id=a", { method: "POST" })).toBe("https://calvy.io/booking/return?order_id=a");
    expect(await run("/dashboard/billing", { method: "POST" })).toBe("https://calvy.io/dashboard/billing");
  });
  it("sign-in needed, on the platform and on a business subdomain", async () => {
    expect(await run("/dashboard")).toBe("https://calvy.io/login?callbackUrl=%2Fdashboard");
    expect(await run("/booking/return?order_id=a", { method: "POST", host: "clinic.calvy.io" })).toBe("https://clinic.calvy.io/booking/return?order_id=a");
  });
  it("already signed in on the login page", async () => {
    token.value = { sub: "u1", email: "a@b.test" };
    expect(await run("/login")).toBe("https://calvy.io/dashboard");
  });
});

describe("no code builds a redirect from the request's own address", () => {
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
  it("route handlers and the proxy use lib/publicUrl", () => {
    for (const f of [...walk("app"), "proxy.ts"]) {
      const src = fs.readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/nextUrl\.origin\b(?!\)|\.length)(?![^\n]*location)|new URL\([^;\n]*,\s*(req|request)\.url\)/);
      if (/NextResponse\.redirect\(/.test(src) && f !== "proxy.ts") expect(src, f).toContain("@/lib/publicUrl");
    }
  });
});
