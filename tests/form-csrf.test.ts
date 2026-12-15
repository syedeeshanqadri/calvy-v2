import { describe, it, expect } from "vitest";
import { csrfFieldFor, csrfOk, formPostAllowed, sameSitePost, newCsrfCookieValue } from "@/lib/formCsrf";

const own = "https://calvy.io";
const same = { origin: "https://calvy.io", referer: null, secFetchSite: "same-origin", host: "calvy.io" };
const KEY = "test-secret";

describe("form token", () => {
  it("accepts the field made for this cookie, refuses any other", () => {
    const c = newCsrfCookieValue();
    expect(csrfOk(c, csrfFieldFor(c, KEY), KEY)).toBe(true);
    expect(csrfOk(c, csrfFieldFor(newCsrfCookieValue(), KEY), KEY)).toBe(false);
    expect(csrfOk(c, "", KEY)).toBe(false);
    expect(csrfOk(c, undefined, KEY)).toBe(false);
  });
  it("refuses a missing cookie or missing secret", () => {
    const c = newCsrfCookieValue();
    expect(csrfOk(undefined, csrfFieldFor(c, KEY), KEY)).toBe(false);
    expect(csrfOk(c, csrfFieldFor(c, KEY), "")).toBe(false);
  });
});

describe("same-site check", () => {
  it("accepts our own Origin, and a Referer when Origin is missing", () => {
    expect(sameSitePost(same, own)).toBe(true);
    expect(sameSitePost({ ...same, origin: null, referer: "https://calvy.io/login" }, own)).toBe(true);
    expect(sameSitePost({ origin: null, referer: null, secFetchSite: "same-origin", host: "calvy.io" }, own)).toBe(true);
  });
  it("refuses another site, a null origin, and a post that says nothing", () => {
    expect(sameSitePost({ ...same, origin: "https://evil.example" }, own)).toBe(false);
    expect(sameSitePost({ ...same, origin: "null", secFetchSite: "cross-site" }, own)).toBe(false);
    expect(sameSitePost({ ...same, origin: "null", secFetchSite: "same-origin" }, own)).toBe(true); // our own no-referrer page
    expect(sameSitePost({ origin: null, referer: "https://evil.example/x", secFetchSite: "cross-site", host: "calvy.io" }, own)).toBe(false);
    expect(sameSitePost({ origin: null, referer: null, secFetchSite: null, host: "calvy.io" }, own)).toBe(false);
  });
});

describe("a form post is allowed only with BOTH checks", () => {
  const c = newCsrfCookieValue();
  const ok = { headers: same, ownOrigin: own, cookieValue: c, field: csrfFieldFor(c, KEY), key: KEY };
  it("passes", () => expect(formPostAllowed(ok)).toBe(true));
  it("a valid token from another site fails", () => expect(formPostAllowed({ ...ok, headers: { ...same, origin: "https://evil.example" } })).toBe(false));
  it("our site without the token fails", () => expect(formPostAllowed({ ...ok, field: "x" })).toBe(false));
});
