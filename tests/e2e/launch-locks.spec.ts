import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// Launch locks (lib/launchLocks.ts): only Clinic can be picked for a new business and Premium is "Coming soon". Runs in the wizard step of CI
// (AUTH_TEST_RETURN_TOKEN=1). The fixtures reopen both locks for the other specs; this one turns them on while it runs and off again after.
test.use({ timezoneId: "Asia/Kolkata", locale: "en-IN" });
const db = new PrismaClient();
const set = (on: boolean) => Promise.all(["lock.clinicOnly", "lock.premiumClosed"].map((key) => db.appSetting.upsert({ where: { key }, update: { value: on ? "1" : "0" }, create: { key, value: on ? "1" : "0" } })));

test.beforeAll(async () => { await set(true); });
test.afterAll(async () => { await set(false); await db.$disconnect(); });

test("the public lock endpoint reports both locks on", async ({ request }) => {
  const r = await request.get("/api/launch-locks");
  expect(await r.json()).toEqual({ clinicOnly: true, premiumClosed: true });
});

test("pricing shows Premium and Contact sales as Coming soon, with no link to buy", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.getByText("Coming soon").first()).toBeVisible();
  await expect(page.getByTestId(/^plan-soon-/)).toHaveCount(2);
});

test("a new sign-up can pick only Clinic; the server refuses the rest; Premium cannot be chosen or bought", async ({ page }) => {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Lock Tester");
  await page.getByLabel("Business name").fill("Lock Clinic");
  await page.getByLabel("Email").fill(`delivered+locks-${stamp}@resend.dev`);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByLabel(/Phone number/).fill("+91 98765 43210");
  await page.getByRole("button", { name: "Get started" }).click();
  await expect(page).toHaveURL(/\/onboarding/, { timeout: 60_000 });

  // Every other type is visible but greyed, "Coming soon", not a radio at all.
  await expect(page.getByRole("radio", { name: /Salon/ })).toHaveCount(0);
  await expect(page.getByTestId("pack-soon-SALON_SPA")).toContainText("Coming soon");
  await expect(page.getByRole("radio", { name: /Clinic/ })).toBeChecked(); // Clinic is the default
  // The server refuses a non-clinic type even when the page is bypassed.
  const bad = await page.request.patch("/api/onboarding", { data: { step: "type", data: { packId: "SALON_SPA" } } });
  expect(bad.status()).toBe(403);
  expect((await bad.json()).code).toBe("CLINIC_ONLY");
  const ok = await page.request.patch("/api/onboarding", { data: { step: "type", data: { packId: "CLINIC" } } });
  expect(ok.status()).toBe(200);

  // Premium: refused on the plan step and at checkout.
  const plan = await page.request.patch("/api/onboarding", { data: { step: "plan", data: { plan: "professional" } } });
  expect(plan.status()).toBe(403);
  const co = await page.request.post("/api/subscriptions/checkout", { data: { planId: "professional", interval: "MONTHLY" } });
  expect([403, 503]).toContain(co.status()); // 503 only when plan payments are switched off on this server; never a checkout
});
