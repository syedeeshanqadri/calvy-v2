// Calvy's own money, read from the database for the Admin pages (display and reporting only): the booking fee ledger, plan invoices and their refunds.
import { prisma } from "@/lib/prisma";
import type { PayMode } from "@/lib/payments/mode";
import type { MoneyRow } from "@/lib/admin/money";

const asMode = (m: string | null | undefined): PayMode => (m === "LIVE" ? "LIVE" : "SANDBOX");

/** Every movement of Calvy's money since `since` (all time when omitted): booking fees, plan payments, and the refunds recorded against both (negative). */
export async function loadMoneyRows(since?: Date): Promise<MoneyRow[]> {
  const [entries, invoices] = await Promise.all([
    prisma.platformFeeEntry.findMany({
      where: since ? { createdAt: { gte: since } } : undefined,
      select: { kind: true, amountMinor: true, createdAt: true, payment: { select: { mode: true, currency: true } } },
    }),
    prisma.subscriptionInvoice.findMany({
      where: since ? { OR: [{ issuedAt: { gte: since } }, { refundedAt: { gte: since } }] } : undefined,
      select: { amountMinor: true, currency: true, mode: true, issuedAt: true, refundedMinor: true, refundedAt: true },
    }),
  ]);
  const rows: MoneyRow[] = [];
  for (const e of entries) {
    // A fee entry whose payment is gone has no currency or mode: it is counted as a sandbox rupee amount rather than dropped silently.
    const currency = e.payment?.currency ?? "INR", mode = asMode(e.payment?.mode);
    rows.push({ kind: e.kind === "REFUNDED" ? "REFUND" : "FEE", currency, mode, amountMinor: e.kind === "REFUNDED" ? -e.amountMinor : e.amountMinor, at: e.createdAt });
  }
  for (const i of invoices) {
    const mode = asMode(i.mode);
    if (!since || i.issuedAt >= since) rows.push({ kind: "PLAN", currency: i.currency, mode, amountMinor: i.amountMinor, at: i.issuedAt });
    if (i.refundedMinor > 0) rows.push({ kind: "REFUND", currency: i.currency, mode, amountMinor: -i.refundedMinor, at: i.refundedAt ?? i.issuedAt });
  }
  return rows;
}
