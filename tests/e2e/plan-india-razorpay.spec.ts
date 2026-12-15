import { test, expect, type Page } from "@playwright/test";
import http from "node:http";
import { createHmac } from "node:crypto";

// India plan billing on RAZORPAY (rupees). Calvy's account is a stand-in HTTP server (RAZORPAY_API_URL, test keys only); the checkout script is
// blocked on purpose in the first test, so the owner is sent to Razorpay's own hosted page and must come back, still signed in, with the plan active.
//   1. A 100% coupon: no payment, only the mandate. Blocked checkout script -> plain Razorpay link -> authorised there -> Billing activates the plan.
//   2. A 20% coupon: step 1 is a one-off order on our plain HTML page (every script blocked), paid on the hosted page and returned by cross-site
//      POST; the plan is active with a "Finish setting up auto-renew" banner; step 2 is a plain form post to the mandate page.
// Server env: see .github/workflows/ci.yml ("Restart the app for the India Razorpay test", Cashfree NOT pinned). Fixture: e2e-india-rzp-owner.
const PORT = Number(process.env.E2E_FAKE_RAZORPAY_PORT ?? 4011);
const APEX = "http://localhost:3000";
const OWNER = { email: "e2e-india-rzp-owner@calvy.test", password: process.env.TEST_PASSWORD || "CalvyDev#2026" };

