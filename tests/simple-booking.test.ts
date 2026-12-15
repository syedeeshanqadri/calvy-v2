import { describe, it, expect } from "vitest";
import { encodeSimpleDraft, parseSimpleDraft, readDoneTicket, signDoneTicket, stepUrl } from "@/lib/simpleBooking";

describe("simple booking helpers", () => {
  it("builds step links from ids, date and time only, with the right base for a subdomain or a plain host", () => {
    expect(stepUrl("", "details", { s: ["a1b2c3", "d4e5f6"], date: "2026-12-20", time: "10:30" })).toBe("/book/simple?step=details&s=a1b2c3&s=d4e5f6&date=2026-12-20&time=10%3A30");
    expect(stepUrl("/glow", "service", {})).toBe("/glow/book/simple?step=service");
  });
  it("keeps a typed draft and ignores a malformed cookie", () => {
    const d = { name: "Asha", email: "asha@calvy.test", phone: "9876543210", notes: "", coupon: "", error: "Please enter a valid mobile number." };
    expect(parseSimpleDraft(encodeSimpleDraft(d))).toEqual(d);
    expect(parseSimpleDraft("not json")).toBeNull();
    expect(parseSimpleDraft(undefined)).toBeNull();
  });
  it("the confirmation page needs the signed ticket", () => {
    process.env.NEXTAUTH_SECRET = "unit-test-secret";
    const t = signDoneTicket("appt_123456");
    expect(readDoneTicket(t)).toBe("appt_123456");
    expect(readDoneTicket(t + "x")).toBeNull();
    expect(readDoneTicket(undefined)).toBeNull();
  });
});
