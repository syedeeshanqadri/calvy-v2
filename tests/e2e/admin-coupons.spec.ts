import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createAdminFixture } from "../../scripts/e2e-admin-fixture";
import { signInAsFixtureAdmin } from "./helpers/admin";

// Admin coupons: create -> edit -> deactivate -> rejected at checkout -> (used) locked -> archive -> shown under "Show archived".
// The fixture admin is created and removed by hand (not withAdminFixture): changing a coupon writes append-only audit rows, which that helper treats as an error.
// They are harmless (CI's own throwaway database, or a local database that is not on PROD_DB_HOSTS, see the fixture's refusal()).
test.use({ trace: "off", video: "off", screenshot: "off" });

const SLUG = "e2e-pay-studio";

test("admin coupons: create, edit, deactivate (refused at checkout), used coupons lock, archive", async ({ page, context, request, baseURL }) => {
  test.setTimeout(180_000);
  const prisma = new PrismaClient();
  const fixture = await createAdminFixture(prisma);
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
    await fixture.wipe().catch(() => undefined);
    await prisma.$disconnect();
  }
});
