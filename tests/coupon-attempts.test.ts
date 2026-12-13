import { describe, it, expect } from "vitest";
import { createRateLimiter } from "@/lib/ratelimit";
import { couponAttempt, COUPON_TRIES } from "@/lib/coupons/attempts";

const fresh = () => { const l = createRateLimiter(); return (k: string, n: number, w: number) => l(k, n, w); };

describe("coupon attempt limit", () => {
  it("allows 10 tries from one IP, then refuses the 11th", async () => {
    const l = fresh();
    for (let i = 0; i < COUPON_TRIES; i++) expect((await couponAttempt("1.1.1.1", null, l)).ok).toBe(true);
    expect((await couponAttempt("1.1.1.1", null, l)).ok).toBe(false);
    expect((await couponAttempt("2.2.2.2", null, l)).ok).toBe(true);
  });
  it("also limits per account across different IPs, ignoring case", async () => {
    const l = fresh();
    for (let i = 0; i < COUPON_TRIES; i++) expect((await couponAttempt(`9.9.9.${i}`, i % 2 ? "A@x.test" : "a@X.test", l)).ok).toBe(true);
    const r = await couponAttempt("9.9.9.99", "a@x.test", l);
    expect(r.ok).toBe(false);
    expect(r.retryAfter).toBeGreaterThan(0);
    expect((await couponAttempt("9.9.9.98", "other@x.test", l)).ok).toBe(true);
  });
});
