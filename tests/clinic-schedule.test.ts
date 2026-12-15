import { describe, expect, it } from "vitest";
import { describeWeek, groupWeek, planSessionWrites, weekFromSessions, windowCapacity, type Week } from "@/lib/clinicSchedule";

const w = (s: string, e: string) => ({ start: s, end: e });
const monSat: Week = [null, w("10:00", "14:00"), w("10:00", "14:00"), w("10:00", "14:00"), w("10:00", "14:00"), w("10:00", "14:00"), w("10:00", "14:00")];

describe("clinic schedule", () => {
  it("groups identical days into one session and splits different ones", () => {
    expect(groupWeek(monSat)).toEqual([{ weekdays: [1, 2, 3, 4, 5, 6], startMin: 600, endMin: 840 }]);
    const wk = [...monSat]; wk[6] = w("09:00", "12:00");
    expect(groupWeek(wk).map((g) => g.weekdays)).toEqual([[6], [1, 2, 3, 4, 5]]);
  });
  it("round-trips through sessions", () => {
    expect(weekFromSessions(groupWeek(monSat))).toEqual(monSat);
  });
  it("ignores inactive sessions", () => {
    expect(weekFromSessions([{ weekdays: [1], startMin: 600, endMin: 660, isActive: false }])[1]).toBeNull();
  });
  it("describes the week and the capacity", () => {
    expect(describeWeek(monSat)).toBe("Mon-Sat 10:00-14:00");
    expect(describeWeek(Array(7).fill(null))).toBe("No sessions yet");
    expect(windowCapacity(w("10:00", "14:00"), 10)).toBe(24);
  });
  it("reuses rows, creates extras and switches off leftovers", () => {
    const g = (d: number) => ({ weekdays: [d], startMin: 0, endMin: 60 });
    expect(planSessionWrites(["a", "b", "c"], [g(1)])).toEqual({ update: [{ id: "a", group: g(1) }], create: [], deactivate: ["b", "c"] });
    expect(planSessionWrites(["a"], [g(1), g(2)]).create).toEqual([g(2)]);
  });
});
