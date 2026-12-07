import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// ONE source of truth for "is the site public" (lib/publicSite.ts). The tenant layout (what visitors get) and every screen that tells the owner
// "live" (the last onboarding screen, the dashboard share card, the verify banner, the "is live" email, the sitemap) must agree, in every state.

const db = vi.hoisted(() => ({ business: { findUnique: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "unauthenticated", update: async () => null }) }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/dashboard/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: unknown }) => children }));

import { publicSiteState, isPubliclyLive, visitorOutcome, type PublicSiteInput } from "@/lib/publicSite";
import TenantLayout from "@/app/[slug]/layout";
import LiveScreen from "@/app/onboarding/live/LiveScreen";
import { BookingPageClient } from "@/app/dashboard/booking-page/BookingPageClient";

const verified = new Date("2026-12-01T00:00:00Z");
const CASES: { label: string; b: PublicSiteInput; state: "live" | "held" | "suspended" }[] = [
  { label: "turnstile owner, unverified", b: { suspendedAt: null, owner: { botCheck: "turnstile", emailVerified: null } }, state: "live" },
  { label: "no bot-check mark (Google / older / no keys), unverified", b: { suspendedAt: null, owner: { botCheck: null, emailVerified: null } }, state: "live" },
  { label: "fallback owner, verified", b: { suspendedAt: null, owner: { botCheck: "fallback", emailVerified: verified } }, state: "live" },
  { label: "fallback owner, NOT verified", b: { suspendedAt: null, owner: { botCheck: "fallback", emailVerified: null } }, state: "held" },
  { label: "suspended", b: { suspendedAt: verified, owner: { botCheck: null, emailVerified: verified } }, state: "suspended" },
  { label: "suspended AND held (held wins: not visible at all)", b: { suspendedAt: verified, owner: { botCheck: "fallback", emailVerified: null } }, state: "held" },
];

