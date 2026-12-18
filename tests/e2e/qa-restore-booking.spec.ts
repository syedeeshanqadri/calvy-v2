import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

// QA only (QA_RB=<label>, e.g. before or after): screenshots of every public patient step of a token clinic, to compare the build before PR #178 with the restored one.
//   QA_RB=after PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test tests/e2e/qa-restore-booking.spec.ts --project=desktop-1440 --workers=1
// Output: docs/qa/restore-booking/<label>/<width>/. Uses the seeded city-care-clinic and the e2e customer.
test.skip(!process.env.QA_RB, "QA run only: set QA_RB=before|after");
const LABEL = process.env.QA_RB ?? "after";
const CLINIC = "city-care-clinic";
const WIDTHS = [{ w: 390, h: 844 }, { w: 1440, h: 900 }];
const CUSTOMER = { email: "e2e-customer@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };
const OUT = path.resolve(__dirname, "../../docs/qa/restore-booking");

for (const size of WIDTHS) {
  test(`patient steps at ${size.w}px (${LABEL})`, async ({ browser }) => {
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000" });
    const page = await ctx.newPage();
    const dir = path.join(OUT, LABEL, String(size.w));
    fs.mkdirSync(dir, { recursive: true });
    let n = 0;
    const shot = async (name: string) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(400); await page.screenshot({ path: path.join(dir, `${String(++n).padStart(2, "0")}-${name}.png`), fullPage: true }); };
    const next = () => page.getByRole("button", { name: /^continue/i });

    await page.goto(`/${CLINIC}/book-now`);
    await shot("service");
    await page.getByRole("radio", { name: /General Consultation/ }).check();
    await next().click();
    await expect(page.getByText("Pick a date & session")).toBeVisible();
    const sessions = page.getByRole("radiogroup", { name: "Sessions" }).getByRole("radio");
    let picked = false;
    for (let off = 2; off < 15 && !picked; off++) {
      const d = new Date(); d.setDate(d.getDate() + off);
      await page.locator("#token-date").fill(d.toLocaleDateString("en-CA"));
      await page.waitForFunction(() => !document.body.innerText.includes("Loading sessions"));
      const free = sessions.and(page.locator(":not([disabled])"));
      if (await free.count()) { await free.first().click(); picked = true; }
    }
    expect(picked).toBe(true);
    await shot("date-and-session");
    await next().click();
    await page.locator("#booking-name").fill("Meera Iyer");
    const phone = page.locator("#booking-phone");
    if (await phone.count()) await phone.fill(`98${String(Date.now()).slice(-8)}`);
    await page.locator("#booking-email-address").fill(`delivered+rb${size.w}-${LABEL}-${Date.now()}@resend.dev`);
    await shot("details");
    await next().click();
    // A 100% code stands in for the Rs 10 so a local run needs no payment gateway.
    const biz = await db.business.findUniqueOrThrow({ where: { slug: CLINIC } });
    await db.coupon.upsert({ where: { ownerKey_code: { ownerKey: "CALVY", code: "QAFLOW" } }, create: { ownerKey: "CALVY", code: "QAFLOW", name: "qa", target: "FEE", kind: "PERCENT", value: 100, maxRedemptions: 500, perCustomerLimit: 500, planIds: [], businessIds: [biz.id], serviceIds: [] }, update: { active: true } });
    await page.getByRole("button", { name: "Have a code?" }).click();
    await page.getByRole("textbox").last().fill("QAFLOW");
    await page.getByRole("button", { name: /^apply/i }).click().catch(() => {});
    await page.waitForTimeout(1200);
    await shot("review");
    await page.getByRole("button", { name: /Confirm booking|Pay .* & book|Confirm/ }).last().click();
    await expect(page.getByText(/You.re booked/)).toBeVisible({ timeout: 60_000 });
    await shot("confirmation");
    const track = page.getByRole("link", { name: /track|status|queue|view/i }).first();
    if (await track.count()) { await track.click(); await page.getByText(/now serving/i).first().waitFor({ timeout: 20000 }).catch(() => {}); await shot("tracking"); }
    await page.goto(`/${CLINIC}/book/simple`);
    await shot("simple-form");
    await page.goto("/account/login");
    await page.getByLabel(/email/i).first().fill(CUSTOMER.email);
    await page.locator('input[type="password"]').first().fill(CUSTOMER.password);
    await page.getByRole("button", { name: /sign in|log in/i }).first().click();
    await page.waitForURL(/\/account/, { timeout: 30_000 }).catch(() => {});
    for (const p of ["/account", "/account/bookings"]) { await page.goto(p); await shot("account" + p.replace(/\//g, "-")); }
    await ctx.close();
  });
}
