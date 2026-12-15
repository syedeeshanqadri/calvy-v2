// A soft-deleted account (not verified in time) cannot sign in by any path, cannot verify itself back, and loses its live sessions.
// Admin → Restore brings it back with a fresh 7 days (owner-approved); admin "Mark email verified" refuses a deleted account.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(async () => ({})), updateMany: vi.fn() },
  business: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
  ownerLoginToken: { findUnique: vi.fn(), updateMany: vi.fn() },
  teamMember: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 1 })) },
  adminAuditLog: { create: vi.fn(async (_a: { data: Record<string, unknown> }) => ({ id: "audit1" })) },
  $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
}));
const redeem = vi.hoisted(() => vi.fn(async () => ({ userId: "u1", purpose: "resume", step: null })));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true })), clientIp: () => "1.2.3.4" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, delete: vi.fn() }) }));
vi.mock("@/lib/ownerLogin", () => ({ redeemOwnerLoginToken: redeem, issueOwnerLoginToken: vi.fn() }));
vi.mock("@/lib/ownerTakeover", () => ({ takeOverUnverified: vi.fn() }));
vi.mock("@/lib/siteLiveEmail", () => ({ announceSiteLiveIfReady: vi.fn(async () => false) }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: vi.fn() }));
vi.mock("@/lib/createBusiness", () => ({ createBusinessForUser: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn(async () => true) } }));

import { authOptions } from "@/lib/auth";
import { actionSchema, runBusinessAction } from "@/lib/admin/actions";

process.env.NEXTAUTH_SECRET = "test-secret";
const T = new Date("2026-12-14T10:00:00Z");
const DELETED = new Date("2026-12-14T08:00:00Z");
type Authorize = (c: unknown, req?: unknown) => Promise<unknown>;
const provider = (id: string) => {
  const p = authOptions.providers.find((x) => ((x as { options?: { id?: string } }).options?.id ?? (x as { id: string }).id) === id) as unknown as { options: { authorize: Authorize } };
  return p.options.authorize;
};
const disabledUser = { id: "u1", name: "Asha", email: "asha@shop.in", password: "hash", emailVerified: null, disabledAt: DELETED, isSuperAdmin: false, googleId: null };

beforeEach(() => { vi.clearAllMocks(); db.user.findFirst.mockResolvedValue(null); });

describe("a soft-deleted account cannot get back in", () => {
  it("password sign-in says AccountDeleted (the login page explains how to ask for a restore)", async () => {
    db.user.findUnique.mockResolvedValue(disabledUser);
    await expect(provider("credentials")({ email: "asha@shop.in", password: "pw" }, { headers: {} })).rejects.toThrow("AccountDeleted");
    expect(readFileSync("app/login/LoginForm.tsx", "utf8")).toContain('result?.error === "AccountDeleted"');
  });
  it("a sign-in / reminder link is refused: it can neither sign in nor verify the address", async () => {
    db.user.findUnique.mockResolvedValue({ id: "u1", name: "Asha", email: "asha@shop.in", isSuperAdmin: false, disabledAt: DELETED });
    const takeover = (await import("@/lib/ownerTakeover")).takeOverUnverified;
    expect(await provider("magic-link")({ token: "tok" })).toBeNull();
    expect(takeover).not.toHaveBeenCalled();
  });
  it("a sign-up ticket is refused", async () => {
    db.user.findUnique.mockResolvedValue({ ...disabledUser, password: null });
    expect(await provider("signup-ticket")({ ticket: "x" })).toBeNull();
  });
  it("Google sign-in is refused before anything is linked or verified", async () => {
    db.user.findUnique.mockResolvedValue(disabledUser);
    const r = await authOptions.callbacks!.signIn!({ user: { email: "asha@shop.in", name: "Asha" }, account: { provider: "google", providerAccountId: "g1" }, profile: { email_verified: true } } as never);
    expect(r).toBe("/login?error=AccountDeleted");
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.create).not.toHaveBeenCalled();
  });
  it("an open session ends on its next request", async () => {
    db.user.findUnique.mockResolvedValue({ emailVerified: null, disabledAt: DELETED });
    await expect(authOptions.callbacks!.jwt!({ token: { uid: "u1", ev: false, bizCheckedAt: Date.now() } } as never)).rejects.toThrow("SessionRevoked");
  });
  it("a still-active unverified session keeps working", async () => {
    db.user.findUnique.mockResolvedValue({ emailVerified: null, disabledAt: null });
    const token = await authOptions.callbacks!.jwt!({ token: { uid: "u1", ev: false, bizCheckedAt: Date.now() } } as never);
    expect(token).toMatchObject({ uid: "u1", ev: false });
  });
  it("no sign-in link is emailed to a deleted account, and sign-up with its address explains the restore path", () => {
    expect(readFileSync("app/api/auth/magic-link/route.ts", "utf8")).toContain("!user.disabledAt");
    expect(readFileSync("app/api/signup/route.ts", "utf8")).toContain("existing?.disabledAt");
  });
});

