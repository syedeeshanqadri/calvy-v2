import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

// Step 9: the onboarding wizard. Slug rules, per-step validation, resume, and the "business is live" email once.

const db = vi.hoisted(() => ({
  business: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify }));
vi.mock("@/lib/createBusiness", () => ({ createBusinessForUser: vi.fn() }));

import { validateSlug } from "@/lib/slugs";
import { clampStep, currencyFor, detectCountry, detectRegion, groupForCountry, HOURS_PRESETS, resumeStep, stepSchemas, SKIPPABLE, STEPS } from "@/lib/onboarding";
import { checkSlug, completeOnboarding, loadWizardState, saveStep, SlugTakenError } from "@/lib/onboardingDb";

beforeEach(() => vi.clearAllMocks());

describe("slug validation", () => {
  it("accepts a clean slug and lowercases it", () => {
    expect(validateSlug("Glow-Salon")).toEqual({ ok: true, slug: "glow-salon" });
  });
  it.each([["ab"], ["-glow"], ["glow-"], ["gl--ow"], ["glow salon"], ["glow_salon"], ["a".repeat(41)]])("rejects %s", (s) => {
    expect(validateSlug(s).ok).toBe(false);
  });
  it.each([["admin"], ["api"], ["dashboard"], ["www"], ["onboarding"], ["login"], ["Signup"]])("blocks the reserved word %s", (s) => {
    const r = validateSlug(s);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/reserved/);
  });
  it("the basics step refuses a bad slug server-side", () => {
    const base = { name: "Glow", country: "GB", slug: "admin" };
    expect(stepSchemas.basics.safeParse(base).success).toBe(false);
    expect(stepSchemas.basics.safeParse({ ...base, slug: "glow" }).success).toBe(true);
  });
});

describe("slug uniqueness", () => {
  it("a slug owned by another business is unavailable; your own current slug is fine", async () => {
    db.business.findUnique.mockResolvedValue({ id: "other" });
    expect((await checkSlug("glow", "me")).ok).toBe(false);
    db.business.findUnique.mockResolvedValue({ id: "me" });
    expect((await checkSlug("glow", "me")).ok).toBe(true);
    db.business.findUnique.mockResolvedValue(null);
    expect((await checkSlug("glow", "me")).ok).toBe(true);
  });
  it("is enforced by the database: a concurrent claim (P2002) becomes SlugTakenError", async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5" });
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({ business: { findUniqueOrThrow: vi.fn(async () => ({ onboardingStep: 1, packId: "OTHER" })), update: vi.fn(async () => { throw p2002; }) } }));
    await expect(saveStep("b1", "basics", { name: "Glow", slug: "glow", country: "GB" } as never)).rejects.toBeInstanceOf(SlugTakenError);
  });
});

describe("step helpers", () => {
  it("detects India from the timezone, everything else is International", () => {
    expect(detectRegion("Asia/Kolkata")).toBe("IN");
    expect(detectRegion("Europe/London", "en-GB")).toBe("INTL");
    expect(detectRegion("UTC", "en-IN")).toBe("IN");
    expect(currencyFor("IN")).toBe("INR");
    expect(currencyFor("INTL", "GB")).toBe("GBP");
    expect(currencyFor("INTL", "IN")).toBe("USD");
  });
  it("basics: phone is required in India, optional elsewhere; the timezone is optional (detected in the background)", () => {
    const base = { name: "Glow", slug: "glow" };
    expect(stepSchemas.basics.safeParse({ ...base, country: "IN" }).success).toBe(false);
    expect(stepSchemas.basics.safeParse({ ...base, country: "IN", phone: "+91 98765 43210" }).success).toBe(true);
    expect(stepSchemas.basics.safeParse({ ...base, country: "GB" }).success).toBe(true);
    expect(stepSchemas.basics.safeParse({ ...base, country: "XX" }).success).toBe(false);
    expect(stepSchemas.basics.safeParse({ ...base, country: "GB", timezone: "Not/AZone" }).success).toBe(false);
  });
  it("detects the country from the device and keeps it inside the supported list", () => {
    expect(detectCountry("Asia/Kolkata")).toBe("IN");
    expect(detectCountry("Europe/London")).toBe("GB");
    expect(detectCountry("Australia/Sydney")).toBe("AU");
    expect(detectCountry("America/New_York")).toBe("US");
    expect(detectCountry("Atlantic/Reykjavik", "en-NZ")).toBe("NZ");
    expect(detectCountry(undefined, undefined)).toBe("US");
    expect(groupForCountry("IN")).toBe("IN");
    expect(groupForCountry("GB")).toBe("INTL");
  });
  it("hours need at least one open day and a closing time after opening", () => {
    const closed = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { enabled: false, start: "09:00", end: "18:00" }]));
    expect(stepSchemas.hours.safeParse({ hours: closed }).success).toBe(false);
    expect(stepSchemas.hours.safeParse({ hours: HOURS_PRESETS[0].hours }).success).toBe(true);
    const bad = { ...HOURS_PRESETS[0].hours, "1": { enabled: true, start: "18:00", end: "09:00" } };
    expect(stepSchemas.hours.safeParse({ hours: bad }).success).toBe(false);
  });
  it("name, basics, type, services and done cannot all be skipped: only the sensible ones can", () => {
    expect(SKIPPABLE.has("basics")).toBe(false);
    expect(SKIPPABLE.has("type")).toBe(false);
    expect(SKIPPABLE.has("hours")).toBe(true);
    expect(STEPS).toHaveLength(7);
    expect(STEPS).not.toContain("region");
  });
});

