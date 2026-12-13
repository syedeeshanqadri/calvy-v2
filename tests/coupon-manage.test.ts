import { describe, it, expect } from "vitest";
import { canDelete, canEdit, removeAction, touchesLockedFields, USED_MESSAGE, DELETE_USED_MESSAGE } from "@/lib/coupons/manage";
import { evaluateCoupon, type CouponDef } from "@/lib/coupons/rules";

const cur = { code: "WELCOME", kind: "PERCENT", value: 20 };
const base: CouponDef = { id: "c", ownerKey: "CALVY", businessId: null, code: "WELCOME", name: "x", target: "FEE", kind: "PERCENT", value: 20, minAmountMinor: 0, startsAt: null, endsAt: null, maxRedemptions: null, perCustomerLimit: 1, firstBookingOnly: false, planIds: [], businessIds: [], serviceIds: [], active: true, archivedAt: null };
const ctx = { target: "FEE" as const, businessId: "b", amountMinor: 1000, now: new Date("2026-12-13T00:00:00Z") };
const unused = { total: 0, byCustomer: 0 };

describe("editing a coupon", () => {
  it("always allows name, end date, max uses, active and plans", () => {
    expect(canEdit({ name: "n", endsAt: null, maxRedemptions: 5, active: false, planIds: ["professional"] }, cur, 7)).toEqual({ ok: true });
  });
  it("allows the code and discount while it was never redeemed", () => {
    expect(canEdit({ code: "NEW", kind: "FLAT", value: 500 }, cur, 0)).toEqual({ ok: true });
  });
  it("locks code, kind and value once redeemed", () => {
    for (const input of [{ code: "NEW" }, { kind: "FLAT" }, { value: 30 }]) {
      expect(canEdit(input, cur, 1)).toEqual({ ok: false, status: 409, error: USED_MESSAGE });
    }
  });
  it("sending the same code and value back is not a change", () => {
    expect(touchesLockedFields({ code: "WELCOME", kind: "PERCENT", value: 20 }, cur)).toBe(false);
    expect(canEdit({ code: "WELCOME", value: 20 }, cur, 3)).toEqual({ ok: true });
  });
});

describe("deleting and archiving", () => {
  it("deletes only a never-redeemed coupon", () => {
    expect(canDelete(0)).toEqual({ ok: true });
    expect(canDelete(2)).toEqual({ ok: false, status: 409, error: DELETE_USED_MESSAGE });
  });
  it("picks the right button", () => {
    expect(removeAction(0, false)).toBe("delete");
    expect(removeAction(4, false)).toBe("archive");
    expect(removeAction(4, true)).toBe("restore");
    expect(removeAction(0, true)).toBe("restore");
  });
});

describe("checkout refuses switched-off coupons with a clear message", () => {
  it("works when active", () => expect(evaluateCoupon(base, ctx, unused).ok).toBe(true));
  it("deactivated", () => {
    const v = evaluateCoupon({ ...base, active: false }, ctx, unused);
    expect(v).toMatchObject({ ok: false, reason: "INACTIVE", message: "This code has been turned off." });
  });
  it("expired", () => {
    expect(evaluateCoupon({ ...base, endsAt: new Date("2026-12-01T00:00:00Z") }, ctx, unused)).toMatchObject({ ok: false, reason: "EXPIRED", message: "This code has expired." });
  });
  it("archived, even if still marked active", () => {
    expect(evaluateCoupon({ ...base, archivedAt: new Date() }, ctx, unused)).toMatchObject({ ok: false, reason: "ARCHIVED", message: "This code is no longer available." });
  });
});
