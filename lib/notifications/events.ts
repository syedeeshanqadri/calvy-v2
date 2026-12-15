import { createHash } from "crypto";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import { icsSequence } from "@/lib/notifications/ics";
import type { NotificationInput } from "@/lib/notifications/enqueue";
import type { NotifChannelName } from "@/lib/notifications/policy";
import { REMINDER_EVENT, type ReminderMark } from "@/lib/notifications/reminderRules";
import type { BookingPayload, InvoicePayload } from "@/lib/notifications/templates";
import { meetingUrlFor } from "@/lib/online";
import { t } from "@/lib/terms";
import { formatDateLabel, formatTimeLabel, safeTimeZone } from "@/lib/time";
import { trackingUrl } from "@/lib/tracking";

/**
 * One builder per customer event. A builder only describes the message: who gets it, which template, and the
 * idempotency key (event + subject + version + recipient), so the same event can never queue twice. Whether it
 * is actually sent (business switches, unsubscribes) is decided by enqueue(). Razorpay paths do not use these.
 */

/** Service names of an appointment (multi-service bookings keep extras in notes). */
export function serviceLabel(first: string, notes: string | null): string {
  if (!notes?.startsWith("__services__:")) return first;
  const extra = notes.split("\n")[0].replace("__services__:", "").split("|").filter(Boolean);
  return [first, ...extra].join(" & ");
}

/** What the builders need to know about a booking: the shape Prisma gives back with the usual includes. */
export interface BookingSource {
  id: string;
  businessId: string;
  date: Date;
  duration: number;
  price: number;
  notes: string | null;
  patientName: string | null;
  isOnline: boolean;
  meetingUrl?: string | null;
  tokenNumber?: number | null;
  estimatedAt?: Date | null;
  client: { name: string; email: string | null; phone?: string | null; whatsappConsent?: boolean };
  service: { name: string; meetingUrl?: string | null };
  staff?: { name: string; meetingUrl?: string | null } | null;
  tokenSession?: { name: string } | null;
  business: { name: string; slug: string; timezone: string; currency: string | null; packId: string; termsOverride: unknown };
}

/** A booking, its recipient and the message fields every customer template shares. */
export interface Notice {
  appointmentId: string;
  businessId: string;
  /** The booker's email; with none, only the WhatsApp-capable builders (thanks, token queue) still return something. */
  to: string | null | undefined;
  /** The client has a phone number and agreed to WhatsApp: the message can go there even with no email address. */
  whatsapp?: boolean;
  /** When the booking starts (the instant its calendar entry is at); lets a cancellation remove the entry from the customer's calendar. */
  startsAt?: string;
  payload: BookingPayload;
}

export function noticeFrom(a: BookingSource): Notice {
  const tz = safeTimeZone(a.business.timezone);
  const token = a.tokenNumber && a.tokenSession;
  const time = formatTimeLabel(token && a.estimatedAt ? a.estimatedAt : a.date, tz);
  return {
    appointmentId: a.id,
    businessId: a.businessId,
    to: a.client.email,
    whatsapp: whatsappReachable(a.client),
    startsAt: (token && a.estimatedAt ? a.estimatedAt : a.date).toISOString(),
    payload: {
      clientName: a.client.name,
      patientName: a.patientName ?? undefined,
      businessName: a.business.name,
      serviceName: serviceLabel(a.service.name, a.notes),
      staffName: a.staff?.name ?? `Your ${t(a.business, "staff")}`,
      providerName: a.staff?.name,
      date: formatDateLabel(a.date, tz),
      time,
      duration: a.duration,
      price: a.price,
      currency: a.business.currency ?? DEFAULT_CURRENCY,
      token: token ? { number: a.tokenNumber as number, estimatedTime: time, sessionName: (a.tokenSession as { name: string }).name } : undefined,
      trackUrl: token ? trackingUrl(a.business.slug, a.id) ?? undefined : undefined,
      online: a.isOnline ? { meetingUrl: meetingUrlFor(a) } : undefined,
    },
  };
}

/** Phone + WhatsApp consent: enough to reach someone with no email address. */
export const whatsappReachable = (c: { phone?: string | null; whatsappConsent?: boolean } | null | undefined): boolean => !!c?.phone && !!c.whatsappConsent;

/** The notice can be delivered somewhere: an email address, or (for WhatsApp-capable events) a consented phone. */
const reachable = (n: Notice) => !!n.to || !!n.whatsapp;

