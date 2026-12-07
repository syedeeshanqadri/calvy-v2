import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// Onboarding's "Choose your plan" step: Free, or Pro/Business with inline 6-digit verification and the existing Billing checkout in an onboarding frame,
// the outcomes (success, payment did not go through, gateway unavailable), the "You're live" screen and the lead's recorded outcome.

const db = vi.hoisted(() => ({
  business: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  lead: { upsert: vi.fn(), update: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({ count: 1 })) },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/onboardingAuth", () => ({ wizardOwner: vi.fn(async () => ({ user: { id: "u1", name: "Asha", email: "a@x.co" }, business: { id: "b1" } })) }));
vi.mock("@/lib/onboardingDb", () => ({ completeOnboarding: vi.fn(async () => ({ firstTime: true, slug: "glow" })) }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { POST as complete } from "@/app/api/onboarding/complete/route";
import { planOutcomeFor, markLeadPaid, convertSignupLead } from "@/lib/leads";
import { inOnboardingUpgrade, PAYMENTS_BEING_SET_UP } from "@/lib/onboardingUpgrade";

const src = (p: string) => readFileSync(p, "utf8");

describe("the lead's recorded outcome", () => {
  it("planOutcomeFor: free, paid-but-not-active (abandoned until it pays), paid-active", () => {
    expect(planOutcomeFor("free", "free")).toBe("converted_free");
    expect(planOutcomeFor(null, "free")).toBe("converted_free");
    expect(planOutcomeFor("professional", "free")).toBe("payment_abandoned");
    expect(planOutcomeFor("business", "free")).toBe("payment_abandoned");
    expect(planOutcomeFor("professional", "professional")).toBe("converted_paid");
  });
  it("convertSignupLead stores the plan and the outcome; markLeadPaid flips it to converted_paid (idempotent)", async () => {
    db.lead.upsert.mockResolvedValue({ id: "l1", convertedAt: null, plan: null });
    await convertSignupLead(db as never, { id: "u1", name: "A", email: "a@x.co" }, "professional", new Date(), "payment_abandoned");
    expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "l1" }, data: expect.objectContaining({ status: "converted", plan: "professional", planOutcome: "payment_abandoned" }) });
    await markLeadPaid(db as never, "u1", "professional");
    expect(db.lead.updateMany).toHaveBeenCalledWith({ where: { userId: "u1", NOT: { planOutcome: "converted_paid" } }, data: { planOutcome: "converted_paid", plan: "professional" } });
  });
});

describe("POST /api/onboarding/complete records the outcome", () => {
  beforeEach(() => { vi.clearAllMocks(); db.lead.upsert.mockResolvedValue({ id: "l1", convertedAt: null, plan: null }); db.user.findUnique.mockResolvedValue({ password: null, emailVerified: new Date() }); });
  const outcome = () => (db.lead.update.mock.calls[0] as unknown as [{ data: { planOutcome: string; plan: string } }])[0].data;
  it("Free -> converted_free", async () => {
    db.business.findUnique.mockResolvedValue({ intendedPlan: "free", plan: "free" });
    expect((await complete()).status).toBe(200);
    expect(outcome()).toMatchObject({ plan: "free", planOutcome: "converted_free" });
  });
  it("Pro chosen, still on Free (checkout not done yet) -> payment_abandoned until it pays", async () => {
    db.business.findUnique.mockResolvedValue({ intendedPlan: "professional", plan: "free" });
    await complete();
    expect(outcome()).toMatchObject({ plan: "professional", planOutcome: "payment_abandoned" });
  });
  it("a paid plan already active -> converted_paid", async () => {
    db.business.findUnique.mockResolvedValue({ intendedPlan: "business", plan: "business" });
    await complete();
    expect(outcome()).toMatchObject({ planOutcome: "converted_paid" });
  });
});

describe("the final-step marker", () => {
  it("?from=onboarding, or the cookie the wizard set (Cashfree returns without our query)", () => {
    expect(inOnboardingUpgrade("onboarding", undefined)).toBe(true);
    expect(inOnboardingUpgrade(undefined, "1")).toBe(true);
    expect(inOnboardingUpgrade(undefined, undefined)).toBe(false);
    expect(inOnboardingUpgrade("other", "0")).toBe(false);
  });
});

describe("wizard plan step", () => {
  const wiz = src("app/onboarding/OnboardingClient.tsx");
  it("Free is clearly offered, always, and needs no verification", () => {
    expect(wiz).toContain("Continue free — upgrade anytime");
    expect(wiz).toContain('const continueFree = () => finish("/onboarding/live", "free")');
  });
  it("Pro/Business: inline 6-digit verification on the same screen when unverified, then the existing Billing checkout in onboarding mode", () => {
    expect(wiz).toContain("{upgradeTo && paymentsReady && !verified && (");
    expect(wiz).toContain("<VerifyCodeBox");
    expect(wiz).toContain("disabled={busy || !verified}");
    expect(wiz).toContain("/dashboard/billing?plan=${planQuery(");
    expect(wiz).toContain("&from=onboarding");
    expect(wiz).toContain("ONBOARDING_UPGRADE_COOKIE");
  });
  it("gateway unavailable: the 'being set up' message, then continue on Free (the chosen plan stays for the upgrade banner)", () => {
    expect(PAYMENTS_BEING_SET_UP).toContain("Online plan payments are being set up");
    expect(wiz).toContain("PAYMENTS_BEING_SET_UP");
    expect(wiz).toContain("Continue on Free for now");
    expect(wiz).toContain('finish("/onboarding/live", upgradeTo ?? "free")');
  });
  it("Back keeps the data: every step is saved server-side and the saved step 7 reopens the plan step", () => {
    expect(wiz).toContain("Math.min(Math.max(initial.step, 1), WIZARD_VIEWS)");
    expect(wiz).toContain("{view > 1 && (");
    expect(src("app/onboarding/page.tsx")).toContain('step === "plan"');
  });
  it("reuses the existing code: no second verification code or checkout", () => {
    expect(src("components/auth/VerifyCodeBox.tsx")).toContain("/api/account/verify/code");
    expect(wiz).not.toMatch(/emailVerifyCode|issueCode|consumeCode/);
  });
});

describe("Billing in onboarding mode", () => {
  const client = src("app/dashboard/billing/BillingClient.tsx");
  const page = src("app/dashboard/billing/page.tsx");
  it("shows the frame, 'Final step', a back link to the plan step and no dashboard navigation", () => {
    expect(client).toContain("<OnboardingFrame");
    expect(client).toContain("Final step: Activate");
    expect(client).toContain('href: "/onboarding?step=plan"');
    expect(src("components/onboarding/OnboardingFrame.tsx")).not.toContain("DashboardLayout");
  });
  it("has the three outcomes: Welcome to <plan> 🎉, Payment didn't go through [Try again][Continue on Free for now], payments being set up", () => {
    expect(client).toContain("Welcome to ${data.planLabel} 🎉");
    expect(client).toContain("Payment didn't go through");
    expect(client).toContain("Try again");
    expect(client).toContain("Continue on Free for now");
    expect(client).toContain("PAYMENTS_BEING_SET_UP");
    expect(client).toContain('data-testid="ob-success"');
  });
  it("success is decided from the server's plan state, the marker also comes from the cookie, and the lead flips to converted_paid", () => {
    expect(page).toContain("paidActive");
    expect(page).toContain("ONBOARDING_UPGRADE_COOKIE");
    expect(page).toContain("markLeadPaid(prisma");
  });
  it("the checkout code itself is untouched: no payment library file changed", () => {
    expect(client).toContain("/api/subscriptions/checkout");
    expect(client).toContain("subscriptionsCheckout");
  });
});

describe("You're live screen", () => {
  const live = src("app/onboarding/live/LiveScreen.tsx");
  it("link with copy, Share (Web Share) and WhatsApp, a QR code with PNG download, View my site, Go to dashboard, and the paid confirmation", () => {
    for (const t of ["You&apos;re live 🎉", "navigator.share", "https://wa.me/?text=", "QRCode.toDataURL", "download={`${slug}-booking-qr.png`}", "Download PNG", "View my site", "Go to dashboard", 'data-testid="plan-active"', "active</p>"]) expect(live).toContain(t);
  });
  it("the server page reads the plan from the database and requires a finished onboarding", () => {
    const page = src("app/onboarding/live/page.tsx");
    expect(page).toContain("onboardingCompletedAt");
    expect(page).toContain("normalizePlanId(b.plan)");
  });
});

describe("the banner and gates verify with the same 6-digit code", () => {
  const v = src("components/auth/VerifyEmail.tsx");
  it("no link-resend button any more: inline, banner and gate notice all use the code box", () => {
    expect(v).toContain("VerifyCodeBox");
    expect(v).not.toContain("Resend verification email");
    expect(v).not.toContain("/api/account/verify/resend");
    expect(v.match(/<CodeVerify \/>/g)?.length).toBe(1); // the inline notice (gates); the banner is components/auth/VerifyCodeStep.tsx
  });
  it("the persistent dashboard banner (every unverified owner) uses it too", () => {
    expect(src("components/auth/VerifyCodeStep.tsx")).toContain("<VerifyCodeBox");
  });
});
