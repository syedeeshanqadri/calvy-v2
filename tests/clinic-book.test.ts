import { describe, expect, it } from "vitest";
import { bookingDays, dayLabel, directionsHref, rupees, tokenMessage, tokensLabel, whatsAppLink } from "@/lib/clinicBook";

describe("clinic booking helpers", () => {
  it("lists the next days inside the booking window", () => {
    expect(bookingDays("2026-12-15", 3, 90)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(bookingDays("2026-12-15", 14, 2)).toHaveLength(3);
    expect(bookingDays("2026-12-31", 2, 90)).toEqual(["2026-12-31", "2027-01-01"]);
  });
  it("labels days and tokens", () => {
    expect(dayLabel("2026-12-15", "2026-12-15").top).toBe("Today");
    expect(dayLabel("2026-12-16", "2026-12-15").top).toBe("Tomorrow");
    expect(dayLabel("2026-12-18", "2026-12-15")).toEqual({ top: "Fri", bottom: "18 Dec" });
    expect(tokensLabel({ left: 6 })).toBe("6 left");
    expect(tokensLabel({ left: 1 })).toBe("Last token");
    expect(tokensLabel({ left: 0 })).toBe("Full");
    expect(tokensLabel({ left: 4, onLeave: true })).toBe("On leave");
  });
  it("builds a wa.me link to the patient's own number, or the share picker", () => {
    expect(whatsAppLink("hi there", "98765 43210", "Asia/Kolkata")).toBe("https://wa.me/919876543210?text=hi%20there");
    expect(whatsAppLink("x")).toBe("https://wa.me/?text=x");
  });
  it("writes the token message", () => {
    const m = tokenMessage({ clinic: "City Care", token: 7, doctor: "Dr. Rao", dateLabel: "Wed 16 Dec", eta: "10:40", trackUrl: "https://calvy.io/booking/abc" });
    expect(m).toContain("#7 with Dr. Rao");
    expect(m).toContain("around 10:40");
    expect(m).toContain("https://calvy.io/booking/abc");
  });
  it("prefers the owner's maps link, falls back to an address search, else nothing", () => {
    expect(directionsHref({ mapsUrl: "https://maps.app.goo.gl/x" })).toBe("https://maps.app.goo.gl/x");
    expect(directionsHref({ mapsUrl: "javascript:1", address: "1 Main St", name: "City Care" })).toContain("google.com/maps/search");
    expect(directionsHref({})).toBeNull();
  });
  it("formats rupees", () => expect(rupees(1000)).toBe("₹10"));
});
