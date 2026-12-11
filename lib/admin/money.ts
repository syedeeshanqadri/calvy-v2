// Admin money rules (display and reporting only). Three ideas keep the numbers honest:
//   1. A money row always carries ITS OWN currency; amounts of different currencies are never added (everything is bucketed by currency).
//   2. Calvy's own money is split LIVE / SANDBOX (Payment.mode, SubscriptionInvoice.mode); the default view is LIVE only.
//   3. Symbols come from the record's currency (formatMoney), never a hardcoded "$".
import { formatCurrencyAmount, fromMinorUnits } from "@/lib/currency";
import type { PayMode } from "@/lib/payments/mode";

/** An amount in minor units with its real currency symbol: 1000 INR -> ₹10, 600 USD -> $6. */
export function formatMoney(minor: number, currency: string): string {
  const c = (currency || "INR").toUpperCase();
  const amount = fromMinorUnits(minor, c);
  try {
    // Whole amounts without decimals (₹10), fractional ones always with two ($10.50).
    return new Intl.NumberFormat("en-US", { style: "currency", currency: c, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return formatCurrencyAmount(amount, c);
  }
}

export type MoneyKind = "FEE" | "PLAN" | "REFUND";
/** One movement of Calvy's own money. REFUND rows carry a NEGATIVE amount. */
export interface MoneyRow { kind: MoneyKind; currency: string; mode: PayMode; amountMinor: number; at: Date }

export interface ModeSplit { live: number; sandbox: number }
const split = (): ModeSplit => ({ live: 0, sandbox: 0 });
export interface CurrencySummary { currency: string; fees: ModeSplit; plans: ModeSplit; refunds: ModeSplit; net: ModeSplit }

/** Totals per currency, each split LIVE / SANDBOX. Currencies are never merged. Sorted INR first, then alphabetically. */
export function summarise(rows: MoneyRow[]): CurrencySummary[] {
  const by = new Map<string, CurrencySummary>();
  for (const r of rows) {
    const c = r.currency.toUpperCase();
    const s = by.get(c) ?? { currency: c, fees: split(), plans: split(), refunds: split(), net: split() };
    by.set(c, s);
    const side = r.mode === "LIVE" ? "live" : "sandbox";
    const bucket = r.kind === "FEE" ? s.fees : r.kind === "PLAN" ? s.plans : s.refunds;
    bucket[side] += r.amountMinor;
    s.net[side] += r.amountMinor;
  }
  return [...by.values()].sort((a, b) => (a.currency === "INR" ? -1 : b.currency === "INR" ? 1 : a.currency.localeCompare(b.currency)));
}

/** The value a tile shows: LIVE alone by default; with the toggle on, live and sandbox are reported side by side (never added together). */
export function tileValue(s: ModeSplit, currency: string, includeSandbox: boolean): { main: string; sandbox: string | null } {
  return { main: formatMoney(s.live, currency), sandbox: includeSandbox ? formatMoney(s.sandbox, currency) : null };
}

const IST_MS = 330 * 60_000;
/** "2026-12" for the month a moment falls in, in India time. */
export const istMonth = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 7);
/** "2026-12-11" in India time. */
export const istDay = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
/** "11 Dec 2026, 14:05" in India time (IST). */
export function istStamp(d: Date): string {
  const t = new Date(d.getTime() + IST_MS);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][t.getUTCMonth()];
  return `${String(t.getUTCDate()).padStart(2, "0")} ${mon} ${t.getUTCFullYear()}, ${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")} IST`;
}
/** Start of an India-time calendar day (yyyy-mm-dd) as a UTC instant; null when the text is not a date. */
export function istDayStart(ymd: string | undefined): Date | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const d = new Date(`${ymd}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() - IST_MS);
}

export interface MonthPoint { month: string; netMinor: number }
/** Calvy's net per month, per currency, for the last `months` months ending at `now` (months with no movement are zero). LIVE only unless includeSandbox. */
export function monthlyNet(rows: MoneyRow[], includeSandbox: boolean, now: Date, months = 6): Record<string, MonthPoint[]> {
  const keys: string[] = [];
  const base = new Date(now.getTime() + IST_MS);
  for (let i = months - 1; i >= 0; i--) keys.push(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const out: Record<string, Map<string, number>> = {};
  for (const r of rows) {
    if (r.mode !== "LIVE" && !includeSandbox) continue;
    const m = istMonth(r.at);
    if (!keys.includes(m)) continue;
    const c = r.currency.toUpperCase();
    (out[c] ??= new Map(keys.map((k) => [k, 0]))).set(m, (out[c].get(m) ?? 0) + r.amountMinor);
  }
  return Object.fromEntries(Object.entries(out).map(([c, mp]) => [c, keys.map((k) => ({ month: k, netMinor: mp.get(k) ?? 0 }))]));
}

/** Booking value (GMV) per currency, from per-booking rows: never summed across currencies. */
export function groupByCurrency(rows: { currency: string; amount: number }[]): { currency: string; total: number; count: number }[] {
  const by = new Map<string, { currency: string; total: number; count: number }>();
  for (const r of rows) {
    const c = (r.currency || "INR").toUpperCase();
    const e = by.get(c) ?? { currency: c, total: 0, count: 0 };
    e.total += r.amount; e.count += 1; by.set(c, e);
  }
  return [...by.values()].sort((a, b) => (a.currency === "INR" ? -1 : b.currency === "INR" ? 1 : a.currency.localeCompare(b.currency)));
}

// ── The Payments list ──
/** "Asha Kapoor" -> "A**a K****r"; one letter kept at each end of every word, nothing else. */
export function maskName(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  if (!n) return "—";
  return n.split(/\s+/).map((w) => (w.length <= 2 ? `${w[0]}*` : `${w[0]}${"*".repeat(w.length - 2)}${w[w.length - 1]}`)).join(" ");
}
/** "•••• 3210" from any phone text, or "—". */
export function lastFour(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? `•••• ${d.slice(-4)}` : "—";
}

export type AdminPayStatus = "paid" | "failed" | "pending" | "refunded";
export const STATUS_LABEL: Record<AdminPayStatus, string> = { paid: "Paid", failed: "Failed", pending: "Pending", refunded: "Auto-refunded / chargeback" };
/** Payment.status -> what the admin sees. Calvy issues no refunds, so any refund on its own money was the gateway's (auto-refund) or the bank's (chargeback). */
export function adminPayStatus(status: string): AdminPayStatus {
  if (status === "PAID") return "paid";
  if (status === "REFUNDED" || status === "PARTIALLY_REFUNDED") return "refunded";
  if (status === "CREATED") return "pending";
  return "failed"; // FAILED, EXPIRED
}

/** Link to the payment in the gateway's own dashboard, where its address is known (Razorpay); null otherwise (Cashfree: copy the id and search). */
export function gatewayLink(gateway: "Cashfree" | "Razorpay" | "Test", ref: string, mode: PayMode): string | null {
  if (gateway === "Razorpay" && ref.startsWith("pay_")) return `https://dashboard.razorpay.com/app/payments/${encodeURIComponent(ref)}`;
  if (gateway === "Razorpay" && ref.startsWith("order_")) return `https://dashboard.razorpay.com/app/orders/${encodeURIComponent(ref)}`;
  void mode;
  return null;
}

/** One CSV cell: quoted, and a leading = + - @ is defused so a spreadsheet never runs it as a formula. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
