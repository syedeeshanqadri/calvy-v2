import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notifications/enqueue", () => ({ notify }));
const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));

import { checkTurnstile, classifyWidgetCode, failureCode, TURNSTILE_MESSAGES } from "@/lib/turnstile";

const SECRET = "very-secret-value-123";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("TURNSTILE_SITE_KEY", "0x4SITEKEYSITEKEY"); vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET); });
afterEach(() => vi.unstubAllEnvs());

const answer = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body)));
const logged = () => JSON.stringify([logger.warn.mock.calls, logger.info.mock.calls, logger.error.mock.calls]);

describe("server: why a check failed ends up in the logs (no keys, no token)", () => {
  it("a refused token logs the error-codes, hostname, token-present flag and shows the right message", async () => {
    const r = await checkTurnstile("TOKEN-abc", "1.2.3.4", { fetcher: answer({ success: false, "error-codes": ["invalid-input-response"], hostname: "calvy.io" }) as never });
    expect(r).toMatchObject({ ok: false, reason: "failed", code: "challenge", errorCodes: ["invalid-input-response"], hostname: "calvy.io" });
    expect(logger.warn).toHaveBeenCalledWith("[turnstile] siteverify refused the token", expect.objectContaining({ tokenPresent: true, errorCodes: ["invalid-input-response"], hostname: "calvy.io", remoteipSent: true, httpStatus: 200 }));
    expect(logged()).not.toContain(SECRET);
    expect(logged()).not.toContain("TOKEN-abc");
    expect(logged()).not.toContain("0x4SITEKEY");
    expect(logged()).not.toContain("1.2.3.4");
  });

  it("an expired or reused token (timeout-or-duplicate) is its own message", async () => {
    const r = await checkTurnstile("t", null, { fetcher: answer({ success: false, "error-codes": ["timeout-or-duplicate"] }) as never });
    expect(r).toMatchObject({ ok: false, code: "expired" });
    expect(TURNSTILE_MESSAGES.expired).toMatch(/expired/);
  });

  it("a hostname mismatch is visible in the log (hostname + error-codes)", async () => {
    await checkTurnstile("t", null, { fetcher: answer({ success: false, "error-codes": ["invalid-input-response"], hostname: "www.calvy.io" }) as never });
    expect(logger.warn.mock.calls[0][1]).toMatchObject({ hostname: "www.calvy.io", tokenPresent: true });
  });

  it("success logs the hostname and passes", async () => {
    expect(await checkTurnstile("t", null, { fetcher: answer({ success: true, hostname: "calvy.io" }) as never })).toEqual({ ok: true });
    expect(logger.info).toHaveBeenCalledWith("[turnstile] verified", { tokenPresent: true, hostname: "calvy.io" });
  });

  it("no token: logs tokenPresent=false with what the browser reported, and picks the message from it", async () => {
    const r = await checkTurnstile(undefined, "1.1.1.1", { client: { reason: "widget-error", code: "600010" } });
    expect(r).toMatchObject({ ok: false, reason: "missing-token", code: "challenge" });
    expect(logger.warn).toHaveBeenCalledWith("[turnstile] sign-up refused: the browser sent no token", expect.objectContaining({ tokenPresent: false, client: { reason: "widget-error", code: "600010" }, shownAs: "challenge" }));
  });

  it("Cloudflare unreachable still fails open (unchanged)", async () => {
    const boom = vi.fn(async () => { throw new Error("network"); });
    expect(await checkTurnstile("t", null, { fetcher: boom as never })).toEqual({ ok: true });
  });
});

describe("a distinct message for timeout, challenge failure and a blocked check", () => {
  it("timeout, blocked script, widget error codes", () => {
    expect(failureCode({ client: { reason: "timeout", waitedMs: 15000 } })).toBe("timeout");
    expect(failureCode({ client: { reason: "script-failed" } })).toBe("blocked");
    expect(failureCode({ client: { reason: "not-loaded" } })).toBe("blocked");
    expect(failureCode({ client: { reason: "widget-error", code: "600010" } })).toBe("challenge");
    expect(failureCode({ client: { reason: "widget-error", code: "300030" } })).toBe("challenge");
    expect(failureCode({ client: { reason: "widget-error", code: "110200" } })).toBe("blocked");
    expect(failureCode({ client: { reason: "widget-error", code: "200100" } })).toBe("blocked");
    expect(failureCode({})).toBe("challenge");
  });
  it("widget code classes", () => {
    expect(classifyWidgetCode("600010")).toBe("challenge");
    expect(classifyWidgetCode("102000")).toBe("blocked");
    expect(classifyWidgetCode(undefined)).toBe("challenge");
  });
  it("the three messages differ, and the blocked one suggests no VPN / ad-blocker (and Brave Shields)", () => {
    expect(new Set([TURNSTILE_MESSAGES.timeout, TURNSTILE_MESSAGES.blocked, TURNSTILE_MESSAGES.challenge]).size).toBe(3);
    expect(TURNSTILE_MESSAGES.blocked).toMatch(/without a VPN or ad-blocker/);
    expect(TURNSTILE_MESSAGES.blocked).toMatch(/Brave/);
    expect(TURNSTILE_MESSAGES.timeout).toMatch(/too long/);
  });
});

