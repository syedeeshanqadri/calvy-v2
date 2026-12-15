import { prisma } from "@/lib/prisma";
import { buildTrackingView, signTrackingCode, verifyTrackingCode, type TrackingView } from "@/lib/tracking";
import { safeTimeZone, formatDateLabel, utcToZoned, zonedToUtc } from "@/lib/time";
import { minToHhmm } from "@/lib/tokens";
import { followUpDaysFor } from "@/lib/queueDb";
import { followUpOffer } from "@/lib/followUp";
import type { QueueItem } from "@/lib/queue";
import { meetingUrlFor } from "@/lib/online";
import { showCalvyBadge as showCalvyBadge_ } from "@/lib/calvyBadge";
import { calvyBadgeUrl } from "@/lib/calvyBadgeUrl";

/** Everything the public tracking page needs. Contains no other customer's details. */
export interface TrackingPage {
  business: { name: string; slug: string; address: string; phone: string; mapsUrl: string | null; logoUrl: string | null; primaryColor: string; packId: string; termsOverride: unknown; showCalvyBadge: boolean; calvyHref: string };
  session: { name: string; dateLabel: string; startTime: string; endTime: string };
  /** The staff member whose queue this is (business information, not customer data). */
  staffName: string | null;
  view: TrackingView;
  /** The Rs 10 confirmation fee was kept because this booking was missed or cancelled: still valid for one rebooking. */
  feeKept: boolean;
  /** Online consultation: the signed code is the credential, so the holder of this page may see the link. */
  online: { meetingUrl: string | null } | null;
  /** The free follow-up is still open (clinic, attended, inside the window): the link opens it from My bookings. */
  followUp: { until: string; untilLabel: string; href: string } | null;
  /** A waiting token can be given up from this page ("Can't come"). */
  canCancel: boolean;
}

