// The 7-day verification window (lib/verifyExpiry.ts): production only, rollout dates, day 3 / day 6 reminders, one cadence per account,
// day 7 soft delete, day 37 hard delete, undeliverable addresses, safety valves; plus the purge guard and the admin restore rules.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const notify = vi.hoisted(() => vi.fn());
const issueCode = vi.hoisted(() => vi.fn(async () => ({ code: "482913", id: "c1" })));
const issueOwnerLoginToken = vi.hoisted(() => vi.fn(async () => "tok123"));
const audit = vi.hoisted(() => vi.fn());
const purge = vi.hoisted(() => vi.fn(async (_db: unknown, id: string) => ({ purged: true, businessId: `b-${id}`, slug: `slug-${id}` })));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify }));
vi.mock("@/lib/emailCode", () => ({ issueCode }));
vi.mock("@/lib/ownerLogin", () => ({ issueOwnerLoginToken }));
vi.mock("@/lib/audit", () => ({ audit }));
vi.mock("@/lib/accountPurge", () => ({ purgeUnverifiedAccount: purge }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { runVerifyExpiry, verifyExpiryEnabled, verifyReminderDue, ownerReminderTooSoon, MAX_SOFT_DELETES_PER_RUN, REMINDER_CODE_TTL_MS } from "@/lib/verifyExpiry";
import { parseVerifySecret } from "@/lib/notifications/verifySecret";
const { purgeAllowed } = await vi.importActual<typeof import("@/lib/accountPurge")>("@/lib/accountPurge");

const H = 3_600_000, D = 24 * H;
const T0 = new Date("2026-12-07T10:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

// ---- a tiny in-memory database for the queries the job makes ----
type U = {
  id: string; name: string; email: string; emailVerified: Date | null; isSuperAdmin: boolean; teamMember: object | null; disabledAt: Date | null;
  verifyBy: Date | null; verifyRemindersSent: number; lastOwnerReminderAt: Date | null;
  business: { id: string; name: string; onboardingCompletedAt: Date | null; onboardingStep: number; deletedAt: Date | null; deletedReason: string | null } | null;
};
function cond(v: unknown, c: unknown): boolean {
  if (c === null) return v === null || v === undefined;
  if (c && typeof c === "object" && !(c instanceof Date)) {
    const o = c as Record<string, unknown>;
    if ("is" in o) return o.is === null ? v == null : v != null;
    if ("not" in o) return o.not === null ? v != null : v !== o.not;
    const t = v instanceof Date ? v.getTime() : (v as number);
    const n = (x: unknown) => (x instanceof Date ? x.getTime() : (x as number));
    if (v == null) return false;
    if ("lte" in o && !(t <= n(o.lte))) return false;
    if ("lt" in o && !(t < n(o.lt))) return false;
    if ("gt" in o && !(t > n(o.gt))) return false;
    if ("gte" in o && !(t >= n(o.gte))) return false;
    return true;
  }
  return v === c;
}
const match = (u: U, where: Record<string, unknown>) => Object.entries(where).every(([k, c]) => cond((u as Record<string, unknown>)[k], c));

function fakeDb(users: U[]) {
  const db = {
    users,
    user: {
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<U> }) => {
        const hit = users.filter((u) => match(u, where));
        for (const u of hit) Object.assign(u, data);
        return { count: hit.length };
      }),
      findMany: vi.fn(async ({ where, take }: { where: Record<string, unknown>; take?: number }) => users.filter((u) => match(u, where)).slice(0, take ?? 1e9).map((u) => ({ ...u, business: u.business ? { ...u.business } : null }))),
    },
    business: {
      updateMany: vi.fn(async ({ where, data }: { where: { ownerId: string }; data: object }) => {
        const u = users.find((x) => x.id === where.ownerId);
        if (!u?.business || u.business.deletedAt) return { count: 0 };
        Object.assign(u.business, data);
        return { count: 1 };
      }),
    },
    ownerLoginToken: { deleteMany: vi.fn() },
    emailVerifyCode: { deleteMany: vi.fn() },
    teamMember: { updateMany: vi.fn(async () => ({ count: 2 })) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  };
  return db;
}
const owner = (over: Partial<U> = {}): U => ({
  id: "u1", name: "Asha Rao", email: "asha@shop.in", emailVerified: null, isSuperAdmin: false, teamMember: null, disabledAt: null,
  verifyBy: at(7 * D), verifyRemindersSent: 0, lastOwnerReminderAt: null,
  business: { id: "b1", name: "Glow Studio", onboardingCompletedAt: T0, onboardingStep: 7, deletedAt: null, deletedReason: null }, ...over,
});
const sent = (template: string) => notify.mock.calls.map((c) => c[0]).filter((m) => m.template === template);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://calvy.io");
  vi.stubEnv("VERCEL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("production only", () => {
  it("runs only when NEXT_PUBLIC_APP_URL is https://calvy.io and it is not a Vercel deployment", () => {
    expect(verifyExpiryEnabled("https://calvy.io", "")).toBe(true);
    expect(verifyExpiryEnabled("https://calvy.io/", undefined)).toBe(true);
    for (const url of ["https://calvy-v2.vercel.app", "http://localhost:3000", "", "https://www.calvy.io", "https://calvy.io.evil.com"]) expect(verifyExpiryEnabled(url, ""), String(url)).toBe(false);
    expect(verifyExpiryEnabled("https://calvy.io", "1")).toBe(false); // Vercel staging shares the database: never there
  });
  it("on staging or localhost it touches nothing at all", async () => {
    for (const [url, vercel] of [["https://calvy-v2.vercel.app", "1"], ["http://localhost:3000", ""], ["https://calvy.io", "1"]]) {
      vi.stubEnv("NEXT_PUBLIC_APP_URL", url); vi.stubEnv("VERCEL", vercel);
      const db = fakeDb([owner({ verifyBy: at(-D) })]);
      expect(await runVerifyExpiry(db as never, T0)).toEqual({ skipped: "not production" });
      expect(db.user.updateMany).not.toHaveBeenCalled();
      expect(db.user.findMany).not.toHaveBeenCalled();
      expect(db.users[0].disabledAt).toBeNull();
    }
  });
});

