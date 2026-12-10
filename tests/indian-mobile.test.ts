import { describe, it, expect } from "vitest";
import { validIndianMobile } from "@/lib/phone";

// Cashfree refuses anything but a valid number ("should be a valid phone number"); the booking route stops it before a hold exists.
describe("validIndianMobile", () => {
  it("accepts 10-digit Indian mobiles however they are typed", () => {
    for (const n of ["9876543210", "+91 98765 43210", "098765 43210".replace(/^0/, ""), "91-9876543210", "(+91) 98765-43210"]) expect(validIndianMobile(n, "Asia/Kolkata"), n).toBe(true);
  });
  it("rejects short, long and wrongly started numbers (the production failure was 979797997, nine digits)", () => {
    for (const n of ["979797997", "98765432", "98765432101", "1234567890", "5876543210", "", "abc"]) expect(validIndianMobile(n, "Asia/Kolkata"), n).toBe(false);
  });
  it("does not judge other countries' numbers", () => {
    expect(validIndianMobile("+14155552671", "Asia/Kolkata")).toBe(true);
  });
});
