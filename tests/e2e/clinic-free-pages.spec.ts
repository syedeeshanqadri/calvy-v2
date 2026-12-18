import { test, expect, type Page } from "@playwright/test";

// A Free clinic keeps every page and setting it had before the clinic work; only the Premium list is locked. Runs in the queue-roles step against e2e-queue-clinic.
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };

const FREE_PAGES: [string, string][] = [
  ["/dashboard/queue", "Queue"], ["/dashboard/reception", "Reception"], ["/dashboard/appointments", "Appointments"], ["/dashboard/calendar", "Calendar"],
  ["/dashboard/clients", "Patients"], ["/dashboard/staff", "Doctors & staff"], ["/dashboard/services", "Services"], ["/dashboard/settings/doctors", "Availability"],
  ["/dashboard/booking-page", "Booking page"], ["/dashboard/website", "Website"],
  ["/dashboard/settings", "Settings home"], ["/dashboard/settings/general", "Business settings"], ["/dashboard/settings/clinic", "Clinic profile"],
  ["/dashboard/settings/notifications", "Notifications"], ["/dashboard/settings/team", "Team"], ["/dashboard/settings/queue-control", "Queue control"],
  ["/dashboard/settings/booking", "Booking rules"], ["/dashboard/settings/holidays", "Holidays and leave"], ["/dashboard/alerts", "Phone alerts"],
  ["/dashboard/billing", "Billing"], ["/dashboard/contact", "Support"],
];
const PREMIUM_PAGES = ["/dashboard/analytics", "/dashboard/expenses", "/dashboard/offers", "/dashboard/broadcasts", "/dashboard/settings/whatsapp"];

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(OWNER.email);
  await page.locator('input[type="password"]').first().fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

test("a Free clinic owner opens every page it had before (200, real content, no redirect)", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  for (const [path, name] of FREE_PAGES) {
    const res = await page.goto(path);
    expect(res?.status(), `${name} status`).toBe(200);
    await page.waitForLoadState("domcontentloaded");
    expect(new URL(page.url()).pathname, `${name} stayed on its page`).toBe(path);
    await expect(page.locator("main:visible").first(), `${name} has content`).not.toBeEmpty();
    const text = (await page.locator("main:visible").first().innerText()).replace(/\s+/g, " ").trim();
    expect(text.length, `${name} has real content`).toBeGreaterThan(40);
    expect(text, `${name} is not an error page`).not.toMatch(/something went wrong|application error|404/i);
  }
});

test("the menu is grouped, and the Premium group is locked: visible, not a link, not a page", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/queue");
  await page.waitForLoadState("networkidle");
  const side = page.getByTestId("clinic-side");
  for (const g of ["Today", "Patients", "Clinic setup", "Settings", "Support", "Premium"]) await expect(side.getByText(g, { exact: true }).first()).toBeVisible();
  for (const slug of ["analytics", "expenses", "offers", "vip-tokens", "whatsapp", "tv-display", "broadcasts"]) {
    const item = side.getByTestId(`premium-${slug}`);
    await expect(item).toBeVisible();
    await expect(item).toHaveAttribute("aria-disabled", "true");
    await expect(item).toContainText("Premium · coming soon");
    expect(await item.getAttribute("href")).toBeNull();
    expect(await item.locator("a").count()).toBe(0);
  }
  for (const p of PREMIUM_PAGES) {
    await page.goto(p);
    await expect(page, p).toHaveURL(/\/dashboard\/queue/);
  }
});
