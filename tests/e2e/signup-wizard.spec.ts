import { test, expect, type Page } from "@playwright/test";

// Step 37: sign-up has no email step. Name, business name, email, phone -> straight into onboarding (step 1 asks the business type) -> plan step.
//   Free: "You're live" -> dashboard shows "Verify your email" until a link is used; the sign-in page's "Email me a sign-in link" verifies.
//   Pro:  inline 6-digit code on the plan step -> Billing in onboarding mode. The Cashfree checkout is stubbed (no real payment).
// Runs in the CI smoke job against CI's own Postgres, on a server started with AUTH_TEST_RETURN_TOKEN=1 (the responses carry the emailed token / code;
// lib/auth-http.ts allows it only in development or GitHub Actions, never on a deployment) and FEATURE_ONLINE_PAYMENTS=1 (the Pro checkout path).
// Locally: start the dev server with AUTH_TEST_RETURN_TOKEN=1 FEATURE_ONLINE_PAYMENTS=1.
test.use({ timezoneId: "Asia/Kolkata", locale: "en-IN" });

const CASHFREE_SDK = "https://sdk.cashfree.com/js/v3/cashfree.js";

/** Sign up (India) and walk the wizard to the plan step. Returns the new owner's email and page slug. */
async function signUpToPlanStep(page: Page, tag: string) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const email = `delivered+wizard-${tag}-${stamp}@resend.dev`; // never @example.com for anything that sends email
  const slug = `glow-${tag}-${stamp}`;

  await page.goto("/signup");
  await expect(page.getByLabel(/password/i)).toHaveCount(0); // no password field
  await expect(page.getByRole("radio", { name: /Salon/ })).toHaveCount(0); // no business-type picker here
  await page.getByLabel("Your name").fill("Asha Rao");
  await page.getByLabel("Business name").fill("Glow Salon");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByLabel(/Phone number/)).toHaveJSProperty("validity.valueMissing", true); // India: the phone number is required
  await page.getByLabel(/Phone number/).fill("+91 98765 43210");
  await page.getByRole("button", { name: "Get started" }).click();

  // Straight into the wizard: no "check your email" step. Step 1 asks the business type.
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 60_000 });
  await expect(page.getByText("Step 1 of 7")).toBeVisible();
  const next = () => page.getByRole("button", { name: /^(Continue|Finish)$/ }).click();
  await page.getByRole("radio", { name: /Salon/ }).check({ force: true });
  await next();
  await expect(page.getByLabel("Business name")).toHaveValue("Glow Salon"); // carried over from sign-up
  await page.getByLabel("Your page link").fill(slug);
  await expect(page.getByText("Available")).toBeVisible();
  await next();
  await page.getByRole("radio", { name: /Time slots/ }).click();
  await next();
  await next(); // services
  await next(); // hours
  await expect(page.getByText("Step 6 of 7")).toBeVisible();
  return { email, slug };
}

