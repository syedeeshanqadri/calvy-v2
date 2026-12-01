import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// "Secure your account": set a password inline (verified session, no email link) or link Google; optional, hidden once either is set.

const db = vi.hoisted(() => ({ user: { findUnique: vi.fn(), updateMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const session = vi.hoisted(() => vi.fn());
vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
const limiter = vi.hoisted(() => vi.fn(async () => ({ ok: true, retryAfter: 0 })));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: limiter, clientIp: () => "1.1.1.1" }));
const rotate = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/sessionRotate", () => ({ rotateSessionCookie: rotate }));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/account/password/route";
import bcrypt from "bcryptjs";

const post = (body: unknown) => POST(new NextRequest("https://calvy.io/api/account/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const src = (p: string) => readFileSync(p, "utf8");

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ password: null, emailVerified: new Date() });
  db.user.updateMany.mockResolvedValue({ count: 1 });
  limiter.mockResolvedValue({ ok: true, retryAfter: 0 });
});

describe("POST /api/account/password", () => {
  it("sets the password for a verified owner who has none, hashed, and rotates a ticket session instead of ending it", async () => {
    const res = await post({ password: "correct horse battery" });
    expect(res.status).toBe(200);
    const call = db.user.updateMany.mock.calls[0][0] as { where: unknown; data: { password: string; passwordChangedAt: Date } };
    expect(call.where).toEqual({ id: "u1", password: null }); // only while there is still none
    expect(call.data.password).not.toBe("correct horse battery");
    expect(await bcrypt.compare("correct horse battery", call.data.password)).toBe(true);
    expect(call.data.passwordChangedAt).toBeInstanceOf(Date);
    expect(rotate).toHaveBeenCalledWith(expect.anything(), expect.anything(), "u1");
  });
  it("needs a signed-in owner, a verified email, and no existing password", async () => {
    session.mockResolvedValueOnce(null);
    expect((await post({ password: "correct horse battery" })).status).toBe(401);
    session.mockResolvedValueOnce({ user: { id: "c1", kind: "customer" } });
    expect((await post({ password: "correct horse battery" })).status).toBe(401);
    db.user.findUnique.mockResolvedValueOnce({ password: null, emailVerified: null });
    const unverified = await post({ password: "correct horse battery" });
    expect(unverified.status).toBe(403);
    expect((await unverified.json()).code).toBe("EMAIL_NOT_VERIFIED");
    db.user.findUnique.mockResolvedValueOnce({ password: "hash", emailVerified: new Date() });
    const had = await post({ password: "correct horse battery" });
    expect(had.status).toBe(409);
    expect((await had.json()).code).toBe("PASSWORD_ALREADY_SET");
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
  it("a concurrent second request cannot overwrite the first", async () => {
    db.user.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await post({ password: "correct horse battery" })).status).toBe(409);
    expect(rotate).not.toHaveBeenCalled();
  });
  it("short and over-long (72 bytes) passwords are refused; the route is rate limited", async () => {
    expect((await post({ password: "short" })).status).toBe(400);
    expect((await post({ password: "x".repeat(73) })).status).toBe(400);
    limiter.mockResolvedValueOnce({ ok: false, retryAfter: 30 });
    expect((await post({ password: "correct horse battery" })).status).toBe(429);
  });
});

describe("where the card shows", () => {
  it("You're live: only for a verified owner with neither a password nor Google, and it is not blocking", () => {
    const page = src("app/onboarding/live/page.tsx");
    expect(page).toContain("!!u?.emailVerified && !u.password && !u.googleId");
    const live = src("app/onboarding/live/LiveScreen.tsx");
    expect(live).toContain("{secure && ");
    expect(live.lastIndexOf("Go to dashboard")).toBeGreaterThan(live.indexOf("<SecureAccount")); // the buttons stay below it, always usable
  });
  it("dashboard: a dismissible card for 7 days after onboarding, same rule", () => {
    const layout = src("app/dashboard/layout.tsx");
    expect(layout).toContain("SECURE_CARD_DAYS = 7");
    expect(layout).toContain("!me.password && !me.googleId");
    expect(layout).toContain("<SecureAccountCard />");
    const card = src("components/auth/SecureAccount.tsx");
    expect(card).toContain("localStorage.setItem(DISMISS_KEY");
    expect(card).toContain("onDismiss={dismiss}");
  });
  it("offers Set a password (inline, no link) and Link Google (the existing, explicit link flow)", () => {
    const c = src("components/auth/SecureAccount.tsx");
    expect(c).toContain("Set a password");
    expect(c).toContain("/api/account/password");
    expect(c).toContain("Link Google");
    expect(c).toContain('fetch("/api/account/google", { method: "POST" })');
    expect(c).toContain('signIn("google", { callbackUrl })');
  });
});
