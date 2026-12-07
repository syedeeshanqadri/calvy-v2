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
type State = "live" | "unverified" | "unpublished" | "suspended" | "deleted";
const B = (o: { done?: boolean; suspended?: boolean; deleted?: boolean; botCheck?: string | null; verified?: boolean }): PublicSiteInput => ({
  onboardingCompletedAt: o.done === false ? null : done,
  suspendedAt: o.suspended ? verified : null,
  deletedAt: o.deleted ? verified : null,
  owner: { botCheck: o.botCheck ?? null, emailVerified: o.verified ? verified : null } as PublicSiteInput["owner"],
});
// A site is public only when onboarding is finished AND the owner's email is verified AND it is not suspended or deleted, on every sign-up path.
const CASES: { label: string; b: PublicSiteInput; state: State }[] = [
  { label: "verified owner (Google, code, link), finished", b: B({ verified: true }), state: "live" },
  { label: "turnstile owner, verified", b: B({ botCheck: "turnstile", verified: true }), state: "live" },
  { label: "fallback owner, verified", b: B({ botCheck: "fallback", verified: true }), state: "live" },
  { label: "turnstile owner, NOT verified (a normal sign-up)", b: B({ botCheck: "turnstile" }), state: "unverified" },
  { label: "no bot-check mark, NOT verified", b: B({}), state: "unverified" },
  { label: "fallback owner, NOT verified", b: B({ botCheck: "fallback" }), state: "unverified" },
  { label: "suspended", b: B({ suspended: true, verified: true }), state: "suspended" },
  { label: "suspended AND unverified (unverified wins: not visible at all)", b: B({ suspended: true, botCheck: "fallback" }), state: "unverified" },
  { label: "onboarding not finished, verified", b: B({ done: false, botCheck: "turnstile", verified: true }), state: "unpublished" },
  { label: "onboarding not finished AND unverified (unverified wins)", b: B({ done: false, botCheck: "turnstile" }), state: "unverified" },
  { label: "onboarding not finished AND suspended (unpublished wins: a 404, not the 'unavailable' page)", b: B({ done: false, suspended: true, verified: true }), state: "unpublished" },
  { label: "deleted (wins over everything)", b: B({ deleted: true, verified: true }), state: "deleted" },
  { label: "deleted AND unverified", b: B({ deleted: true }), state: "deleted" },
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

      // Visitors: an unverified, unpublished or deleted site is a real 404 from the layout; a suspended one passes the layout and the page shows "unavailable".
      expect(await layoutOutcome(c.b)).toBe(outcome === "not-found" ? "404" : "rendered");
      expect(outcome === "site").toBe(live);

      // The last onboarding screen says "You're live" exactly when visitors get the site.
      const screen = liveScreen(c.state);
      expect(screen.includes("You&#x27;re live")).toBe(live);
      expect(screen.includes("Almost live — verify your email to publish")).toBe(c.state === "unverified");
      expect(screen.includes('data-testid="live-verify"')).toBe(c.state === "unverified"); // the code box, on the same screen
      expect(screen.includes("goes live after verification")).toBe(c.state === "unverified");
      expect(screen.includes("Your site goes public when you finish setup")).toBe(c.state === "unpublished");
      // Only the owner's preview is offered while not public (never while live or suspended).
      expect(screen.includes('data-testid="owner-preview"')).toBe(c.state === "unverified" || c.state === "unpublished");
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
      expect(card.includes("Goes live after verification")).toBe(c.state === "unverified");
      expect(card.includes("Your site goes public when you finish setup")).toBe(c.state === "unpublished");
      expect((card.match(/<button[^>]*disabled=""/g) ?? []).length).toBe(live ? 0 : 5); // Copy link, Open page, WhatsApp, Copy embed, Copy URL
    });
  }

  it("the live screen has no QR code and no View-my-site address while unverified", () => {
    const held = liveScreen("unverified");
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
    expect(src("app/dashboard/layout.tsx")).toMatch(/publicSiteStatusFor\([\s\S]*site\?\.state === "unverified"/);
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

  for (const state of ["unpublished", "unverified"] as const) {
    const b = CASES.find((c) => c.state === state)!.b;
    it(`${state}: the signed-in owner sees the site with the "Preview — not public yet" bar (noindex)`, async () => {
      as({ id: "owner-1" });
      db.business.findUnique.mockResolvedValue({ ownerId: "owner-1", ...b });
      const out = await TenantLayout({ children: "CHILD" as never, params: Promise.resolve({ slug: `p-${state}` }) });
      const html = renderToStaticMarkup(out as never);
      expect(html).toContain("Preview — not public yet · ");
      expect(html).toContain(state === "unverified" ? "Verify your email to go live" : "Your site goes public when you finish setup");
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
  it("deleted: a 404 even for the signed-in owner (no preview)", async () => {
    as({ id: "owner-1" });
    expect(await layoutRender(B({ deleted: true }))).toBe("404");
  });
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
    // A normal sign-up: unverified (whatever the bot check) through the wizard and after it, until the code; then live.
    for (const botCheck of ["turnstile", "fallback", null]) {
      expect(publicSiteState(B({ done: false, botCheck }))).toBe("unverified");
      expect(publicSiteState(B({ done: true, botCheck }))).toBe("unverified");
      expect(publicSiteState(B({ done: true, botCheck, verified: true }))).toBe("live");
    }
    // Verified during the wizard (Pro path, or a Google sign-up): unpublished until the wizard is finished, then live.
    expect(publicSiteState(B({ done: false, verified: true }))).toBe("unpublished");
    expect(publicSiteState(B({ done: true, verified: true }))).toBe("live");
    // Suspension and lifting it.
    expect(publicSiteState(B({ suspended: true, verified: true }))).toBe("suspended");
    expect(publicSiteState(B({ suspended: false, verified: true }))).toBe("live");
    // An admin reset of onboarding (lib/admin/actions.ts) takes the site down again.
    expect(publicSiteState(B({ done: false, verified: true }))).toBe("unpublished");
    // Soft delete (not verified in time) and an admin restore.
    expect(publicSiteState(B({ deleted: true }))).toBe("deleted");
    expect(publicSiteState(B({ deleted: false }))).toBe("unverified");
  });
  it("the owner-facing copy is one line, the same everywhere", async () => {
    const { UNPUBLISHED_LINE, pendingLinkNote } = await import("@/lib/publicSite");
    expect(UNPUBLISHED_LINE).toBe("Your site goes public when you finish setup");
    for (const p of ["app/onboarding/OnboardingClient.tsx", "app/dashboard/layout.tsx", "app/onboarding/live/LiveScreen.tsx", "app/dashboard/booking-page/BookingPageClient.tsx", "app/[slug]/PreviewBar.tsx"]) {
      const s = readFileSync(p, "utf8");
      expect(s.includes("UNPUBLISHED_LINE") || s.includes("finish setup") || s.includes("previewBarNote"), p).toBe(true);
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
  it("publishing happens at whichever comes last, finishing onboarding or verifying; never before both", async () => {
    const { announceSiteLiveIfReady } = await import("@/lib/siteLiveEmail");
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: false, botCheck: "turnstile" })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(false); // neither
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, botCheck: "turnstile" })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(false); // finished, not verified: waits for the code
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, botCheck: "turnstile", verified: true })));
    expect(await announceSiteLiveIfReady({ userId: "owner-1" })).toBe(true); // the code: live now
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: false, verified: true })));
    expect(await announceSiteLiveIfReady({ userId: "owner-1" })).toBe(false); // verified first (Pro / Google): waits for setup
    db.business.findUnique.mockResolvedValueOnce(row(B({ done: true, verified: true })));
    expect(await announceSiteLiveIfReady({ businessId: "b1" })).toBe(true); // setup finished: live now
    expect(pub.notify).toHaveBeenCalledTimes(2);
    expect(pub.invalidateSitemap).toHaveBeenCalledTimes(2);
  });
});