describe("client: background check, 15 s wait, auto refresh, Retry", () => {
  const field = readFileSync("components/auth/TurnstileField.tsx", "utf8");
  const form = readFileSync("app/signup/SignupForm.tsx", "utf8");
  it("the check starts when the page mounts, waits at most 15 s, and renews the token before it expires", () => {
    expect(field).toContain("TURNSTILE_WAIT_MS = 15_000");
    expect(field).toContain("TURNSTILE_REFRESH_MS = 270_000"); // under Cloudflare's ~5 minute token life
    expect(field).toMatch(/refreshTimer\.current = window\.setTimeout\(resetWidget, TURNSTILE_REFRESH_MS\)/);
    expect(field).toContain('"refresh-expired": "auto"');
    expect(field).toMatch(/useEffect\(\(\) => \{\s*if \(!siteKey\) return;/); // mounts on load, not on submit
  });
  it("Managed mode: interaction-only widget just above the submit button, no timeout while the checkbox is visible", () => {
    expect(field).toContain('appearance: "interaction-only"');
    expect(field).toContain('"before-interactive-callback"');
    expect(field).toContain('"after-interactive-callback"');
    expect(field).toMatch(/if \(interactiveRef\.current\) \{ timer = window\.setTimeout\(check, 500\)/); // no give-up while the visitor is ticking the box
    expect(form.indexOf("turnstile-slot")).toBeGreaterThan(form.indexOf('role="status"'));
    expect(form.indexOf("turnstile-slot")).toBeLessThan(form.indexOf('type="submit"'));
    expect(form).not.toContain('aria-hidden="true" />\n\n        <div role="alert"');
  });
  it("the privacy page names Cloudflare Turnstile and links the Turnstile Privacy Addendum", () => {
    const privacy = readFileSync("app/privacy/page.tsx", "utf8");
    expect(privacy).toContain("https://www.cloudflare.com/turnstile-privacy-policy/");
    expect(privacy).toContain("Cloudflare Turnstile");
  });
  it("a blocked script and a widget error are reported with their reason; one quiet retry first", () => {
    expect(field).toContain('reason: "script-failed"');
    expect(field).toContain('reason: "widget-error"');
    expect(field).toContain("retried.current");
    expect(field).toContain("/api/client-errors/turnstile");
  });
  it("the form shows 'Checking you're human…' only while waiting, uses a distinct message and offers Retry", () => {
    expect(form).toContain("Checking you're human…");
    expect(form).toContain("if (!turnstileReady()) setChecking(true)");
    expect(form).toContain("TURNSTILE_MESSAGES[failureCode({ client: outcome.failure })]");
    expect(form).toMatch(/>Retry</);
    expect(form).toContain('data.code.startsWith("turnstile-")');
  });
});

describe("POST /api/signup answers with the specific message and code", () => {
  it("is wired to checkTurnstile and the message table", () => {
    const route = readFileSync("app/api/signup/route.ts", "utf8");
    expect(route).toContain("checkTurnstile(turnstileToken, ip)");
    expect(route).toContain("TURNSTILE_MESSAGES[bot.code]");
    expect(route).toContain("`turnstile-${bot.code}`");
  });
});

describe("POST /api/client-errors/turnstile", () => {
  vi.mock("@/lib/ratelimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true, retryAfter: 0 })), clientIp: () => "9.9.9.9" }));
  const post = async (body: unknown) => {
    const { POST } = await import("@/app/api/client-errors/turnstile/route");
    return POST(new (await import("next/server")).NextRequest("https://calvy.io/api/client-errors/turnstile", { method: "POST", headers: { "content-type": "application/json", "user-agent": "Brave/1.0" }, body: JSON.stringify(body) }));
  };
  it("logs the reason, code and the message it maps to; nothing else is accepted", async () => {
    expect((await post({ reason: "widget-error", code: "600010", waitedMs: 8000, page: "signup" })).status).toBe(200);
    expect(logger.warn).toHaveBeenCalledWith("[turnstile] the browser could not get a token", expect.objectContaining({ page: "signup", client: { reason: "widget-error", code: "600010", waitedMs: 8000 }, shownAs: "challenge", userAgent: "Brave/1.0" }));
    expect((await post({ reason: "bogus", page: "signup" })).status).toBe(400);
    expect((await post({ reason: "timeout", code: "not-a-code", page: "signup" })).status).toBe(400);
  });
});