describe("wizard resume", () => {
  it("opens at the saved step, clamped to 1..7", () => {
    expect(resumeStep(5)).toBe(5);
    expect(resumeStep(0)).toBe(1);
    expect(resumeStep(99)).toBe(7);
    expect(clampStep("abc")).toBe(1);
  });
  it("loadWizardState returns the saved step and the saved values", async () => {
    db.business.findUniqueOrThrow.mockResolvedValue({
      onboardingStep: 5, onboardingCompletedAt: null, region: "IN", currency: "INR", packId: "SALON_SPA", name: "Glow", slug: "glow",
      timezone: "Asia/Kolkata", phone: null, address: null, bookingMode: "SLOT", intendedPlan: null, availabilityJson: "{}",
      services: [{ id: "s1", name: "Haircut", duration: 30, price: 500 }],
    });
    const s = await loadWizardState("b1");
    expect(s).toMatchObject({ step: 5, completed: false, region: "IN", packId: "SALON_SPA", slug: "glow", intendedPlan: "free" });
    expect(s.services).toEqual([{ id: "s1", name: "Haircut", duration: 30, price: 500 }]);
  });
});

describe("business-live email", () => {
  it("is queued once at completion, never again on a repeat or double click", async () => {
    db.business.findUniqueOrThrow.mockResolvedValue({ name: "Glow", slug: "glow", businessType: "salon", packId: "SALON_SPA" });
    db.business.update.mockResolvedValue({});
    const owner = { name: "Asha Rao", email: "asha@glow.test" };
    // lib/siteLiveEmail.ts reads the business and its owner back: a completed, public site (owner verified, e.g. a Google sign-up).
    db.business.findUnique.mockResolvedValue({ id: "b1", name: "Glow", slug: "glow", onboardingCompletedAt: new Date(), suspendedAt: null, owner: { botCheck: null, emailVerified: new Date(), name: "Asha Rao", email: "asha@glow.test" } });

    db.business.updateMany.mockResolvedValueOnce({ count: 1 });
    expect((await completeOnboarding("b1", owner)).firstTime).toBe(true);
    db.business.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await completeOnboarding("b1", owner)).firstTime).toBe(false);
    db.business.updateMany.mockResolvedValueOnce({ count: 0 });
    await completeOnboarding("b1", owner);

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ event: "business.live", template: "business_live", recipient: "asha@glow.test", businessId: "b1" });
    // The claim only succeeds while onboardingCompletedAt is still null.
    expect(db.business.updateMany.mock.calls[0][0].where).toEqual({ id: "b1", onboardingCompletedAt: null });
  });
  it("is NOT sent while the owner's email is unverified (any sign-up path): it goes out when the email is verified", async () => {
    db.business.findUniqueOrThrow.mockResolvedValue({ name: "Glow", slug: "glow", businessType: "salon", packId: "SALON_SPA" });
    db.business.update.mockResolvedValue({});
    db.business.updateMany.mockResolvedValueOnce({ count: 1 });
    const row = { id: "b1", name: "Glow", slug: "glow", onboardingCompletedAt: new Date(), suspendedAt: null, owner: { botCheck: "turnstile", emailVerified: null as Date | null, name: "Asha Rao", email: "asha@glow.test" } };
    db.business.findUnique.mockResolvedValue(row);
    expect((await completeOnboarding("b1", { name: "Asha Rao", email: "asha@glow.test" })).firstTime).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    // The code is entered: the same helper the verification routes call now sends it.
    const { announceSiteLiveIfReady } = await import("@/lib/siteLiveEmail");
    db.business.findUnique.mockResolvedValue({ ...row, owner: { ...row.owner, emailVerified: new Date() } });
    expect(await announceSiteLiveIfReady({ userId: "u1" })).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ event: "business.live", recipient: "asha@glow.test", businessId: "b1" });
  });
  it("the welcome email no longer carries the live email", async () => {
    const { ownerWelcome, ownerLive } = await import("@/lib/notifications/business");
    const info = { businessId: "b1", slug: "glow", businessName: "Glow", ownerName: "Asha", ownerEmail: "a@x.test" };
    expect(ownerWelcome(info).event).toBe("account.created");
    expect(ownerLive(info).event).toBe("business.live");
  });
});
