// Pre-live hardening items 4 and 5 (lib/payments/envGuard.ts): strict CASHFREE_ENV, key prefix must match the mode, live keys only on https://calvy.io.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { LIVE_APP_URL, paymentEnvError, paymentEnvProblems, cashfreeSecretMode, razorpayKeyMode } from "@/lib/payments/envGuard";

const TEST = { CASHFREE_APP_ID: "TEST1234567890", CASHFREE_SECRET_KEY: "cfsk_ma_test_abc", CASHFREE_ENV: "sandbox", RAZORPAY_KEY_ID: "rzp_test_abc" };
const LIVE = { CASHFREE_APP_ID: "9876543210abcdef", CASHFREE_SECRET_KEY: "cfsk_ma_prod_abc", CASHFREE_ENV: "production", RAZORPAY_KEY_ID: "rzp_live_abc", NEXT_PUBLIC_APP_URL: LIVE_APP_URL };

describe("item 5: strict CASHFREE_ENV and matching keys", () => {
  it("nothing configured, or test keys with sandbox, is fine anywhere (dev, CI, staging)", () => {
    expect(paymentEnvProblems({})).toEqual([]);
    expect(paymentEnvProblems({ RAZORPAY_KEY_ID: "rzp_test_dummy", NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toEqual([]);
    expect(paymentEnvProblems({ ...TEST, NEXT_PUBLIC_APP_URL: "https://calvy-v2.vercel.app" })).toEqual([]);
    expect(paymentEnvProblems({ CASHFREE_APP_ID: "dummy", CASHFREE_SECRET_KEY: "dummy", CASHFREE_ENV: "sandbox" })).toEqual([]); // unrecognised dummy values are tolerated in sandbox
  });
  it("CASHFREE_ENV must be exactly sandbox or production once a Cashfree key or the variable is present", () => {
    for (const bad of ["Production", "prod", "live", "SANDBOX", " production", "production ", "", "test"]) {
      const p = paymentEnvProblems({ ...TEST, CASHFREE_ENV: bad });
      expect(p.join(" ")).toContain('CASHFREE_ENV must be exactly "sandbox" or "production"');
    }
    expect(paymentEnvProblems({ CASHFREE_APP_ID: "TESTx", CASHFREE_SECRET_KEY: "cfsk_ma_test_x" }).join(" ")).toContain("not set"); // keys without a mode: no silent sandbox
    expect(paymentEnvProblems({ CASHFREE_ENV: "sandbox" })).toEqual([]);
    expect(paymentEnvProblems({ CASHFREE_ENV: "prod" }).join(" ")).toContain("exactly");
  });
  it("a live key with sandbox, or a test key with production, is an error", () => {
    expect(paymentEnvProblems({ ...LIVE, CASHFREE_ENV: "sandbox" }).join(" ")).toContain('"sandbox" but CASHFREE_SECRET_KEY is a live key');
    expect(paymentEnvProblems({ ...LIVE, CASHFREE_SECRET_KEY: "cfsk_ma_test_abc" }).join(" ")).toContain("it is a test key");
    expect(paymentEnvProblems({ ...LIVE, CASHFREE_APP_ID: "TEST123" }).join(" ")).toContain("test App ID");
    expect(paymentEnvProblems({ ...LIVE, CASHFREE_SECRET_KEY: "something-else" }).join(" ")).toContain("not a live key");
    expect(paymentEnvProblems({ ...LIVE, CASHFREE_SECRET_KEY: undefined }).join(" ")).toContain("must be set together");
  });
  it("a consistent live configuration on https://calvy.io starts", () => {
    expect(paymentEnvProblems(LIVE)).toEqual([]);
    expect(paymentEnvError(LIVE)).toBeNull();
  });
  it("Razorpay: only rzp_test_ or rzp_live_", () => {
    expect(paymentEnvProblems({ RAZORPAY_KEY_ID: "key_abc" }).join(" ")).toContain("rzp_test_ or rzp_live_");
    expect(razorpayKeyMode("rzp_live_x")).toBe("live");
    expect(cashfreeSecretMode("cfsk_ma_prod_x")).toBe("live");
  });
});

describe("item 4: live keys only on https://calvy.io", () => {
  it("live Cashfree is refused anywhere else, by mode or by key, with the URL named", () => {
    for (const url of [undefined, "", "http://localhost:3000", "https://calvy-v2.vercel.app", "https://www.calvy.io", "https://calvy.io/", "http://calvy.io", "https://clinic.calvy.io"]) {
      const p = paymentEnvProblems({ ...LIVE, NEXT_PUBLIC_APP_URL: url }).join(" ");
      expect(p).toContain("live Cashfree");
      expect(p).toContain("exactly https://calvy.io");
    }
    expect(paymentEnvProblems({ ...TEST, CASHFREE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://x.vercel.app" }).join(" ")).toContain("live Cashfree"); // mode alone counts as live
    expect(paymentEnvProblems({ ...TEST, CASHFREE_SECRET_KEY: "cfsk_ma_prod_x", NEXT_PUBLIC_APP_URL: "https://x.vercel.app" }).join(" ")).toContain("live Cashfree"); // a live key alone too
  });
  it("live Razorpay is refused elsewhere, even with Cashfree on test keys", () => {
    const p = paymentEnvProblems({ ...TEST, RAZORPAY_KEY_ID: "rzp_live_abc", NEXT_PUBLIC_APP_URL: "https://calvy-v2.vercel.app" });
    expect(p).toHaveLength(1);
    expect(p[0]).toContain("live Razorpay (rzp_live_)");
    expect(paymentEnvProblems({ RAZORPAY_KEY_ID: "rzp_live_abc", NEXT_PUBLIC_APP_URL: LIVE_APP_URL })).toEqual([]);
  });
  it("the message never contains a key value", () => {
    const msg = paymentEnvError({ ...LIVE, CASHFREE_ENV: "sandbox", NEXT_PUBLIC_APP_URL: "https://x.vercel.app", RAZORPAY_KEY_ID: "rzp_live_SECRETVALUE123" })!;
    expect(msg).toMatch(/^\[payments\] refusing to start: /);
    for (const secret of ["cfsk_ma_prod_abc", "SECRETVALUE123", "9876543210abcdef"]) expect(msg).not.toContain(secret);
  });
  it("instrumentation.ts refuses to start with that error, before the server runs", () => {
    const src = readFileSync("instrumentation.ts", "utf8");
    expect(src).toMatch(/paymentEnvError\(\)[\s\S]*throw new Error\(paymentError\)/);
    expect(src.indexOf("paymentEnvError")).toBeLessThan(src.indexOf("startCronWatchdog"));
  });
});
