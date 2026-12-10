import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { BOUNCE_LIMIT, SESSION_COOKIE_RE, decideLoginBounce, parseBounce } from "@/lib/loginBounce";

const NOW = 1_800_000_000_000;

describe("dead-session redirect loop breaker", () => {
  it("the first and second bounce still redirect to the dashboard (a real session works as before)", () => {
    const first = decideLoginBounce(undefined, NOW);
    expect(first).toEqual({ action: "redirect", cookie: `1.${NOW}` });
    const second = decideLoginBounce(first.action === "redirect" ? first.cookie : undefined, NOW + 500);
    expect(second).toEqual({ action: "redirect", cookie: `2.${NOW}` });
  });

  it(`the ${BOUNCE_LIMIT}rd quick bounce clears the dead session instead of looping`, () => {
    expect(decideLoginBounce(`2.${NOW}`, NOW + 900)).toEqual({ action: "clear" });
  });

  it("bounces more than 10 seconds apart never add up (a logged-in user opening /login now and then is not signed out)", () => {
    expect(parseBounce(`2.${NOW}`, NOW + 11_000)).toEqual({ count: 0, since: NOW + 11_000 });
    expect(decideLoginBounce(`2.${NOW}`, NOW + 11_000)).toEqual({ action: "redirect", cookie: `1.${NOW + 11_000}` });
  });

  it("a garbage or tampered cookie counts as no bounces", () => {
    for (const raw of ["", "abc", "99999.1", "2.", "-1.1800000000000", "2.1800000000000.9"]) expect(parseBounce(raw, NOW).count).toBe(0);
  });

  it("only the NextAuth session cookies are cleared", () => {
    for (const n of ["next-auth.session-token", "__Secure-next-auth.session-token", "__Secure-next-auth.session-token.0", "next-auth.session-token.1"]) expect(SESSION_COOKIE_RE.test(n)).toBe(true);
    for (const n of ["__Host-next-auth.csrf-token", "__Secure-next-auth.callback-url", "calvy_admin", "region", "next-auth.session-token-x"]) expect(SESSION_COOKIE_RE.test(n)).toBe(false);
  });

  it("proxy.ts wires it into the /login and /signup branch", () => {
    const src = readFileSync("proxy.ts", "utf8");
    expect(src).toContain("decideLoginBounce(");
    expect(src).toMatch(/pathname === "\/login" \|\| pathname === "\/signup"[\s\S]*decideLoginBounce[\s\S]*SESSION_COOKIE_RE/);
  });
});

describe("a payment return never costs the session", () => {
  it("after the limit, a visitor just back from a payment is shown the sign-in page; the cookie is not deleted", () => {
    const hot = `${BOUNCE_LIMIT - 1}.${NOW - 1000}`;
    expect(decideLoginBounce(hot, NOW)).toEqual({ action: "clear" });
    expect(decideLoginBounce(hot, NOW, true)).toEqual({ action: "show" });
  });
  it("a first bounce is a normal redirect either way", () => {
    expect(decideLoginBounce(undefined, NOW, true).action).toBe("redirect");
  });
});