describe("rollout: existing unverified owners get the full 7 days from the first run", () => {
  it("sets verifyBy = first run + 7 days for unverified owners without one; nobody else is touched; no deletions that day", async () => {
    const users = [
      owner({ id: "old", verifyBy: null }),
      owner({ id: "verified", verifyBy: null, emailVerified: T0 }),
      owner({ id: "admin", verifyBy: null, isSuperAdmin: true }),
      owner({ id: "staff", verifyBy: null, teamMember: { id: "tm" } }),
    ];
    const db = fakeDb(users);
    const r = await runVerifyExpiry(db as never, T0);
    expect(r).toMatchObject({ started: 1, softDeleted: 0, hardDeleted: 0 });
    expect(users[0].verifyBy).toEqual(at(7 * D));
    for (const u of users.slice(1)) expect(u.verifyBy, u.id).toBeNull();
  });
  it("a deadline already set at sign-up is kept", async () => {
    const users = [owner({ verifyBy: at(2 * D) })];
    await runVerifyExpiry(fakeDb(users) as never, T0);
    expect(users[0].verifyBy).toEqual(at(2 * D));
  });
});

describe("the schedule over 8 days (a run every 2 hours)", () => {
  it("day 3 and day 6 reminders, day 7 soft delete with one deletion email; nothing twice", async () => {
    const users = [owner()];
    const db = fakeDb(users);
    const timeline: string[] = [];
    for (let t = 0; t <= 8 * D; t += 2 * H) {
      const before = notify.mock.calls.length;
      await runVerifyExpiry(db as never, at(t));
      for (const c of notify.mock.calls.slice(before)) timeline.push(`${c[0].template}@day${(t / D).toFixed(2)}`);
    }
    expect(timeline).toEqual(["verify_reminder@day3.00", "verify_reminder@day6.00", "account_deleted@day7.00"]);
    expect(users[0].disabledAt).toEqual(at(7 * D));
    expect(users[0].business).toMatchObject({ deletedAt: at(7 * D), deletedReason: "not_verified" });
    expect(db.ownerLoginToken.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    // Staff of that business lose access to it (once, in the same transaction).
    expect(db.teamMember.updateMany).toHaveBeenCalledTimes(1);
    expect(db.teamMember.updateMany).toHaveBeenCalledWith({ where: { business: { ownerId: "u1" }, suspendedAt: null }, data: { suspendedAt: at(7 * D) } });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ businessId: "b1", action: "account.deleted_unverified" }));
  });
  it("the reminder carries the deadline, the code (valid 3 days) and a one-click sign-in-and-verify link", async () => {
    await runVerifyExpiry(fakeDb([owner()]) as never, at(3 * D));
    const [m] = sent("verify_reminder");
    expect(m).toMatchObject({ recipient: "asha@shop.in", payload: { businessName: "Glow Studio", deleteOnLabel: "Monday, 14 December 2026", finishSetup: false, n: 1 } });
    const s = parseVerifySecret(m.secret);
    expect(s.code).toBe("482913");
    expect(s.link).toBe("https://calvy.io/auth/magic?token=tok123");
    expect(issueCode).toHaveBeenCalledWith(expect.anything(), "u1", at(3 * D), REMINDER_CODE_TTL_MS);
    expect(REMINDER_CODE_TTL_MS).toBe(3 * D);
  });
  it("an owner who has not finished setup is told the button also takes them back to setup", async () => {
    await runVerifyExpiry(fakeDb([owner({ business: { id: "b1", name: "Glow", onboardingCompletedAt: null, onboardingStep: 4, deletedAt: null, deletedReason: null } })]) as never, at(3 * D));
    expect(sent("verify_reminder")[0].payload.finishSetup).toBe(true);
    expect(issueOwnerLoginToken).toHaveBeenCalledWith(expect.anything(), "u1", "resume", 4, at(3 * D));
  });
  it("verifying at any point stops everything: no more reminders, no deletion", async () => {
    const users = [owner()];
    const db = fakeDb(users);
    await runVerifyExpiry(db as never, at(3 * D));
    users[0].emailVerified = at(4 * D);
    for (let t = 4 * D; t <= 40 * D; t += 6 * H) await runVerifyExpiry(db as never, at(t));
    expect(sent("verify_reminder")).toHaveLength(1);
    expect(sent("account_deleted")).toHaveLength(0);
    expect(users[0].disabledAt).toBeNull();
    expect(purge).not.toHaveBeenCalled();
  });
  it("reminders that are both overdue collapse into the latest one (never a burst)", () => {
    expect(verifyReminderDue({ verifyBy: at(7 * D), verifyRemindersSent: 0 }, at(6.5 * D))).toBe(2);
    expect(verifyReminderDue({ verifyBy: at(7 * D), verifyRemindersSent: 0 }, at(2.9 * D))).toBeNull();
    expect(verifyReminderDue({ verifyBy: at(7 * D), verifyRemindersSent: 1 }, at(5 * D))).toBeNull();
    expect(verifyReminderDue({ verifyBy: at(7 * D), verifyRemindersSent: 2 }, at(6.9 * D))).toBeNull();
    expect(verifyReminderDue({ verifyBy: at(7 * D), verifyRemindersSent: 0 }, at(7 * D))).toBeNull(); // deletion time
  });
});

