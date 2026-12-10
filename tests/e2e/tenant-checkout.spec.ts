import { test, expect, type Page } from "@playwright/test";
import http from "node:http";
import type { AddressInfo } from "node:net";

// The ₹10 confirmation-fee checkout, run from a TENANT subdomain host exactly as customers do (pre-live hardening, apex checkout):
//   tenant origin: book (same-origin POST /api/bookings creates the hold + the Cashfree order)
//   → full-page navigation to <apex>/pay/<signed token> → Cashfree checkout (SDK stubbed) → <apex>/booking/return → "Back to <business>".
// No cross-origin fetch is allowed anywhere in that chain: the test fails on any request from the tenant page to another origin.
// Cashfree itself is a stand-in HTTP server (the app reads CASHFREE_SANDBOX_API_URL, honoured in sandbox mode only) and its SDK script is stubbed.
// Needs the app started with: FEATURE_ONLINE_PAYMENTS=1 CASHFREE_APP_ID=TESTCI CASHFREE_SECRET_KEY=cfsk_ma_test_ci CASHFREE_ENV=sandbox
// CASHFREE_SANDBOX_API_URL=http://127.0.0.1:4010 (see .github/workflows/ci.yml), the e2e fixtures (business e2e-pay-studio) and NEXT_PUBLIC_ROOT_DOMAIN=localhost.
const SLUG = "e2e-pay-studio";
const PORT = Number(process.env.E2E_FAKE_CASHFREE_PORT ?? 4010);
const TENANT_ORIGIN = `http://${SLUG}.localhost:3000`;
const APEX_ORIGIN = "http://localhost:3000";

type Order = { id: string; status: "ACTIVE" | "PAID"; body: { customer_details?: { customer_phone?: string }; order_meta?: { return_url?: string }; order_amount?: number } };
const orders = new Map<string, Order>();
let server: http.Server;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "POST" && url.pathname === "/orders") {
        const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        // Cashfree's own rule, as seen in production: a phone that is not a valid number is refused.
        if (!/^(\+91)?[6-9]\d{9}$/.test(body.customer_details?.customer_phone ?? "")) {
          return json(400, { message: `customer_details.customer_phone : should be a valid phone number. Value received: ${body.customer_details?.customer_phone}` });
        }
        orders.set(body.order_id, { id: body.order_id, status: "ACTIVE", body });
        return json(200, { order_id: body.order_id, payment_session_id: `session_${body.order_id}`, order_expiry_time: body.order_expiry_time });
      }
      const m = url.pathname.match(/^\/orders\/([^/]+)$/);
      if (req.method === "GET" && m) {
        const o = orders.get(decodeURIComponent(m[1]));
        return o ? json(200, { order_id: o.id, order_status: o.status }) : json(404, { message: "order not found" });
      }
      json(404, { message: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise((r) => server.close(r)); });

