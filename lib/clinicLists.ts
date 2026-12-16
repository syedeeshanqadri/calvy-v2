// The Appointments and Patients lists of a Free clinic (pure): status groups, date ranges and the text the search box matches.

export type StatusGroup = "upcoming" | "waiting" | "seen" | "missed" | "cancelled" | "pending";
export const STATUS_LABEL: Record<StatusGroup, string> = { upcoming: "Booked", waiting: "Waiting", seen: "Seen", missed: "Missed", cancelled: "Cancelled", pending: "Awaiting payment" };

/** One word per visit for the list: from the booking status, the queue state and whether the day has come. */
export function statusGroup(a: { status: string; queueState: string | null; date: string; today: string }): StatusGroup {
  if (a.status === "pending_payment") return "pending";
  if (a.status === "completed" || a.queueState === "DONE") return "seen";
  if (a.status === "no-show" || a.queueState === "NO_SHOW" || a.queueState === "MOVED") return "missed";
  if (a.status === "cancelled" || a.queueState === "CANCELLED") return "cancelled";
  return a.date > a.today ? "upcoming" : "waiting";
}

export const RANGES = ["today", "tomorrow", "upcoming", "past", "all"] as const;
export type Range = (typeof RANGES)[number];
export const RANGE_LABEL: Record<Range, string> = { today: "Today", tomorrow: "Tomorrow", upcoming: "Upcoming", past: "Past 30 days", all: "All" };

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Inclusive-start, exclusive-end local dates for a range (null side = open). */
export function rangeDates(range: Range, today: string): { from: string | null; to: string | null } {
  switch (range) {
    case "today": return { from: today, to: addDays(today, 1) };
    case "tomorrow": return { from: addDays(today, 1), to: addDays(today, 2) };
    case "upcoming": return { from: today, to: null };
    case "past": return { from: addDays(today, -30), to: today };
    default: return { from: null, to: null };
  }
}

/** Digits of a phone typed any way ("98765 43210", "+91-98765-43210") for matching. */
export const digitsOf = (s: string): string => s.replace(/\D/g, "");

/** What the search box turns into: a token number, a run of phone digits, and/or a name fragment. */
export function parseSearch(raw: string): { text: string; digits: string; token: number | null } {
  const text = raw.trim().slice(0, 60);
  const digits = digitsOf(text);
  const token = /^#?\d{1,4}$/.test(text) ? Number(text.replace("#", "")) : null;
  return { text, digits: digits.length >= 3 ? digits : "", token };
}

export interface ClinicAppointmentRow {
  id: string; token: number | null; patient: string; phone: string; age: number | null; gender: string | null; doctor: string | null; service: string;
  date: string; time: string; group: StatusGroup; paid: boolean; fee: number; followUp: boolean; online: boolean; clientId: string;
}
export interface ClinicPatientRow { id: string; name: string; phone: string; email: string; visits: number; lastVisit: string | null }
