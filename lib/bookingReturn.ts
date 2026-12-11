import { prisma } from "@/lib/prisma";
import { reconcileOrder, type OrderView } from "@/lib/onlinePayment";
import { businessSiteUrl } from "@/lib/siteBase";
import { formatDateLabel, formatTimeLabel, safeTimeZone } from "@/lib/time";
import { trackingUrl } from "@/lib/tracking";

export const ORDER_ID = /^calvy_[A-Za-z0-9_-]{1,60}$/;

export type ReturnView = Exclude<OrderView, "unknown">;
export interface ReturnBooking {
  businessName: string; businessSlug: string; siteUrl: string; serviceName: string; staffName: string | null;
  date: string; time: string; token: { number: number; sessionName: string; trackUrl: string | null } | null;
  holdExpiresAt: Date | null;
}

/**
 * Where a paid booking stands after checkout. Asks the gateway first, so a booking confirms even before the webhook arrives.
 * Null when there is no such order. No personal data: this answers anyone who holds the order id.
 */
export async function loadReturn(orderId: string): Promise<{ view: ReturnView; booking: ReturnBooking } | null> {
  const { view, appointmentId } = await reconcileOrder(orderId);
  if (view === "unknown" || !appointmentId) return null;

  const a = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true, date: true, estimatedAt: true, tokenNumber: true, holdExpiresAt: true,
      service: { select: { name: true } }, staff: { select: { name: true } }, tokenSession: { select: { name: true } },
      business: { select: { name: true, slug: true, timezone: true } },
    },
  });
  if (!a) return null;
  const tz = safeTimeZone(a.business.timezone);
  return {
    view,
    booking: {
      businessName: a.business.name, businessSlug: a.business.slug, siteUrl: businessSiteUrl(a.business.slug), serviceName: a.service.name,
      staffName: a.staff?.name ?? null, date: formatDateLabel(a.date, tz), time: formatTimeLabel(a.estimatedAt ?? a.date, tz),
      token: a.tokenNumber ? { number: a.tokenNumber, sessionName: a.tokenSession?.name ?? "", trackUrl: trackingUrl(a.business.slug, a.id) } : null,
      holdExpiresAt: view === "pending" ? a.holdExpiresAt : null,
    },
  };
}
