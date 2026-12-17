import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// The patient's side of a clinic (PR 10): book a token in the glass flow (doctor, day and session, details, code instead of the Rs 10), see the
// token and the WhatsApp link, follow it on the tracking page (running-late notice, directions), give it up with "I can't come", and the
// free follow-up link once the visit is done. Runs in the queue-roles step against e2e-queue-clinic.
const SLUG = "e2e-queue-clinic";
const db = new PrismaClient();
let trackCode = "";
const STAMP = `${Date.now()}`;
const EMAIL = `delivered+pflow-${STAMP}@resend.dev`;

test.beforeAll(async () => {
  const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
  await db.business.update({ where: { id: biz.id }, data: { mapsUrl: "https://maps.app.goo.gl/e2e", address: "1 Test Road" } });
  await db.coupon.upsert({
    where: { ownerKey_code: { ownerKey: "CALVY", code: "PFLOW" } },
    create: { ownerKey: "CALVY", code: "PFLOW", name: "e2e patient flow", target: "FEE", kind: "PERCENT", value: 100, maxRedemptions: 50, perCustomerLimit: 5, planIds: [], businessIds: [biz.id], serviceIds: [] },
    update: { active: true },
  });
});
test.afterAll(async () => { await db.$disconnect(); });

test("a patient books a token, follows it live, gets the running-late notice, and can give it up", async ({ page }) => {
  await page.goto(`/${SLUG}/book`);
  const flow = page.getByTestId("clinic-book");
  await expect(flow).toHaveAttribute("data-step", "1");
  // Every doctor is offered once (a patient must never see the same doctor twice).
  const names = await page.getByTestId("pick-doctor").locator("b").allTextContents();
  expect(new Set(names).size).toBe(names.length);
  await page.getByTestId("pick-doctor").filter({ hasText: "Dr B" }).click();
  await expect(flow).toHaveAttribute("data-step", "2");
  await page.getByRole("group", { name: "Day" }).getByRole("button").nth(3).click();
  const session = page.getByTestId("pick-session").first();
  await expect(session).toContainText("left");
  await session.click();
  await expect(page.getByTestId("token-preview")).toContainText("YOUR TOKEN");
  await page.getByTestId("book-continue").click();
  await expect(flow).toHaveAttribute("data-step", "3");
  await page.getByLabel("Patient name").fill("Pflow Patient");
  await page.getByLabel("Mobile number").fill("9876543299");
  await page.getByLabel(/^Email/).fill(EMAIL);
  await page.getByLabel(/Age/).fill("34");
  await page.getByRole("button", { name: "Female" }).click();
  await page.getByRole("button", { name: "Have a code?" }).click();
  await page.getByLabel("Discount code").fill("PFLOW");
  await page.getByTestId("book-submit").click();

  const done = page.getByTestId("book-done");
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("token-number")).toHaveText(/#\d+/);
  const wa = await page.getByTestId("send-whatsapp").getAttribute("href");
  expect(wa).toMatch(/^https:\/\/wa\.me\/919876543299\?text=/);
  expect(decodeURIComponent(wa!)).toContain("Dr B");

  // The tracking page.
  await page.getByTestId("track-link").click();
  const track = page.getByTestId("clinic-track");
  await expect(track).toHaveAttribute("data-state", "waiting");
  await expect(page.getByTestId("your-token")).toBeVisible();
  await expect(page.getByTestId("people-before")).toBeVisible();
  await expect(page.getByTestId("directions")).toHaveAttribute("href", "https://maps.app.goo.gl/e2e");
  expect(await page.getByTestId("send-whatsapp").getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=/);

  // Running late: the doctor's announcement shows on the patient's page.
  const code = new URL(page.url()).pathname.split("/").pop()!;
  trackCode = code;
  const appt = await db.appointment.findFirstOrThrow({ where: { client: { email: EMAIL } }, select: { id: true, tokenSessionId: true, sessionDate: true } });
  await db.sessionDay.upsert({
    where: { tokenSessionId_date: { tokenSessionId: appt.tokenSessionId!, date: appt.sessionDate! } },
    create: { tokenSessionId: appt.tokenSessionId!, date: appt.sessionDate!, lateMinutes: 15 }, update: { lateMinutes: 15 },
  });
  await page.reload();
  await expect(page.getByTestId("late-notice")).toContainText("15 minutes late");

  // "I can't come": a full-screen confirmation, then the token is cancelled and the fee is kept.
  await page.getByTestId("cant-come").click();
  await page.getByTestId("confirm-cancel").click();
  await expect(track).toHaveAttribute("data-state", "cancelled", { timeout: 20_000 });
  const api = await (await page.request.get(`/api/track/${code}`)).json();
  expect(api.view.state).toBe("cancelled");
  expect(api.canCancel).toBe(false);
});

test("an attended visit offers the free follow-up on the tracking page", async ({ page, request }) => {
  const a = await db.appointment.findFirstOrThrow({ where: { client: { email: EMAIL } }, select: { id: true } });
  await db.appointment.update({ where: { id: a.id }, data: { status: "completed", queueState: "DONE", date: new Date(Date.now() - 86_400_000) } });
  const code = trackCode;
  const api = await (await request.get(`/api/track/${code}`)).json();
  expect(api.view.state).toBe("done");
  expect(api.followUp?.href).toContain("/api/customer/follow-up?appointment=");
  await page.goto(`/booking/${code}`);
  await expect(page.getByTestId("follow-up-link")).toBeVisible();
});
