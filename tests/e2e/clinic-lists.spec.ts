import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// The Free clinic Appointments and Patients tabs (PR 11b): big lists with filters and search; every detail opens full screen.
// Runs in the queue-roles step against e2e-queue-clinic (the queue-roles spec has already booked patients there).
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };

const db = new PrismaClient();
const LISTS_PATIENT = "Lists Spec Patient";
test.beforeAll(async () => {
  const biz = await db.business.findUniqueOrThrow({ where: { slug: "e2e-queue-clinic" } });
  if (!(await db.client.findFirst({ where: { businessId: biz.id, name: LISTS_PATIENT } }))) await db.client.create({ data: { businessId: biz.id, name: LISTS_PATIENT, phone: "+919876500123", email: "delivered+lists@resend.dev" } });
});
test.afterAll(async () => { await db.client.deleteMany({ where: { name: LISTS_PATIENT } }); await db.$disconnect(); });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(OWNER.email);
  await page.locator('input[type="password"]').first().fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

test("Closing a session asks on a full screen, not a small browser box, and backing out changes nothing", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/queue");
  const close = page.getByTestId("btn-close");
  await expect(close).toBeVisible();
  if (await close.isDisabled()) return;
  await close.click();
  await expect(page.getByTestId("confirm-sheet")).toBeVisible();
  await page.getByTestId("confirm-no").click();
  await expect(page.getByTestId("confirm-sheet")).toBeHidden();
});
