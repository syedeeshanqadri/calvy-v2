import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// The clinic queue screen (/dashboard/queue) in a browser: the owner lands on it, a token is checked in, called and attended, and a doctor's login
// is locked to their own session. Tokens are written straight to the throwaway database (the booking route is covered by queue-roles.spec.ts).
const SLUG = "e2e-queue-clinic";
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };
const DATE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const db = new PrismaClient();

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

test.beforeAll(async () => {
  const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
  const staff = await db.staff.findMany({ where: { businessId: biz.id }, orderBy: { name: "asc" } });
  const sessions = await db.tokenSession.findMany({ where: { businessId: biz.id } });
  const sessA = sessions.find((s) => s.staffId === staff[0].id)!;
  const sessB = sessions.find((s) => s.staffId === staff[1].id)!;
  const service = await db.service.findFirstOrThrow({ where: { businessId: biz.id } });
  
  await db.business.update({ where: { id: biz.id }, data: { queueControl: "BOTH" } });
  await db.appointment.deleteMany({ where: { businessId: biz.id } });
  await db.client.deleteMany({ where: { businessId: biz.id, email: { startsWith: "delivered+screen" } } });
  await db.sessionDay.deleteMany({ where: { tokenSession: { businessId: biz.id } } });
  const day = new Date(`${DATE}T00:00:00Z`);
  let i = 0;
  for (const [n, name, sess, staffId] of [[1, "Screen One", sessA.id, staff[0].id], [2, "Screen Two", sessA.id, staff[0].id], [1, "Other Doctor Patient", sessB.id, staff[1].id]] as const) {
    const client = await db.client.create({ data: { businessId: biz.id, name, email: `delivered+screen${n}${staffId.slice(-4)}@resend.dev`, phone: `+91987700${1000 + i++}` } });
    const start = new Date(day.getTime() + (9 * 60 + (n - 1) * 10) * 60_000);
    await db.appointment.create({
      data: {
        businessId: biz.id, clientId: client.id, staffId, serviceId: service.id, date: start, endAt: new Date(start.getTime() + 600_000), duration: 10, price: 0, status: "confirmed",
        tokenSessionId: sess, sessionDate: day, tokenNumber: n, estimatedAt: start, source: "ONLINE",
      },
    });
  }
});
test.afterAll(async () => { await db.$disconnect(); });

test("the owner lands on the queue, checks a patient in, calls the first token and marks it attended", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/queue/);
  await expect(page.locator("[data-testid=clinic-queue]:visible")).toBeVisible();
  await page.locator('input[type="date"]:visible').fill(DATE);
  await page.locator('[data-testid="session-picker"]:visible').selectOption({ index: 0 });
  await expect(page.locator('[data-testid="waiting-1"]:visible')).toContainText("Screen One");

  await page.locator('[data-testid="checkin-1-ARRIVED"]:visible').click();
  await expect(page.locator('[data-testid="checkin-1-ARRIVED"]:visible')).toHaveAttribute("aria-pressed", "true");

  await page.locator('[data-testid="btn-call-next"]:visible').click();
  await expect(page.locator('[data-testid="now-seeing"]:visible')).toContainText("TOKEN1");
  await expect(page.locator('[data-testid="now-seeing"]:visible')).toContainText("Screen One");

  // The doctor note box is on the Now-seeing card and the text is kept.
  await page.locator('[data-testid="note-text"]:visible').fill("Screen note: rest and fluids.");
  await page.locator('[data-testid="note-save"]:visible').click();
  await expect(page.locator('[data-testid="visit-notes"]:visible').getByRole("status")).toHaveText("Note saved.");

  await page.locator('[data-testid="btn-late-15"]:visible').click();
  await expect(page.locator('[data-testid="late-chip"]:visible')).toContainText("15 min late");

  await page.locator('[data-testid="btn-attended"]:visible').click();
  await expect(page.locator('[data-testid="now-seeing"]:visible')).toContainText("TOKEN2");
});

test("reception home shows a card per doctor, finds a patient by name and sends the next one in", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/dashboard/reception");
  await page.locator('input[type="date"]:visible').fill(DATE);
  const cards = page.locator('[data-testid^="card-"]');
  await expect(cards).toHaveCount(2);

  await page.locator('[data-testid="reception-search"]:visible').fill("other doc");
  await expect(page.locator('[data-testid="search-results"]:visible')).toContainText("Other Doctor Patient");
  await page.locator('[data-testid="search-results"]:visible').getByRole("button", { name: "Check in" }).click();
  await page.locator('[data-testid="reception-search"]:visible').fill("");

  const cardB = cards.filter({ hasText: "Other Doctor Patient" });
  await expect(cardB.getByText("Arrived", { exact: true })).toHaveCount(1);
  await expect(cardB.locator('[data-testid^="cabin-"]')).toHaveText("Free");
  await cardB.locator('[data-testid^="send-in-"]').click();
  await expect(cardB.locator('[data-testid^="cabin-"]')).toContainText("Other Doctor Patient");

  await page.locator('[data-testid="reception-walk-in"]:visible').click();
  await page.locator('[data-testid="walk-in-doctor"]:visible').selectOption({ index: 0 });
  await page.getByRole("dialog").getByLabel("Name").fill("Walk In Wendy");
  await page.getByRole("dialog").getByLabel("Phone").fill("9876511111");
  await page.locator('[data-testid="reception-walk-in-submit"]:visible').click();
  await expect(page.locator('[data-testid="reception"]:visible')).toContainText("Walk In Wendy");
});

test("a Free clinic gets four tabs, hidden pages go back to the queue, and Share offers the link, WhatsApp and a PDF poster", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/dashboard/queue");
  const nav = page.locator("aside nav, aside").first();
  for (const label of ["Queue", "Appointments", "Patients", "Settings"]) await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
  for (const label of ["Analytics", "Expenses", "Offers", "Broadcasts", "Website"]) await expect(nav.getByRole("link", { name: label })).toHaveCount(0);

  for (const hidden of ["analytics", "expenses", "offers", "broadcasts", "website", "payments"]) {
    await page.goto(`/dashboard/${hidden}`);
    await expect(page, hidden).toHaveURL(/\/dashboard\/queue/);
  }

  await page.locator('[data-testid="share-button"]:visible').click();
  await expect(page.locator('[data-testid="share-url"]:visible')).toContainText("/book");
  await expect(page.locator('[data-testid="share-whatsapp"]:visible')).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
  const poster = await page.request.get("/api/clinic/poster");
  expect(poster.status()).toBe(200);
  expect(poster.headers()["content-type"]).toContain("application/pdf");
  expect((await poster.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await page.request.get("/api/clinic/share")).ok()).toBe(true);
});

test("the poster is for the owner only: a signed-out visitor gets nothing", async ({ request }) => {
  expect([401, 403]).toContain((await request.get("/api/clinic/poster")).status());
});