const base = (n: Notice) => ({
  audience: "CUSTOMER" as const,
  subjectId: n.appointmentId,
  /** Empty when there is no email: the email row is then recorded as skipped ("no email address") and WhatsApp carries it. */
  recipient: n.to ?? "",
  businessId: n.businessId,
  appointmentId: n.appointmentId,
});

/** booking.created: sent once per booking, with the calendar invite. */
export function confirmation(n: Notice, start: Date, reward?: { done: number; of: number; available: number } | null): NotificationInput | null {
  if (!n.to) return null;
  return {
    ...base(n), event: "booking.created", template: "confirmation",
    payload: { ...n.payload, ...(reward ? { reward } : {}), ics: { appointmentId: n.appointmentId, start: start.toISOString(), durationMinutes: n.payload.duration ?? 30 } },
  };
}

/** booking.rescheduled: once per move. The key is the move itself, so a double click or a retry is one email. */
export function reschedule(n: Notice, move: { from: Date; to: Date; oldDate: string; oldTime: string }, now: Date = new Date()): NotificationInput | null {
  if (!n.to) return null;
  return {
    ...base(n), event: "booking.rescheduled", template: "reschedule", version: `${move.from.getTime()}>${move.to.getTime()}`,
    // An updated invite for the same calendar entry: same UID, higher SEQUENCE, the new start.
    payload: { ...n.payload, oldDate: move.oldDate, oldTime: move.oldTime, ics: { appointmentId: n.appointmentId, start: move.to.toISOString(), durationMinutes: n.payload.duration ?? 30, sequence: icsSequence(now) } },
  };
}

/** booking.cancelled: once per booking. */
export function cancellation(n: Notice, rebookUrl?: string, now: Date = new Date()): NotificationInput | null {
  if (!n.to) return null;
  // METHOD:CANCEL removes the entry the confirmation (or a reschedule) put in the customer's calendar.
  const ics = n.startsAt ? { appointmentId: n.appointmentId, start: n.startsAt, durationMinutes: n.payload.duration ?? 30, sequence: icsSequence(now), cancel: true } : undefined;
  return { ...base(n), event: "booking.cancelled", template: "cancellation", payload: { ...n.payload, rebookUrl, ...(ics ? { ics } : {}) } };
}

/** booking.meeting_link: once per distinct link, so changing it tells the customer again. */
export function meetingLink(n: Notice, url: string, updated: boolean): NotificationInput | null {
  if (!n.to) return null;
  return {
    ...base(n), event: "booking.meeting_link", template: "meeting_link",
    version: createHash("sha256").update(url).digest("hex").slice(0, 16),
    payload: { ...n.payload, meetingUrl: url, updated },
  };
}

/**
 * booking.paid: the receipt. `price` is what was actually paid (an online booking fee can be less than the
 * service price). `version` separates payments of one booking; manual mark-paid has none, so it is once.
 */
export function receipt(n: Notice, paid: { price?: number; paymentRef?: string; version?: string; serviceName?: string; tax?: InvoicePayload["tax"] } = {}): NotificationInput | null {
  if (!n.to) return null;
  const payload: InvoicePayload = {
    ...n.payload,
    serviceName: paid.serviceName ?? n.payload.serviceName,
    price: paid.price ?? n.payload.price,
    invoiceNumber: `INV-${n.appointmentId.slice(-8).toUpperCase()}`,
    clientEmail: n.to,
    paymentRef: paid.paymentRef,
    tax: paid.tax,
  };
  return { ...base(n), event: "booking.paid", template: "invoice", version: paid.version, payload };
}

/** booking.completed (optional mail) or booking.no_show (transactional): once per booking. */
export function statusChange(n: Notice, status: "completed" | "no_show", rebookUrl?: string, followUpUntil?: string): NotificationInput | null {
  if (!n.to && !(n.whatsapp && status === "completed")) return null; // the thank-you may go on WhatsApp alone
  // `followUpUntil` (a date label) is set only for a completed clinic visit that earns a free follow-up: the same
  // message carries the deadline, on email and on WhatsApp.
  return { ...base(n), event: `booking.${status}`, template: "status_change", payload: { ...n.payload, status, rebookUrl, ...(followUpUntil && status === "completed" ? { followUpUntil } : {}) } };
}

export const QUEUE_NEXT_EVENT = "booking.queue_next";

/**
 * "Your turn is coming up": a token customer with `ahead` tokens in front of them. `epoch` is how many times they were
 * moved back (the version), so it goes out once per epoch. A `skipReason` records the epoch as used without sending.
 */
