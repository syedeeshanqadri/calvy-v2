import { describe, it, expect } from "vitest";
import { buttonStates, counters, lateLabel, patientLine, type QueueMe } from "@/lib/clinicQueueView";
import type { QueueRow } from "@/lib/queueDb";

const row = (n: number, state: QueueRow["state"], extra: Partial<QueueRow> = {}): QueueRow => ({
  id: `t${n}`, tokenNumber: n, state, clientName: `P${n}`, clientPhone: null, serviceName: "S", source: "ONLINE", etaTime: "10:00", place: 0,
  notPresentCount: 0, carried: false, isOnline: false, meetingUrl: null, checkIn: null, age: null, gender: null, followUp: false, ...extra,
});
const me = (role: QueueMe["role"], control: QueueMe["control"]): QueueMe => ({ role, control, canControl: control === "BOTH" || role === "owner" || (control === "RECEPTION" ? role === "reception" : role === "doctor") });
const base = { serving: row(1, "SERVING"), waiting: 2, sessionClosed: false, busy: false, hasToken: true };

describe("counters", () => {
  it("counts booked, waiting, seen and not present", () => {
    const open = [row(1, "SERVING"), row(2, "WAITING"), row(3, "WAITING", { notPresentCount: 1 })];
    const closed = [row(4, "DONE"), row(5, "NO_SHOW", { notPresentCount: 4 }), row(6, "CANCELLED")];
    expect(counters(open, closed)).toEqual({ booked: 5, waiting: 2, seen: 1, notPresent: 2 });
  });
  it("is all zeros for an empty session", () => {
    expect(counters([], [])).toEqual({ booked: 0, waiting: 0, seen: 0, notPresent: 0 });
  });
});

describe("button states", () => {
  it("everything that moves the queue is live for the owner and for whoever the setting allows", () => {
    for (const m of [me("owner", "RECEPTION"), me("reception", "RECEPTION"), me("doctor", "DOCTORS"), me("doctor", "BOTH"), me("reception", "BOTH")]) {
      const s = buttonStates({ ...base, me: m });
      for (const b of ["attended", "callNext", "notPresent", "skip", "late", "close"] as const) expect(s[b].enabled, `${m.role}/${m.control}/${b}`).toBe(true);
    }
  });
  it("is off with the reason when the setting leaves the role out, but walk-in and check-in stay live", () => {
    const doctorOnReception = buttonStates({ ...base, me: me("doctor", "RECEPTION") });
    expect(doctorOnReception.attended).toEqual({ enabled: false, reason: "Only reception runs the queue (set by the owner)." });
    expect(doctorOnReception.close.enabled).toBe(false);
    expect(doctorOnReception.walkIn.enabled).toBe(true);
    expect(doctorOnReception.checkIn.enabled).toBe(true);
    expect(buttonStates({ ...base, me: me("reception", "DOCTORS") }).callNext.reason).toBe("Only doctors run the queue (set by the owner).");
  });
  it("needs someone to be seen for Attended, Not present, Skip and Follow-up", () => {
    const s = buttonStates({ ...base, serving: null, me: me("owner", "BOTH") });
    expect(s.attended.enabled).toBe(false);
    expect(s.notPresent.enabled).toBe(false);
    expect(s.skip.enabled).toBe(false);
    expect(s.followUp.enabled).toBe(false);
    expect(s.callNext.enabled).toBe(true);
  });
  it("Call next is off when nobody is being seen and nobody waits; Skip is off with nobody behind", () => {
    expect(buttonStates({ ...base, serving: null, waiting: 0, me: me("owner", "BOTH") }).callNext.reason).toBe("Nobody is waiting.");
    expect(buttonStates({ ...base, waiting: 0, me: me("owner", "BOTH") }).skip.reason).toBe("Nobody is waiting behind this token.");
  });
  it("a closed session allows no more late, close or walk-ins", () => {
    const s = buttonStates({ ...base, sessionClosed: true, me: me("owner", "BOTH") });
    expect(s.late.enabled).toBe(false);
    expect(s.close.enabled).toBe(false);
    expect(s.walkIn.enabled).toBe(false);
    expect(s.checkIn.enabled).toBe(true);
  });
  it("everything waits while an action is in flight", () => {
    const s = buttonStates({ ...base, busy: true, me: me("owner", "BOTH") });
    expect(Object.values(s).every((b) => !b.enabled)).toBe(true);
  });
});

describe("labels", () => {
  it("late label and patient line", () => {
    expect(lateLabel(0)).toBeNull();
    expect(lateLabel(45)).toBe("Running 45 min late");
    expect(patientLine({ clientName: "Anita K.", age: 34, gender: "female" })).toBe("Anita K., 34, F");
    expect(patientLine({ clientName: "Ravi", age: null, gender: null })).toBe("Ravi");
  });
});
