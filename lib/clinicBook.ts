// Patient-facing helpers for the clinic booking and tracking pages (pure, safe for the browser).
import { normalizePhone } from "@/lib/phone";

/** The next `count` calendar days from `today` (YYYY-MM-DD), capped to the business's booking window. */
export function bookingDays(today: string, count: number, maxAdvanceDays: number): string[] {
  const n = Math.max(1, Math.min(count, maxAdvanceDays + 1));
  const t = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(t + i * 86_400_000).toISOString().slice(0, 10));
}

/** "Today", "Tomorrow", else "Wed 17 Dec". */
export function dayLabel(date: string, today: string): { top: string; bottom: string } {
  const d = new Date(`${date}T00:00:00Z`);
  const parts = { wd: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }), md: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }) };
  const diff = Math.round((d.getTime() - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { top: diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : parts.wd, bottom: parts.md };
}

/** "6 left", "Last token", "Full", "On leave". */
export function tokensLabel(s: { left: number; onLeave?: boolean }): string {
  if (s.onLeave) return "On leave";
  if (s.left <= 0) return "Full";
  return s.left === 1 ? "Last token" : `${s.left} left`;
}

/** wa.me link: to the patient's own number when known (so the message lands in their own chat), else the share picker. */
export function whatsAppLink(text: string, phone?: string | null, tz?: string | null): string {
  const e164 = phone ? normalizePhone(phone, tz) : null;
  const digits = e164 ? e164.replace(/\D/g, "") : "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** The message sent to the patient's own WhatsApp from the confirmation and tracking pages. */
export function tokenMessage(i: { clinic: string; token: number; doctor?: string | null; dateLabel: string; eta?: string | null; trackUrl?: string | null }): string {
  return [
    `${i.clinic}: your token is #${i.token}${i.doctor ? ` with ${i.doctor}` : ""}.`,
    `${i.dateLabel}${i.eta ? `, around ${i.eta}` : ""}.`,
    i.trackUrl ? `Follow the queue live: ${i.trackUrl}` : "",
  ].filter(Boolean).join("\n");
}

/** Where "Directions" goes: the owner's maps link, else a Google Maps search for the address. Null when neither is known. */
export function directionsHref(b: { mapsUrl?: string | null; address?: string | null; name?: string }): string | null {
  if (b.mapsUrl && /^https:\/\//i.test(b.mapsUrl)) return b.mapsUrl;
  const q = [b.name, b.address].filter(Boolean).join(", ");
  return b.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

/** "₹10" from paise. */
export const rupees = (minor: number): string => `₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** The token a patient would get now and about when: the next number after the ones issued, at the session's pace. Null when the session carries no pace. */
export function previewToken(s: { startTime: string; left: number; capacity?: number; minutesPerToken?: number }): { number: number; time: string } | null {
  if (!s.capacity || !s.minutesPerToken || s.left <= 0) return null;
  const number = s.capacity - s.left + 1;
  const [h, m] = s.startTime.split(":").map(Number);
  const total = h * 60 + m + (number - 1) * s.minutesPerToken;
  const hh = Math.floor(total / 60) % 24, mm = total % 60;
  return { number, time: `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}` };
}
