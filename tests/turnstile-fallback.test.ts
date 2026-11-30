import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

// Sign-up when the Turnstile script is blocked in the browser: the fallback path (honeypot, fill time, stricter limits, botCheck = "fallback"), the
// failed-challenge path that still blocks, exactly one [turnstile] log line per attempt, and the 6-digit email code that lets a fallback account go live.

const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  lead: { upsert: vi.fn(async () => ({})) },
  emailVerifyCode: { findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  business: { findMany: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const limiter = vi.hoisted(() => vi.fn(async () => ({ ok: true, retryAfter: 0 })));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: limiter, clientIp: () => "5.5.5.5" }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendFormNotification: vi.fn() }));
vi.mock("@/lib/createBusiness", () => ({ createBusinessForUser: vi.fn(async () => ({ id: "b1" })) }));
const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));
vi.mock("next/server", async () => ({ ...(await vi.importActual<object>("next/server")), after: (fn: () => unknown) => void fn() }));

import { NextRequest } from "next/server";
import { POST as signup } from "@/app/api/signup/route";
import { fallbackFormRefusal, fallbackEligible, isHeldOffline, MIN_FILL_MS } from "@/lib/botCheck";
import { consumeCode, hashCode, generateCode, CODE_MAX_ATTEMPTS } from "@/lib/emailCode";
import { heldOfflineBusinessIds } from "@/lib/botCheckDb";

process.env.NEXTAUTH_SECRET = "test-secret";
const base = { name: "Asha Rao", email: "asha@glow.test", businessName: "Glow Salon", timezone: "Europe/Paris" };
const post = (extra: Record<string, unknown>) => signup(new NextRequest("https://calvy.io/api/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...base, ...extra }) }));
const blocked = { turnstileClient: { reason: "script-failed" }, hp_company_url: "", formMs: 9_000 };
const turnstileLines = () => [...logger.warn.mock.calls, ...logger.info.mock.calls, ...logger.error.mock.calls].filter((c) => String(c[0]).startsWith("[turnstile]"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TURNSTILE_SITE_KEY", "0x4SITE"); vi.stubEnv("TURNSTILE_SECRET_KEY", "secret-value");
  db.user.findFirst.mockResolvedValue(null); db.user.create.mockResolvedValue({ id: "u1" });
  limiter.mockResolvedValue({ ok: true, retryAfter: 0 });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("blocked script -> fallback sign-up", () => {
  it("is allowed with a clean form: account created with botCheck=fallback, exactly one [turnstile] fallback line", async () => {
    const res = await post(blocked);
    expect(res.status).toBe(201);
    expect(db.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({ email: "asha@glow.test", botCheck: "fallback" }) });
    const lines = turnstileLines();
    expect(lines).toHaveLength(1);
    expect(lines[0][0]).toBe("[turnstile] fallback");
    expect(JSON.stringify(lines)).not.toContain("secret-value");
  });
  it("a widget error in the 1xx/2xx/4xx class (cannot start / reach Cloudflare) also counts as blocked", async () => {
    expect(fallbackEligible({ reason: "widget-error", code: "110200" })).toBe(true);
    expect(fallbackEligible({ reason: "not-loaded" })).toBe(true);
    expect((await post({ ...blocked, turnstileClient: { reason: "widget-error", code: "110200" } })).status).toBe(201);
  });
  it("a filled honeypot is refused (one line, no account)", async () => {
    const res = await post({ ...blocked, hp_company_url: "http://spam.test" });
    expect(res.status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
    const lines = turnstileLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual(["[turnstile] fallback refused", expect.objectContaining({ why: "honeypot" })]);
  });
  it("a form submitted in under 3 s, or with no timing at all, is a bot", async () => {
    expect((await post({ ...blocked, formMs: MIN_FILL_MS - 1 })).status).toBe(400);
    expect((await post({ turnstileClient: blocked.turnstileClient })).status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
    expect(turnstileLines().map((l) => (l[1] as { why: string }).why)).toEqual(["too-fast", "no-timing"]);
  });
  it("the stricter limits (per address, per day, per email domain) answer 429", async () => {
    limiter.mockResolvedValueOnce({ ok: true, retryAfter: 0 }); // the normal sign-up limiter
    limiter.mockResolvedValueOnce({ ok: true, retryAfter: 0 }).mockResolvedValueOnce({ ok: true, retryAfter: 0 }).mockResolvedValueOnce({ ok: false, retryAfter: 60 });
    const res = await post(blocked);
    expect(res.status).toBe(429);
    const keys = limiter.mock.calls.map((c) => (c as unknown as [string])[0]);
    expect(keys).toEqual(expect.arrayContaining(["signup-fallback:5.5.5.5", "signup-fallback-day:5.5.5.5", "signup-fallback-domain:glow.test"]));
    expect(db.user.create).not.toHaveBeenCalled();
  });
});

describe("a failed challenge still blocks", () => {
  it("widget error 600010 (challenge) and a timeout are refused with the retry message, never the fallback", async () => {
    for (const client of [{ reason: "widget-error", code: "600010" }, { reason: "timeout", waitedMs: 15000 }]) {
      const res = await post({ turnstileClient: client, hp_company_url: "", formMs: 9_000 });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toMatch(/^turnstile-(challenge|timeout)$/);
    }
    expect(db.user.create).not.toHaveBeenCalled();
    expect(turnstileLines()).toHaveLength(2); // one line per attempt
  });
  it("a body with neither a token nor a browser report is refused (a bot that skips the page)", async () => {
    expect((await post({})).status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
  });
  it("Cloudflare saying 'not a human' for a token is refused with one refusal line", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"], hostname: "calvy.io" }))));
    const res = await post({ turnstileToken: "tok" });
    expect(res.status).toBe(400);
    expect(turnstileLines()).toHaveLength(1);
    expect(turnstileLines()[0][0]).toBe("[turnstile] siteverify refused the token");
  });
});

describe("a verified token", () => {
  it("creates the account with botCheck=turnstile and logs exactly one 'verified' line", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, hostname: "calvy.io" }))));
    const res = await post({ turnstileToken: "tok" });
    expect(res.status).toBe(201);
    expect(db.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({ botCheck: "turnstile" }) });
    expect(turnstileLines().map((l) => l[0])).toEqual(["[turnstile] verified"]);
  });
});

