import { test, expect, type Browser } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hashCode } from "../../lib/emailCode";

// Accounts without JavaScript (Chromium with scripts OFF): password sign-in, "Email me a sign-in link", the link's page, sign-up (the 6-digit-code bot check)
// and the 6-digit code entry. Every form is a real <form method="post"> to /api/form/*, answered by a redirect; nothing typed ever appears in a URL.
const OWNER = { email: "e2e-plan-owner@calvy.test", password: process.env.TEST_PASSWORD || "CalvyDev#2026" };

async function noJs(browser: Browser, baseURL: string | undefined) {
  const ctx = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await ctx.newPage();
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  return { ctx, page, urls };
}
const noSecrets = (urls: string[], ...secrets: string[]) => { for (const u of urls) for (const s of secrets) expect(u).not.toContain(encodeURIComponent(s)); };

test("sign in with a password: wrong one shows a server-rendered message, right one reaches the dashboard", async ({ browser, baseURL }) => {
  const { ctx, page, urls } = await noJs(browser, baseURL);
  await page.goto("/login");
  await page.locator("#login-email").fill(OWNER.email);
  await page.locator("#login-password").fill("Wrong-Pass-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Invalid email or password.")).toBeVisible();
  await page.locator("#login-email").fill(OWNER.email);
  await page.locator("#login-password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  noSecrets(urls, OWNER.password, "Wrong-Pass-123");
  await ctx.close();
});

test("a post from another site, or without the form token, is refused", async ({ browser, baseURL, request }) => {
  const { ctx, page } = await noJs(browser, baseURL);
  const cross = await request.post("/api/form/login", { form: { email: OWNER.email, password: OWNER.password, csrf: "x" }, headers: { origin: "https://evil.example" }, maxRedirects: 0 });
  expect(cross.status()).toBe(403); // the proxy's cross-site guard
  const noToken = await request.post("/api/form/login", { form: { email: OWNER.email, password: OWNER.password }, headers: { origin: baseURL! }, maxRedirects: 0 });
  expect(noToken.status()).toBe(303);
  expect(noToken.headers()["location"]).toContain("e=csrf");
  expect(noToken.headers()["set-cookie"] ?? "").not.toContain("session-token");
  await page.goto("/login?e=csrf");
  await expect(page.getByText("Your page was out of date")).toBeVisible();
  await ctx.close();
});

test("'Email me a sign-in link' works as a plain form, and the emailed link's button signs in", async ({ browser, baseURL, request }) => {
  const { ctx, page, urls } = await noJs(browser, baseURL);
  await page.goto("/login");
  await page.locator("#login-email").fill(OWNER.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page).toHaveURL(/sent=1/);
  await expect(page.getByText("we have sent a sign-in link")).toBeVisible();
  // The link itself: the test hook (AUTH_TEST_RETURN_TOKEN) returns the token to a script-enabled API call; the person's browser stays script-less.
  const r = await request.post("/api/auth/magic-link", { data: { email: OWNER.email }, headers: { origin: baseURL! } });
  const { devToken } = await r.json();
  expect(devToken).toBeTruthy();
  await page.goto(`/auth/magic?token=${devToken}`);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  noSecrets(urls, OWNER.password);
  await ctx.close();
});

test("sign-up without scripts: bot check by 6-digit code, held offline until verified; the code form verifies", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const prisma = new PrismaClient();
  const email = `nojs-${Date.now().toString(36)}@calvy.test`;
  const { ctx, page, urls } = await noJs(browser, baseURL);
  try {
    await page.goto("/signup");
    await page.locator("#signup-name").fill("No Script Owner");
    await page.locator("#signup-email").fill(email);
    await page.locator("#signup-timezone").selectOption("Europe/London");
    await page.locator("#signup-business").fill("No Script Studio");
    await page.waitForTimeout(3500); // the fallback's minimum fill time, measured by the server from a signed stamp
    await page.getByRole("button", { name: "Get started" }).click();
    await expect(page).toHaveURL(/\/verify-code/, { timeout: 60_000 });
    const user = await prisma.user.findFirstOrThrow({ where: { email } });
    expect(user.botCheck).toBe("fallback"); // never skipped: this account is held offline until the email code is entered
    expect(user.emailVerified).toBeNull();

    await page.getByRole("button", { name: "Email me a 6-digit code" }).click();
    await expect(page.getByTestId("verify-message")).toContainText("We sent a 6-digit code");
    await page.locator("#verify-code").fill("000000");
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByTestId("verify-message")).toContainText("not right");
    // The code is emailed (not readable here): replace its hash with the one for a known code, as the app would have stored it.
    await prisma.emailVerifyCode.update({ where: { userId: user.id }, data: { codeHash: hashCode(user.id, "123456"), attempts: 0 } });
    await page.locator("#verify-code").fill("123456");
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByTestId("verify-done")).toBeVisible();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).not.toBeNull();
    noSecrets(urls, email, "123456");
  } finally {
    await ctx.close();
    await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});

test("sign-up without scripts is refused when the form was open for under 3 seconds (the bot check is never skipped)", async ({ browser, baseURL }) => {
  const { ctx, page } = await noJs(browser, baseURL);
  await page.goto("/signup");
  await page.locator("#signup-name").fill("Quick Bot");
  await page.locator("#signup-email").fill(`bot-${Date.now().toString(36)}@calvy.test`);
  await page.locator("#signup-timezone").selectOption("Europe/London");
  await page.locator("#signup-business").fill("Bot Studio");
  await page.getByRole("button", { name: "Get started" }).click(); // at once: too fast
  await expect(page).toHaveURL(/\/signup\?e=bot/);
  await expect(page.getByText("Please check your details and press the button again.")).toBeVisible();
  await expect(page.locator("#signup-name")).toHaveValue("Quick Bot"); // what was typed comes back (never in the URL)
  await expect(page.locator("#signup-business")).toHaveValue("Bot Studio");
  expect(page.url()).not.toContain("calvy.test");
  await ctx.close();
});