export function queueNext(n: Notice, ahead: number, epoch: number, skipReason?: string): NotificationInput | null {
  if (!reachable(n)) return null;
  return { ...base(n), event: QUEUE_NEXT_EVENT, template: "queue_next", version: epoch, payload: { ...n.payload, ahead }, ...(skipReason ? { skipReason } : {}) };
}

/**
 * booking.reminder: one per lead (24h, 2h...) and booking time, per channel. A move changes `mark.version`, so
 * the new time is reminded again; the old one is skipped at send. Expires when the booking starts.
 * `sessionStart` is the token session's start label ("your session starts at...").
 */
export function reminder(
  n: Notice,
  r: { mark: ReminderMark; startsAt: Date; sessionStart?: string; channel: NotifChannelName; to: string | null | undefined },
): NotificationInput | null {
  if (!r.to) return null;
  const token = n.payload.token && r.sessionStart ? { ...n.payload.token, sessionStart: r.sessionStart } : n.payload.token;
  return {
    ...base(n), event: REMINDER_EVENT, template: "reminder", channel: r.channel, recipient: r.to,
    version: `${r.mark.version}:${r.mark.lead}`, expiresAt: r.startsAt,
    payload: { ...n.payload, token, reminder: r.mark },
  };
}

/** booking.queue_moved_back: once per missed call, so the second and third are told too. */
export function queueMovedBack(n: Notice, place: number, missedCalls: number): NotificationInput | null {
  if (!reachable(n)) return null;
  return { ...base(n), event: "booking.queue_moved_back", template: "queue_moved_back", version: missedCalls, payload: { ...n.payload, place } };
}

/** booking.queue_closed: a token closed at the clinic (missed four calls, or cancelled). Once per booking. */
export function queueClosed(n: Notice, closed: { reason: "missed" | "cancelled" | "session_closed"; feeKept?: boolean; loginUrl?: string }): NotificationInput | null {
  if (!reachable(n)) return null;
  return { ...base(n), event: "booking.queue_closed", template: "queue_closed", payload: { ...n.payload, ...closed } };
}

/* ── Accounts and the marketing site (no business, no theme) ───────────────── */

type AuthTemplate = "verification" | "password_reset" | "owner_account_setup" | "customer_verification" | "customer_password_reset" | "customer_account_setup";

const AUTH_PATH: Record<AuthTemplate, string> = {
  verification: "/verify-email",
  password_reset: "/reset-password",
  owner_account_setup: "/reset-password?setup=1",
  customer_verification: "/account/verify-email",
  customer_account_setup: "/account/verify-email?setup=1",
  customer_password_reset: "/account/reset-password",
};

/**
 * Verify or reset email. The link (with its token) travels only in the encrypted `secret`, never in the
 * payload or the key. Each new token is a new email; resending the same token is not.
 */
