// Bookings value (GMV): what businesses took for their services through Calvy. NOT Calvy's revenue. Always per currency (the business's own), never summed across currencies.
import { prisma } from "@/lib/prisma";
import { groupByCurrency, istMonth } from "@/lib/admin/money";

export interface GmvTenant { businessId: string; name: string; ownerEmail: string; currency: string; total: number; count: number }

export async function loadGmv(now = new Date()) {
  const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const months: { key: string; start: Date; end: Date }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now); d.setDate(1); d.setMonth(d.getMonth() - i);
    const start = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);
    months.push({ key: istMonth(start), start, end });
  }
  const businesses = await prisma.business.findMany({ select: { id: true, name: true, currency: true, owner: { select: { email: true } } } });
  const biz = new Map(businesses.map((b) => [b.id, b]));
  const currencyOf = (id: string) => (biz.get(id)?.currency ?? "INR").toUpperCase();

  const [allTime, perMonth, thisMonth] = await Promise.all([
    prisma.appointment.groupBy({ by: ["businessId"], where: { paymentStatus: "paid" }, _sum: { price: true }, _count: { id: true } }),
    Promise.all(months.map((m) => prisma.appointment.groupBy({ by: ["businessId"], where: { date: { gte: m.start, lte: m.end }, paymentStatus: "paid" }, _sum: { price: true }, _count: { id: true } }))),
    prisma.appointment.groupBy({ by: ["businessId"], where: { createdAt: { gte: monthStart }, paymentStatus: "paid" }, _sum: { price: true }, _count: { id: true } }),
  ]);
  const asRows = (g: typeof allTime) => g.map((r) => ({ currency: currencyOf(r.businessId), amount: r._sum.price ?? 0 }));
  const merge = (g: typeof allTime) => { const by = groupByCurrency(asRows(g)); const counts = new Map<string, number>(); for (const r of g) counts.set(currencyOf(r.businessId), (counts.get(currencyOf(r.businessId)) ?? 0) + r._count.id); return by.map((e) => ({ ...e, count: counts.get(e.currency) ?? 0 })); };

  const tenants: GmvTenant[] = thisMonth
    .map((r) => ({ businessId: r.businessId, name: biz.get(r.businessId)?.name ?? "Unknown", ownerEmail: biz.get(r.businessId)?.owner.email ?? "—", currency: currencyOf(r.businessId), total: r._sum.price ?? 0, count: r._count.id }))
    .sort((a, b) => b.total - a.total).slice(0, 10);

  return {
    allTime: merge(allTime),
    thisMonth: merge(thisMonth),
    months: months.map((m, i) => ({ key: m.key, byCurrency: merge(perMonth[i]) })),
    tenants,
  };
}
