import { test, expect, type Page, type Route } from "@playwright/test";
import http from "node:http";
import { createHmac } from "node:crypto";

// The ₹10 confirmation-fee checkout, run from a TENANT subdomain host exactly as customers do (apex checkout):
//   tenant origin: book (same-origin POST /api/bookings creates the hold + the Razorpay order)
//   → full-page navigation to <apex>/pay/<signed token> → Razorpay Checkout (stubbed) → form POST to <apex>/api/payments/razorpay/return
//     (signature verified, payment read back) → <apex>/booking/return → "Back to <business>".
// No cross-origin fetch is allowed anywhere in that chain: the test fails on any request from the tenant page to another origin.
// Razorpay itself is a stand-in HTTP server (the app reads RAZORPAY_API_URL, honoured with test keys only) and its checkout script is stubbed.
// Needs the app started with: FEATURE_ONLINE_PAYMENTS=1 RAZORPAY_KEY_ID=rzp_test_ci RAZORPAY_KEY_SECRET=ci_rzp_secret
// RAZORPAY_API_URL=http://127.0.0.1:4011 (see .github/workflows/ci.yml), the e2e fixtures (business e2e-pay-studio) and NEXT_PUBLIC_ROOT_DOMAIN=localhost.
const SLUG = "e2e-pay-studio";
const PORT = Number(process.env.E2E_FAKE_RAZORPAY_PORT ?? 4011);
const KEY_SECRET = "ci_rzp_secret";
const TENANT_ORIGIN = `http://${SLUG}.localhost:3000`;
const APEX_ORIGIN = "http://localhost:3000";

type Order = { id: string; status: "created" | "paid"; body: { amount: number; currency: string; receipt: string; notes?: { calvyOrderId?: string } } };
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
        // Razorpay's own rule: a receipt over 40 characters is refused.
        if (String(body.receipt ?? "").length > 40) return json(400, { error: { description: "receipt: the length must be no more than 40." } });
        const id = `order_e2e${Date.now().toString(36)}${orders.size}`;
        orders.set(id, { id, status: "created", body });
        return json(200, { id, status: "created", amount: body.amount, currency: body.currency });
      }
      const o = url.pathname.match(/^\/orders\/([^/]+)$/);
      if (req.method === "GET" && o) {
        const order = orders.get(o[1]);
        return order ? json(200, { id: order.id, status: order.status }) : json(404, { error: { description: "order not found" } });
      }
      const p = url.pathname.match(/^\/payments\/pay_([^/]+)$/);
      if (req.method === "GET" && p) {
        const order = orders.get(p[1]);
        return order ? json(200, { id: `pay_${order.id}`, order_id: order.id, amount: order.body.amount, currency: order.body.currency, status: "captured", method: "upi" }) : json(404, { error: { description: "payment not found" } });
      }
      json(404, { error: { description: "not found" } });
    });
  });
  await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise((r) => server.close(r)); });

type Seen = { sdkOrigin: string | null; options: { callback_url?: string; amount?: number; config?: { display?: { sequence?: string[] } } } | null };