const layoutOutcome = async (b: PublicSiteInput | null): Promise<"rendered" | "404"> => {
  db.business.findUnique.mockResolvedValue(b);
  try {
    await TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug: `s-${Math.random().toString(36).slice(2)}` }) });
    return "rendered";
  } catch (e) {
    if ((e as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;404") return "404";
    throw e;
  }
};
const liveScreen = (state: "live" | "held" | "suspended") =>
  renderToStaticMarkup(createElement(LiveScreen, { name: "Glow", slug: "glow", paidPlanName: null, siteState: state, email: "asha@glow.test" }));
const shareCard = (state: "live" | "held" | "suspended") =>
  renderToStaticMarkup(createElement(BookingPageClient, { bookingUrl: "https://glow.calvy.io/book", initialBusinessName: "Glow", initialColor: "#0284c7", initialDescription: "", currency: "INR", services: [], siteState: state }));

describe("publicSiteState", () => {
  for (const c of CASES) it(`${c.label} -> ${c.state}`, () => expect(publicSiteState(c.b)).toBe(c.state));
  it("a missing business is never live and is a 404", () => expect(visitorOutcome(null)).toBe("not-found"));
});

describe("the public site and the owner's screens can't disagree", () => {
  beforeEach(() => db.business.findUnique.mockReset());

  for (const c of CASES) {
    it(`${c.label}: visitors, "You're live" and the share card tell the same story`, async () => {
      const live = isPubliclyLive(c.b);
      const outcome = visitorOutcome(c.b);

      // Visitors: a held site is a real 404 from the layout; a suspended one passes the layout and the page shows "unavailable".
      expect(await layoutOutcome(c.b)).toBe(outcome === "not-found" ? "404" : "rendered");
      expect(outcome === "site").toBe(live);

      // The last onboarding screen says "You're live" exactly when visitors get the site.
      const screen = liveScreen(c.state);
      expect(screen.includes("You&#x27;re live")).toBe(live);
      expect(screen.includes("Almost live — verify your email to publish")).toBe(c.state === "held");
      expect(screen.includes('data-testid="live-verify"')).toBe(c.state === "held"); // the code box, on the same screen
      expect(screen.includes("goes live after verification")).toBe(c.state === "held");
      expect(screen.includes('data-testid="link-pending"')).toBe(!live);
      // Every share action is disabled unless live; "Go to dashboard" always works.
      const disabledButtons = (screen.match(/<button[^>]*disabled=""/g) ?? []).length;
      expect(disabledButtons).toBe(live ? 0 : 2); // Copy, Share
      const off = (re: RegExp) => re.test(screen);
      expect(off(/data-testid="booking-link" aria-disabled="true"/)).toBe(!live);
      expect(off(/aria-disabled="true"[^>]*>(<svg(?:(?!<\/svg>)[\s\S])*<\/svg>)?WhatsApp/)).toBe(!live);
      expect(off(/aria-disabled="true"[^>]*>(<svg(?:(?!<\/svg>)[\s\S])*<\/svg>)?View my site/)).toBe(!live);
      if (!live) expect(off(/aria-disabled="true"[^>]*>(<svg(?:(?!<\/svg>)[\s\S])*<\/svg>)?Download PNG/)).toBe(true); // when live it waits only for the QR image
      expect(screen).toContain('href="/dashboard"');
      expect(screen.includes("https://wa.me/")).toBe(live);

      // The dashboard share card follows the same rule.
      const card = shareCard(c.state);
      expect(card.includes('data-testid="share-link-pending"')).toBe(!live);
      expect(card.includes("Goes live after verification")).toBe(c.state === "held");
      expect((card.match(/<button[^>]*disabled=""/g) ?? []).length).toBe(live ? 0 : 5); // Copy link, Open page, WhatsApp, Copy embed, Copy URL
    });
  }

  it("the live screen has no QR code and no View-my-site address while held", () => {
    const held = liveScreen("held");
    expect(held).not.toContain('data-testid="qr"');
    expect(held).not.toMatch(/<a[^>]*href="https:\/\/glow\.calvy\.io"[^>]*>.*View my site/);
  });
});

describe("wiring: every 'live' decision goes through lib/publicSite.ts", () => {
  const src = (p: string) => readFileSync(p, "utf8");
  it("the tenant layout and pages decide with visitorOutcome", () => {
    expect(src("app/[slug]/layout.tsx")).toContain('visitorOutcome(row) !== "not-found"');
    expect(src("app/[slug]/page.tsx")).toContain('visitorOutcome(business) === "unavailable"');
    expect(src("app/[slug]/book/page.tsx")).toContain('visitorOutcome(business) === "unavailable"');
  });
  it("the owner's screens, the banner, the live email and the sitemap ask the same function", () => {
    expect(src("app/onboarding/live/page.tsx")).toContain("publicSiteStatusFor(");
    expect(src("app/dashboard/booking-page/page.tsx")).toContain("publicSiteStatusFor(");
    expect(src("app/dashboard/layout.tsx")).toMatch(/publicSiteStatusFor\([\s\S]*site\?\.state === "held"/);
    expect(src("lib/siteLiveEmail.ts")).toContain("isPubliclyLive(b)");
    expect(src("lib/onboardingDb.ts")).toContain("announceSiteLiveIfReady({ businessId })");
    expect(src("lib/sitemapData.ts")).toContain("rows.filter(isPubliclyLive)");
  });
  it("no screen decides 'live' on its own (no direct isHeldOffline / suspendedAt checks)", () => {
    for (const p of ["app/[slug]/layout.tsx", "app/[slug]/page.tsx", "app/[slug]/book/page.tsx", "app/onboarding/live/page.tsx", "app/onboarding/live/LiveScreen.tsx", "app/dashboard/booking-page/page.tsx", "app/dashboard/booking-page/BookingPageClient.tsx", "app/dashboard/layout.tsx", "app/sitemap.ts", "lib/sitemapData.ts", "lib/siteLiveEmail.ts"]) {
      const s = src(p);
      expect(s, p).not.toContain("isHeldOffline");
      expect(s, p).not.toMatch(/business\.suspendedAt\)|\.suspendedAt \?|if \(b(iz)?\.suspendedAt/);
    }
  });
  it("every place that verifies an owner's email announces the site once it is live", () => {
    for (const p of ["app/api/account/verify/code/route.ts", "app/api/auth/verify-email/route.ts", "app/api/auth/reset-password/route.ts", "lib/ownerTakeover.ts", "lib/auth.ts"]) {
      expect(src(p), p).toContain("announceSiteLiveIfReady(");
    }
  });
});
