import { describe, it, expect } from "vitest";
import { isLocalAppUrl, testTokenHookEnabled } from "@/lib/auth-http";

// The e2e token hook (AUTH_TEST_RETURN_TOKEN): on in local development and in CI's production build on localhost, never anywhere else.
// The second argument is the URL the bundle was built with (Next inlines NEXT_PUBLIC_APP_URL); null = none, so each case states it.
const LOCAL = "http://localhost:3000";
const on = { AUTH_TEST_RETURN_TOKEN: "1", NEXT_PUBLIC_APP_URL: LOCAL };
const ci = { ...on, NODE_ENV: "production", GITHUB_ACTIONS: "true", CI: "true", NEXTAUTH_URL: LOCAL };
const hook = (env: Record<string, string | undefined>, built: string | null = null) => testTokenHookEnabled(env, built);

describe("isLocalAppUrl", () => {
  it("accepts only this machine", () => {
    for (const u of ["http://localhost:3000", "http://localhost", "https://localhost:3000/", "http://127.0.0.1:3000", "http://[::1]:3000", "http://calvy.localhost:3000"]) expect(isLocalAppUrl(u), u).toBe(true);
  });
  it("refuses real hosts, look-alikes, empty and junk", () => {
    for (const u of [
      "https://calvy.io", "https://www.calvy.io", "https://calvy-v2.vercel.app", "http://5bw5zvzrptcxlqzc0otlxpe4.2.24.158.4.sslip.io",
      "http://localhost.calvy.io", "http://localhost:3000@calvy.io", "https://calvy.io/?localhost", "http://127.0.0.2", "http://10.0.0.1:3000",
      "localhost:3000", "ftp://localhost", "", undefined, null, "not a url",
    ]) expect(isLocalAppUrl(u), String(u)).toBe(false);
  });
});

describe("testTokenHookEnabled", () => {
  it("is off without AUTH_TEST_RETURN_TOKEN=1, wherever it runs", () => {
    expect(hook({ NODE_ENV: "development", NEXT_PUBLIC_APP_URL: LOCAL })).toBe(false);
    expect(hook({ ...ci, AUTH_TEST_RETURN_TOKEN: "true" })).toBe(false);
  });

  it("is on in local development and test", () => {
    expect(hook({ ...on, NODE_ENV: "development" })).toBe(true);
    expect(hook({ ...on, NODE_ENV: "test" })).toBe(true);
  });

  it("is on in CI's production build on localhost (GitHub Actions), including the inlined build URL", () => {
    expect(hook(ci)).toBe(true);
    expect(hook(ci, LOCAL)).toBe(true);
  });

  it("is off in a production build outside GitHub Actions, and on Vercel", () => {
    expect(hook({ ...on, NODE_ENV: "production" })).toBe(false);
    expect(hook({ ...on, NODE_ENV: "production", CI: "true" })).toBe(false);
    expect(hook({ ...ci, VERCEL: "1" })).toBe(false);
    expect(hook({ ...ci, VERCEL_ENV: "preview" })).toBe(false);
  });

  // The hard guard: a non-localhost app URL refuses the hook whatever every other variable says.
  describe("hard guard: never on a real host", () => {
    const everythingElseOn = [
      { label: "CI production", env: ci },
      { label: "development", env: { ...on, NODE_ENV: "development" } },
      { label: "test", env: { ...on, NODE_ENV: "test" } },
      { label: "no NODE_ENV", env: { ...on } },
    ];
    for (const host of ["https://calvy.io", "https://www.calvy.io", "https://calvy-v2.vercel.app", "http://5bw5zvzrptcxlqzc0otlxpe4.2.24.158.4.sslip.io", "http://localhost.calvy.io"]) {
      for (const { label, env } of everythingElseOn) {
        it(`NEXT_PUBLIC_APP_URL=${host} (${label}) -> off`, () => expect(hook({ ...env, NEXT_PUBLIC_APP_URL: host })).toBe(false));
        it(`NEXTAUTH_URL=${host} (${label}) -> off`, () => expect(hook({ ...env, NEXTAUTH_URL: host })).toBe(false));
        it(`bundle built for ${host} (${label}) -> off, even with a localhost runtime URL`, () => expect(hook(env, host)).toBe(false));
      }
    }

    it("NEXT_PUBLIC_APP_URL missing or junk -> off (fails closed)", () => {
      expect(hook({ ...ci, NEXT_PUBLIC_APP_URL: undefined })).toBe(false);
      expect(hook({ ...ci, NEXT_PUBLIC_APP_URL: "" })).toBe(false);
      expect(hook({ ...ci, NEXT_PUBLIC_APP_URL: "not a url" })).toBe(false);
      expect(hook({ ...on, NODE_ENV: "development", NEXT_PUBLIC_APP_URL: undefined })).toBe(false);
    });

    it("the exact production container shape (Coolify, calvy.io) -> off, even if the test variables leaked in", () => {
      const prod = { NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://calvy.io", NEXTAUTH_URL: "https://calvy.io", AUTH_TEST_RETURN_TOKEN: "1", GITHUB_ACTIONS: "true", CI: "true" };
      expect(hook(prod, "https://calvy.io")).toBe(false);
      expect(hook(prod)).toBe(false);
      expect(hook({ ...prod, NEXT_PUBLIC_APP_URL: LOCAL, NEXTAUTH_URL: LOCAL }, "https://calvy.io")).toBe(false); // runtime env overridden, bundle still calvy.io
    });
  });
});
