import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { decode, encode } from "next-auth/jwt";

const SECRET = "test-secret-for-rotation";
process.env.NEXTAUTH_SECRET = SECRET;
process.env.NEXTAUTH_URL = "https://calvy.io";

const db = vi.hoisted(() => ({
  passwordResetToken: { findUnique: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  user: { update: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true, retryAfter: 0 })), clientIp: () => "1.2.3.4" }));

import { rotatedToken, sessionCookieName } from "@/lib/sessionRotate";
import { SIGNUP_DEVICE_COOKIE, signupDeviceValue } from "@/lib/signupDevice";
import { hashToken } from "@/lib/auth-tokens";

const ticketToken = { sub: "u1", uid: "u1", email: "o@x.test", businessId: "b1", ticketAuthAt: 1_000, iat: 1, exp: 2, jti: "j" };

describe("rotatedToken (pure)", () => {
  it("drops the sign-up-ticket marker and the expiry fields, keeps the rest", () => {
    const t = rotatedToken(ticketToken as never, "u1")!;
    expect(t.ticketAuthAt).toBeUndefined();
    expect(t.iat).toBeUndefined(); expect(t.exp).toBeUndefined(); expect(t.jti).toBeUndefined();
    expect(t).toMatchObject({ uid: "u1", email: "o@x.test", businessId: "b1" });
  });
  it("nothing to rotate for someone else's session, a normal session, or no session", () => {
    expect(rotatedToken(ticketToken as never, "u2")).toBeNull();
    expect(rotatedToken({ ...ticketToken, ticketAuthAt: undefined } as never, "u1")).toBeNull();
    expect(rotatedToken(null, "u1")).toBeNull();
  });
  it("uses the secure cookie name on https", () => {
    expect(sessionCookieName("https://calvy.io")).toBe("__Secure-next-auth.session-token");
    expect(sessionCookieName("http://localhost:3000")).toBe("next-auth.session-token");
  });
});

describe("POST /api/auth/reset-password: same browser stays signed in, other devices do not", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.passwordResetToken.findUnique.mockResolvedValue({ id: "r1", userId: "u1", usedAt: null, expiresAt: new Date(Date.now() + 60_000), tokenHash: hashToken("a".repeat(64)) });
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ passwordResetToken: { updateMany: async () => ({ count: 1 }), deleteMany: async () => ({}) }, user: { update: db.user.update, updateMany: db.user.updateMany } }));
  });
  const call = async (cookies: Record<string, string>) => {
    const { POST } = await import("@/app/api/auth/reset-password/route");
    const req = new NextRequest("https://calvy.io/api/auth/reset-password", {
      method: "POST", headers: { "content-type": "application/json", cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") },
      body: JSON.stringify({ token: "a".repeat(64), password: "Str0ng-Passw0rd!" }),
    });
    return POST(req);
  };
  const sessionCookie = async () => ({ "__Secure-next-auth.session-token": await encode({ token: ticketToken as never, secret: SECRET }) });

  it("same browser (signup-device cookie of this user) with a ticket session: the password is set and a fresh normal session cookie is issued", async () => {
    const res = await call({ ...(await sessionCookie()), [SIGNUP_DEVICE_COOKIE]: signupDeviceValue("u1", SECRET) });
    expect(res.status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ passwordChangedAt: expect.any(Date) }) }));
    const set = res.cookies.get("__Secure-next-auth.session-token");
    expect(set?.value).toBeTruthy();
    const fresh = await decode({ token: set!.value, secret: SECRET });
    expect(fresh).toMatchObject({ uid: "u1", businessId: "b1" });
    expect(fresh?.ticketAuthAt).toBeUndefined(); // so lib/auth.ts no longer revokes it
  });

  it("another browser (no signup-device cookie): the password is set and NO session is issued (its ticket sessions end)", async () => {
    const res = await call({});
    expect(res.status).toBe(200);
    expect(db.user.update).toHaveBeenCalled();
    expect(res.cookies.get("__Secure-next-auth.session-token")).toBeUndefined();
  });

  it("a signup-device cookie that belongs to another account rotates nothing", async () => {
    const res = await call({ ...(await sessionCookie()), [SIGNUP_DEVICE_COOKIE]: signupDeviceValue("someone-else", SECRET) });
    expect(res.cookies.get("__Secure-next-auth.session-token")).toBeUndefined();
  });

  it("the revoke rule for other devices is unchanged (lib/auth.ts)", () => {
    expect(readFileSync("lib/auth.ts", "utf8")).toMatch(/passwordChangedAt\.getTime\(\) > \(token\.ticketAuthAt as number\)\)\) throw new Error\("SessionRevoked"\)/);
  });
});

describe("loop guard shows why, and pre-fills the sign-in link", () => {
  const proxy = readFileSync("proxy.ts", "utf8");
  const login = readFileSync("app/login/LoginForm.tsx", "utf8");
  it("the third quick bounce redirects to /login?session=ended, clears the dead cookies and leaves the address in a short-lived hint cookie", () => {
    expect(proxy).toContain('publicUrl(req, "/login?session=ended")');
    expect(proxy).toContain("SIGNED_OUT_HINT_COOKIE");
    expect(proxy).toMatch(/maxAge: 600/);
  });
  it("the login page explains the sign-out and offers the sign-in link with the address filled in", () => {
    expect(login).toContain("For your security we signed you out because your email was verified on another device.");
    expect(login).toContain("Send me a sign-in link");
    expect(login).toContain('params.get("session") === "ended"');
    expect(login).toContain("calvy_signed_out_hint");
    expect(login).toMatch(/setEmail\(decodeURIComponent/);
  });
});