describe("pure helpers", () => {
  it("fallbackFormRefusal", () => {
    expect(fallbackFormRefusal({ honeypot: "", formMs: 5000 })).toBeNull();
    expect(fallbackFormRefusal({ honeypot: " x ", formMs: 5000 })).toBe("honeypot");
    expect(fallbackFormRefusal({ honeypot: "", formMs: 2999 })).toBe("too-fast");
    expect(fallbackFormRefusal({ honeypot: "" })).toBe("no-timing");
  });
  it("isHeldOffline: only a fallback account with an unverified email", () => {
    expect(isHeldOffline({ botCheck: "fallback", emailVerified: null })).toBe(true);
    expect(isHeldOffline({ botCheck: "fallback", emailVerified: new Date() })).toBe(false);
    expect(isHeldOffline({ botCheck: "turnstile", emailVerified: null })).toBe(false);
    expect(isHeldOffline({ botCheck: null, emailVerified: null })).toBe(false);
  });
});

describe("6-digit email code", () => {
  const row = (over: Record<string, unknown> = {}) => ({ userId: "u1", codeHash: hashCode("u1", "123456"), expiresAt: new Date(Date.now() + 60_000), attempts: 0, ...over });
  it("codes are 6 digits", () => { for (let i = 0; i < 50; i++) expect(generateCode()).toMatch(/^\d{6}$/); });
  it("the right code verifies the email and deletes the code", async () => {
    db.emailVerifyCode.findUnique.mockResolvedValue(row());
    expect(await consumeCode(db as never, "u1", "123456")).toBe("ok");
    expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: "u1", emailVerified: null }, data: { emailVerified: expect.any(Date) } });
    expect(db.emailVerifyCode.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
  });
  it("a wrong code counts an attempt; after 5 the code is locked; an expired or missing code is refused", async () => {
    db.emailVerifyCode.findUnique.mockResolvedValue(row());
    expect(await consumeCode(db as never, "u1", "000000")).toBe("wrong");
    expect(db.emailVerifyCode.update).toHaveBeenCalledWith({ where: { userId: "u1" }, data: { attempts: { increment: 1 } } });
    db.emailVerifyCode.findUnique.mockResolvedValue(row({ attempts: CODE_MAX_ATTEMPTS }));
    expect(await consumeCode(db as never, "u1", "123456")).toBe("locked");
    db.emailVerifyCode.findUnique.mockResolvedValue(row({ expiresAt: new Date(Date.now() - 1) }));
    expect(await consumeCode(db as never, "u1", "123456")).toBe("expired");
    db.emailVerifyCode.findUnique.mockResolvedValue(null);
    expect(await consumeCode(db as never, "u1", "123456")).toBe("none");
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
});

