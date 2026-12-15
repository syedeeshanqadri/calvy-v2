import { describe, it, expect } from "vitest";
import { cardTitle, searchCards } from "@/lib/receptionView";
import type { QueueRow } from "@/lib/queueDb";

const row = (n: number, name: string, phone: string | null, state: QueueRow["state"] = "WAITING"): QueueRow => ({
  id: `t${n}`, tokenNumber: n, state, clientName: name, clientPhone: phone, serviceName: "S", source: "ONLINE", etaTime: "10:00", place: n,
  notPresentCount: 0, carried: false, isOnline: false, meetingUrl: null, checkIn: null, age: null, gender: null, followUp: false,
});
const cards = [
  { serving: row(1, "Anita Rao", "+919876500001", "SERVING"), waiting: [row(2, "Ravi Kumar", "+919876500002"), row(12, "Meena Iyer", null)] },
  { serving: null, waiting: [row(3, "Rao Senior", "+919811100003")] },
];

describe("reception search", () => {
  it("finds by name, case-insensitively, across doctors", () => {
    expect(searchCards(cards, "rao").map((h) => [h.cardIndex, h.row.tokenNumber])).toEqual([[0, 1], [1, 3]]);
  });
  it("finds by phone however it is typed", () => {
    expect(searchCards(cards, "98765 00002").map((h) => h.row.tokenNumber)).toEqual([2]);
    expect(searchCards(cards, "+91-9811100003").map((h) => h.row.tokenNumber)).toEqual([3]);
  });
  it("finds by exact token number, with or without #", () => {
    expect(searchCards(cards, "12").map((h) => h.row.tokenNumber)).toEqual([12]);
    expect(searchCards(cards, "#2").map((h) => h.row.tokenNumber)).toEqual([2]);
  });
  it("marks who is in the cabin; an empty query or a short digit run matches nothing", () => {
    expect(searchCards(cards, "anita")[0].where).toBe("cabin");
    expect(searchCards(cards, "  ")).toEqual([]);
    expect(searchCards(cards, "98")).toEqual([]);
  });
  it("titles a card", () => {
    expect(cardTitle({ session: { staffName: "Dr A", name: "Morning", startTime: "09:00", endTime: "13:00" } as never })).toBe("Dr A, Morning 09:00 to 13:00");
  });
});
