// Admin -> Payments: every payment Calvy itself received. Two sources, one list:
//   - the booking fee a customer pays Calvy (Payment rows with no business gateway, taken through Calvy's own gateway, Razorpay or earlier Cashfree);
//   - plan payments (SubscriptionInvoice): the first payment of a plan, and each renewal.
// A business's own gateway payments are NOT Calvy's money and never appear here. Display only.
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { adminPayStatus, istDayStart, lastFour, maskName, type AdminPayStatus } from "@/lib/admin/money";
import type { PayMode } from "@/lib/payments/mode";

export type GatewayName = "Cashfree" | "Razorpay" | "Test";
const gatewayName = (provider: string): GatewayName => (provider === "RAZORPAY" ? "Razorpay" : provider === "CASHFREE" ? "Cashfree" : "Test");

export type PayType = "fee" | "plan" | "renewal";
export const TYPE_LABEL: Record<PayType, string> = { fee: "Booking fee", plan: "Plan subscription", renewal: "Renewal" };

export interface PaymentFilters { from?: string; to?: string; type?: string; status?: string; business?: string; mode?: string }
export interface PaymentRow {
  key: string; at: Date; type: PayType; businessId: string; business: string; customer: string; phoneLast4: string;
  amountMinor: number; refundedMinor: number; currency: string; gateway: GatewayName; ref: string; status: AdminPayStatus; mode: PayMode;
  /** Booking fee only: why the hosted checkout page had to be used. */
  fallback?: string | null;
}

const isType = (v?: string): v is PayType => v === "fee" || v === "plan" || v === "renewal";
const isStatus = (v?: string): v is AdminPayStatus => v === "paid" || v === "failed" || v === "pending" || v === "refunded";

/** The most rows one page or export returns, newest first. */
export const PAYMENTS_LIMIT = 500;

export async function loadPayments(f: PaymentFilters, limit = PAYMENTS_LIMIT): Promise<PaymentRow[]> {
  const from = istDayStart(f.from);
  const toStart = istDayStart(f.to);
  const to = toStart ? new Date(toStart.getTime() + 86_400_000) : null; // the "to" day is included
  const type = isType(f.type) ? f.type : null;
  const status = isStatus(f.status) ? f.status : null;
  const mode: PayMode | null = f.mode === "live" ? "LIVE" : f.mode === "sandbox" ? "SANDBOX" : null;
  const q = f.business?.trim();
  const businessWhere: Prisma.BusinessWhereInput | undefined = q ? { name: { contains: q, mode: "insensitive" } } : undefined;
  const range = (field: "createdAt" | "issuedAt") => (from || to ? { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {});

  const rows: PaymentRow[] = [];

  if (!type || type === "fee") {
    const statusIn: Record<AdminPayStatus, string[]> = { paid: ["PAID"], failed: ["FAILED", "EXPIRED"], pending: ["CREATED"], refunded: ["REFUNDED", "PARTIALLY_REFUNDED"] };
    const pays = await prisma.payment.findMany({
      where: { gatewayId: null, ...(status ? { status: { in: statusIn[status] as never[] } } : {}), ...(mode ? { mode } : {}), ...range("createdAt"), ...(businessWhere ? { business: businessWhere } : {}) },
      orderBy: { createdAt: "desc" }, take: limit,
      select: { id: true, createdAt: true, amountMinor: true, refundedMinor: true, currency: true, status: true, mode: true, providerOrderId: true, provider: true, paymentRef: true, gatewayRef: true, checkoutFallback: true, businessId: true, business: { select: { name: true } }, appointment: { select: { client: { select: { name: true, phone: true } } } } },
    });
    for (const p of pays) {
      rows.push({
        key: `fee:${p.id}`, at: p.createdAt, type: "fee", businessId: p.businessId, business: p.business.name,
        customer: maskName(p.appointment?.client.name), phoneLast4: lastFour(p.appointment?.client.phone),
        amountMinor: p.amountMinor, refundedMinor: p.refundedMinor, currency: p.currency, gateway: gatewayName(p.provider),
        // Razorpay: its payment id once paid (pay_...), else its order id (order_...). Cashfree: our order id, which is what its dashboard shows.
        ref: p.provider === "RAZORPAY" ? p.paymentRef ?? p.gatewayRef ?? p.providerOrderId : p.providerOrderId,
        status: adminPayStatus(p.status), mode: p.mode === "LIVE" ? "LIVE" : "SANDBOX", fallback: p.checkoutFallback,
      });
    }
  }

  // Plan payments exist only once paid (an invoice is issued on success), so they are never "failed" or "pending" here.
  if ((!type || type === "plan" || type === "renewal") && (!status || status === "paid" || status === "refunded")) {
    const [invoices, firsts] = await Promise.all([
      prisma.subscriptionInvoice.findMany({
        where: { ...(status === "refunded" ? { refundedMinor: { gt: 0 } } : {}), ...(mode ? { mode } : {}), ...range("issuedAt"), ...(businessWhere ? { business: businessWhere } : {}) },
        orderBy: { issuedAt: "desc" }, take: limit,
        select: { id: true, subscriptionId: true, issuedAt: true, amountMinor: true, refundedMinor: true, currency: true, mode: true, paymentKey: true, number: true, businessId: true, business: { select: { name: true, phone: true, owner: { select: { name: true } } } }, subscription: { select: { gateway: true } } },
      }),
      prisma.subscriptionInvoice.findMany({ orderBy: { issuedAt: "asc" }, distinct: ["subscriptionId"], select: { id: true } }),
    ]);
    const firstIds = new Set(firsts.map((x) => x.id));
    for (const i of invoices) {
      const t: PayType = firstIds.has(i.id) ? "plan" : "renewal";
      if (type && type !== t) continue;
      const st: AdminPayStatus = i.refundedMinor > 0 ? "refunded" : "paid";
      if (status && status !== st) continue;
      rows.push({
        key: `inv:${i.id}`, at: i.issuedAt, type: t, businessId: i.businessId, business: i.business.name,
        customer: maskName(i.business.owner.name), phoneLast4: lastFour(i.business.phone),
        amountMinor: i.amountMinor, refundedMinor: i.refundedMinor, currency: i.currency, gateway: i.subscription.gateway === "RAZORPAY" ? "Razorpay" : "Cashfree",
        // The gateway's payment id (Cashfree: our charge id; Razorpay: pay_...), falling back to the invoice number for the first-payment key.
        ref: i.paymentKey.startsWith("first:") ? i.number : i.paymentKey, status: st, mode: i.mode === "LIVE" ? "LIVE" : "SANDBOX",
      });
    }
  }

  return rows.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}

/** Booking fees in the last `days` days where the checkout window was blocked and Razorpay's hosted page was used, and how many of those paid. */
export async function checkoutFallbacks(days = 30, now = new Date()): Promise<{ total: number; paid: number }> {
  const where = { gatewayId: null, checkoutFallback: { not: null }, createdAt: { gte: new Date(now.getTime() - days * 86_400_000) } };
  const [total, paid] = await Promise.all([prisma.payment.count({ where }), prisma.payment.count({ where: { ...where, status: "PAID" } })]);
  return { total, paid };
}
