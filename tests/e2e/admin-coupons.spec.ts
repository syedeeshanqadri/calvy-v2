import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { refusal, type AdminFixture } from "../../scripts/e2e-admin-fixture";
import { signInAsFixtureAdmin } from "./helpers/admin";

// Admin coupons: create -> edit -> deactivate -> rejected at checkout -> (used) locked -> archive -> shown under "Show archived".
// Changing a coupon writes append-only audit rows, which the shared fixture admin must never leave behind (the shell specs treat that as an error).
// So this spec uses its OWN admin user (another e-mail); its audit rows stay, harmlessly: CI's throwaway database, or a local one that is not on PROD_DB_HOSTS (refusal()).
// Needs FEATURE_ONLINE_PAYMENTS=1 (the checkout job) because the fee-coupon check goes through the booking preview.
test.use({ trace: "off", video: "off", screenshot: "off" });

const SLUG = "e2e-pay-studio";

test("admin coupons: create, edit, deactivate (refused at checkout), used coupons lock, archive", async ({ page, context, request, baseURL }) => {
  test.setTimeout(180_000);
  const prisma = new PrismaClient();
  const why = refusal();
  if (why) throw new Error(`admin e2e refused: ${why}`);
  const email = "e2e-coupon-admin@calvy.test";
  const old = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (old) { await prisma.adminSession.deleteMany({ where: { userId: old.id } }); await prisma.user.delete({ where: { id: old.id } }); }
  const user = await prisma.user.create({ data: { name: "E2E Coupon Admin", email, password: null, emailVerified: new Date(), isSuperAdmin: true } });
  const adminToken = randomBytes(32).toString("hex");
  await prisma.adminSession.create({ data: { userId: user.id, tokenHash: createHash("sha256").update(adminToken).digest("hex"), reauthAt: new Date(), lastSeenAt: new Date() } });
  const fixture = { userId: user.id, adminToken } as AdminFixture;
  const code = `E2E${Date.now().toString(36).toUpperCase()}`;
  try {
    await signInAsFixtureAdmin(context, baseURL ?? "http://localhost:3000", fixture);
    const biz = await prisma.business.findUniqueOrThrow({ where: { slug: SLUG }, include: { services: { where: { isActive: true }, take: 1 } } });
    const preview = async () => (await request.post("/api/coupons/preview", { data: { businessSlug: SLUG, serviceIds: [biz.services[0].id], code, email: "delivered@resend.dev" } })).json();

    await page.goto("/admin/coupons");
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Name (internal)").fill("E2E coupon");
    await page.getByLabel("Percent (1 to 100)").fill("50");
    await page.getByRole("button", { name: "Make coupon" }).click();
    const row = page.getByTestId("coupon-row").filter({ hasText: code });
    await expect(row).toBeVisible();
    expect((await preview()).ok).toBe(true);

    // Edit: never used, so even the discount can change.
    await row.getByTestId("coupon-edit").click();
    await row.getByLabel("Name", { exact: true }).fill("E2E coupon renamed");
    await row.getByLabel("Percent (1 to 100)").fill("40");
    await row.getByTestId("coupon-save").click();
    await expect(row).toContainText("E2E coupon renamed");
    await expect(row).toContainText("40% off");

    // Deactivate: refused at checkout with a clear message.
    await row.getByTestId("coupon-toggle").click();
    await expect(row.getByTestId("coupon-toggle")).toContainText("Off (switch on)");
    const off = await preview();
    expect(off.ok).toBe(false);
    expect(off.error).toBe("This code has been turned off.");

    // Once used, the discount and code lock (a use is added directly: a real one needs a paid booking).
    const coupon = await prisma.coupon.findFirstOrThrow({ where: { ownerKey: "CALVY", code } });
    await prisma.couponRedemption.create({ data: { couponId: coupon.id, identity: "e2e:used", discountMinor: 0 } });
    await page.reload();
    await row.getByTestId("coupon-edit").click();
    await expect(row.getByTestId("coupon-locked")).toContainText("Already used. Deactivate it and create a new one.");
    await expect(row.getByTestId("coupon-delete")).toHaveCount(0);

    // Archive (with a confirm dialog): hidden by default, shown under "Show archived", refused at checkout.
    page.once("dialog", (d) => d.accept());
    await row.getByTestId("coupon-archive").click();
    await expect(page.getByTestId("coupon-row").filter({ hasText: code })).toHaveCount(0);
    const archived = await preview();
    expect(archived.ok).toBe(false);
    expect(archived.error).toBe("This code is no longer available.");
    await page.getByTestId("coupon-archived-toggle").click();
    await expect(page.getByTestId("coupon-row").filter({ hasText: code })).toContainText("ARCHIVED");

    // The API refuses to delete a used coupon.
    const del = await page.request.delete(`/api/admin/coupons/${coupon.id}`);
    expect(del.status()).toBe(409);
  } finally {
    await prisma.coupon.deleteMany({ where: { ownerKey: "CALVY", code } }).catch(() => undefined);
    await prisma.adminSession.deleteMany({ where: { userId: user.id } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
