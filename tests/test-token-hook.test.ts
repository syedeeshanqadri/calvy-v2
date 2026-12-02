import { describe, it, expect } from "vitest";
import { testTokenHookEnabled } from "@/lib/auth-http";

// The e2e token hook: on in development and in CI's production build (GitHub Actions), never on a deployment.
describe("testTokenHookEnabled", () => {
  const on = { AUTH_TEST_RETURN_TOKEN: "1" };

  it("is off without AUTH_TEST_RETURN_TOKEN=1, wherever it runs", () => {
    expect(testTokenHookEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(testTokenHookEnabled({ NODE_ENV: "production", GITHUB_ACTIONS: "true", AUTH_TEST_RETURN_TOKEN: "true" })).toBe(false);
  });

  it("is on in development and test", () => {
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "development" })).toBe(true);
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "test" })).toBe(true);
  });

  it("is off in a production build outside GitHub Actions", () => {
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "production" })).toBe(false);
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "production", CI: "true" })).toBe(false);
  });

  it("is on in CI's production build (GitHub Actions)", () => {
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "production", GITHUB_ACTIONS: "true" })).toBe(true);
  });

  it("is never on for Vercel, even if the variables leak there", () => {
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "production", GITHUB_ACTIONS: "true", VERCEL: "1" })).toBe(false);
    expect(testTokenHookEnabled({ ...on, NODE_ENV: "production", GITHUB_ACTIONS: "true", VERCEL_ENV: "preview" })).toBe(false);
  });
});
