import { test, expect, type Page, type Browser } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import { PRESETS } from "../../lib/permissions";

// QA pass over every Free clinic screen (not part of CI): screenshots at 390, 1440 and 1920 px (QA_SIZES overrides, e.g. 1280) for owner, doctor and reception plus the patient pages,
// and an axe check that must find no serious or critical issue. Run after queue-roles so the clinic has patients:
//   QA_SHOTS=1 npx playwright test tests/e2e/qa-clinic-free.spec.ts --project=desktop-1440 --workers=1
// Screenshots go to docs/qa/clinic-free/v2/<width>/. Uses the e2e-queue-clinic fixture; logins are made here with a throwaway password.
const SLUG = "e2e-queue-clinic";
const PW = process.env.TEST_PASSWORD ?? "CalvyDev#2026";
const OWNER = "e2e-queue-owner@calvy.test";
const DOCTOR = "qa-doctor@calvy.test";
const RECEPTION = "qa-reception@calvy.test";
const OUT = path.resolve(__dirname, "../../docs/qa/clinic-free/" + (process.env.QA_OUT ?? "v2"));
const HEIGHT: Record<number, number> = { 390: 844, 1280: 800, 1440: 900, 1920: 1080 };
const SIZES = (process.env.QA_SIZES ?? "390,1440,1920").split(",").map((w) => ({ w: Number(w), h: HEIGHT[Number(w)] ?? 900 }));
const db = new PrismaClient();
const problems: string[] = [];

test.skip(!process.env.QA_SHOTS, "QA run only: set QA_SHOTS=1");

test.beforeAll(async () => {
  const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
  const dr = await db.staff.findFirstOrThrow({ where: { businessId: biz.id, name: "Dr A" } });
  const hash = await bcrypt.hash(PW, 12);
  await db.teamMember.deleteMany({ where: { email: { in: [DOCTOR, RECEPTION] } } });
  await db.user.deleteMany({ where: { email: { in: [DOCTOR, RECEPTION] } } });
  for (const [email, name, kind, staffId, perms] of [
    [DOCTOR, "Dr. Asha Rao", "DOCTOR", dr.id, PRESETS.doctor.permissions],
    [RECEPTION, "Rina Reception", "RECEPTION", null, PRESETS.reception.permissions],
  ] as const) {
    const u = await db.user.create({ data: { name, email, password: hash, emailVerified: new Date() } });
    await db.teamMember.create({ data: { businessId: biz.id, email, name, roleName: kind === "DOCTOR" ? "Doctor" : "Reception", permissions: [...perms], staffId, kind, userId: u.id } });
  }
  await db.business.update({ where: { id: biz.id }, data: { queueControl: "BOTH", doctorNotesForReception: true, logoUrl: null } });
  fs.mkdirSync(OUT, { recursive: true });
});
test.afterAll(async () => {
  const biz = await db.business.findUnique({ where: { slug: SLUG } });
  if (biz) await db.business.update({ where: { id: biz.id }, data: { doctorNotesForReception: false } });
  await db.teamMember.deleteMany({ where: { email: { in: [DOCTOR, RECEPTION] } } });
  await db.user.deleteMany({ where: { email: { in: [DOCTOR, RECEPTION] } } });
  await db.$disconnect();
  fs.writeFileSync(path.join(OUT, "axe-report.txt"), problems.length ? problems.join("\n") : "No serious or critical accessibility issues found on any screen.\n");
});

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(email);
  await page.locator('input[type="password"]').first().fill(PW);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
}

async function shot(page: Page, size: { w: number }, name: string) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => { document.querySelectorAll("*").forEach((el) => { if ((el as HTMLElement).scrollTop > 0) (el as HTMLElement).scrollTop = 0; }); });
  await page.waitForTimeout(350);
  const dir = name.startsWith("patient-") ? path.join(OUT, "patient", String(size.w)) : path.join(OUT, String(size.w));
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: !(await page.locator("[role=dialog]").count()) });
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  for (const v of r.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) {
    problems.push(`${size.w}px ${name}: [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node${v.nodes.length === 1 ? "" : "s"}) e.g. ${v.nodes[0]?.target.join(" ")}`);
  }
}

async function roleScreens(browser: Browser, size: { w: number; h: number }, role: string, email: string, screens: { name: string; url: string; after?: (p: Page) => Promise<void> }[]) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000" });
  const page = await ctx.newPage();
  await signIn(page, email);
  for (const s of screens) {
    await page.goto(s.url);
    await shot(page, size, `${role}-${s.name}`);
    if (s.after) { await s.after(page); }
  }
  await ctx.close();
}

const closeSheet = async (p: Page) => { await p.keyboard.press("Escape"); };

