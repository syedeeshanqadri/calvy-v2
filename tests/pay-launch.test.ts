// Pre-live hardening item 1: the customer-facing Cashfree checkout runs on the platform address (https://calvy.io/pay/<order>), never on a tenant
// subdomain. The link is signed, short-lived and bound to one order (lib/payments/payLaunch.ts).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";

const h = vi.hoisted(() => ({ provider: null as unknown, prisma: {} as Record<string, unknown> }));
vi.mock("@/lib/prisma", () => ({ prisma: h.prisma }));
vi.mock("@/lib/payments", () => ({ getPaymentProvider: () => h.provider }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { PAY_LINK_TTL_MS, payUrlFor, signPayLink, verifyPayLink } from "@/lib/payments/payLaunch";
import { startCheckout } from "@/lib/onlinePayment";
import { RESERVED_SLUGS } from "@/lib/slugs";

const T0 = Date.UTC(2026, 11, 10, 6, 0, 0);
const claims = { orderId: "calvy_a1_abc", sessionId: "session_" + "x".repeat(150), env: "production" as const };

beforeEach(() => { process.env.NOTIFY_SECRET_KEY = "test-secret-for-pay-launch"; });

describe("the signed pay link", () => {
  it("verifies for its own order and returns the session and mode", () => {
    const t = signPayLink(claims, T0);
    expect(verifyPayLink(t, claims.orderId, T0 + 60_000)).toMatchObject({ orderId: claims.orderId, sessionId: claims.sessionId, env: "production" });
    expect(t.length).toBeLessThan(700);
  });
  it("is short-lived: valid for 15 minutes, not a second longer", () => {
    const t = signPayLink(claims, T0);
    expect(PAY_LINK_TTL_MS).toBe(15 * 60_000);
    expect(verifyPayLink(t, claims.orderId, T0 + PAY_LINK_TTL_MS - 1)).not.toBeNull();
    expect(verifyPayLink(t, claims.orderId, T0 + PAY_LINK_TTL_MS)).toBeNull();
    expect(verifyPayLink(t, claims.orderId, T0 - 3 * 60_000 * 60)).toBeNull(); // a link from the far future is not honoured either
  });
  it("is bound to one order", () => {
    expect(verifyPayLink(signPayLink(claims, T0), "calvy_a2_other", T0)).toBeNull();
  });
  it("cannot be changed: a swapped session, mode or expiry breaks the signature", () => {
    const t = signPayLink(claims, T0);
    const [body, sig] = t.split(".");
    const edited = (patch: object) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), ...patch })).toString("base64url") + "." + sig;
    expect(verifyPayLink(edited({ s: "other-session" }), claims.orderId, T0)).toBeNull();
    expect(verifyPayLink(edited({ e: "sandbox" }), claims.orderId, T0)).toBeNull();
    expect(verifyPayLink(edited({ x: T0 + 99 * 3_600_000 }), claims.orderId, T0)).toBeNull();
    expect(verifyPayLink(body + "." + sig.slice(0, -2) + "AA", claims.orderId, T0)).toBeNull();
  });
  it("rejects missing, malformed and signed-for-another-purpose tokens", () => {
    for (const bad of [undefined, null, "", "nodot", ".", "a.b", "x".repeat(3000)]) expect(verifyPayLink(bad as string, claims.orderId, T0)).toBeNull();
    process.env.NOTIFY_SECRET_KEY = "a-different-secret";
    expect(verifyPayLink(signPayLink(claims, T0), claims.orderId, T0)).not.toBeNull();
    const t = signPayLink(claims, T0);
    process.env.NOTIFY_SECRET_KEY = "yet-another";
    expect(verifyPayLink(t, claims.orderId, T0)).toBeNull(); // another server secret
  });
  it("the page address is the platform address, whatever site the booking came from", () => {
    const url = payUrlFor(claims, { NEXT_PUBLIC_APP_URL: "https://calvy.io" }, T0);
    expect(url.startsWith("https://calvy.io/pay/calvy_a1_abc?t=")).toBe(true);
    expect(url).not.toContain("clinic.");
    expect(payUrlFor(claims, { NEXT_PUBLIC_APP_URL: "https://calvy.io/" }, T0).startsWith("https://calvy.io/pay/")).toBe(true);
  });
});