export function authEmail(i: { template: AuthTemplate; userId: string; to: string; name: string; token: string; baseUrl?: string }): NotificationInput {
  const base = (i.baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://calvy.io").replace(/\/+$/, "");
  const customer = i.template.startsWith("customer_");
  return {
    event: i.template.endsWith("verification") || i.template === "customer_account_setup" || i.template === "owner_account_setup" ? "auth.verify" : "auth.reset",
    audience: customer ? "CUSTOMER" : "BUSINESS",
    subjectId: i.userId,
    version: createHash("sha256").update(i.token).digest("hex").slice(0, 16),
    recipient: i.to,
    template: i.template,
    payload: { name: i.name },
    secret: `${base}${AUTH_PATH[i.template]}${AUTH_PATH[i.template].includes("?") ? "&" : "?"}token=${i.token}`,
  };
}

/** auth.verify: the 6-digit code a fallback sign-up types to verify its email. The code lives only in the encrypted secret; each new code is a new email. */
export function ownerVerifyCodeEmail(i: { userId: string; to: string; name: string; code: string; codeId: string }): NotificationInput {
  return { event: "auth.verify", audience: "BUSINESS", subjectId: i.userId, version: i.codeId, recipient: i.to, template: "owner_verify_code", payload: { name: i.name }, secret: i.code };
}

/** auth.verify: the 6-digit code a customer types on a booking page to unlock a returning-only service. */
export function customerBookingCodeEmail(i: { customerId: string; to: string; name: string; businessName: string; code: string; codeId: string }): NotificationInput {
  return { event: "auth.verify", audience: "CUSTOMER", subjectId: i.customerId, version: i.codeId, recipient: i.to, template: "customer_booking_code", payload: { name: i.name, businessName: i.businessName }, secret: i.code };
}

/** auth.verify-style invite for a team member; the accept link lives only in the encrypted secret. Each new token is a new email. */
export function teamInviteEmail(i: { memberId: string; to: string; name: string; businessName: string; roleName: string; token: string; baseUrl?: string }): NotificationInput {
  const base = (i.baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://calvy.io").replace(/\/+$/, "");
  return {
    event: "auth.reset",
    audience: "BUSINESS",
    subjectId: i.memberId,
    version: createHash("sha256").update(i.token).digest("hex").slice(0, 16),
    recipient: i.to,
    template: "team_invite",
    payload: { name: i.name, businessName: i.businessName, roleName: i.roleName },
    secret: `${base}/accept-invite?token=${i.token}`,
  };
}

/** platform.lead: the instant acknowledgment to someone who left their details on the marketing site. */
export function leadAcknowledgment(i: { leadId: string; to: string; name: string; demoRequested: boolean }): NotificationInput {
  return {
    event: "platform.lead", audience: "PLATFORM", subjectId: i.leadId, recipient: i.to, template: "lead",
    payload: { name: i.name, demoRequested: i.demoRequested },
  };
}

/* ── Owner sign-in links, account takeover notice, onboarding reminders ─────── */

export const ONBOARDING_REMINDER_EVENT = "onboarding.reminder";

const appBase = (baseUrl?: string) => (baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "https://calvy.io").replace(/\/+$/, "");

/** "Email me a sign-in link": one tap signs the owner in and proves the address. The link lives only in the encrypted secret. */
export function ownerMagicLinkEmail(i: { userId: string; to: string; name: string; token: string; baseUrl?: string }): NotificationInput {
  return {
    event: "auth.reset", audience: "BUSINESS", subjectId: i.userId, version: createHash("sha256").update(i.token).digest("hex").slice(0, 16),
    recipient: i.to, template: "owner_magic_link", payload: { name: i.name }, secret: `${appBase(i.baseUrl)}/auth/magic?token=${i.token}`,
  };
}

/** "Your email is verified": sent to the address when a verified sign-in (Google or a link) confirms an email sign-up. Friendly and short; one per verification. */
export function emailVerifiedEmail(i: { userId: string; to: string; name: string; at: Date }): NotificationInput {
  return { event: "auth.notice", audience: "BUSINESS", subjectId: i.userId, version: i.at.getTime(), recipient: i.to, template: "email_verified", payload: { name: i.name } };
}

/** One of the four reminders to an owner who stopped during onboarding. Each carries a one-click resume link (the secret) and a stop link. */
export function onboardingReminderEmail(i: { leadId: string; to: string; name: string; n: number; token: string; activityAt: Date; baseUrl?: string }): NotificationInput {
  return {
    event: ONBOARDING_REMINDER_EVENT, audience: "BUSINESS", subjectId: i.leadId, version: `${i.activityAt.getTime()}:${i.n}`, recipient: i.to,
    template: "onboarding_reminder", payload: { name: i.name, n: i.n, leadId: i.leadId }, secret: `${appBase(i.baseUrl)}/auth/magic?token=${i.token}`,
  };
}

export const VERIFY_REMINDER_EVENT = "account.verify_reminder";
export const ACCOUNT_DELETED_EVENT = "account.deleted_unverified";

/** Day 3 / day 6 verification reminder. The code and the one-click link live only in the encrypted secret. One email per (user, deadline, n). */
export function verifyReminderEmail(i: { userId: string; to: string; name: string; businessName: string | null; n: number; verifyBy: Date; deleteOnLabel: string; finishSetup: boolean; secret: string }): NotificationInput {
  return {
    event: VERIFY_REMINDER_EVENT, audience: "BUSINESS", subjectId: i.userId, version: `${i.verifyBy.getTime()}:${i.n}`, recipient: i.to,
    template: "verify_reminder", payload: { name: i.name, businessName: i.businessName, deleteOnLabel: i.deleteOnLabel, finishSetup: i.finishSetup, n: i.n }, secret: i.secret,
  };
}

/** Day 7: "Your Calvy account was deleted" (reply within 30 days to restore). One per deletion. */
export function accountDeletedEmail(i: { userId: string; to: string; name: string; businessName: string | null; deletedAt: Date; restoreUntilLabel: string }): NotificationInput {
  return {
    event: ACCOUNT_DELETED_EVENT, audience: "BUSINESS", subjectId: i.userId, version: String(i.deletedAt.getTime()), recipient: i.to,
    template: "account_deleted", payload: { name: i.name, businessName: i.businessName, restoreUntilLabel: i.restoreUntilLabel },
  };
}
