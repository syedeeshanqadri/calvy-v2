import { test, expect, type Browser } from "@playwright/test";

// Essential pages without JavaScript. Step 1 (this file's first tests): a form can never put a password, code or email in a URL, and the signed-in
// app says plainly that it needs scripts instead of showing dead buttons. Later steps add real no-JS sign-in, sign-up, code entry and booking.
const OWNER = { email: "e2e-plan-owner@calvy.test", password: process.env.TEST_PASSWORD || "CalvyDev#2026" };

async function noJsPage(browser: Browser, baseURL: string | undefined) {
  const ctx = await browser.newContext({ javaScriptEnabled: false, baseURL });
  return { ctx, page: await ctx.newPage() };
}

for (const [path, fields] of [
  ["/login", [["#login-email", "someone@delivered.resend.dev"], ["#login-password", "Sup3r-Secret-Pass"]]],
  ["/signup", [["#signup-name", "No Script"], ["#signup-email", "someone@delivered.resend.dev"], ["#signup-business", "No Script Studio"]]],
  ["/forgot-password", [["input[type=email]", "someone@delivered.resend.dev"]]],
] as const) {
  test(`JavaScript off: submitting ${path} sends nothing in a URL and says what to do`, async ({ browser, baseURL }) => {
    const { ctx, page } = await noJsPage(browser, baseURL);
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(path);
    for (const [sel, value] of fields) await page.locator(sel).first().fill(value);
    await page.locator("form button[type=submit]").first().click();
    await expect(page.getByTestId("needs-js")).toBeVisible();
    for (const u of urls) { expect(u).not.toContain("Sup3r"); expect(u).not.toContain("delivered.resend.dev"); }
    expect(page.url()).not.toContain("Sup3r");
    await ctx.close();
  });
}

test("JavaScript off: the dashboard says it needs JavaScript", async ({ browser, baseURL, page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("you@business.com").fill(OWNER.email);
  await page.getByPlaceholder("••••••••").fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  const state = await page.context().storageState();
  const ctx = await browser.newContext({ javaScriptEnabled: false, baseURL, storageState: state });
  const p = await ctx.newPage();
  await p.goto("/dashboard");
  await expect(p.getByTestId("needs-js-noscript")).toContainText("needs JavaScript. Please allow scripts for calvy.io");
  await ctx.close();
});

test("scripts blocked (not off): the dashboard shows the message after a few seconds, and a working page never does", async ({ browser, baseURL, page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("you@business.com").fill(OWNER.email);
  await page.getByPlaceholder("••••••••").fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  // A page whose scripts run: the message stays hidden well past the delay.
  await page.waitForTimeout(6500);
  await expect(page.getByTestId("needs-js-failed")).toBeHidden();
  const state = await page.context().storageState();
  const ctx = await browser.newContext({ baseURL, storageState: state });
  const p = await ctx.newPage();
  await p.route("**/_next/static/**", (r) => r.abort());
  await p.goto("/dashboard");
  await expect(p.getByTestId("needs-js-failed")).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});
