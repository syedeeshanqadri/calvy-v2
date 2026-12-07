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
const sess = vi.hoisted(() => ({ getSession: vi.fn(async () => null as unknown) }));
vi.mock("@/lib/requestCache", () => sess);
const pub = vi.hoisted(() => ({ notify: vi.fn(async () => undefined), invalidateSitemap: vi.fn() }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: pub.notify }));
vi.mock("@/lib/sitemapData", () => ({ invalidateSitemap: pub.invalidateSitemap }));

import { publicSiteState, isPubliclyLive, visitorOutcome, type PublicSiteInput } from "@/lib/publicSite";
import TenantLayout from "@/app/[slug]/layout";
import LiveScreen from "@/app/onboarding/live/LiveScreen";
import { BookingPageClient } from "@/app/dashboard/booking-page/BookingPageClient";

const verified = new Date("2026-12-01T00:00:00Z");
const done = new Date("2026-11-30T00:00:00Z");
type State = "live" | "held" | "unpublished" | "suspended";
const B = (o: { done?: boolean; suspended?: boolean; botCheck?: string | null; verified?: boolean }): PublicSiteInput => ({
  onboardingCompletedAt: o.done === false ? null : done,
  suspendedAt: o.suspended ? verified : null,
  owner: { botCheck: o.botCheck ?? null, emailVerified: o.verified ? verified : null },
});
const CASES: { label: string; b: PublicSiteInput; state: State }[] = [
  { label: "turnstile owner, unverified", b: B({ botCheck: "turnstile" }), state: "live" },
  { label: "no bot-check mark (Google / older / no keys), unverified", b: B({}), state: "live" },
  { label: "fallback owner, verified", b: B({ botCheck: "fallback", verified: true }), state: "live" },
  { label: "fallback owner, NOT verified", b: B({ botCheck: "fallback" }), state: "held" },
  { label: "suspended", b: B({ suspended: true, verified: true }), state: "suspended" },
  { label: "suspended AND held (held wins: not visible at all)", b: B({ suspended: true, botCheck: "fallback" }), state: "held" },
  { label: "onboarding not finished", b: B({ done: false, botCheck: "turnstile", verified: true }), state: "unpublished" },
  { label: "onboarding not finished AND held (held wins)", b: B({ done: false, botCheck: "fallback" }), state: "held" },
  { label: "onboarding not finished AND suspended (unpublished wins: a 404, not the 'unavailable' page)", b: B({ done: false, suspended: true, verified: true }), state: "unpublished" },
];

const layoutRender = async (b: PublicSiteInput | null): Promise<"rendered" | "preview" | "404"> => {
  db.business.findUnique.mockResolvedValue(b ? { ownerId: "owner-1", ...b } : null);
  try {
    const out = await TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug: `s-${Math.random().toString(36).slice(2)}` }) });
    return renderToStaticMarkup(out as never).includes('data-testid="preview-bar"') ? "preview" : "rendered";
  } catch (e) {
    if ((e as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;404") return "404";
    throw e;
  }
};
const layoutOutcome = layoutRender;
const liveScreen = (state: State) =>
  renderToStaticMarkup(createElement(LiveScreen, { name: "Glow", slug: "glow", paidPlanName: null, siteState: state, email: "asha@glow.test" }));
const shareCard = (state: State) =>
  renderToStaticMarkup(createElement(BookingPageClient, { bookingUrl: "https://glow.calvy.io/book", initialBusinessName: "Glow", initialColor: "#0284c7", initialDescription: "", currency: "INR", services: [], siteState: state }));

describe("publicSiteState", () => {
  for (const c of CASES) it(`${c.label} -> ${c.state}`, () => expect(publicSiteState(c.b)).toBe(c.state));
  it("a missing business is never live and is a 404", () => expect(visitorOutcome(null)).toBe("not-found"));
});

describe("the public site and the owner's screens can't disagree", () => {
  beforeEach(() => { db.business.findUnique.mockReset(); sess.getSession.mockResolvedValue(null); });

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
      expect(screen.includes("Your site goes public when you finish setup")).toBe(c.state === "unpublished");
      // Only the owner's preview is offered while not public (never while live or suspended).
      expect(screen.includes('data-testid="owner-preview"')).toBe(c.state === "held" || c.state === "unpublished");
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
      expect(card.includes("Your site goes public when you finish setup")).toBe(c.state === "unpublished");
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

describe("owner preview of a site that is not public yet (app/[slug]/layout.tsx)", () => {
  beforeEach(() => { db.business.findUnique.mockReset(); sess.getSession.mockReset(); });
  const as = (user: { id: string; kind?: string } | null) => sess.getSession.mockResolvedValue(user ? { user } : null);

  for (const state of ["unpublished", "held"] as const) {
    const b = CASES.find((c) => c.state === state)!.b;
    it(`${state}: the signed-in owner sees the site with the "Preview — not public yet" bar (noindex)`, async () => {
      as({ id: "owner-1" });
      db.business.findUnique.mockResolvedValue({ ownerId: "owner-1", ...b });
      const out = await TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug: `p-${state}` }) });
      const html = renderToStaticMarkup(out as never);
      expect(html).toContain("Preview — not public yet.");
      expect(html).toContain('content="noindex, nofollow"');
      expect(html).toContain(`data-site-state="${state}"`);
      expect(html).toContain("CHILD");
    });
    it(`${state}: a visitor, another business owner and a customer get the 404`, async () => {
      for (const who of [null, { id: "someone-else" }, { id: "owner-1", kind: "customer" }]) {
        as(who);
        expect(await layoutRender(b), JSON.stringify(who)).toBe("404");
      }
    });
  }
  it("a live site never looks at the session and has no preview bar", async () => {
    as({ id: "owner-1" });
    expect(await layoutRender(CASES[0].b)).toBe("rendered");
    expect(sess.getSession).not.toHaveBeenCalled();
  });
  it("an unknown slug is a 404 even for a signed-in user", async () => {
    as({ id: "owner-1" });
    expect(await layoutRender(null)).toBe("404");
  });
});