describe("one cadence per account", () => {
  it("waits while any owner reminder (an onboarding one) went out in the last 24 hours, then sends", async () => {
    const users = [owner({ lastOwnerReminderAt: at(3 * D - 2 * H) })];
    const db = fakeDb(users);
    await runVerifyExpiry(db as never, at(3 * D));
    expect(sent("verify_reminder")).toHaveLength(0);
    expect(users[0].verifyRemindersSent).toBe(0);
    await runVerifyExpiry(db as never, at(3 * D + 22 * H));
    expect(sent("verify_reminder")).toHaveLength(1);
    expect(users[0].lastOwnerReminderAt).toEqual(at(3 * D + 22 * H));
  });
  it("ownerReminderTooSoon: strictly under 24 hours", () => {
    expect(ownerReminderTooSoon(null, T0)).toBe(false);
    expect(ownerReminderTooSoon(at(-23 * H), T0)).toBe(true);
    expect(ownerReminderTooSoon(at(-24 * H), T0)).toBe(false);
  });
  it("two runs at the same moment send reminder n once", async () => {
    const users = [owner()];
    await Promise.all([runVerifyExpiry(fakeDb(users) as never, at(3 * D)), runVerifyExpiry(fakeDb(users) as never, at(3 * D))]);
    expect(sent("verify_reminder")).toHaveLength(1);
  });
});

