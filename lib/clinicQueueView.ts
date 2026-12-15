// What the clinic queue screen shows and which buttons are live. Pure, so every button state is unit-tested.
import type { QueueRow } from "@/lib/queueDb";

export interface QueueMe { role: "owner" | "doctor" | "reception"; control: "RECEPTION" | "DOCTORS" | "BOTH"; canControl: boolean }

export interface Counters { booked: number; waiting: number; seen: number; notPresent: number }

/** Booked = every token of the session, Waiting = open and not being seen, Seen = done, Not present = missed at least once or closed as missed. */
export function counters(open: QueueRow[], closed: QueueRow[]): Counters {
  const all = [...open, ...closed];
  return {
    booked: all.filter((r) => r.state !== "CANCELLED").length,
    waiting: open.filter((r) => r.state !== "SERVING").length,
    seen: closed.filter((r) => r.state === "DONE").length,
    notPresent: all.filter((r) => r.state === "NO_SHOW" || (r.state !== "DONE" && r.notPresentCount > 0)).length,
  };
}

export interface ButtonState { enabled: boolean; reason: string | null }
export type ScreenButton = "attended" | "callNext" | "notPresent" | "skip" | "followUp" | "late" | "close" | "walkIn" | "checkIn";

const CONTROL_REASON: Record<QueueMe["control"], string> = {
  RECEPTION: "Only reception runs the queue (set by the owner).",
  DOCTORS: "Only doctors run the queue (set by the owner).",
  BOTH: "",
};

/**
 * Button states for the signed-in person. Moving the queue needs the owner's "who runs the queue" setting to allow their role;
 * walk-ins and check-in are open to everyone on the screen. Each button has the reason it is off.
 */
export function buttonStates(p: { me: QueueMe; serving: QueueRow | null; waiting: number; sessionClosed: boolean; busy: boolean; hasToken: boolean }): Record<ScreenButton, ButtonState> {
  const on: ButtonState = { enabled: true, reason: null };
  const off = (reason: string): ButtonState => ({ enabled: false, reason });
  const control = p.me.canControl ? null : CONTROL_REASON[p.me.control] || "You cannot run this queue.";
  const gate = (extra: string | null): ButtonState => {
    if (p.busy) return off("Working…");
    if (control) return off(control);
    return extra ? off(extra) : on;
  };
  const noServing = p.serving ? null : "Nobody is being seen right now.";
  return {
    attended: gate(noServing),
    callNext: gate(p.serving || p.waiting > 0 ? null : "Nobody is waiting."),
    notPresent: gate(noServing),
    skip: gate(p.serving && p.waiting > 0 ? null : p.serving ? "Nobody is waiting behind this token." : "Nobody is being seen right now."),
    followUp: p.busy ? off("Working…") : p.serving ? on : off("Nobody is being seen right now."),
    late: gate(p.sessionClosed ? "The session is closed." : null),
    close: gate(p.sessionClosed ? "The session is already closed." : p.hasToken ? null : "There are no tokens today."),
    walkIn: p.busy ? off("Working…") : p.sessionClosed ? off("The session is closed.") : on,
    checkIn: p.busy ? off("Working…") : on,
  };
}

/** "Running late +15" total shown on the header chip. */
export function lateLabel(minutes: number): string | null {
  return minutes > 0 ? `Running ${minutes} min late` : null;
}

/** "Anita K., 34, F": the line under the token in the Now seeing card. */
export function patientLine(r: Pick<QueueRow, "clientName" | "age" | "gender">): string {
  const g = r.gender ? r.gender.trim().charAt(0).toUpperCase() : "";
  return [r.clientName, r.age != null ? String(r.age) : "", g].filter(Boolean).join(", ");
}