describe("Admin → Restore", () => {
  const ME = { id: "a1", email: "admin@calvy.test" };
  const REASON = "Owner replied to the deletion email";
  const biz = (deletedAt: Date | null) => ({
    id: "b1", name: "Glow", slug: "glow", plan: "free", planStatus: "free", planOverridePlan: null, planOverrideFromPlan: null, planOverrideFromStatus: null,
    suspendedAt: null, deletedAt, onboardingCompletedAt: DELETED,
    owner: { id: "o1", name: "Asha", email: "asha@shop.in", password: null, emailVerified: null, botCheck: null },
  });
  const run = (action: "restore" | "mark_email_verified", now = T) => runBusinessAction(ME, "b1", actionSchema.parse({ action, reason: REASON }), now);

  it("restores within 30 days: fresh 7-day deadline, reminders reset, one audit row; the email stays unverified (site offline until they verify)", async () => {
    db.business.findUnique.mockResolvedValue(biz(DELETED));
    const r = await run("restore");
    expect(r).toMatchObject({ ok: true });
    expect(db.business.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { deletedAt: null, deletedReason: null } });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: "o1" }, data: { disabledAt: null, verifyBy: new Date("2026-12-21T10:00:00Z"), verifyRemindersSent: 0, lastOwnerReminderAt: null } });
    expect(db.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(db.adminAuditLog.create.mock.calls[0][0]).toMatchObject({ data: expect.objectContaining({ action: "business.restore", businessId: "b1", reason: REASON }) });
    expect(db.teamMember.updateMany).toHaveBeenCalledWith({ where: { businessId: "b1" }, data: { suspendedAt: null } }); // staff get access back
  });
  it("refuses after the 30-day window, and for a business that is not deleted; nothing written", async () => {
    db.business.findUnique.mockResolvedValue(biz(DELETED));
    expect(await run("restore", new Date(DELETED.getTime() + 30 * 86_400_000 + 60_000))).toMatchObject({ ok: false, status: 409 });
    db.business.findUnique.mockResolvedValue(biz(null));
    expect(await run("restore")).toMatchObject({ ok: false, status: 409 });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.teamMember.updateMany).not.toHaveBeenCalled();
    expect(db.adminAuditLog.create).not.toHaveBeenCalled();
  });
  it("needs a reason; the page shows Restore only for a deleted business", () => {
    expect(() => actionSchema.parse({ action: "restore" })).toThrow();
    const ui = readFileSync("app/admin/businesses/[id]/BusinessActions.tsx", "utf8");
    expect(ui).toContain('{b.deleted && <button');
    expect(ui).toContain('act("restore")');
  });
  it('"Mark email verified" refuses a deleted account (restore first)', async () => {
    db.business.findUnique.mockResolvedValue(biz(DELETED));
    expect(await run("mark_email_verified")).toMatchObject({ ok: false, status: 409 });
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
