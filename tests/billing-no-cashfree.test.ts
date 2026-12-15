import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import { NextRequest } from "next/server";

const { db } = vi.hoisted(() => ({ db: { business: { findUnique: vi.fn(async () => ({ currency: "INR" })) }, subscription: { findUnique: vi.fn() }, appSetting: { findMany: vi.fn(async () => [{ key: "lock.premiumClosed", value: "0" }]) } } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/access", () => ({ accessSession: async () => ({ user: { id: "u1", businessId: "b1" } }) }));
vi.mock("@/lib/flags", () => ({ isFeatureEnabled: () => true, getFlags: () => ({}) }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: async () => ({ ok: true }) }));

import { POST } from "@/app/api/subscriptions/checkout/route";
import { defaultReconcileDeps } from "@/lib/payments/reconcileDeps";
import { PAYMENTS_BEING_SET_UP } from "@/lib/onboardingUpgrade";

delete process.env.CASHFREE_APP_ID;
delete process.env.CASHFREE_SECRET_KEY;
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;

describe("India plan billing without Calvy's Cashfree keys", () => {
  it("checkout answers with the friendly message", async () => {
    const res = await POST(new NextRequest("https://calvy.io/api/subscriptions/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ planId: "professional", interval: "MONTHLY" }) }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe(PAYMENTS_BEING_SET_UP);
  });
  it("reconciliation leaves old Cashfree rows alone instead of counting errors", async () => {
    expect(await defaultReconcileDeps.cashfreeSubscription("s")).toBe("none");
    expect(await defaultReconcileDeps.cashfreeCharge("s")).toBe("none");
    expect(await defaultReconcileDeps.cashfreeMandate("s")).toBe("none");
    expect(db.subscription.findUnique).not.toHaveBeenCalled();
  });
  it("the billing page and the sign-up wizard treat it as not ready", () => {
    expect(fs.readFileSync("app/dashboard/billing/page.tsx", "utf8")).toContain('indiaPlansReady(getSubsClient)');
    expect(fs.readFileSync("app/onboarding/OnboardingClient.tsx", "utf8")).toContain('st.region === "IN" ? plans.indiaOn : plans.intlOn');
  });
});
