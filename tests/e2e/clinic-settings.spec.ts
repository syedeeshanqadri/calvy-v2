import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// The Free clinic Settings screens (PR 9): tiles, add a doctor with fee and sessions, leave closes a doctor's day for booking, the old staff/services
// pages are folded away, and only the owner can use the settings API. Runs in the queue-roles step against e2e-queue-clinic.
const SLUG = "e2e-queue-clinic";
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };
const db = new PrismaClient();
const NAME = "Dr. Settings Test";
const DAY = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(OWNER.email);
  await page.locator('input[type="password"]').first().fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

test.afterAll(async () => {
  const biz = await db.business.findUnique({ where: { slug: SLUG } });
  if (biz) {
    await db.timeOff.deleteMany({ where: { businessId: biz.id } });
    await db.staff.updateMany({ where: { businessId: biz.id, name: NAME }, data: { isActive: false } });
    await db.tokenSession.updateMany({ where: { businessId: biz.id, staff: { name: NAME } }, data: { isActive: false } });
  }
  await db.$disconnect();
});

test("Settings shows the tiles; a doctor is added with a fee and sessions; leave stops booking that day; old pages are folded away", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/settings");
  const home = page.locator('[data-testid="clinic-settings-home"]:visible');
  for (const t of ["Clinic", "Doctors", "Booking rules", "Holidays and leave", "Team", "Queue control"]) await expect(home.getByText(t, { exact: true })).toBeVisible();

  // Doctors: add one in the full-screen editor.
  await page.locator('[data-testid="settings-doctors"]:visible').click();
  await page.locator('[data-testid="add-doctor"]:visible').click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Name").fill(NAME);
  await sheet.getByLabel("Specialty").fill("Dermatologist");
  await sheet.getByLabel(/Fee shown/).fill("650");
  await sheet.getByLabel("Max tokens per session").fill("4");
  await sheet.getByRole("button", { name: "Save doctor" }).click();
  await expect(page.locator('[data-testid="doctor-row"]:visible').filter({ hasText: NAME })).toContainText("₹650");

  const list = await (await page.request.get("/api/clinic/doctors")).json();
  const doc = list.doctors.find((d: { name: string }) => d.name === NAME);
  expect(doc.fee).toBe(650);
  expect(doc.maxTokens).toBe(4);
  expect(doc.week[1]).toEqual({ start: "10:00", end: "14:00" }); // the default Mon-Sat 10-14

  // Leave for that doctor on DAY closes the session for booking (and clinic-wide leave would close every doctor).
  const day = new Date(`${DAY}T00:00:00Z`).getUTCDay();
  if (day !== 0) {
    const sid = doc.serviceId as string;
    const before = await (await page.request.get(`/api/token-availability?slug=${SLUG}&date=${DAY}&serviceIds=${sid}`)).json();
    expect(JSON.stringify(before)).toContain(NAME);
    const leave = await page.request.post("/api/time-off", { data: { staffId: doc.id, startDate: DAY, reason: "e2e" } });
    expect(leave.status()).toBe(201);
    const after = await (await page.request.get(`/api/token-availability?slug=${SLUG}&date=${DAY}&serviceIds=${sid}`)).json();
    const opt = (after.sessions as { staffName: string; left: number; onLeave?: boolean }[]).find((s) => s.staffName === NAME);
    expect(opt?.left).toBe(0);
    expect(opt?.onLeave).toBe(true);
  }

  // The old staff, services, calendar and booking-page screens stay on Free (see clinic-free-pages.spec.ts); the owner-only settings API refuses a signed-out caller.
  for (const p of ["staff", "services", "calendar", "booking-page"]) {
    await page.goto(`/dashboard/${p}`);
    await expect(page, p).toHaveURL(new RegExp(`/dashboard/${p}`));
  }
  expect((await page.context().browser()!.newContext().then((c) => c.request.get("/api/clinic/doctors"))).status()).toBe(401);
});

test("queue control and the notes toggle save, and booking rules take days ahead", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard/settings/queue-control");
  await page.locator('input[name="queue-control"][value="DOCTORS"]:visible').check();
  await page.locator('[data-testid="notes-for-reception"]:visible').check();
  await page.getByRole("button", { name: "Save changes" }).and(page.locator(":visible")).click();
  await expect(page.getByRole("status").and(page.locator(":visible"))).toHaveText("Saved.");
  let s = await (await page.request.get("/api/clinic/settings")).json();
  expect(s.queueControl).toBe("DOCTORS");
  expect(s.doctorNotesForReception).toBe(true);
  // put it back so the other specs in this step see the original rules
  const back = await page.request.patch("/api/clinic/settings", { data: { queueControl: "BOTH", doctorNotesForReception: false, maxAdvanceDays: 90 } });
  expect(back.ok()).toBe(true);
  s = await (await page.request.get("/api/clinic/settings")).json();
  expect(s.maxAdvanceDays).toBe(90);
  const bad = await page.request.patch("/api/clinic/settings", { data: { mapsUrl: "javascript:alert(1)" } });
  expect(bad.status()).toBe(400);
});