describe("state transitions", () => {
  it("every step from sign-up to public, in order", () => {
    // Fresh sign-up, wizard not finished -> unpublished; finishing it -> live (the moment it is published).
    expect(publicSiteState(B({ done: false, botCheck: "turnstile" }))).toBe("unpublished");
    expect(publicSiteState(B({ done: true, botCheck: "turnstile" }))).toBe("live");
    // Fallback sign-up: held throughout the wizard and after it, until the code; then live.
    expect(publicSiteState(B({ done: false, botCheck: "fallback" }))).toBe("held");
    expect(publicSiteState(B({ done: true, botCheck: "fallback" }))).toBe("held");
    expect(publicSiteState(B({ done: true, botCheck: "fallback", verified: true }))).toBe("live");
    // Verified during the wizard (Pro path): still unpublished until the wizard is finished.
    expect(publicSiteState(B({ done: false, botCheck: "fallback", verified: true }))).toBe("unpublished");
    // Suspension and lifting it.
    expect(publicSiteState(B({ suspended: true }))).toBe("suspended");
    expect(publicSiteState(B({ suspended: false }))).toBe("live");
    // An admin reset of onboarding (lib/admin/actions.ts) takes the site down again.
    expect(publicSiteState(B({ done: false }))).toBe("unpublished");
  });
  it("the owner-facing copy is one line, the same everywhere", async () => {
    const { UNPUBLISHED_LINE, pendingLinkNote } = await import("@/lib/publicSite");
    expect(UNPUBLISHED_LINE).toBe("Your site goes public when you finish setup");
    for (const p of ["app/onboarding/OnboardingClient.tsx", "app/dashboard/layout.tsx", "app/onboarding/live/LiveScreen.tsx", "app/dashboard/booking-page/BookingPageClient.tsx", "app/[slug]/PreviewBar.tsx"]) {
      const s = readFileSync(p, "utf8");
      expect(s.includes("UNPUBLISHED_LINE") || s.includes("finish setup"), p).toBe(true);
    }
    expect(pendingLinkNote("live")).toBe("");
  });
  it("the wizard and the dashboard both offer [Finish setup] back to the saved step", () => {
    const wiz = readFileSync("app/onboarding/OnboardingClient.tsx", "utf8");
    expect(wiz).toMatch(/view < savedView && \([\s\S]*?setView\(savedView\)[\s\S]*?Finish setup/);
    expect(wiz).toContain("const savedView = Math.min(Math.max(st.step, 1), WIZARD_VIEWS)");
    const dash = readFileSync("app/dashboard/layout.tsx", "utf8");
    expect(dash).toMatch(/unpublished = site\?\.state === "unpublished"/);
    expect(dash).toMatch(/isOwnerHere && <Link href="\/onboarding"[^>]*>Finish setup/);
  });
});

describe("publishing: announceSiteLiveIfReady sends the live email and refreshes the sitemap only when the site is live", () => {
  beforeEach(() => { db.business.findUnique.mockReset(); pub.notify.mockClear(); pub.invalidateSitemap.mockClear(); });
  const row = (b: PublicSiteInput) => ({ id: "b1", name: "Glow", slug: "glow", ...b, owner: { ...b.owner, name: "Asha", email: "delivered@resend.dev" } });
  for (const c of CASES) {
    it(`${c.label}: ${c.state === "live" ? "published" : "nothing sent"}`, async () => {
      const { announceSiteLiveIfReady } = await import("@/lib/siteLiveEmail");
      db.business.findUnique.mockResolvedValue(row(c.b));
      const sent = await announceSiteLiveIfReady({ businessId: "b1" });
      expect(sent).toBe(c.state === "live");
      expect(pub.notify).toHaveBeenCalledTimes(c.state === "live" ? 1 : 0);
      expect(pub.invalidateSitemap).toHaveBeenCalledTimes(c.state === "live" ? 1 : 0);
      // The query carries onboardingCompletedAt (part of the one rule), so "unpublished" can never be read as live.
      expect(db.business.findUnique.mock.calls[0][0].select.onboardingCompletedAt).toBe(true);
    });
  }
  it("finishing onboarding publishes: unpublished -> (complete) -> live email + sitemap; a held owner still needs the code first", async () => {
    const { announceSiteLiveIfReady } = await import("@/lib/siteLiveEmail");
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: false, botCheck: "turnstile" })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(false);
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, botCheck: "turnstile" })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(true);
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, botCheck: "fallback" })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(false); // held: waits for the code
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, botCheck: "fallback", verified: true })));
    expect(await announceSiteLiveIfReady({ userId: "owner-1" })).toBe(true); // the code: live now
    expect(pub.notify).toHaveBeenCalledTimes(2);
    expect(pub.invalidateSitemap).toHaveBeenCalledTimes(2);
  });
});