/** Razorpay Checkout, stubbed: marks the order paid on the stand-in server, then does what Razorpay does: POST the signed result to callback_url. */
async function stubRazorpayCheckout(page: Page, seen: Seen) {
  await page.exposeFunction("__e2ePay", (options: Seen["options"] & { order_id: string }) => {
    const o = orders.get(options.order_id);
    if (!o) throw new Error("unknown order " + options.order_id);
    o.status = "paid";
    seen.options = options;
    const paymentId = `pay_${o.id}`;
    return { razorpay_order_id: o.id, razorpay_payment_id: paymentId, razorpay_signature: createHmac("sha256", KEY_SECRET).update(`${o.id}|${paymentId}`).digest("hex") };
  });
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.Razorpay = function (o) { return { open: async function () {
      var fields = await window.__e2ePay(JSON.parse(JSON.stringify(o)));
      var f = document.createElement("form");
      f.method = "POST"; f.action = o.callback_url;
      Object.keys(fields).forEach(function (k) { var i = document.createElement("input"); i.type = "hidden"; i.name = k; i.value = fields[k]; f.appendChild(i); });
      document.body.appendChild(f); f.submit();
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

test("tenant booking → apex /pay → Razorpay → /booking/return → back to the tenant, with no cross-origin fetch", async ({ page }) => {
  const seen: Seen = { sdkOrigin: null, options: null };
  await stubRazorpayCheckout(page, seen);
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

  const returned: string[] = [];
  page.on("response", (res) => { if (res.url().includes("/api/payments/razorpay/return")) returned.push(res.headers()["location"] ?? ""); });

  await bookFromTenant(page, "9876543210");
  const pay = page.getByRole("button", { name: /Pay .*10.* book|Confirm booking/ });
  await expect(pay).toBeVisible();
  await expect(page.getByText("We'll hold this slot for 15 minutes while you complete the payment.")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("16 minutes");
  await pay.click();

  // The hold + order were created on the TENANT origin; then the page navigated to the apex pay page and on to Razorpay and back.
  await page.waitForURL(/\/booking\/return\?order_id=/, { timeout: 60_000 });
  expect(posts).toHaveLength(1);
  expect(new URL(posts[0].url).origin).toBe(TENANT_ORIGIN);
  expect(posts[0].status).toBe(200);
  expect(seen.sdkOrigin).toBe(APEX_ORIGIN);
  expect(new URL(page.url()).origin).toBe(APEX_ORIGIN);
  // The redirect itself names the public address, never the one the server listens on.
  expect(returned).toHaveLength(1);
  expect(returned[0].startsWith(`${APEX_ORIGIN}/booking/return?order_id=`), returned[0]).toBe(true);
  expect([...orders.values()].at(-1)?.body.amount).toBe(1000);
  expect(seen.options?.callback_url).toContain(`${APEX_ORIGIN}/api/payments/razorpay/return?order_id=`);
  expect(seen.options?.config?.display?.sequence?.[0]).toBe("block.upi");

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
  expect(orders.size).toBe(before); // nothing reached the booking API or Razorpay
  await expect(page.getByText("Network error")).toHaveCount(0);
});

// Brave Shields and ad blockers. The checkout window either cannot load its script, or loads it and never appears: both must end on Razorpay's
// hosted page (a plain form post, stood in for here) and come back through the same signed return.
async function stubHostedPage(page: Page, seen: { fields: Record<string, string> | null }) {
  await page.route("https://api.razorpay.com/v1/checkout/embedded", async (route) => {
    const fields = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ""));
    seen.fields = fields;
    const order = orders.get(fields.order_id);
    if (!order) return route.fulfill({ status: 400, body: "unknown order" });
    order.status = "paid";
    const paymentId = `pay_${order.id}`;
    const signature = createHmac("sha256", KEY_SECRET).update(`${order.id}|${paymentId}`).digest("hex");
    const input = (n: string, v: string) => `<input type="hidden" name="${n}" value="${v}">`;
    await route.fulfill({ contentType: "text/html", body: `<form method="POST" action="${fields.callback_url}">${input("razorpay_order_id", order.id)}${input("razorpay_payment_id", paymentId)}${input("razorpay_signature", signature)}</form><script>document.forms[0].submit()</script>` });
  });
}

let client = 0;
async function payFromTenant(page: Page) {
  // Each run books as its own client: the booking API allows 10 attempts a minute from one address, and this file makes more than that.
  const ip = `10.9.${process.pid % 250}.${++client}`;
  await page.route("**/api/bookings", (route) => route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ip, "x-real-ip": ip } }));
  await page.addInitScript(() => { document.addEventListener("securitypolicyviolation", (e) => console.log(`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI}`)); });
  const violations: string[] = [];
  page.on("console", (m) => { if (m.text().startsWith("CSP-VIOLATION")) violations.push(m.text()); });
  await bookFromTenant(page, "9876543210");
  await page.getByRole("button", { name: /Pay .*10.* book|Confirm booking/ }).click();
  return violations;
}

