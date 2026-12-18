import { test, expect, type Browser, type Page } from "@playwright/test";

// ONE side panel on every Free clinic page (desktop 1440): present on every route, at the same x/width, and the very same DOM node while moving
// between pages by clicking (it is mounted once above the route, so it never re-mounts or flickers). Runs in the queue-roles step against e2e-queue-clinic.
const OWNER = { email: "e2e-queue-owner@calvy.test", password: process.env.TEST_PASSWORD ?? "CalvyDev#2026" };

const ROUTES = [
  "/dashboard/queue", "/dashboard/reception", "/dashboard/appointments", "/dashboard/clients", "/dashboard/settings",
  "/dashboard/settings/clinic", "/dashboard/settings/doctors", "/dashboard/settings/booking", "/dashboard/settings/holidays",
  "/dashboard/settings/team", "/dashboard/settings/queue-control", "/dashboard/billing",
];

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/email/i).first().fill(OWNER.email);
  await page.locator('input[type="password"]').first().fill(OWNER.password);
  await page.getByRole("button", { name: /sign in|log in/i }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });
  await page.waitForLoadState("networkidle");
}

async function box(page: Page) {
  const side = page.getByTestId("clinic-side");
  await expect(side).toBeVisible();
  const b = await side.boundingBox();
  expect(b).not.toBeNull();
  return { x: Math.round(b!.x), y: Math.round(b!.y), w: Math.round(b!.width), h: Math.round(b!.height) };
}

// One sign-in for the whole file (the login is rate limited per address), reused by every test through its saved session.
let state: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await signIn(await ctx.newPage());
  state = await ctx.storageState();
  await ctx.close();
});
async function open(browser: Browser, width: number, height: number) {
  const ctx = await browser.newContext({ storageState: state, viewport: { width, height } });
  return { ctx, page: await ctx.newPage() };
}

test("the side panel is on every clinic route at the same place and size", async ({ browser }) => {
  test.skip(test.info().project.name !== "desktop-1440", "desktop only");
  const { ctx, page } = await open(browser, 1440, 900);
  let first: Awaited<ReturnType<typeof box>> | null = null;
  for (const r of ROUTES) {
    await page.goto(r);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("clinic-side"), r).toHaveCount(1);
    const b = await box(page);
    first ??= b;
    expect(b, r).toEqual(first);
    // Not squeezed: the content starts right after the panel and fills the rest of the width.
    expect(b.x).toBeLessThan(20);
    expect(b.h).toBeGreaterThan(700);
  }
  await ctx.close();
});

test("moving between pages keeps the same side panel (no re-mount) and keeps the collapse choice", async ({ browser }) => {
  test.skip(test.info().project.name !== "desktop-1440", "desktop only");
  const { ctx, page } = await open(browser, 1440, 900);
  await page.goto("/dashboard/queue");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("clinic-side").evaluate((el) => { (el as HTMLElement).dataset.marker = "same-node"; });
  const before = await box(page);
  const side = page.getByTestId("clinic-side");
  for (const name of ["Appointments", "Patients", "Calendar", "Queue"]) {
    await side.getByRole("link", { name, exact: true }).click();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("clinic-side")).toHaveAttribute("data-marker", "same-node");
    expect(await box(page)).toEqual(before);
  }
  // Collapse, then move: still collapsed on the next page and after a reload.
  await side.getByRole("button", { name: /Collapse the side panel/ }).click();
  const collapsed = await box(page);
  expect(collapsed.w).toBeLessThan(before.w);
  await side.getByRole("link", { name: "Patients", exact: true }).click();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("clinic-side")).toHaveAttribute("data-marker", "same-node");
  expect(await box(page)).toEqual(collapsed);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect.poll(async () => (await box(page)).w).toBe(collapsed.w);
  await page.getByTestId("clinic-side").getByRole("button", { name: /Expand the side panel/ }).click();
  await ctx.close();
});

test("phones get the bottom bar and no side panel", async ({ browser }) => {
  const { ctx, page } = await open(browser, 390, 844);
  await page.goto("/dashboard/appointments");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("clinic-side")).toBeHidden();
  await expect(page.getByRole("link", { name: "Queue" }).last()).toBeVisible();
  await ctx.close();
});

test("v2: no Upgrade button, a quiet Share, and the account menu holds Account and Sign out", async ({ browser }) => {
  test.skip(test.info().project.name !== "desktop-1440", "desktop only");
  const { ctx, page } = await open(browser, 1440, 900);
  await page.goto("/dashboard/queue");
  await page.waitForLoadState("networkidle");
  const side = page.getByTestId("clinic-side");
  await expect(side.getByText("Free plan")).toBeVisible();
  await expect(page.getByRole("link", { name: /upgrade/i })).toHaveCount(0);
  await expect(side.getByTestId("share-button")).toBeVisible();
  await expect(side.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await side.getByTestId("account-menu").click();
  await expect(side.getByRole("menuitem", { name: "Account" })).toBeVisible();
  await expect(side.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await ctx.close();
});

test("the phone bottom bar has the daily pages and a Menu with everything else, Premium locked", async ({ browser }) => {
  const { ctx, page } = await open(browser, 390, 844);
  await page.goto("/dashboard/queue");
  await page.waitForLoadState("networkidle");
  const bar = page.locator("nav.fixed.bottom-0:visible");
  await expect(bar.getByRole("link")).toHaveCount(3);
  const b = await bar.locator("> div").boundingBox();
  expect(Math.round(b!.height)).toBe(64);
  await bar.getByRole("button", { name: "Menu" }).click();
  const sheet = page.getByTestId("clinic-menu-sheet");
  for (const l of ["Calendar", "Doctors & staff", "Services", "Website", "Clinic profile", "Team", "Billing"]) await expect(sheet.getByRole("link", { name: l, exact: true })).toBeVisible();
  await expect(sheet.getByTestId("premium-analytics")).toHaveAttribute("aria-disabled", "true");
  await ctx.close();
});
