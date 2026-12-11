import { test, expect, type Page } from "@playwright/test";

// Booking rules: a clinic takes one service per booking, a salon several (except a "booked on its own" one), and a "returning customers only"
// service opens after an inline email code. Needs the e2e fixtures (e2e-rules-clinic, e2e-rules-salon) and the app started with
// AUTH_TEST_RETURN_TOKEN=1, so the code comes back in the response. SCREENSHOT_DIR saves pictures of each state.
const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
test.use({ viewport: { width: 390, height: 844 } });

let client = 0;
test.beforeEach(async ({ page }) => {
  // Each test is its own visitor, so one test's attempts do not count against another's rate limit.
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.8.${process.pid % 250}.${++client}` });
});

const option = (page: Page, role: "radio" | "checkbox", name: string) => page.getByRole(role, { name: new RegExp(`^${name}\\b`) });
const tomorrow = () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

async function serviceIds(page: Page, slug: string, names: string[]) {
  const html = await (await page.request.get(`/${slug}/book`)).text();
  return names.map((n) => {
    const m = html.replace(/\\"/g, '"').match(new RegExp(`"id":"([a-z0-9]+)","name":"${n}"`));
    expect(m, `service id of ${n}`).not.toBeNull();
    return m![1];
  });
}
const book = (page: Page, slug: string, ids: string[], extra: Record<string, string> = {}) =>
  page.request.post("/api/bookings", { data: { businessSlug: slug, serviceIds: ids, date: tomorrow(), time: "10:00", clientName: "Rule Tester", clientEmail: "e2e-rules-guest@calvy.test", ...extra } });

test("a clinic takes one service per booking, in the page and in the API", async ({ page }) => {
  await page.goto("/e2e-rules-clinic/book");
  await expect(page.getByRole("heading", { name: /^Choose a / })).toBeVisible();
  await option(page, "radio", "General Visit").click();
  await option(page, "radio", "Vaccination").click();
  await expect(option(page, "radio", "Vaccination")).toBeChecked();
  await expect(option(page, "radio", "General Visit")).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /General Visit/ })).toHaveCount(0);
  await shot(page, "1-clinic-single-select");

  const res = await book(page, "e2e-rules-clinic", await serviceIds(page, "e2e-rules-clinic", ["General Visit", "Vaccination"]));
  expect(res.status()).toBe(400);
  expect((await res.json()).code).toBe("ONE_SERVICE");
});

test("a salon takes several services, but not with one that is booked on its own", async ({ page }) => {
  await page.goto("/e2e-rules-salon/book");
  await option(page, "checkbox", "Haircut").click();
  await option(page, "checkbox", "Blow Dry").click();
  await expect(option(page, "checkbox", "Haircut")).toBeChecked();
  await expect(option(page, "checkbox", "Blow Dry")).toBeChecked();
  await shot(page, "2-salon-multi-select");
  await option(page, "checkbox", "Keratin Treatment").click();
  await expect(option(page, "checkbox", "Haircut")).not.toBeChecked();
  await option(page, "checkbox", "Haircut").click();
  await expect(option(page, "checkbox", "Keratin Treatment")).not.toBeChecked();

  const res = await book(page, "e2e-rules-salon", await serviceIds(page, "e2e-rules-salon", ["Haircut", "Keratin Treatment"]));
  expect(res.status()).toBe(400);
  expect((await res.json()).code).toBe("NOT_COMBINABLE");
});

async function sendCode(page: Page, email: string) {
  const panel = page.getByTestId("returning-verify");
  await panel.getByLabel("Email you used on your last visit").fill(email);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/customer/booking-code") && r.request().method() === "POST"),
    panel.getByRole("button", { name: "Email me a code" }).click(),
  ]);
  const { devCode } = await res.json();
  expect(devCode, "the app must run with AUTH_TEST_RETURN_TOKEN=1").toMatch(/^\d{6}$/);
  await panel.getByLabel("6-digit code").fill(devCode);
  await panel.getByRole("button", { name: "Verify" }).click();
}

test("returning-only: locked for a visitor, stays locked with no past visit, opens after the code and books", async ({ page }) => {
  await page.goto("/e2e-rules-clinic/book");
  const locked = page.getByRole("button", { name: /^Follow-up Visit/ });
  await expect(locked).toContainText("For returning patients: verify with your email");
  await shot(page, "3-follow-up-locked");

  const [followUp] = await serviceIds(page, "e2e-rules-clinic", ["Follow-up Visit"]);
  const refused = await book(page, "e2e-rules-clinic", [followUp]);
  expect(refused.status()).toBe(403);
  expect((await refused.json()).code).toBe("RETURNING_ONLY");

  await locked.click();
  await sendCode(page, `e2e-newcomer-${Date.now()}@calvy.test`);
  await expect(page.getByText("We couldn't find a past visit")).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Follow-up Visit/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Change email" }).click({ timeout: 1_000 }).catch(() => {});
  await sendCode(page, "e2e-returning@calvy.test");
  await expect(page.getByRole("radio", { name: /^Follow-up Visit/ })).toBeChecked();
  await shot(page, "4-follow-up-unlocked");

  // Proving one address never unlocks the service for another.
  const other = await book(page, "e2e-rules-clinic", [followUp]);
  expect(other.status()).toBe(403);

  // The device is remembered: a fresh visit is already unlocked.
  await page.goto("/e2e-rules-clinic/book");
  await option(page, "radio", "Follow-up Visit").click();
  await expect(option(page, "radio", "Follow-up Visit")).toBeChecked();

  // And it books, under the proved address, with the first free time of the coming fortnight.
  let slot: { date: string; time: string } | null = null;
  for (let d = 1; d < 15 && !slot; d++) {
    const date = new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const data = await (await page.request.get(`/api/availability?slug=e2e-rules-clinic&date=${date}&duration=30&serviceId=${followUp}&serviceIds=${followUp}`)).json();
    if (data.slots?.length) slot = { date, time: data.slots[0] };
  }
  expect(slot, "a free time").not.toBeNull();
  const booked = await book(page, "e2e-rules-clinic", [followUp], { ...slot!, clientEmail: "e2e-returning@calvy.test", clientName: `Returning Rita`, patientName: `Rita Family ${Date.now()}` });
  expect(booked.status(), await booked.text()).toBeLessThan(300);
});

test("Settings shows which default applies, and the business can override it", async ({ page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("you@business.com").fill("e2e-rules-clinic-owner@calvy.test");
  await page.getByPlaceholder("••••••••").fill(process.env.TEST_PASSWORD || "CalvyDev#2026");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  const openBooking = async () => {
    await page.goto("/dashboard/settings");
    await page.getByRole("button", { name: "Booking", exact: true }).click();
  };
  const status = page.getByTestId("multi-service-status");
  const toggle = page.getByRole("checkbox", { name: "Allow booking multiple services in one appointment" });
  const save = async () => {
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/settings") && r.request().method() === "PATCH" && r.ok()),
      page.getByRole("button", { name: /save settings|save changes/i }).click(),
    ]);
  };

  await openBooking();
  await expect(status).toHaveText("Using the Clinic default: one service per booking.");
  await expect(toggle).not.toBeChecked();
  await status.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/5-settings-default.png` });
  await toggle.check();
  await save();
  await openBooking();
  await expect(status).toContainText("Your own setting: several services per booking.");
  await page.getByRole("button", { name: "Use the default" }).click();
  await save();
  await openBooking();
  await expect(status).toHaveText("Using the Clinic default: one service per booking.");
});
