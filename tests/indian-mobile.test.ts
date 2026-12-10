import { describe, it, expect } from "vitest";
import { PHONE_INDIA_MESSAGE, PHONE_INTL_MESSAGE, phoneProblem, validIndianMobile } from "@/lib/phone";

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

describe("phoneProblem (the inline message on the booking form)", () => {
  it("India: 10-digit mobile starting 6-9 passes, everything else gets the message; empty is the form's own required check", () => {
    expect(phoneProblem("98765 43210", { india: true })).toBeNull();
    expect(phoneProblem("+91 98765 43210", { india: true })).toBeNull();
    expect(phoneProblem("", { india: true })).toBeNull();
    for (const n of ["979797997", "5876543210", "98765432101", "abc"]) expect(phoneProblem(n, { india: true }), n).toBe(PHONE_INDIA_MESSAGE);
  });
  it("international: valid E.164 passes; too short or not a number gets the country-code message", () => {
    expect(phoneProblem("+44 7700 900123", { india: false })).toBeNull();
    expect(phoneProblem("+1 415 555 2671", { india: false })).toBeNull();
    for (const n of ["+44 12", "hello", "1234"]) expect(phoneProblem(n, { india: false }), n).toBe(PHONE_INTL_MESSAGE);
  });
});
