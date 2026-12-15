import { describe, expect, it } from "vitest";
import { parseSearch, rangeDates, statusGroup } from "@/lib/clinicLists";

const t = "2026-12-16";
describe("clinic lists", () => {
  it("groups a visit into one word", () => {
    expect(statusGroup({ status: "completed", queueState: "DONE", date: t, today: t })).toBe("seen");
    expect(statusGroup({ status: "cancelled", queueState: "NO_SHOW", date: t, today: t })).toBe("missed");
    expect(statusGroup({ status: "cancelled", queueState: "MOVED", date: t, today: t })).toBe("missed");
    expect(statusGroup({ status: "cancelled", queueState: "CANCELLED", date: t, today: t })).toBe("cancelled");
    expect(statusGroup({ status: "confirmed", queueState: "WAITING", date: t, today: t })).toBe("waiting");
    expect(statusGroup({ status: "confirmed", queueState: null, date: "2026-12-18", today: t })).toBe("upcoming");
    expect(statusGroup({ status: "pending_payment", queueState: null, date: t, today: t })).toBe("pending");
  });
  it("turns a range into local dates", () => {
    expect(rangeDates("today", t)).toEqual({ from: t, to: "2026-12-17" });
    expect(rangeDates("tomorrow", t)).toEqual({ from: "2026-12-17", to: "2026-12-18" });
    expect(rangeDates("upcoming", t)).toEqual({ from: t, to: null });
    expect(rangeDates("past", t)).toEqual({ from: "2026-11-16", to: t });
    expect(rangeDates("all", t)).toEqual({ from: null, to: null });
  });
  it("reads the search box as a token, phone digits or a name", () => {
    expect(parseSearch("#12")).toEqual({ text: "#12", digits: "", token: 12 });
    expect(parseSearch("98765 43210")).toEqual({ text: "98765 43210", digits: "9876543210", token: null });
    expect(parseSearch("Asha")).toEqual({ text: "Asha", digits: "", token: null });
    expect(parseSearch("  ").text).toBe("");
  });
});