type Sub = { id: string; status: string; startAt: number | null };
type Order = { id: string; amount: number; currency: string; paymentId: string | null };
const subs = new Map<string, Sub>();
const orders = new Map<string, Order>();
let server: http.Server;
let seq = 0;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = (() => { try { return JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch { return {}; } })();
      const json = (status: number, b: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname.replace(/^\/v1/, "");
      if (req.method === "POST" && path === "/plans") return json(200, { id: `plan_e2e_${body.item?.currency}_${body.item?.amount}` });
      if (req.method === "POST" && path === "/subscriptions") {
        const id = `sub_e2e_${++seq}`;
        subs.set(id, { id, status: "created", startAt: body.start_at ?? null });
        return json(200, { id, status: "created", plan_id: body.plan_id, start_at: body.start_at ?? null, paid_count: 0, short_url: `http://127.0.0.1:${PORT}/hosted/${id}`, notes: body.notes ?? {} });
      }
      let m = path.match(/^\/subscriptions\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const s = subs.get(m[1]);
        return s ? json(200, { id: s.id, status: s.status, plan_id: "plan_x", start_at: s.startAt, paid_count: 0, short_url: `http://127.0.0.1:${PORT}/hosted/${s.id}`, notes: {} }) : json(404, { error: { description: "not found" } });
      }
      m = path.match(/^\/subscriptions\/([^/]+)\/cancel$/);
      if (req.method === "POST" && m) { const s = subs.get(m[1]); if (s) s.status = "cancelled"; return json(200, {}); }
      if (req.method === "POST" && path === "/orders") {
        const id = `order_e2e_${++seq}`;
        orders.set(id, { id, amount: body.amount, currency: body.currency, paymentId: null });
        return json(200, { id, amount: body.amount, currency: body.currency, status: "created" });
      }
      m = path.match(/^\/orders\/([^/]+)\/payments$/);
      if (req.method === "GET" && m) {
        const o = orders.get(m[1]);
        return json(200, { items: o?.paymentId ? [{ id: o.paymentId, order_id: o.id, amount: o.amount, currency: o.currency, status: "captured", method: "upi" }] : [] });
      }
      m = path.match(/^\/payments\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const o = [...orders.values()].find((x) => x.paymentId === m![1]);
        return o ? json(200, { id: o.paymentId, order_id: o.id, amount: o.amount, currency: o.currency, status: "captured", method: "upi" }) : json(404, { error: { description: "not found" } });
      }
      // Razorpay's hosted subscription page: authorise, then the person walks back to Calvy.
      m = path.match(/^\/hosted\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const s = subs.get(m[1]);
        if (s) s.status = "authenticated";
        res.writeHead(200, { "content-type": "text/html" });
        return res.end(`<!doctype html><h1 data-testid="rzp-hosted">Razorpay: mandate authorised</h1>`);
      }
      // Razorpay's hosted checkout for an order: pay it, then POST back to Calvy cross-site with a signed result.
      if (req.method === "POST" && path === "/checkout/embedded") {
        const f = new URLSearchParams(Buffer.concat(chunks).toString());
        const o = orders.get(f.get("order_id") ?? "");
        if (!o) return json(404, { error: { description: "no order" } });
        o.paymentId = `pay_e2e_${++seq}`;
        const sig = createHmac("sha256", "ci_rzp_secret").update(`${o.id}|${o.paymentId}`).digest("hex");
        res.writeHead(200, { "content-type": "text/html" });
        return res.end(`<!doctype html><form id="f" method="POST" action="${(f.get("callback_url") ?? "").replace(/"/g, "&quot;")}"><input name="razorpay_payment_id" value="${o.paymentId}"><input name="razorpay_order_id" value="${o.id}"><input name="razorpay_signature" value="${sig}"></form><script>document.getElementById("f").submit()</script>`);
      }
      json(404, { error: { description: "not found" } });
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

async function chooseProWithCoupon(page: Page, code: string) {
  await page.goto("/dashboard/billing");
  await page.getByRole("button", { name: /Choose this plan/ }).first().click();
  await page.getByLabel("Coupon code").fill(code);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("two-step-note")).toBeVisible({ timeout: 30_000 });
}

/** Razorpay's own page cannot send anyone back: it opens in another tab while OUR waiting page stays here and moves on by itself once Razorpay confirms. */
async function approveOnRazorpay(page: Page, context: import("@playwright/test").BrowserContext) {
  await expect(page.getByRole("main").getByTestId("approve-wait")).toBeVisible({ timeout: 30_000 });
  const [popup] = await Promise.all([context.waitForEvent("page"), page.getByRole("main").getByTestId("approve-open").click()]);
  await expect(popup.getByTestId("rzp-hosted")).toBeVisible({ timeout: 30_000 });
  await popup.close();
  await expect(page).toHaveURL(/\/dashboard\/billing\?mandate=done/, { timeout: 60_000 });
}

test.describe.configure({ mode: "serial" });

test("100% coupon: no payment, only the mandate; with the checkout script blocked the owner is sent to Razorpay's own page and back, still signed in, plan active", async ({ page, context }) => {
  await signIn(page);
  await page.route("https://checkout.razorpay.com/**", (route) => route.abort());
  await chooseProWithCoupon(page, "E2E100");
  await expect(page.getByTestId("two-step-note")).toContainText("Step 1: nothing to pay");
  await expect(page.getByTestId("two-step-note")).toContainText("Step 2: set up auto-renew (₹5 verification, refunded)");
  await page.getByRole("button", { name: "Set up auto-renew and start" }).click();
  await approveOnRazorpay(page, context);
  await expect(page.getByText("auto-renew is set up").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("region", { name: "Current plan" })).toContainText("Premium");
  expect(new URL(page.url()).pathname).toBe("/dashboard/billing");
  expect(page.url()).not.toContain("/login");
  expect((await context.cookies(APEX)).some((c) => /next-auth\.session-token/.test(c.name)), "session cookie kept").toBe(true);
  await expect(page.getByTestId("auto-renew-banner")).toHaveCount(0);
});

test("Premium monthly to yearly (an upgrade with credit) with a 20% coupon: step 1 is an order on the plain pay page, paid on the hosted page and returned by cross-site POST; the plan is active and auto-renew is still to finish", async ({ page, context }) => {
  await signIn(page);
  await page.goto("/dashboard/billing");
  // India: Business is "Contact sales", so the upgrade with credit is Premium monthly -> yearly.
  await page.getByRole("button", { name: "Yearly" }).first().click();
  await page.getByRole("button", { name: "Switch to this plan" }).last().click();
  await page.getByLabel("Coupon code").fill("E2E20");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("two-step-note")).toContainText("Step 1: pay");
  // Step 1: Razorpay's checkout script is blocked, so our plain-HTML pay page sends the owner to Razorpay's hosted page by itself. That page (a stand-in
  // answering for api.razorpay.com) pays the order and POSTs the signed result back to Calvy from another site.
  await context.route("https://checkout.razorpay.com/**", (route) => route.abort());
  await context.route("https://api.razorpay.com/v1/checkout/embedded", async (route) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/v1/checkout/embedded`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: route.request().postData() ?? "" });
    await route.fulfill({ status: r.status, contentType: "text/html", body: await r.text() });
  });
  await page.getByRole("button", { name: /\(step 1 of 2\)/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/billing\?plan_order=/, { timeout: 60_000 });
  expect(page.url()).not.toContain("/login");
  await expect(page.getByTestId("auto-renew-banner").first()).toBeVisible();
  await expect(page.getByTestId("auto-renew-banner").first()).toContainText("Finish setting up auto-renew");
  await expect(page.getByRole("region", { name: "Current plan" })).toContainText("Premium");
  // Step 2 is a plain form post: it lands on Razorpay's own mandate page.
  await page.getByTestId("auto-renew-button").first().click();
  await approveOnRazorpay(page, context);
  await expect(page.getByTestId("auto-renew-banner")).toHaveCount(0, { timeout: 60_000 });
});