describe("startCheckout hands the browser a payUrl, only for the Cashfree SDK", () => {
  const base = {
    appointmentId: "a1", businessId: "b1", currency: "INR", charge: { chargeMinor: 1000, platformFeeMinor: 1000, businessShareMinor: 0 },
    customer: { id: "c1", name: "A", email: "a@b.co", phone: "9999999999" },
  } as never;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = "https://calvy.io";
    process.env.CASHFREE_ENV = "production";
    h.prisma.payment = { create: vi.fn(async () => ({ id: "p1" })), update: vi.fn(async () => ({})) };
  });
  it("Cashfree SDK order: payUrl on https://calvy.io/pay, signed for that order and mode", async () => {
    h.provider = { name: "CASHFREE", createOrder: vi.fn(async (i: { orderId: string }) => ({ providerOrderId: i.orderId, sessionId: "sess_123", expiresAt: null })) };
    const r = await startCheckout(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.checkout.payUrl).toMatch(/^https:\/\/calvy\.io\/pay\/calvy_a1_[0-9a-f]+\?t=/);
    const token = new URL(r.checkout.payUrl!).searchParams.get("t");
    expect(verifyPayLink(token, r.checkout.orderId)).toMatchObject({ sessionId: "sess_123", env: "production" });
  });
  it("redirect and form-post gateways, and the mock, get no payUrl", async () => {
    h.provider = { name: "STRIPE", createOrder: vi.fn(async (i: { orderId: string }) => ({ providerOrderId: i.orderId, sessionId: "https://pay.example/x", redirect: true, expiresAt: null })) };
    const r = await startCheckout(base);
    expect(r.ok && r.checkout.payUrl).toBeFalsy();
    h.provider = { name: "MOCK", createOrder: vi.fn(async (i: { orderId: string }) => ({ providerOrderId: i.orderId, sessionId: "mock", expiresAt: null })) };
    const m = await startCheckout(base);
    expect(m.ok && m.checkout.payUrl).toBeFalsy();
  });
});

describe("wiring", () => {
  it("the browser navigates to payUrl and only the /pay page opens the Cashfree SDK", () => {
    const launch = readFileSync("lib/payments/launchCheckout.ts", "utf8");
    expect(launch).toMatch(/if \(c\.payUrl\) \{\s*window\.location\.assign\(c\.payUrl\)/);
    // the booking page and the chat widget go through launchCheckout; neither imports the SDK launcher directly
    for (const f of ["components/booking/BookingClient.tsx", "components/chatbot/ChatWidget.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain("launchCheckout");
      expect(src).not.toContain("launchCashfreeSdk");
      expect(src).not.toContain("sdk.cashfree.com");
    }
    expect(readFileSync("app/pay/[orderId]/PayLauncher.tsx", "utf8")).toContain("launchCashfreeSdk");
  });
  it("the page checks the link and the order, and /pay is private and no-referrer", () => {
    const page = readFileSync("app/pay/[orderId]/page.tsx", "utf8");
    expect(page).toContain("verifyPayLink");
    const razorpay = readFileSync("app/pay/[orderId]/razorpay/route.ts", "utf8");
    expect(razorpay).toContain("verifyPayLink");
    expect(razorpay).toContain("private, no-store");
    expect(page).toMatch(/payment\.status !== "CREATED"[\s\S]*redirect\(`\/booking\/return/);
    const cfg = readFileSync("next.config.mjs", "utf8");
    expect(cfg).toMatch(/privateSources = \[[^\]]*"\/pay\/:path\*"/);
    expect(cfg).toMatch(/noReferrerSources = \[[\s\S]*"\/pay\/:path\*"/);
  });
  it("no tenant can claim the pay slug", () => {
    expect(RESERVED_SLUGS.has("pay")).toBe(true);
  });
});