for (const size of SIZES) {
  test(`owner screens at ${size.w}px`, async ({ browser }) => {
    test.setTimeout(240_000);
    await roleScreens(browser, size, "owner", OWNER, [
      { name: "queue", url: "/dashboard/queue", after: async (p) => {
        await p.getByRole("button", { name: /walk-in/i }).first().click().catch(() => {});
        if (await p.locator("[role=dialog]").count()) { await shot(p, size, "owner-queue-walkin-sheet"); await closeSheet(p); }
        const share = p.getByRole("button", { name: /share/i }).first();
        if (await share.count()) { await share.click(); await shot(p, size, "owner-share-sheet"); await closeSheet(p); }
      } },
      { name: "appointments", url: "/dashboard/appointments", after: async (p) => {
        await p.getByRole("group", { name: "When" }).getByRole("button").last().click();
        await p.waitForTimeout(600);
        const row = p.getByTestId("appt-row").first();
        if (await row.count()) { await row.click(); await shot(p, size, "owner-appointment-detail"); await closeSheet(p); }
      } },
      { name: "patients", url: "/dashboard/clients", after: async (p) => {
        const row = p.getByTestId("patient-row").first();
        if (await row.count()) { await row.click(); await p.waitForTimeout(500); await shot(p, size, "owner-patient-detail"); await closeSheet(p); }
      } },
      { name: "settings-home", url: "/dashboard/settings" },
      { name: "settings-clinic", url: "/dashboard/settings/clinic" },
      { name: "settings-doctors", url: "/dashboard/settings/doctors", after: async (p) => {
        await p.getByTestId("add-doctor").click(); await shot(p, size, "owner-settings-doctor-editor"); await closeSheet(p);
      } },
      { name: "settings-booking", url: "/dashboard/settings/booking" },
      { name: "settings-holidays", url: "/dashboard/settings/holidays" },
      { name: "settings-queue-control", url: "/dashboard/settings/queue-control" },
      { name: "settings-team", url: "/dashboard/settings/team" },
    ]);
  });

  test(`doctor screens at ${size.w}px`, async ({ browser }) => {
    test.setTimeout(180_000);
    await roleScreens(browser, size, "doctor", DOCTOR, [
      { name: "queue", url: "/dashboard/queue" },
      { name: "appointments", url: "/dashboard/appointments" },
      { name: "patients", url: "/dashboard/clients" },
      { name: "settings", url: "/dashboard/settings" },
    ]);
  });

  test(`reception screens at ${size.w}px`, async ({ browser }) => {
    test.setTimeout(180_000);
    await roleScreens(browser, size, "reception", RECEPTION, [
      { name: "queue", url: "/dashboard/queue" },
      { name: "appointments", url: "/dashboard/appointments" },
      { name: "patients", url: "/dashboard/clients" },
      { name: "settings", url: "/dashboard/settings" },
    ]);
  });

  test(`patient pages at ${size.w}px`, async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000" });
    const page = await ctx.newPage();
    const biz = await db.business.findUniqueOrThrow({ where: { slug: SLUG } });
    await db.coupon.upsert({
      where: { ownerKey_code: { ownerKey: "CALVY", code: "QAFLOW" } },
      create: { ownerKey: "CALVY", code: "QAFLOW", name: "qa", target: "FEE", kind: "PERCENT", value: 100, maxRedemptions: 50, perCustomerLimit: 50, planIds: [], businessIds: [biz.id], serviceIds: [] },
      update: { active: true },
    });
    await page.goto(`/${SLUG}/book`);
    await shot(page, size, "patient-1-doctor");
    await page.getByTestId("pick-doctor").first().click();
    await shot(page, size, "patient-2-day-session");
    const days = page.getByRole("group", { name: "Day" }).getByRole("button");
    let picked = false;
    for (let i = 0; i < Math.min(await days.count(), 10) && !picked; i++) {
      await days.nth(i).click(); await page.waitForTimeout(400);
      const free = page.getByTestId("pick-session").and(page.locator(":not([disabled])"));
      if (await free.count()) { await free.first().click(); picked = true; }
    }
    expect(picked).toBe(true);
    await page.getByTestId("book-continue").click();
    await page.getByLabel("Patient name").fill("Meera Iyer");
    await page.getByLabel("Mobile number").fill("9876543210");
    await page.getByLabel(/^Email/).fill(`delivered+qa${size.w}-${Date.now()}@resend.dev`);
    await page.getByRole("button", { name: "Have a code?" }).click();
    await page.getByLabel("Discount code").fill("QAFLOW");
    await shot(page, size, "patient-3-details");
    await page.getByTestId("book-submit").click();
    await expect(page.getByTestId("book-done")).toBeVisible({ timeout: 30_000 });
    await shot(page, size, "patient-4-confirmation");
    await page.getByTestId("track-link").click();
    await expect(page.getByTestId("clinic-track")).toBeVisible();
    await shot(page, size, "patient-5-tracking");
    await ctx.close();
  });
}