describe("undeliverable addresses", () => {
  it("are counted and logged, never sent, and still expire on day 7 (without a deletion email)", async () => {
    for (const email of ["owner@test.com", "qa@example.com", "a@shop.test", "a@x.invalid", "a@localhost"]) {
      vi.clearAllMocks();
      const users = [owner({ email })];
      const db = fakeDb(users);
      for (const t of [3 * D, 6 * D, 7 * D]) await runVerifyExpiry(db as never, at(t));
      expect(notify, email).not.toHaveBeenCalled();
      expect(issueCode, email).not.toHaveBeenCalled();
      expect(users[0].verifyRemindersSent, email).toBe(2);
      expect(users[0].disabledAt, email).toEqual(at(7 * D));
    }
  });
});

describe("safety valves and hard delete", () => {
  it("refuses to soft-delete when more than the cap expire at once (a bug, not real expiries)", async () => {
    const users = Array.from({ length: MAX_SOFT_DELETES_PER_RUN + 1 }, (_, i) => owner({ id: `u${i}`, verifyBy: at(-H) }));
    const r = await runVerifyExpiry(fakeDb(users) as never, T0);
    expect(r).toMatchObject({ softDeleted: 0, refused: [expect.stringContaining("soft-delete")] });
    expect(users.every((u) => u.disabledAt === null)).toBe(true);
  });
  it("hard-deletes 30 days after the soft delete (day 37), not before", async () => {
    const users = [owner({ id: "a", disabledAt: at(-30 * D - H) }), owner({ id: "b", disabledAt: at(-29 * D) })];
    const r = await runVerifyExpiry(fakeDb(users) as never, T0);
    expect(r).toMatchObject({ hardDeleted: 1 });
    expect(purge).toHaveBeenCalledTimes(1);
    expect(purge.mock.calls[0][1]).toBe("a");
  });
  it("the purge refuses anything but an unverified, non-admin account soft-deleted 30+ days ago", () => {
    const old = at(-31 * D);
    expect(purgeAllowed({ emailVerified: null, disabledAt: old, isSuperAdmin: false }, T0)).toBeNull();
    expect(purgeAllowed(null, T0)).toBe("user gone");
    expect(purgeAllowed({ emailVerified: T0, disabledAt: old, isSuperAdmin: false }, T0)).toBe("verified");
    expect(purgeAllowed({ emailVerified: null, disabledAt: null, isSuperAdmin: false }, T0)).toBe("not soft-deleted");
    expect(purgeAllowed({ emailVerified: null, disabledAt: at(-29 * D), isSuperAdmin: false }, T0)).toBe("still restorable");
    expect(purgeAllowed({ emailVerified: null, disabledAt: old, isSuperAdmin: true }, T0)).toBe("super admin");
  });
});
