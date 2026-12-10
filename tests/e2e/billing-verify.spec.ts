import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";

// An owner whose email is not verified yet must verify (inline 6-digit code, the same box as the onboarding plan step) BEFORE any checkout opens
// on Billing: choosing a plan shows the box and asks Cashfree for nothing. Fixture owner: e2e-unverified-owner (see scripts/e2e-fixtures.ts).
const EMAIL = "e2e-unverified-owner@calvy.test";

// A password sign-in is refused for an unverified owner, so the session is minted the way tests/e2e/helpers/admin.ts does it: a short-lived
// cookie signed with the app's own NEXTAUTH_SECRET, carrying only the user id and email, and "ev: false" (unverified). The server still resolves the
// business from the database.
async function signInUnverified(context: import("@playwright/test").BrowserContext) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set for this test run");
  const prisma = new PrismaClient();
  const u = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, select: { id: true } }).finally(() => prisma.$disconnect());
  const jwt = await encode({ token: { sub: u.id, uid: u.id, name: "E2E Unverified Owner", email: EMAIL, role: "user", ev: false, bizCheckedAt: 0 }, secret, maxAge: 15 * 60 });
  await context.addCookies([{ name: "next-auth.session-token", value: jwt, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax", secure: false }]);
}

test("unverified owner: choosing a plan asks for the 6-digit code first; no price or checkout request is made", async ({ page, context }) => {
  await signInUnverified(context);

  const calls: string[] = [];
  page.on("request", (r) => { if (/\/api\/subscriptions\/(quote|checkout)/.test(r.url())) calls.push(r.url()); });
  await page.goto("/dashboard/billing");
  await page.getByRole("button", { name: "Choose this plan" }).first().click();
  const box = page.getByTestId("verify-inline");
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(box).toContainText("First, verify your email");
  await expect(box).toContainText(EMAIL);
  expect(calls, "no quote or checkout before the email is verified").toEqual([]);
  await expect(page.getByRole("button", { name: /^Pay .* and start/ })).toHaveCount(0);

  // The server says the same thing as the page: the quote and checkout APIs refuse an unverified owner (403, EMAIL_NOT_VERIFIED, clear message).
  const quote = await page.request.get("/api/subscriptions/quote?planId=professional&interval=MONTHLY");
  expect(quote.status()).toBe(403);
  expect(await quote.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED", error: expect.stringMatching(/before paying for a plan/i) });
  const checkout = await page.request.post("/api/subscriptions/checkout", { data: { planId: "professional", interval: "MONTHLY", method: "upi_card" } });
  expect(checkout.status()).toBe(403);
  expect(await checkout.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
});
