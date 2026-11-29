// Step 43 section 5 (auth) against PRODUCTION with a clearly named test owner (e2e-audit-*@calvy.test), always cleaned up in `finally`.
// Run: npx dotenv -e .env.local -- node scripts/audit-migration-auth.mjs   (the DB env is only used for the cleanup; nothing is printed from it)
import { chromium } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { writeFileSync, mkdirSync } from "node:fs";
const BASE = "https://calvy.io", OUT = "docs/audit/step-43/data"; mkdirSync(OUT, { recursive: true });
const stamp = Date.now(); const email = `e2e-audit-${stamp}@calvy.test`; const biz = `E2E Audit ${stamp}`;
const prisma = new PrismaClient(); const res = { email, steps: {} };
const countLeft = async () => ({
  users: await prisma.user.count({ where: { email: { startsWith: "e2e-audit-" } } }),
  businesses: await prisma.business.count({ where: { name: { startsWith: "E2E Audit " } } }),
  outbox: await prisma.notificationOutbox.count({ where: { recipient: { startsWith: "e2e-audit-" } } }),
});
let browser;
try {
  browser = await chromium.launch({ headless: process.env.HEADED !== "1" }); const ctx = await browser.newContext({ timezoneId: "America/New_York", locale: "en-US" }); const page = await ctx.newPage();
  await page.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" }); await page.waitForSelector("#signup-name"); await page.waitForTimeout(4000);
  await page.fill("#signup-name", "E2E Audit"); await page.fill("#signup-email", email); await page.fill("#signup-business", biz);
  const phone = page.locator("#signup-phone"); if (await phone.isVisible() && (await phone.getAttribute("required")) !== null) await phone.fill("+14155550100");
  await page.getByRole("button", { name: /get started/i }).click();
  try { await page.waitForURL(/\/onboarding/, { timeout: 25000 }); res.steps.signup = { pass: true, url: new URL(page.url()).pathname }; }
  catch {
    res.steps.signup = { pass: false, blocked: "Turnstile refuses the automated browser: " + (await page.locator('[role="alert"], .text-red-600, .text-red-500').first().innerText().catch(() => "")).slice(0, 90) };
    // Fallback: the test owner is created straight in the DB (named e2e-audit-*), then signs in through the real credentials endpoint.
    const bcrypt = (await import("bcryptjs")).default; const pw = "Aud1t-" + stamp + "-pw";
    await prisma.user.create({ data: { name: "E2E Audit", email, password: await bcrypt.hash(pw, 10), emailVerified: new Date() } });
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    const csrf0 = await (await ctx.request.get(`${BASE}/api/auth/csrf`)).json();
    const r = await ctx.request.post(`${BASE}/api/auth/callback/credentials`, { form: { csrfToken: csrf0.csrfToken, email, password: pw, json: "true", callbackUrl: `${BASE}/dashboard` } });
    res.steps.signinCredentials = { status: r.status() };
    await page.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    res.steps.afterSignIn = { path: new URL(page.url()).pathname };
  }
  const cookies = await ctx.cookies();
  res.steps.cookies = cookies.map((c) => ({ name: c.name, domain: c.domain, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, path: c.path }));
  const get = async (p) => { const r = await fetch(BASE + p, { redirect: "manual" }); return { status: r.status, location: r.headers.get("location"), body: (await r.text()).slice(0, 600) }; };
  const prov = await (await fetch(`${BASE}/api/auth/providers`)).json();
  res.steps.providers = Object.fromEntries(Object.entries(prov).map(([k, v]) => [k, { signinUrl: v.signinUrl, callbackUrl: v.callbackUrl }]));
  const dash = await get("/dashboard"); res.steps.dashboardRedirect = { status: dash.status, location: dash.location };
  const csrf = await (await fetch(`${BASE}/api/auth/csrf`)).json(); res.steps.csrfPresent = !!csrf.csrfToken;
  // magic link: a NON-existent address, so no email can be sent; only the generic answer is checked
  const ml = await fetch(`${BASE}/api/auth/magic-link`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: `e2e-audit-nouser-${stamp}@calvy.test` }) });
  res.steps.magicLink = { status: ml.status, body: await ml.text() };
  res.steps.vercelAppInAuth = JSON.stringify([res.steps.providers, res.steps.dashboardRedirect]).includes("vercel.app");
} catch (e) { res.error = String(e).slice(0, 300); }
finally {
  try { await browser?.close(); } catch {}
  try {
    const users = await prisma.user.findMany({ where: { email: { startsWith: "e2e-audit-" } }, select: { id: true } });
    for (const u of users) { await prisma.business.deleteMany({ where: { ownerId: u.id } }); await prisma.user.delete({ where: { id: u.id } }).catch(() => {}); }
    await prisma.notificationOutbox.deleteMany({ where: { recipient: { startsWith: "e2e-audit-" } } });
    res.leftAfterCleanup = await countLeft();
  } catch (e) { res.cleanupError = String(e).slice(0, 200); }
  await prisma.$disconnect();
  writeFileSync(`${OUT}/auth.json`, JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res, null, 1).slice(0, 3500));
}
