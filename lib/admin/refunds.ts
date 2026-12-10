// Admin -> Revenue: refunds recorded against Calvy's own money (the Rs 10 confirmation fee through Calvy's Cashfree, and plan payments).
import { prisma } from "@/lib/prisma";

export interface RefundRow { when: Date; kind: "Confirmation fee" | "Plan payment"; business: string; refId: string; amountMinor: number; refundedMinor: number; currency: string; full: boolean }

export async function loadAdminRefunds(take = 50): Promise<{ rows: RefundRow[]; feeReversedMinor: number; planRefundedByCurrency: Record<string, number> }> {
  const [pays, invoices, reversed] = await Promise.all([
    prisma.payment.findMany({
      where: { gatewayId: null, refundedMinor: { gt: 0 } }, orderBy: { updatedAt: "desc" }, take,
      select: { id: true, updatedAt: true, amountMinor: true, refundedMinor: true, currency: true, business: { select: { name: true } } },
    }),
    prisma.subscriptionInvoice.findMany({
      where: { refundedMinor: { gt: 0 } }, orderBy: { refundedAt: "desc" }, take,
      select: { number: true, refundedAt: true, issuedAt: true, amountMinor: true, refundedMinor: true, currency: true, businessId: true },
    }),
    prisma.platformFeeEntry.aggregate({ where: { kind: "REFUNDED" }, _sum: { amountMinor: true } }),
  ]);
  const names = new Map((await prisma.business.findMany({ where: { id: { in: invoices.map((i) => i.businessId) } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
  const rows: RefundRow[] = [
    ...pays.map((p) => ({ when: p.updatedAt, kind: "Confirmation fee" as const, business: p.business.name, refId: p.id, amountMinor: p.amountMinor, refundedMinor: p.refundedMinor, currency: p.currency, full: p.refundedMinor >= p.amountMinor })),
    ...invoices.map((i) => ({ when: i.refundedAt ?? i.issuedAt, kind: "Plan payment" as const, business: names.get(i.businessId) ?? "Unknown", refId: i.number, amountMinor: i.amountMinor, refundedMinor: i.refundedMinor, currency: i.currency, full: i.refundedMinor >= i.amountMinor })),
  ].sort((a, b) => b.when.getTime() - a.when.getTime()).slice(0, take);
  const planRefundedByCurrency: Record<string, number> = {};
  for (const i of invoices) planRefundedByCurrency[i.currency] = (planRefundedByCurrency[i.currency] ?? 0) + i.refundedMinor;
  return { rows, feeReversedMinor: reversed._sum.amountMinor ?? 0, planRefundedByCurrency };
}
