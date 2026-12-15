import { describe, expect, it } from "vitest";
import { LOCKS_DEFAULT, checkoutAllowed, getLaunchLocks, packAllowed, parseLock } from "@/lib/launchLocks";

describe("launch locks", () => {
  it("are on unless a row says off", () => {
    expect(LOCKS_DEFAULT).toEqual({ clinicOnly: true, premiumClosed: true });
    expect(parseLock(undefined)).toBe(true);
    expect(parseLock("1")).toBe(true);
    expect(parseLock("0")).toBe(false);
    expect(parseLock("off")).toBe(false);
  });
  it("read from AppSetting, defaulting to on", async () => {
    const db = { appSetting: { findMany: async () => [{ key: "lock.premiumClosed", value: "0" }] } };
    expect(await getLaunchLocks(db)).toEqual({ clinicOnly: true, premiumClosed: false });
  });
  it("allow only Clinic for a new business while the lock is on", () => {
    expect(packAllowed({ clinicOnly: true }, "CLINIC")).toBe(true);
    expect(packAllowed({ clinicOnly: true }, "SALON_SPA")).toBe(false);
    expect(packAllowed({ clinicOnly: false }, "SALON_SPA")).toBe(true);
  });
  it("refuse a new Premium checkout but not a business that is already on a paid plan", () => {
    expect(checkoutAllowed({ premiumClosed: true }, "free")).toBe(false);
    expect(checkoutAllowed({ premiumClosed: true }, "professional")).toBe(true);
    expect(checkoutAllowed({ premiumClosed: false }, "free")).toBe(true);
  });
});