/** Cashfree's SDK, stubbed: marks the order paid on the stand-in server, then does what Cashfree does: send the customer to the order's return_url. */
async function stubCashfreeSdk(page: Page, seen: { sdkOrigin: string | null; mode: string | null }) {
  await page.exposeFunction("__e2ePay", (sessionId: string) => {
    const o = orders.get(sessionId.replace(/^session_/, ""));
    if (!o) throw new Error("unknown order " + sessionId);
    o.status = "PAID";
    return o.body.order_meta?.return_url?.replace("{order_id}", o.id) ?? "";
  });
  await page.route("https://sdk.cashfree.com/js/v3/cashfree.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.Cashfree = function (o) { return { checkout: async function (c) {
      window.__cf = { mode: o.mode, origin: location.origin };
      var to = await window.__e2ePay(c.paymentSessionId);
      location.assign(to);
    } }; };`,
  }));
  page.on("framenavigated", async (f) => {
    if (f !== page.mainFrame() || !f.url().includes("/pay/")) return;
    seen.sdkOrigin = new URL(f.url()).origin;
  });
}

const continueBtn = (page: Page) => page.getByRole("button", { name: /^continue/i });

async function bookFromTenant(page: Page, phone: string, opts: { stopAtDetails?: boolean } = {}) {
  await page.goto(`${TENANT_ORIGIN}/book`);
  await expect(page.getByRole("heading", { name: "Choose services" })).toBeVisible();
  await page.getByRole("checkbox", { name: /^Pay Test Cut\b/ }).first().click();
  await continueBtn(page).click();
  const noPref = page.getByText("No preference");
  if (await noPref.count()) { await noPref.first().click(); await continueBtn(page).click(); }
  await expect(page.getByText("Pick a date & time")).toBeVisible();
  const loaded = page.locator(".bk-cal-grid[aria-busy='false']");
  const days = page.locator(".bk-cal-grid button:not([disabled])");
  const goTo = page.getByRole("button", { name: "Go to date" });
  const slots = page.locator(".bk-slots button:not([disabled])");
  let picked = false;
  for (let attempt = 0; attempt < 8 && !picked; attempt++) {
    await expect(loaded).toBeVisible({ timeout: 30_000 });
    await expect(days.first().or(goTo).first()).toBeVisible({ timeout: 30_000 });
    if (await goTo.isVisible()) { await goTo.click(); continue; }
    const count = await days.count();
    if (!count) continue;
    await days.nth(attempt % count).click({ timeout: 5_000 });
    if (await slots.first().waitFor({ timeout: 10_000 }).then(() => true, () => false)) { await slots.first().click(); picked = true; }
  }
  expect(picked, "a free slot").toBe(true);
  await continueBtn(page).click();
  const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  await page.locator("#booking-name").fill(`E2E Payer ${id}`);
  await page.locator("#booking-phone").fill(phone);
  await page.locator("#booking-email-address").fill(`e2e-pay-${id}@calvy.test`);
  if (opts.stopAtDetails) return;
  await continueBtn(page).click();
}

test("tenant booking → apex /pay → Cashfree → /booking/return → back to the tenant, with no cross-origin fetch", async ({ page }) => {
  const seen = { sdkOrigin: null as string | null, mode: null as string | null };
  await stubCashfreeSdk(page, seen);
  // Any XHR/fetch from a tenant page to another origin is a failure (the hand-off is a full-page navigation, never a CORS call).
  const crossOrigin: string[] = [];
  page.on("request", (r) => {
    const f = r.frame();
    if (!f || f !== page.mainFrame()) return;
    if (!["fetch", "xhr"].includes(r.resourceType())) return;
    if (new URL(f.url()).origin === TENANT_ORIGIN && new URL(r.url()).origin !== TENANT_ORIGIN) crossOrigin.push(r.url());
  });
  const posts: { url: string; status: number }[] = [];
  page.on("response", (res) => { if (res.request().method() === "POST" && res.url().includes("/api/bookings")) posts.push({ url: res.url(), status: res.status() }); });

  await bookFromTenant(page, "9876543210");
  const pay = page.getByRole("button", { name: /Pay .*10.* book|Confirm booking/ });
  await expect(pay).toBeVisible();
  await expect(page.getByText("We'll hold this slot for 15 minutes while you complete the payment.")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("16 minutes");
  await pay.click();

  // The hold + order were created on the TENANT origin; then the page navigated to the apex pay page and on to Cashfree and back.
  await page.waitForURL(/\/booking\/return\?order_id=/, { timeout: 60_000 });
  expect(posts).toHaveLength(1);
  expect(new URL(posts[0].url).origin).toBe(TENANT_ORIGIN);
  expect(posts[0].status).toBe(200);
  expect(seen.sdkOrigin).toBe(APEX_ORIGIN);
  expect(new URL(page.url()).origin).toBe(APEX_ORIGIN);
  expect([...orders.values()].at(-1)?.body.order_meta?.return_url).toContain(`${APEX_ORIGIN}/booking/return`);

  await expect(page.getByText(/You.re booked/)).toBeVisible({ timeout: 60_000 });
  // Back to the tenant site (the link is the business's own address).
  await expect(page.getByTestId("back-to-business")).toHaveAttribute("href", new RegExp(SLUG));
  expect(crossOrigin, "no cross-origin fetch from the tenant page").toEqual([]);
});

test("a number the gateway would refuse is caught inline on the form, so the pay step is never reached", async ({ page }) => {
  const before = orders.size;
  const posts: number[] = [];
  page.on("response", (res) => { if (res.request().method() === "POST" && res.url().includes("/api/bookings")) posts.push(res.status()); });
  await bookFromTenant(page, "979797997", { stopAtDetails: true }); // the 9-digit number from the production failure
  const phone = page.locator("#booking-phone");
  await phone.blur();
  const msg = page.getByText("Enter a 10-digit mobile number starting with 6, 7, 8 or 9.");
  await expect(msg).toBeVisible();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  await expect(continueBtn(page)).toBeDisabled();
  // Starts with 5: also refused. A valid number clears the message and lets the customer continue.
  await phone.fill("5876543210");
  await expect(msg).toBeVisible();
  await phone.fill("+91 98765 43210");
  await expect(msg).toHaveCount(0);
  await expect(continueBtn(page)).toBeEnabled();
  expect(posts).toEqual([]);
  expect(orders.size).toBe(before); // nothing reached the booking API or Cashfree
  await expect(page.getByText("Network error")).toHaveCount(0);
});