test("sign-up, onboarding, Free: Almost live until the email is verified, then live", async ({ page, request }) => {
  const { email, slug } = await signUpToPlanStep(page, "free");

  await page.getByRole("button", { name: "Continue free — upgrade anytime" }).click(); // plan: Free (the default)
  await expect(page).toHaveURL(/\/onboarding\/live/, { timeout: 60_000 });
  // A site is never public until the owner's email is verified (lib/publicSite.ts): the last step asks for the code.
  await expect(page.getByRole("heading", { name: /Almost live — verify your email to publish/ })).toBeVisible();
  await expect(page.getByTestId("live-screen")).toHaveAttribute("data-site-state", "unverified");
  await expect(page.getByTestId("live-verify")).toBeVisible();
  await expect(page.getByText("Step 7 of 7")).toBeVisible();
  await expect(page.getByTestId("booking-link")).toContainText(slug);
  await expect(page.getByTestId("plan-active")).toHaveCount(0); // Free: no "Pro active" line
  // Visitors (no session): a real 404, and the booking API answers the same.
  expect((await request.get(`/${slug}`)).status()).toBe(404);
  expect((await request.get(`/api/availability?slug=${slug}&date=2099-01-05`)).status()).toBe(404);
  // The signed-in owner previews it instead.
  const preview = await page.request.get(`/${slug}`);
  expect(preview.status()).toBe(200);
  expect(await preview.text()).toContain("Preview — not public yet");

  await page.getByRole("link", { name: "Go to dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });

  // Not verified yet: the persistent banner with the deletion countdown, and the gated actions refuse with the inline message.
  await expect(page.getByTestId("verify-banner")).toBeVisible();
  await expect(page.getByTestId("verify-banner-line")).toContainText("your account will be deleted in 7 days if not verified");
  const gated = await page.request.post("/api/settings/gateways", { data: {} });
  expect(gated.status()).toBe(403);
  expect(await gated.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });

  // A sign-in link (the sign-in page's "Email me a sign-in link") verifies the address.
  const ask = await page.request.post("/api/auth/magic-link", { data: { email } });
  const { devToken } = await ask.json();
  test.skip(!devToken, "start the server with AUTH_TEST_RETURN_TOKEN=1 to read the emailed token");
  await page.context().clearCookies();
  await page.goto(`/auth/magic?token=${devToken}`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await expect(page.getByTestId("verify-banner")).toHaveCount(0);
  // Verified: the site is public now.
  expect((await request.get(`/${slug}`)).status()).toBe(200);
  // The link was single-use.
  await page.context().clearCookies();
  await page.goto(`/auth/magic?token=${devToken}`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/expired or was already used/)).toBeVisible();
});

test("sign-up, onboarding, Pro, inline 6-digit code, then Billing in onboarding mode (gateway stubbed)", async ({ page }) => {
  // Stub the gateway: the checkout API answers with a fake Cashfree session and the Cashfree SDK is a stand-in that only records the call.
  // Nothing reaches Cashfree and nothing is charged.
  let checkoutBody: Record<string, unknown> | null = null;
  await page.route("**/api/subscriptions/checkout", async (route) => {
    checkoutBody = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ gateway: "CASHFREE", env: "sandbox", sessionId: "sub_session_e2e_stub" }) });
  });
  await page.route(CASHFREE_SDK, (route) => route.fulfill({
    status: 200,
    contentType: "application/javascript",
    body: `window.Cashfree = function (o) { window.__cf = { mode: o.mode }; return { subscriptionsCheckout: function (a) { window.__cf.session = a.subsSessionId; window.__cf.target = a.redirectTarget; return Promise.resolve(); } }; };`,
  }));

  const { slug } = await signUpToPlanStep(page, "pro");

  await page.getByRole("radio", { name: /^(Pro|Premium)/ }).click();
  await expect(page.getByTestId("payments-setup")).toHaveCount(0); // needs FEATURE_ONLINE_PAYMENTS=1 on the server
  const pay = page.getByRole("button", { name: /Continue to (Pro|Premium) checkout/ });
  await expect(pay).toBeDisabled(); // a paid plan needs a verified email first

  // Inline verification on the same screen: send the code, type it, done. No link, no navigation.
  const box = page.getByTestId("verify-inline");
  await expect(box).toBeVisible();
  const sent = page.waitForResponse((r) => r.url().includes("/api/account/verify/code") && r.request().method() === "POST");
  await box.getByRole("button", { name: "Email me a 6-digit code" }).click();
  const { devCode } = await (await sent).json();
  test.skip(!devCode, "start the server with AUTH_TEST_RETURN_TOKEN=1 to read the emailed code");
  await box.getByLabel("6-digit code").fill(devCode);
  const checked = page.waitForResponse((r) => r.url().includes("/api/account/verify/code") && r.request().method() === "PUT");
  await box.getByRole("button", { name: "Verify" }).click();
  expect((await checked).status()).toBe(200);
  await expect(box).toHaveCount(0); // verified: the inline box gives way to the checkout note (its "Email verified." line is only a flash)
  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.getByTestId("plan-note")).toBeVisible();

  // Hand-over to the existing Billing checkout, in its onboarding frame.
  await expect(pay).toBeEnabled();
  await pay.click();
  await expect(page).toHaveURL(/\/dashboard\/billing\?plan=pro&from=onboarding/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: /Final step: Activate (Pro|Premium)/ })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute("aria-valuenow", "6");
  await expect(page.getByRole("link", { name: "Back to plans" })).toBeVisible();
  await expect(page.getByTestId("ob-continue-free")).toBeVisible();
  await expect(page.getByTestId("verify-banner")).toHaveCount(0); // verified by the code

  // The price panel opens on arrival (real quote from the server); paying goes to the stubbed gateway only.
  const payNow = page.getByRole("button", { name: /^Pay .* and start$/ });
  await expect(payNow).toBeVisible({ timeout: 30_000 });
  await payNow.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __cf?: { session?: string } }).__cf?.session)).toBe("sub_session_e2e_stub");
  expect(await page.evaluate(() => (window as unknown as { __cf?: { mode?: string } }).__cf?.mode)).toBe("sandbox");
  expect(checkoutBody).toMatchObject({ planId: "professional", interval: "MONTHLY", method: "upi_card" });

  // Backing out keeps the owner on Free and the site live.
  await page.getByTestId("ob-continue-free").click();
  await expect(page).toHaveURL(/\/onboarding\/live/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: /You're live/ })).toBeVisible();
  await expect(page.getByTestId("plan-active")).toHaveCount(0); // nothing was paid
  expect((await page.request.get(`/${slug}`)).status()).toBe(200);
});
