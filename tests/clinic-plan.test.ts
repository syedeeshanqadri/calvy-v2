import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { effectiveFeeMinorIN, isIndiaClinic, loginCap, loginRoleDenial } from "@/lib/clinicPlan";
import { evaluateLimit } from "@/lib/limits";
import { PLAN_LIMITS } from "@/lib/planData";
import { indiaPlanBlock, planName } from "@/lib/subscriptions/rules";

const inClinic = { currency: "INR", packId: "CLINIC" };

describe("who is an India clinic", () => {
  it("needs both India and the Clinic pack", () => {
    expect(isIndiaClinic(inClinic)).toBe(true);
    expect(isIndiaClinic({ country: "IN", currency: "USD", packId: "CLINIC" })).toBe(true);
    expect(isIndiaClinic({ currency: "INR", packId: "SALON_SPA" })).toBe(false);
    expect(isIndiaClinic({ currency: "USD", packId: "CLINIC" })).toBe(false);
    expect(isIndiaClinic({ country: "US", currency: "INR", packId: "CLINIC" })).toBe(false);
    expect(isIndiaClinic({ currency: "INR" })).toBe(false);
  });
});

describe("the Rs 10 fee", () => {
  const free = PLAN_LIMITS.free, premium = PLAN_LIMITS.professional, business = PLAN_LIMITS.business;
  it("Free pays it for everyone, as before", () => {
    expect(effectiveFeeMinorIN(free, inClinic)).toBe(1000);
    expect(effectiveFeeMinorIN(free, { currency: "INR", packId: "OTHER" })).toBe(1000);
  });
  it("Premium pays it only as an India clinic; every other business keeps no fee (own gateway)", () => {
    expect(effectiveFeeMinorIN(premium, inClinic)).toBe(1000);
    expect(effectiveFeeMinorIN(premium, { currency: "INR", packId: "SALON_SPA" })).toBe(0);
    expect(effectiveFeeMinorIN(premium, { currency: "USD", packId: "CLINIC" })).toBe(0);
    expect(effectiveFeeMinorIN(business, inClinic)).toBe(0);
  });
  it("an admin can set the clinic fee to 0 and the clinic is back to no fee", () => {
    expect(effectiveFeeMinorIN({ ...premium, clinicPlatformFeeMinorIN: 0 }, inClinic)).toBe(0);
  });
});

describe("login caps per role", () => {
  it("Free 6 doctors + 1 reception, Premium 10 + 3", () => {
    expect([loginCap(PLAN_LIMITS.free, "DOCTOR"), loginCap(PLAN_LIMITS.free, "RECEPTION")]).toEqual([6, 1]);
    expect([loginCap(PLAN_LIMITS.professional, "DOCTOR"), loginCap(PLAN_LIMITS.professional, "RECEPTION")]).toEqual([10, 3]);
  });
  it("each role is counted on its own", () => {
    expect(loginRoleDenial(PLAN_LIMITS.free, "DOCTOR", 5)).toBeNull();
    expect(loginRoleDenial(PLAN_LIMITS.free, "DOCTOR", 6)).toMatchObject({ code: "LIMIT_REACHED", limit: 6 });
    expect(loginRoleDenial(PLAN_LIMITS.free, "RECEPTION", 0)).toBeNull();
    expect(loginRoleDenial(PLAN_LIMITS.free, "RECEPTION", 1)).toMatchObject({ code: "LIMIT_REACHED", limit: 1 });
  });
  it("0 means not available, -1 unlimited", () => {
    expect(loginRoleDenial({ maxDoctorLogins: 0, maxReceptionLogins: 0 }, "DOCTOR", 0)).toMatchObject({ code: "FEATURE_LOCKED" });
    expect(loginRoleDenial({ maxDoctorLogins: -1, maxReceptionLogins: -1 }, "RECEPTION", 999)).toBeNull();
  });
  it("evaluateLimit answers the new kinds with a 402", () => {
    expect(evaluateLimit(PLAN_LIMITS.free, "doctorLogin", 6)).toMatchObject({ status: 402, code: "LIMIT_REACHED" });
    expect(evaluateLimit(PLAN_LIMITS.free, "receptionLogin", 0)).toBeNull();
  });
  it("the ordinary team limit is untouched (international Free still has no team logins)", () => {
    expect(PLAN_LIMITS.free.maxTeamMembers).toBe(0);
    expect(evaluateLimit(PLAN_LIMITS.free, "team", 0)).toMatchObject({ code: "FEATURE_LOCKED" });
  });
});

describe("India plan names and the Business plan", () => {
  it("India sees Premium; everyone else and unknown callers see Pro", () => {
    expect(planName("professional", "INR")).toBe("Premium");
    expect(planName("professional", "USD")).toBe("Pro");
    expect(planName("professional")).toBe("Pro");
    expect(planName("professional", 1 as unknown as string)).toBe("Pro"); // a stray number (Array.map passes an index) is never read as a currency
    expect(planName("business", "INR")).toBe("Business");
  });
  it("Business is contact-sales for new India buyers, still fine for one already on it and for dollars", () => {
    expect(indiaPlanBlock("INR", "business", "professional")).toMatch(/contact/i);
    expect(indiaPlanBlock("INR", "business", "free")).toMatch(/contact/i);
    expect(indiaPlanBlock("INR", "business", "business")).toBeNull();
    expect(indiaPlanBlock("INR", "professional", "free")).toBeNull();
    expect(indiaPlanBlock("USD", "business", "free")).toBeNull();
  });
});

import { planName as clientPlanName, planNameIn } from "@/lib/planCopy";
describe("client-side plan names", () => {
  it("planNameIn shows Premium for rupee businesses only; planName stays Pro", () => {
    expect(planNameIn("professional", "INR")).toBe("Premium");
    expect(planNameIn("professional", "USD")).toBe("Pro");
    expect(planNameIn("business", "INR")).toBe("Business");
    expect(["professional"].map(clientPlanName)).toEqual(["Pro"]);
  });
});

describe("landsOnQueue", () => {
  it("only a Free India clinic on tokens opens on the queue", async () => {
    const { landsOnQueue } = await import("@/lib/clinicPlan");
    const base = { packId: "CLINIC", currency: "INR", bookingMode: "TOKEN", plan: "free" };
    expect(landsOnQueue(base)).toBe(true);
    expect(landsOnQueue({ ...base, plan: "professional" })).toBe(false);
    expect(landsOnQueue({ ...base, bookingMode: "SLOT" })).toBe(false);
    expect(landsOnQueue({ ...base, packId: "SALON_SPA" })).toBe(false);
    expect(landsOnQueue({ ...base, currency: "USD" })).toBe(false);
  });
});
