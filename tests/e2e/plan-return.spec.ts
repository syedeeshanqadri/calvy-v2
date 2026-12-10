import { test, expect, type Page } from "@playwright/test";
import http from "node:http";

// Paying for a plan must never sign the owner out. Cashfree can send the owner back with a CROSS-SITE POST, and a browser withholds the Lax
// session cookie on that (it looked like a logout, production bug 2026-12-10). The stand-in "gateway" page below lives on another site
// (gateway.test) and auto-submits a POST to our return address, exactly like that: the owner must land on Billing still signed in, on the
// "Welcome to Pro" screen, with the plan active.
//   Both return addresses are covered: the dedicated /api/subscriptions/return (what new payments use) and a POST straight at
//   /dashboard/billing (returns already in flight when this shipped).
// Cashfree itself is a stand-in HTTP server (CASHFREE_SANDBOX_API_URL, sandbox only) and its SDK script is stubbed. Same server env as
// tests/e2e/tenant-checkout.spec.ts (see .github/workflows/ci.yml); fixture owner: e2e-plan-owner (business e2e-plan-studio, INR, Free; its own business, because this test upgrades the plan).
const PORT = Number(process.env.E2E_FAKE_CASHFREE_PORT ?? 4010);
const APEX = "http://localhost:3000";
const OWNER = { email: "e2e-plan-owner@calvy.test", password: process.env.TEST_PASSWORD || "CalvyDev#2026" };

type Sub = { id: string; status: "INITIALIZED" | "ACTIVE"; returnUrl: string };
const subs = new Map<string, Sub>();
let server: http.Server;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "POST" && url.pathname === "/subscriptions") {
        const b = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        subs.set(b.subscription_id, { id: b.subscription_id, status: "INITIALIZED", returnUrl: b.subscription_meta?.return_url });
        return json(200, { subscription_id: b.subscription_id, cf_subscription_id: "1", subscription_session_id: `subs_${b.subscription_id}`, subscription_status: "INITIALIZED" });
      }
      const m = url.pathname.match(/^\/subscriptions\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const s = subs.get(decodeURIComponent(m[1]));
        if (!s) return json(404, { message: "not found" });
        return json(200, { subscription_id: s.id, subscription_status: s.status, authorisation_details: { authorization_status: s.status } });
      }
      json(404, { message: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise((r) => server.close(r)); });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("you@business.com").fill(OWNER.email);
  await page.getByPlaceholder("••••••••").fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
}

/** Cashfree's SDK, stubbed: authorises the subscription on the stand-in, then sends the browser to the gateway site, which POSTs back (cross-site). */
async function stubGateway(page: Page, target: (s: Sub) => string) {
  await page.exposeFunction("__e2eAuthorise", (sessionId: string) => {
    const s = subs.get(sessionId.replace(/^subs_/, ""));
    if (!s) throw new Error("unknown subscription " + sessionId);
    s.status = "ACTIVE";
    return `http://gateway.test/return?to=${encodeURIComponent(target(s))}`;
  });
  await page.route("https://sdk.cashfree.com/js/v3/cashfree.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.Cashfree = function () { return { subscriptionsCheckout: async function (c) { location.assign(await window.__e2eAuthorise(c.subsSessionId)); } }; };`,
  }));
  await page.route("http://gateway.test/**", (route) => {
    const to = new URL(route.request().url()).searchParams.get("to") ?? "";
    route.fulfill({ contentType: "text/html", body: `<!doctype html><form id="f" method="POST" action="${to.replace(/"/g, "&quot;")}"><input name="txStatus" value="SUCCESS"></form><script>document.getElementById("f").submit()</script>` });
  });
}

// Run in order on one account: Free -> Pro through the endpoint, then Pro -> Business through the bare page POST.
test.describe.configure({ mode: "serial" });
for (const [name, plan, target] of [
  ["the dedicated return endpoint", "Pro", (s: Sub) => s.returnUrl],
  ["a POST straight at /dashboard/billing (returns in flight)", "Business", (s: Sub) => `${APEX}/dashboard/billing?subscription_id=${encodeURIComponent(s.id)}`],
] as const) {
  test(`owner pays for ${plan}, comes back by cross-site POST via ${name}, is still signed in`, async ({ page, context }) => {
    await signIn(page);
    await stubGateway(page, target);
    // The onboarding frame is what shows "Welcome to Pro 🎉"; this is the same cookie the sign-up wizard sets before sending the owner to Billing.
    // The Business run is an upgrade on the ordinary Billing page (a paid owner is never in the onboarding frame).
    if (plan === "Pro") await context.addCookies([{ name: "calvy_ob_upgrade", value: "1", url: APEX }]);
    await page.goto(`/dashboard/billing?plan=${plan === "Pro" ? "pro&from=onboarding" : "business"}`);
    // The Pro run opens the price panel by itself (?plan=); the Business upgrade is chosen on the plan card, like an owner would.
    if (plan === "Business") await page.getByRole("button", { name: "Switch to this plan" }).last().click();
    const pay = page.getByRole("button", { name: /^Pay .* and start/ });
    await expect(pay).toBeVisible({ timeout: 30_000 });
    await pay.click();

    // Back from the gateway: still on our site, still signed in (never the login page), plan active.
    if (plan === "Pro") await expect(page.getByRole("heading", { name: /Welcome to Pro 🎉/ })).toBeVisible({ timeout: 60_000 });
    else await expect(page.getByText("Your plan is active. Thank you!").first()).toBeVisible({ timeout: 60_000 });
    expect(new URL(page.url()).pathname).toBe("/dashboard/billing");
    expect(page.url()).not.toContain("/login");
    const cookies = await context.cookies(APEX);
    expect(cookies.some((c) => /next-auth\.session-token/.test(c.name)), "session cookie kept").toBe(true);
    // And the session really works: a protected page opens without a sign-in.
    await page.goto("/dashboard/settings");
    await expect(page).toHaveURL(/\/dashboard\/settings/);
  });
}