describe("a fallback account stays offline until its email is verified", () => {
  it("the held-offline lookup asks for fallback owners with no verified email", async () => {
    db.business.findMany.mockResolvedValue([{ id: "b1", owner: { botCheck: "fallback", emailVerified: null } }, { id: "b3", owner: { botCheck: "turnstile", emailVerified: null } }]);
    expect([...(await heldOfflineBusinessIds(db as never, ["b1", "b2", "b1"]))]).toEqual(["b1"]);
    expect(db.business.findMany).toHaveBeenCalledWith({ where: { id: { in: ["b1", "b2"] }, owner: { botCheck: "fallback", emailVerified: null } }, select: { id: true, owner: { select: { botCheck: true, emailVerified: true } } } });
    expect((await heldOfflineBusinessIds(db as never, [])).size).toBe(0);
  });
  it("wiring: public site 404s, customer mail/WhatsApp is skipped, payments are gated, the dashboard shows the verify step, Admin → Leads shows the count", () => {
    expect(readFileSync("app/[slug]/layout.tsx", "utf8")).toContain('NOT: { owner: { botCheck: "fallback", emailVerified: null } }');
    const enqueue = readFileSync("lib/notifications/enqueue.ts", "utf8");
    expect(enqueue).toContain("heldOfflineBusinessIds");
    expect(enqueue).toContain('n.audience === "CUSTOMER" && n.businessId && held.has(n.businessId)');
    // an unverified owner (a fallback owner is always unverified) cannot connect a payment gateway or WhatsApp: refused in proxy.ts by lib/verification.ts
    expect(readFileSync("lib/verification.ts", "utf8")).toContain('return "gateway"');
    expect(readFileSync("app/dashboard/layout.tsx", "utf8")).toContain("<VerifyCodeStep");
    expect(readFileSync("components/auth/VerifyCodeStep.tsx", "utf8")).toContain("Verify your email to publish your site");
    expect(readFileSync("app/crm/page.tsx", "utf8")).toContain('botCheck: "fallback"');
  });
  it("the sign-up page shows the soft note and sends the honeypot and fill time with the report", () => {
    const form = readFileSync("app/signup/SignupForm.tsx", "utf8");
    expect(form).toContain("Brave Shields blocked our security check");
    expect(form).toContain("we&apos;ll verify your email instead");
    expect(form).toContain('name="hp_company_url"');
    expect(form).toContain("formMs: Date.now() - openedAt.current");
  });
  it("the report endpoint is gone: the sign-up request itself carries the reason", () => {
    expect(() => readFileSync("app/api/client-errors/turnstile/route.ts", "utf8")).toThrow();
  });
});
