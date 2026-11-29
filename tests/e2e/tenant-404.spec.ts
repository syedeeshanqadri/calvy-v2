import { test, expect } from "@playwright/test";

// Step 43: unknown tenants are a real 404 (with noindex); real tenants and reserved paths are unchanged. Read-only; uses the seeded demo salon.
const SALON = "alex-johnson-studio";

test("a real business is 200, an unknown slug is a real 404 with noindex", async ({ request }) => {
  const ok = await request.get(`/${SALON}`);
  expect(ok.status()).toBe(200);
  const bad = await request.get("/audit-no-such-business");
  expect(bad.status()).toBe(404);
  expect(await bad.text()).toMatch(/<meta name="robots" content="noindex/);
  expect((await request.get("/audit-no-such-business/book")).status()).toBe(404);
  expect((await request.get(`/${SALON}/book`)).status()).toBe(200);
});

test("root icon files are real files, not tenant pages", async ({ request }) => {
  for (const [path, type] of [["/favicon.ico", /image\/(x-icon|vnd\.microsoft\.icon)/], ["/apple-touch-icon.png", /image\/png/], ["/icon.png", /image\/png/], ["/icon.svg", /image\/svg/]] as const) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()["content-type"], path).toMatch(type);
  }
});

test("reserved paths are unaffected", async ({ request }) => {
  expect((await request.get("/login")).status()).toBe(200);
  expect((await request.get("/pricing")).status()).toBe(200);
  expect((await request.get("/api/health")).status()).toBe(200);
  const dash = await request.get("/dashboard", { maxRedirects: 0 });
  expect([302, 307]).toContain(dash.status());
  expect((await request.get("/api/availability")).status()).toBe(400);
});
