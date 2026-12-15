// The simple (no JavaScript) booking form: /<slug>/book/simple. It only collects choices; every rule (slot hold, one-or-many services, returning-only,
// "can't be combined", member code, the Rs 10 fee, the payment order) is decided by the same handlers the normal page uses (/api/availability,
// /api/token-availability, /api/bookings), called with requests built from the form. Nothing here repeats them.
import { signTicket, verifyTicket } from "@/lib/signedTicket";

export const SIMPLE_DRAFT_COOKIE = "calvy_simple_draft";
export const SIMPLE_DONE_PURPOSE = "simple-booking-done";

export interface SimpleDraft { name: string; email: string; phone: string; notes: string; coupon: string; error: string }

export function parseSimpleDraft(raw: string | undefined): SimpleDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const s = (k: string, max: number) => (typeof v[k] === "string" ? (v[k] as string).slice(0, max) : "");
    return { name: s("name", 120), email: s("email", 254), phone: s("phone", 30), notes: s("notes", 600), coupon: s("coupon", 40), error: s("error", 300) };
  } catch { return null; }
}

export const encodeSimpleDraft = (d: SimpleDraft): string => encodeURIComponent(JSON.stringify(d)).slice(0, 3000);

/** A signed "this appointment was just booked here" ticket for the confirmation page (2 hours): the page shows nothing without one. */
export const signDoneTicket = (appointmentId: string): string => signTicket(SIMPLE_DONE_PURPOSE, appointmentId, process.env.NEXTAUTH_SECRET ?? "", 2 * 3_600_000);
export const readDoneTicket = (t: string | undefined): string | null => verifyTicket(SIMPLE_DONE_PURPOSE, t, process.env.NEXTAUTH_SECRET ?? "");

export const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^\d{2}:\d{2}$/;

/** Query string for a step: only ids, a date, a time and the member ticket (no personal details ever). */
export function stepUrl(base: string, step: string, q: { s?: string[]; date?: string; time?: string; session?: string; vt?: string; e?: string; done?: string }): string {
  const u = new URLSearchParams({ step });
  for (const id of q.s ?? []) u.append("s", id);
  if (q.date) u.set("date", q.date);
  if (q.time) u.set("time", q.time);
  if (q.session) u.set("session", q.session);
  if (q.vt) u.set("vt", q.vt);
  if (q.e) u.set("e", q.e);
  if (q.done) u.set("done", q.done);
  return `${base}/book/simple?${u.toString()}`;
}