/** Watches the Razorpay page: when it arrived, and when the hosted form left. The spinner must be gone, one way or another, within 8 seconds. */
function timing(page: Page) {
  const t = { arrived: 0, left: 0 };
  page.on("request", (r) => {
    if (r.isNavigationRequest() && /\/pay\/[^/]+\/razorpay/.test(r.url())) t.arrived ||= Date.now();
    if (r.url() === "https://api.razorpay.com/v1/checkout/embedded") t.left ||= Date.now();
  });
  return t;
}
const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";
const js = (body: string) => (route: Route) => route.fulfill({ contentType: "application/javascript", body });
/** A checkout window whose frame says it has rendered, either on screen or hidden by a blocker. */
const windowStub = (hidden: boolean) => `window.Razorpay = function () { return { open: function () {
  var c = document.createElement("div"); c.className = "razorpay-container"; c.style.cssText = "position:fixed;inset:0;z-index:99999;${hidden ? "display:none" : ""}";
  var f = document.createElement("iframe"); f.className = "razorpay-checkout-frame"; f.style.cssText = "width:100%;height:100%;border:0"; f.src = "https://api.razorpay.com/v1/checkout/public";
  c.appendChild(f); document.body.appendChild(c);
} }; };`;
const stubFrame = (page: Page) => page.route("https://api.razorpay.com/v1/checkout/public*", (r) => r.fulfill({ contentType: "text/html", body: `<p>stub window</p><script>parent.postMessage(JSON.stringify({ source: "frame", event: "render" }), "*")</script>` }));

const BROKEN: Array<[string, (page: Page) => Promise<unknown>]> = [
  ["the checkout script is blocked", (p) => p.route(SCRIPT_URL, (r) => r.abort("blockedbyclient"))],
  ["every Razorpay script and asset is blocked, as by Shields", (p) => p.route(/https:\/\/([a-z0-9-]+\.)*razorpay\.com\/.*\.js/, (r) => r.abort("blockedbyclient"))],
  ["the script never answers", (p) => p.route(SCRIPT_URL, () => {})],
  ["the script loads but no window appears", (p) => p.route(SCRIPT_URL, js("window.Razorpay = function () { return { open: function () {} }; };"))],
  ["the script loads without its object", (p) => p.route(SCRIPT_URL, js(""))],
  ["opening the window throws", (p) => p.route(SCRIPT_URL, js("window.Razorpay = function () { throw new Error('forced'); };"))],
  ["the frame renders but is hidden", async (p) => { await stubFrame(p); await p.route(SCRIPT_URL, js(windowStub(true))); }],
  ["the browser's storage and fetch throw too", async (p) => {
    await p.addInitScript(() => { if (!/razorpay$/.test(location.pathname)) return; Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error("forced"); }; window.fetch = () => { throw new Error("forced"); }; });
    await p.route(SCRIPT_URL, (r) => r.abort("blockedbyclient"));
  }],
  ["the browser is Brave", async (p) => { await p.addInitScript(() => Object.defineProperty(navigator, "brave", { value: {} })); }],
];

for (const [name, arrange] of BROKEN) {
  test(`blocked checkout: ${name} -> hosted page within 8s -> booked`, async ({ page }) => {
    const seen = { fields: null as Record<string, string> | null };
    await stubHostedPage(page, seen);
    await arrange(page);
    const t = timing(page);
    const violations = await payFromTenant(page);
    await page.waitForURL(/\/booking\/return\?order_id=/, { timeout: 60_000 });
    await expect(page.getByText(/You.re booked/)).toBeVisible({ timeout: 60_000 });
    expect(new URL(page.url()).origin).toBe(APEX_ORIGIN);
    expect(t.left - t.arrived).toBeLessThan(8_000);
    expect(seen.fields?.callback_url).toContain(`${APEX_ORIGIN}/api/payments/razorpay/return?order_id=`);
    expect(seen.fields?.cancel_url).toContain("back=1");
    expect(violations).toEqual([]);
  });
}

