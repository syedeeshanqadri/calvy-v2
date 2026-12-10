import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// PR A of "a site is never public until the owner's email is verified": deliverability, the deadline, the broadcast gate and the admin action.

const db = vi.hoisted(() => ({
  business: { findUnique: vi.fn() },
  user: { update: vi.fn(async () => ({})) },
  adminAuditLog: { create: vi.fn(async (_a: { data: Record<string, unknown> }) => ({ id: "audit1" })) },
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
}));
const announce = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: vi.fn() }));
vi.mock("@/lib/siteLiveEmail", () => ({ announceSiteLiveIfReady: announce }));
vi.mock("@/lib/createBusiness", () => ({ createBusinessForUser: vi.fn() }));

import { isUndeliverableEmail } from "@/lib/deliverability";
import { verifyByFrom, VERIFY_DAYS } from "@/lib/verifyDeadline";
import { verifyGateForApi, unverifiedResponse } from "@/lib/verification";
import { actionSchema, runBusinessAction } from "@/lib/admin/actions";

const ME = { id: "a1", email: "admin@calvy.test" };
const REASON = "Calvy's own test business";
const at = new Date("2026-12-07T12:00:00Z");
const biz = (verified: boolean, done = true) => ({
  id: "b1", name: "Clinic", slug: "clinic", plan: "free", planStatus: "free", planOverridePlan: null, planOverrideFromPlan: null, planOverrideFromStatus: null,
  suspendedAt: null, deletedAt: null, onboardingCompletedAt: done ? at : null,
  owner: { id: "o1", name: "Owner", email: "owner@gmail.com", password: "hash", emailVerified: verified ? at : null, botCheck: null },
});

beforeEach(() => vi.clearAllMocks());

describe("undeliverable addresses", () => {
  it("test and reserved domains", () => {
    for (const e of ["a@test.com", "a@example.com", "a@example.org", "a@example.net", "a@shop.test", "a@x.invalid", "a@x.example", "a@localhost", "a@app.localhost", "A@TEST.COM", "nodomain", "", null])
      expect(isUndeliverableEmail(e as string), String(e)).toBe(true);
  });
  it("real domains are fine (including resend.dev test inboxes and look-alikes)", () => {
    for (const e of ["a@gmail.com", "delivered@resend.dev", "a@contest.com", "a@testing.com", "a@test.co", "a@example.com.au"])
      expect(isUndeliverableEmail(e), e).toBe(false);
  });
});

describe("the 7-day deadline", () => {
  it("is sign-up + 7 days, set when an owner account is created (sign-up and admin create)", () => {
    expect(VERIFY_DAYS).toBe(7);
    expect(verifyByFrom(at).toISOString()).toBe("2026-12-14T12:00:00.000Z");
    expect(readFileSync("app/api/signup/route.ts", "utf8")).toContain("verifyBy: verifyByFrom()");
    expect(readFileSync("lib/admin/actions.ts", "utf8")).toContain("verifyBy: verifyByFrom()");
  });
});

describe("billing gate", () => {
  it("quote, checkout and card are gated; reads of the plan page and the webhooks/return are not", () => {
    expect(verifyGateForApi("GET", "/api/subscriptions/quote")).toBe("billing");
    expect(verifyGateForApi("POST", "/api/subscriptions/checkout")).toBe("billing");
    expect(verifyGateForApi("POST", "/api/subscriptions/checkout/")).toBe("billing");
    expect(verifyGateForApi("POST", "/api/subscriptions/card")).toBe("billing");
    expect(verifyGateForApi("POST", "/api/subscriptions/webhook")).toBeNull();
    expect(verifyGateForApi("GET", "/api/subscriptions/return")).toBeNull();
    expect(verifyGateForApi("POST", "/api/subscriptions/return")).toBeNull();
    expect(verifyGateForApi("GET", "/api/subscriptions/invoices/abc")).toBeNull();
  });
  it("the refusal is a 403 EMAIL_NOT_VERIFIED with a clear message", async () => {
    const res = unverifiedResponse("billing");
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("EMAIL_NOT_VERIFIED");
    expect(body.error).toMatch(/before paying for a plan/i);
  });
});

describe("gates", () => {
  it("existing gates stay, and customer broadcasts are gated too", () => {
    expect(verifyGateForApi("POST", "/api/settings/gateways")).toBe("gateway");
    expect(verifyGateForApi("POST", "/api/settings/whatsapp")).toBe("whatsapp");
    expect(verifyGateForApi("GET", "/api/clients/export")).toBe("export");
    expect(verifyGateForApi("POST", "/api/broadcasts/send")).toBe("broadcast");
    expect(verifyGateForApi("GET", "/api/broadcasts/send")).toBeNull();
    expect(verifyGateForApi("GET", "/api/appointments")).toBeNull(); // the rest of the dashboard stays usable
  });
  it("the manager-staff gate and the customer-message hold are wired", () => {
    expect(readFileSync("app/api/team/route.ts", "utf8")).toContain('unverifiedResponse("team")');
    const enqueue = readFileSync("lib/notifications/enqueue.ts", "utf8");
    expect(enqueue).toContain('n.audience === "CUSTOMER" && n.businessId && held.has(n.businessId)');
    expect(readFileSync("lib/botCheckDb.ts", "utf8")).toContain("owner: { emailVerified: null }");
  });
});

describe('admin "Mark email verified"', () => {
  const run = (now = at) => runBusinessAction(ME, "b1", actionSchema.parse({ action: "mark_email_verified", reason: REASON }), now);
  it("sets the owner verified, writes one audit row with the reason, then publishes like a real verification", async () => {
    db.business.findUnique.mockResolvedValue(biz(false));
    const r = await run();
    expect(r).toEqual({ ok: true, message: "Email marked verified: the site is live now." });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: "o1" }, data: { emailVerified: at } });
    expect(db.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(db.adminAuditLog.create.mock.calls[0][0]).toMatchObject({ data: expect.objectContaining({ action: "business.mark_email_verified", businessId: "b1", reason: REASON }) });
    expect(announce).toHaveBeenCalledWith({ businessId: "b1" });
  });
  it("says when the site is still not live (onboarding not finished)", async () => {
    db.business.findUnique.mockResolvedValue(biz(false, false));
    announce.mockResolvedValueOnce(false);
    expect(await run()).toEqual({ ok: true, message: "Email marked verified. The site is not live yet (unpublished)." });
  });
  it("409 when already verified; nothing written", async () => {
    db.business.findUnique.mockResolvedValue(biz(true));
    expect(await run()).toMatchObject({ ok: false, status: 409 });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.adminAuditLog.create).not.toHaveBeenCalled();
  });
  it("needs a reason, and the route requires a super admin with a fresh TOTP code", () => {
    expect(() => actionSchema.parse({ action: "mark_email_verified" })).toThrow();
    const route = readFileSync("app/api/admin/businesses/[id]/route.ts", "utf8");
    expect(route).toContain("requireAdminApi()");
    expect(route).toContain("needsReauth(gate.ctx)");
    expect(readFileSync("app/admin/businesses/[id]/BusinessActions.tsx", "utf8")).toContain('act("mark_email_verified")');
  });
});
