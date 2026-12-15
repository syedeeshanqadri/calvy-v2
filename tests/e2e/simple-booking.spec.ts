import { test, expect, type Browser, type Page } from "@playwright/test";
import http from "node:http";

// The simple booking form (/<slug>/book/simple) with JavaScript OFF: service -> date and time -> details -> confirm -> hand-off to the apex /pay page for the Rs 10 order.
// The booking itself is made by /api/bookings (the same handler as the normal page); Razorpay is the same stand-in server as tests/e2e/tenant-checkout.spec.ts.
// Needs FEATURE_ONLINE_PAYMENTS=1, RAZORPAY_* test keys with RAZORPAY_API_URL=http://127.0.0.1:4011, and the e2e fixtures (see that file).
const SLUG = "e2e-pay-studio";
const TENANT = `http://${SLUG}.localhost:3000`;
const PORT = Number(process.env.E2E_FAKE_RAZORPAY_PORT ?? 4011);
const orders = new Map<string, unknown>();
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
        const id = `order_simple${Date.now().toString(36)}${orders.size}`;
        orders.set(id, body);
        return json(200, { id, status: "created", amount: body.amount, currency: body.currency });
      }
      json(404, { error: { description: "not found" } });
    });
  });
  await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
});
test.afterAll(async () => { await new Promise((r) => server.close(r)); });

async function noJs(browser: Browser) {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  return { ctx, page, urls };
}

/** Service -> a date with open times -> the details step. */
async function toDetails(page: Page) {
  await page.goto(`${TENANT}/book/simple`);
  await expect(page.getByTestId("simple-booking")).toBeVisible();
  await page.locator('input[name="s"]').first().check();
  await page.getByRole("button", { name: "Continue" }).click();
  for (let day = 2; day < 12; day++) {
    const d = new Date(Date.now() + day * 86_400_000).toISOString().slice(0, 10);
    await page.locator("#sb-date").fill(d);
    await page.getByRole("button", { name: /Show times/ }).click();
    if (await page.locator('input[name="time"]').count()) break;
  }
  await expect(page.locator('input[name="time"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#sb-name")).toBeVisible();
}

test("scripts off: book through the simple form and land on the apex payment page for the Rs 10 order", async ({ browser }) => {
  test.setTimeout(120_000);
  const before = orders.size;
  const { ctx, page, urls } = await noJs(browser);
  await toDetails(page);
  const email = `simple-${Date.now().toString(36)}@calvy.test`;
  await page.locator("#sb-name").fill("Simple Booker");
  await page.locator("#sb-email").fill(email);
  await page.locator("#sb-phone").fill("9876543210");
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:3000\/pay\//, { timeout: 60_000 }); // the apex pay page, not the business's own address
  expect(orders.size).toBe(before + 1);
  for (const u of urls) { expect(u).not.toContain(encodeURIComponent(email)); expect(u).not.toContain("9876543210"); }
  await ctx.close();
});

test("scripts off: a 9-digit phone is refused by the server with a clear message and the typed details stay", async ({ browser }) => {
  test.setTimeout(120_000);
  const before = orders.size;
  const { ctx, page } = await noJs(browser);
  await toDetails(page);
  await page.locator("#sb-name").fill("Nine Digits");
  await page.locator("#sb-email").fill(`nine-${Date.now().toString(36)}@calvy.test`);
  await page.locator("#sb-phone").fill("979797997");
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByTestId("simple-error")).toBeVisible();
  await expect(page.locator("#sb-name")).toHaveValue("Nine Digits");
  await expect(page.locator("#sb-phone")).toHaveValue("979797997");
  expect(orders.size).toBe(before); // nothing reached Razorpay
  await ctx.close();
});

test("the simple form is noindex with the main page as canonical, and the main page links to it", async ({ browser, request }) => {
  const { ctx, page } = await noJs(browser);
  await page.goto(`${TENANT}/book/simple`);
  expect(await page.locator('meta[name="robots"]').first().getAttribute("content")).toContain("noindex");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(/\/book$/);
  await ctx.close();
  const main = await request.get(`${TENANT}/book`);
  expect(await main.text()).toContain("Having trouble? Use the simple booking form");
});

test("an unpublished site answers the simple form exactly like its main booking page", async ({ request }) => {
  const slug = "e2e-unverified-studio";
  const a = await request.get(`http://${slug}.localhost:3000/book`);
  const b = await request.get(`http://${slug}.localhost:3000/book/simple`);
  expect(b.status()).toBe(a.status());
  expect(await b.text()).not.toContain('data-testid="simple-booking"');
});