test("a window that is really on screen is left alone, with the button ready behind it", async ({ page }) => {
  const seen = { fields: null as Record<string, string> | null };
  await stubHostedPage(page, seen);
  await stubFrame(page);
  await page.route(SCRIPT_URL, js(windowStub(false)));
  await payFromTenant(page);
  await page.waitForURL(/\/razorpay\?t=/, { timeout: 60_000, waitUntil: "commit" });
  await page.waitForTimeout(8_000);
  expect(seen.fields).toBeNull();
  await expect(page.getByTestId("pay-spinner")).toBeHidden();
  await expect(page.locator("iframe.razorpay-checkout-frame")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to payment" })).toBeVisible();
});

test("with no JavaScript at all the spinner still gives way to a working button", async ({ page, browser }) => {
  await page.route(SCRIPT_URL, () => {});
  await payFromTenant(page);
  await page.waitForURL(/\/razorpay\?t=/, { timeout: 60_000, waitUntil: "commit" });
  const url = page.url();
  await page.goto("about:blank");
  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  let posted = "";
  await plain.route("https://api.razorpay.com/v1/checkout/embedded", (r) => { posted = r.request().postData() ?? ""; return r.fulfill({ contentType: "text/html", body: "<p>hosted checkout</p>" }); });
  const response = await plain.goto(url);
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(plain.getByTestId("pay-spinner")).toBeVisible();
  await expect(plain.getByTestId("pay-spinner")).toBeHidden({ timeout: 8_000 });
  await plain.getByRole("button", { name: "Continue to payment" }).click();
  await expect(plain.getByText("hosted checkout")).toBeVisible();
  expect(new URLSearchParams(posted).get("order_id")).toMatch(/^order_/);
  await context.close();
});

test("blocked checkout and hosted page: says what to do, with Retry and the hold timer", async ({ page }) => {
  await page.route(SCRIPT_URL, (route) => route.abort("blockedbyclient"));
  await page.route("https://api.razorpay.com/**", (route) => route.abort("aborted"));
  await payFromTenant(page);
  await expect(page.getByTestId("pay-blocked")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("pay-blocked")).toContainText("Turn off ad-blocking/Brave Shields for calvy.io or try another browser");
  await expect(page.getByTestId("pay-spinner")).toBeHidden();
  await expect(page.getByTestId("pay-hold-timer")).toContainText(/1[0-5]:\d\d/);
  await expect(page.getByRole("link", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to payment" })).toBeVisible();
});

// The page after paying is rendered by the server: a browser that runs none of our scripts must still show the whole answer.
test("return page: complete with JavaScript off, and with Razorpay and every script blocked", async ({ page, browser }) => {
  await stubRazorpayCheckout(page, { sdkOrigin: null, options: null });
  await payFromTenant(page);
  await expect(page.getByText(/You.re booked/)).toBeVisible({ timeout: 60_000 });
  const url = page.url();

  const plainContext = await browser.newContext({ javaScriptEnabled: false });
  const blockedContext = await browser.newContext();
  await blockedContext.route(/razorpay\.com|\/_next\/static\/.*\.js/, (r) => r.abort("blockedbyclient"));
  for (const context of [plainContext, blockedContext]) {
    const p = await context.newPage();
    const response = await p.goto(url);
    expect(response?.headers()["cache-control"]).toContain("no-store");
    await expect(p.getByRole("heading", { name: /You.re booked/ })).toBeVisible();
    await expect(p.getByText("Pay Test Cut")).toBeVisible();
    await expect(p.getByTestId("back-to-business")).toHaveAttribute("href", new RegExp(SLUG));
    await expect(p.getByRole("link", { name: "Book another appointment" })).toBeVisible();
    await context.close();
  }
});

test("return page with JavaScript off: an unpaid order says it is confirming, reloads by itself, and then shows the booking", async ({ page, browser }) => {
  await page.route(SCRIPT_URL, () => {});
  await payFromTenant(page);
  await page.waitForURL(/\/razorpay\?t=/, { timeout: 60_000, waitUntil: "commit" });
  const orderId = new URL(page.url()).pathname.split("/")[2];
  await page.goto("about:blank");
  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  await plain.goto(`${APEX_ORIGIN}/booking/return?order_id=${orderId}`);
  await expect(plain.getByRole("heading", { name: /Confirming your payment/ })).toBeVisible();
  await plain.waitForURL(/[?&]n=1/, { timeout: 10_000 });
  // Paid at Razorpay, no webhook and no callback: the server asks Razorpay itself on the next reload.
  const order = [...orders.values()].find((o) => o.body.notes?.calvyOrderId === orderId || o.body.receipt === orderId) ?? [...orders.values()].at(-1)!;
  order.status = "paid";
  await expect(plain.getByRole("heading", { name: /You.re booked/ })).toBeVisible({ timeout: 15_000 });
  await context.close();
});