/** Load the tracking page for a signed code (and, when given, the slug it must belong to). */
export async function loadTracking(code: string, slug?: string, now: Date = new Date()): Promise<TrackingPage | null> {
  const id = verifyTrackingCode(code);
  if (!id) return null;

  const a = await prisma.appointment.findUnique({
    where: { id },
    select: {
      id: true, status: true, tokenNumber: true, queuePosition: true, queueState: true, notPresentCount: true, carriedFromId: true,
      estimatedAt: true, sessionDate: true, tokenSessionId: true, isOnline: true, meetingUrl: true,
      service: { select: { meetingUrl: true } }, staff: { select: { meetingUrl: true } },
      business: { select: { id: true, name: true, slug: true, address: true, phone: true, mapsUrl: true, followUpDays: true, logoUrl: true, primaryColor: true, packId: true, termsOverride: true, timezone: true, websiteJson: true } },
      tokenSession: { select: { name: true, startMin: true, endMin: true, minutesPerToken: true, staff: { select: { name: true } } } },
      carriedTo: { select: { id: true, tokenNumber: true, sessionDate: true } },
    },
  });
  if (!a || !a.tokenSession || !a.tokenSessionId || !a.sessionDate || a.tokenNumber === null) return null;
  if (slug && a.business.slug !== slug) return null;

  const showCalvyBadge = await showCalvyBadge_(a.business.id, a.business.websiteJson);
  const tz = safeTimeZone(a.business.timezone);
  const dateStr = a.sessionDate.toISOString().slice(0, 10);

  // Only queue fields: no names, phones, emails, notes or payment details leave this query.
  const rows = await prisma.appointment.findMany({
    where: {
      tokenSessionId: a.tokenSessionId, sessionDate: a.sessionDate, tokenNumber: { not: null },
      OR: [{ status: { in: ["confirmed", "completed", "no-show"] } }, { status: "cancelled", queueState: { in: ["MOVED", "NO_SHOW", "DONE"] } }],
    },
    select: { id: true, tokenNumber: true, queuePosition: true, queueState: true, notPresentCount: true, carriedFromId: true, servingStartedAt: true },
  });
  const queue: QueueItem[] = rows.map((r) => ({
    id: r.id, tokenNumber: r.tokenNumber ?? 0, position: r.queuePosition, state: r.queueState,
    notPresentCount: r.notPresentCount, carriedFromId: r.carriedFromId,
  }));
  const servingStartedAt = rows.find((r) => r.queueState === "SERVING")?.servingStartedAt ?? null;

  const lateMinutes = (await prisma.sessionDay.findUnique({ where: { tokenSessionId_date: { tokenSessionId: a.tokenSessionId!, date: a.sessionDate } }, select: { lateMinutes: true } }))?.lateMinutes ?? 0;
  const movedCode = a.carriedTo ? signTrackingCode(a.carriedTo.id) : null;
  const view = buildTrackingView({
    me: {
      id: a.id, tokenNumber: a.tokenNumber, position: a.queuePosition, state: a.queueState,
      notPresentCount: a.notPresentCount, carriedFromId: a.carriedFromId, status: a.status, estimatedAt: a.estimatedAt,
    },
    queue,
    sessionStart: zonedToUtc(dateStr, a.tokenSession.startMin, tz),
    minutesPerToken: a.tokenSession.minutesPerToken,
    servingStartedAt,
    lateMinutes,
    now,
    formatTime: (d) => utcToZoned(d, tz).time,
    movedTo: a.carriedTo && a.carriedTo.sessionDate && movedCode
      ? { dateLabel: formatDateLabel(zonedToUtc(a.carriedTo.sessionDate.toISOString().slice(0, 10), 12 * 60, tz), tz), token: a.carriedTo.tokenNumber ?? 0, code: movedCode }
      : null,
  });

  const feeKept = ["no_show", "cancelled"].includes(view.state) && (await prisma.confirmationWaiver.count({ where: { sourceAppointmentId: a.id } })) > 0;

  return {
    feeKept,
    // Only a confirmed booking that is still in the queue: never while payment is pending, or once expired, cancelled, missed or done.
    online: a.isOnline && a.status === "confirmed" && ["waiting", "serving"].includes(view.state) ? { meetingUrl: meetingUrlFor(a) } : null,
    business: {
      name: a.business.name, slug: a.business.slug, address: a.business.address ?? "", phone: a.business.phone ?? "", mapsUrl: a.business.mapsUrl, logoUrl: a.business.logoUrl, primaryColor: a.business.primaryColor,
      packId: a.business.packId, termsOverride: a.business.termsOverride, showCalvyBadge, calvyHref: calvyBadgeUrl(a.business.slug),
    },
    session: {
      name: a.tokenSession.name, dateLabel: formatDateLabel(zonedToUtc(dateStr, 12 * 60, tz), tz),
      startTime: minToHhmm(a.tokenSession.startMin), endTime: minToHhmm(a.tokenSession.endMin),
    },
    staffName: a.tokenSession.staff?.name ?? null,
    view,
    followUp: await followUpFor(a.id, a.business, view.state, tz),
    canCancel: view.state === "waiting" && a.status === "confirmed",
  };
}

/** The free follow-up offer for an attended clinic visit (the clinic default is 14 days; lib/followUp.ts). Null when there is none. */
async function followUpFor(appointmentId: string, b: { id: string; slug: string; packId: string; timezone: string | null; followUpDays: number }, state: string, tz: string): Promise<TrackingPage["followUp"]> {
  if (state !== "done") return null;
  const a = await prisma.appointment.findUnique({ where: { id: appointmentId }, select: { status: true, followUpOfId: true, date: true, serviceId: true, patientName: true, staffId: true, followUp: { select: { id: true } } } });
  if (!a) return null;
  const days = followUpDaysFor({ followUpDays: b.followUpDays, packId: b.packId });
  const offer = followUpOffer({ status: a.status, followUpOfId: a.followUpOfId, hasFollowUp: !!a.followUp, staffId: a.staffId, serviceId: a.serviceId, localDate: utcToZoned(a.date, tz).date, patientName: a.patientName ?? "" }, days, utcToZoned(new Date(), tz).date);
  if (!offer) return null;
  return { until: offer.until, untilLabel: formatDateLabel(zonedToUtc(offer.until, 12 * 60, tz), tz), href: `/api/customer/follow-up?appointment=${encodeURIComponent(appointmentId)}` };
}
