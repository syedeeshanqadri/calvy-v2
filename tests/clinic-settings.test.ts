import { describe, expect, it } from "vitest";
import { doctorInputSchema } from "@/lib/clinicDoctorSchema";
import { clinicSettingsSchema } from "@/lib/clinicSettings";
import { onLeave } from "@/lib/tokenLeave";
import { SHELL_HIDDEN, hiddenInShell } from "@/lib/clinicShell";

const week = [null, { start: "10:00", end: "14:00" }, null, null, null, null, null];
const ok = { name: "Dr. Asha", specialty: "Paediatrician", fee: 400, minutesPerToken: 10, maxTokens: 5, bookingClosesMin: null, week };

describe("doctor form", () => {
  it("accepts a normal doctor", () => expect(doctorInputSchema.safeParse(ok).success).toBe(true));
  it("rejects an end before the start, a negative fee and a short week", () => {
    expect(doctorInputSchema.safeParse({ ...ok, week: [null, { start: "14:00", end: "10:00" }, null, null, null, null, null] }).success).toBe(false);
    expect(doctorInputSchema.safeParse({ ...ok, fee: -1 }).success).toBe(false);
    expect(doctorInputSchema.safeParse({ ...ok, week: [null] }).success).toBe(false);
  });
  it("accepts only an uploaded or https image as the photo", () => {
    expect(doctorInputSchema.safeParse({ ...ok, photoUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(doctorInputSchema.safeParse({ ...ok, photoUrl: "" }).success).toBe(true);
  });
});

describe("clinic settings", () => {
  it("takes only an https maps link", () => {
    expect(clinicSettingsSchema.safeParse({ mapsUrl: "http://x.com" }).success).toBe(false);
    expect(clinicSettingsSchema.safeParse({ mapsUrl: "https://maps.app.goo.gl/abc" }).success).toBe(true);
    expect(clinicSettingsSchema.safeParse({ mapsUrl: "" }).success).toBe(true);
  });
  it("limits the queue control values", () => {
    expect(clinicSettingsSchema.safeParse({ queueControl: "NOBODY" }).success).toBe(false);
    expect(clinicSettingsSchema.safeParse({ queueControl: "DOCTORS", doctorNotesForReception: true }).success).toBe(true);
  });
});

describe("leave", () => {
  const day = (d: number) => new Date(Date.UTC(2026, 11, d));
  const rows = [{ staffId: "a", startAt: day(20), endAt: day(22) }, { staffId: null, startAt: day(25), endAt: day(26) }];
  it("covers only that doctor, and everyone when the clinic is closed", () => {
    expect(onLeave(rows, "a", day(21), new Date(day(21).getTime() + 3_600_000))).toBe(true);
    expect(onLeave(rows, "b", day(21), new Date(day(21).getTime() + 3_600_000))).toBe(false);
    expect(onLeave(rows, "b", day(25), new Date(day(25).getTime() + 3_600_000))).toBe(true);
    expect(onLeave(rows, "a", day(22), day(23))).toBe(false);
  });
});

describe("shell", () => {
  it("keeps the old staff, services, calendar, booking-page, website and payments screens on Free (only Premium pages are hidden)", () => {
    for (const p of ["/dashboard/staff", "/dashboard/services", "/dashboard/calendar", "/dashboard/booking-page", "/dashboard/website", "/dashboard/payments"]) { expect(SHELL_HIDDEN).not.toContain(p); expect(hiddenInShell(p)).toBe(false); }
    for (const p of ["/dashboard/analytics", "/dashboard/expenses", "/dashboard/offers", "/dashboard/broadcasts", "/dashboard/settings/whatsapp"]) expect(hiddenInShell(p)).toBe(true);
    expect(hiddenInShell("/dashboard/settings/doctors")).toBe(false);
  });
});
