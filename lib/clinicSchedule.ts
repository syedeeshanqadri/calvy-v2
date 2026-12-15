// The simple weekly schedule of a doctor (pure): one optional window per weekday <-> the TokenSession rows that store it.
// Days with the same window share one session row, so a doctor with "Mon-Sat 10:00-14:00" has a single session.
import { z } from "zod";
import { hhmmToMin, minToHhmm } from "@/lib/tokens";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** One weekday's window, "HH:MM" strings; null = not working that day. Index 0 = Sunday. */
export type DayWindow = { start: string; end: string } | null;
export type Week = DayWindow[]; // length 7

export interface SessionGroup { weekdays: number[]; startMin: number; endMin: number }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const dayWindowSchema = z.object({ start: z.string().regex(HHMM, "Use HH:MM"), end: z.string().regex(HHMM, "Use HH:MM") })
  .refine((w) => hhmmToMin(w.end) > hhmmToMin(w.start), { message: "End time must be after the start time" });

export const weekSchema = z.array(dayWindowSchema.nullable()).length(7);

/** Group a week into sessions: identical windows share a row. Sorted by start time. */
export function groupWeek(week: Week): SessionGroup[] {
  const by = new Map<string, SessionGroup>();
  week.forEach((w, day) => {
    if (!w) return;
    const startMin = hhmmToMin(w.start), endMin = hhmmToMin(w.end);
    const key = `${startMin}-${endMin}`;
    const g = by.get(key) ?? { weekdays: [], startMin, endMin };
    g.weekdays.push(day);
    by.set(key, g);
  });
  return [...by.values()].sort((a, b) => a.startMin - b.startMin || a.weekdays[0] - b.weekdays[0]);
}

/** The reverse: active sessions to a week. A day covered by several sessions keeps the earliest. */
export function weekFromSessions(sessions: { weekdays: number[]; startMin: number; endMin: number; isActive?: boolean }[]): Week {
  const week: Week = Array.from({ length: 7 }, () => null);
  for (const s of [...sessions].filter((x) => x.isActive !== false).sort((a, b) => a.startMin - b.startMin)) {
    for (const d of s.weekdays) if (d >= 0 && d <= 6 && !week[d]) week[d] = { start: minToHhmm(s.startMin), end: minToHhmm(s.endMin) };
  }
  return week;
}

/** Tokens a window holds at `minutesPerToken`. */
export const windowCapacity = (w: { start: string; end: string }, minutesPerToken: number): number =>
  minutesPerToken > 0 ? Math.max(0, Math.floor((hhmmToMin(w.end) - hhmmToMin(w.start)) / minutesPerToken)) : 0;

/** "Mon-Sat 10:00-14:00" style one-liners for the doctor list. */
export function describeWeek(week: Week): string {
  const groups = groupWeek(week);
  if (!groups.length) return "No sessions yet";
  const short = (d: number) => WEEKDAYS[d].slice(0, 3);
  return groups.map((g) => {
    const days: string[] = [];
    let i = 0;
    while (i < g.weekdays.length) {
      let j = i;
      while (j + 1 < g.weekdays.length && g.weekdays[j + 1] === g.weekdays[j] + 1) j++;
      days.push(j - i >= 2 ? `${short(g.weekdays[i])}-${short(g.weekdays[j])}` : g.weekdays.slice(i, j + 1).map(short).join(", "));
      i = j + 1;
    }
    return `${days.join(", ")} ${minToHhmm(g.startMin)}-${minToHhmm(g.endMin)}`;
  }).join(" · ");
}

/**
 * Plan how to store `groups` over `existing` session ids without deleting rows that may have appointments: the first rows are reused
 * (updated), extra groups are created, leftover rows are switched off.
 */
export function planSessionWrites(existingIds: string[], groups: SessionGroup[]): { update: { id: string; group: SessionGroup }[]; create: SessionGroup[]; deactivate: string[] } {
  const update = groups.slice(0, existingIds.length).map((group, i) => ({ id: existingIds[i], group }));
  return { update, create: groups.slice(existingIds.length), deactivate: existingIds.slice(groups.length) };
}
