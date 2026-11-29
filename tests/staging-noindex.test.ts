import { describe, it, expect, vi, afterEach } from "vitest";

const hdrs = vi.hoisted(() => ({ host: "calvy.io" as string | null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(hdrs.host ? { host: hdrs.host } : {}) }));

import { canonicalSiteUrl, isVercelHost, SITE_URL } from "@/lib/site";
import robots from "@/app/robots";
import nextConfig, { NOINDEX_HOST } from "../next.config.mjs";

afterEach(() => { hdrs.host = "calvy.io"; });

describe("staging (*.vercel.app) is never indexed", () => {
  it("canonical base is calvy.io even when the deployment's own URL is a vercel.app address", () => {
    expect(canonicalSiteUrl({ NEXT_PUBLIC_APP_URL: "https://calvy-v2.vercel.app" })).toBe("https://calvy.io");
    expect(canonicalSiteUrl({ SITE_URL: "https://calvy-v2-git-x-team.vercel.app/" })).toBe("https://calvy.io");
    expect(canonicalSiteUrl({ NEXT_PUBLIC_APP_URL: "https://calvy.io/" })).toBe("https://calvy.io");
    expect(canonicalSiteUrl({ SITE_URL: "https://calvy.io", NEXT_PUBLIC_APP_URL: "https://calvy-v2.vercel.app" })).toBe("https://calvy.io");
    expect(canonicalSiteUrl({})).toBe("https://calvy.io");
  });
  it("host test", () => {
    expect(isVercelHost("calvy-v2.vercel.app")).toBe(true);
    expect(isVercelHost("calvy-v2-abc-team.vercel.app:443")).toBe(true);
    for (const h of ["calvy.io", "www.calvy.io", "clinic.calvy.io", "notvercel.app.evil.io", null, ""]) expect(isVercelHost(h)).toBe(false);
  });
  it("robots.txt disallows everything on *.vercel.app and lists the sitemap only on the real domain", async () => {
    hdrs.host = "calvy-v2.vercel.app";
    expect(await robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    hdrs.host = "calvy.io";
    const r = await robots();
    expect(r.sitemap).toBe(`${SITE_URL}/sitemap.xml`); // SITE_URL follows the environment (localhost in CI, calvy.io in production)
    expect(JSON.stringify(r.rules)).toContain('"allow":"/"');
  });
  it("every response on a *.vercel.app host carries X-Robots-Tag: noindex, nofollow, and no other host does", async () => {
    const rules = await nextConfig.headers!();
    const rule = rules.find((r) => r.headers.some((h) => h.key === "X-Robots-Tag"))!;
    expect(rule.headers).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow" }]);
    expect(rule.source).toBe("/:path*");
    const re = new RegExp(`^${(rule.has as { value: string }[])[0].value}$`);
    expect(NOINDEX_HOST).toBe((rule.has as { value: string }[])[0].value);
    for (const h of ["calvy-v2.vercel.app", "calvy-v2-git-branch-team.vercel.app"]) expect(re.test(h)).toBe(true);
    for (const h of ["calvy.io", "www.calvy.io", "clinic.calvy.io", "vercel.app.evil.com"]) expect(re.test(h)).toBe(false);
  });
});
