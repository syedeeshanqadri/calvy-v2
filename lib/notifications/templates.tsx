import * as React from "react";
import { render } from "@react-email/render";
import {
  BookingCancellationEmail, QueueNextEmail, BookingConfirmationEmail, BookingReminderEmail, BookingRescheduleEmail, BusinessAlertEmail, BusinessLiveEmail,
  BillingLinksModeEmail, CustomerAccountSetupEmail, DeletionRequestedEmail, LevelUpEmail, MemberLinkEmail, CustomerResetEmail, CustomerVerifyEmail, DailySummaryEmail, EmailVerificationEmail, InvoiceEmail, LeadAcknowledgmentEmail, MeetingLinkEmail,
  SubscriptionNoticeEmail, subscriptionNoticeLines, subscriptionNoticeSubject,
  PasswordResetEmail, OwnerAccountSetupEmail, OwnerVerifyCodeEmail, CustomerBookingCodeEmail, TeamInviteEmail, QueueClosedEmail, QueueMovedBackEmail, ReviewRequestEmail, StatusChangeEmail, WelcomeEmail, businessAlertHeadline,
  type SubscriptionNoticeProps, type BookingProps, type BusinessAlertProps, type DailySummaryProps, type InvoiceProps,
  rewardLine,
  OwnerMagicLinkEmail, EmailVerifiedEmail, OnboardingReminderEmail, onboardingReminderSubject, onboardingReminderLead,
  VerifyReminderEmail, verifyReminderSubject, AccountDeletedEmail,
} from "@/emails/templates";
import type { TenantBrand } from "@/emails/EmailLayout";
import { SUPPORT_EMAIL } from "@/lib/site";
import { parseVerifySecret } from "@/lib/notifications/verifySecret";
import { formatCurrencyAmount } from "@/lib/currency";
import { icsAttachment, type Attachment } from "@/lib/notifications/ics";
import { normalizeName } from "@/lib/patients";
import { t, type TermsSource } from "@/lib/terms";

export interface FormNotificationPayload {
  title: string;
  /** Label -> value. Never put passwords or tokens in here. */
  fields: Record<string, string | number | boolean | null | undefined>;
  /** Fixed at enqueue: a retry must render the same message, or Resend rejects the repeated idempotency key. */
  at: string;
}

export interface Rendered { subject: string; html: string; text: string; attachments?: Attachment[]; headers?: Record<string, string>; /** Push only: where a tap opens, and the tag that replaces an older alert. */ push?: { url: string; tag: string; kind?: string } }

/** Unsubscribe links for optional mail: `page` goes in the footer, `oneClick` in the List-Unsubscribe header. */
export interface UnsubscribeLinks { page: string; oneClick: string }

/** Read at render, not stored in the payload: the business's look and its pack wording. */
export interface RenderBrand { tenant?: TenantBrand; terms?: TermsSource }

/** `providerName` is the real staff member's name only (never the "Your doctor" fallback that staffName carries). */
export type BookingPayload = Omit<BookingProps, "terms" | "tenant" | "unsubscribeUrl"> & { providerName?: string };
/** Attaches a calendar invite; the start is an ISO string because payloads are JSON. `sequence` > 0 = an update (reschedule), `cancel` = METHOD:CANCEL. */
export interface IcsPayload { appointmentId: string; start: string; durationMinutes: number; sequence?: number; cancel?: boolean }
export type ConfirmationPayload = BookingPayload & { ics?: IcsPayload };
const icsAttachments = (p: BookingPayload & { ics?: IcsPayload }) =>
  p.ics ? [icsAttachment({ appointmentId: p.ics.appointmentId, serviceName: p.serviceName, businessName: p.businessName, staffName: p.staffName, durationMinutes: p.ics.durationMinutes, start: new Date(p.ics.start), sequence: p.ics.sequence, cancel: p.ics.cancel })] : undefined;
export type InvoicePayload = Omit<InvoiceProps, "terms" | "tenant" | "unsubscribeUrl">;
/** The link comes from the encrypted column, never from the stored payload. */
type AuthPayload = { name: string; secret: string };

const display = (v: string | number | boolean) => (typeof v === "boolean" ? (v ? "yes" : "no") : String(v));
const filled = (fields: FormNotificationPayload["fields"]) =>
  Object.entries(fields).filter((e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== null && e[1] !== "");

function FormNotificationEmail({ title, fields, at }: FormNotificationPayload) {
  return (
    <div style={{ fontFamily: "Arial, sans-serif", fontSize: 14, color: "#111" }}>
      <h2 style={{ margin: "0 0 12px" }}>{title}</h2>
      <table cellPadding={6} style={{ borderCollapse: "collapse", border: "1px solid #ddd" }}>
        <tbody>
          {filled(fields).map(([k, v]) => (
            <tr key={k}>
              <td style={{ border: "1px solid #ddd", fontWeight: 600, background: "#f6f6f6" }}>{k}</td>
              <td style={{ border: "1px solid #ddd" }}>{display(v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ color: "#777", fontSize: 12 }}>Received {at}</p>
    </div>
  );
}

/* ── Text variants (also what WhatsApp will send) ─────────────────────────── */

const lines = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join("\n");
const first = (name: string) => name.split(" ")[0];
const appt = (p: { terms?: TermsSource }) => t(p.terms ?? {}, "appointment");

function detailsText(p: BookingProps): string {
  return lines(
    `${t(p.terms ?? {}, "service", { cap: true })}: ${p.serviceName}`,
    p.patientName && normalizeName(p.patientName) !== normalizeName(p.clientName) && `For: ${p.patientName} (booked by ${p.clientName})`,
    p.staffName && `With: ${p.staffName}`,
    p.online && "Format: Online consultation",
    `Date: ${p.date}`,
    p.token ? `Queue number: #${p.token.number}\nEstimated time: ${p.token.estimatedTime}\nSession: ${p.token.sessionName}` : `Time: ${p.time}`,
    !!p.duration && `Duration: ${p.duration} min`,
    typeof p.price === "number" && `Price: ${formatCurrencyAmount(p.price, p.currency ?? "INR")}`,
  );
}

function joinText(p: BookingProps): string | null {
  if (!p.online) return null;
  return p.online.meetingUrl ? `Join online: ${p.online.meetingUrl}` : `${p.businessName} will send you the joining link before your appointment.`;
}

/* ── The registry ─────────────────────────────────────────────────────────── */

interface Template<P> {
  subject(p: P): string;
  Email(p: P): React.ReactElement;
  text(p: P): string;
  attachments?(p: P): Attachment[] | undefined;
  /** Extra email headers (for example Reply-To). */
  headers?(p: P): Record<string, string>;
}
/** Props a template receives: its payload, plus the brand. */
type Branded<P> = P & RenderBrand;
const define = <P,>(template: Template<Branded<P>>) => template as unknown as Template<unknown>;

export const TEMPLATES = {
  confirmation: define<ConfirmationPayload>({
    subject: (p) => (p.token ? `Queue number #${p.token.number} confirmed: ${p.businessName}` : `Booking confirmed: ${p.serviceName} at ${p.businessName}`),
    Email: (p) => <BookingConfirmationEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, your ${appt(p)} at ${p.businessName} is confirmed.`, detailsText(p), joinText(p), p.claimUrl && `${p.claimed ? "Manage your bookings" : "Manage your bookings and claim your Calvy account"}: ${p.claimUrl}`, p.token && p.trackUrl && `Track your place in line: ${p.trackUrl}`, p.reward && rewardLine(p.reward)),
    attachments: icsAttachments,
  }),
  reminder: define<BookingPayload>({
    subject: (p) =>
      p.token
        ? `Reminder: ${p.token.sessionName} starts at ${p.token.sessionStart ?? p.token.estimatedTime} on ${p.date}, your number is #${p.token.number}`
        : `Reminder: ${p.serviceName} on ${p.date} at ${p.time}`,
    Email: (p) => <BookingReminderEmail {...p} />,
    text: (p) => lines(
      `Hi ${first(p.clientName)}, a reminder about your ${appt(p)} at ${p.businessName}.`,
      p.token && `Your session starts at ${p.token.sessionStart ?? p.token.estimatedTime} on ${p.date}. Your number is #${p.token.number}.`,
      detailsText(p),
      joinText(p),
      p.token && p.trackUrl && `Track your place: ${p.trackUrl}`,
    ),
  }),
  reschedule: define<BookingPayload & { oldDate: string; oldTime: string; ics?: IcsPayload }>({
    subject: (p) => `Your ${appt(p)} was moved to ${p.date} at ${p.time}`,
    Email: (p) => <BookingRescheduleEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, your ${appt(p)} at ${p.businessName} has been rescheduled.`, `Was: ${p.oldDate}, ${p.oldTime}`, `Now: ${p.date}, ${p.time}`, detailsText(p)),
    attachments: icsAttachments,
  }),
  cancellation: define<BookingPayload & { rebookUrl?: string; ics?: IcsPayload }>({
    subject: (p) => `Your ${appt(p)} at ${p.businessName} was cancelled`,
    Email: (p) => <BookingCancellationEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, this ${appt(p)} at ${p.businessName} has been cancelled.`, detailsText(p), p.rebookUrl && `Book again: ${p.rebookUrl}`),
    attachments: icsAttachments,
  }),
  meeting_link: define<BookingPayload & { meetingUrl: string; updated: boolean }>({
    subject: (p) => (p.updated ? `Your joining link has changed: ${p.businessName}` : `Your joining link for ${p.date} at ${p.time}: ${p.businessName}`),
    Email: (p) => <MeetingLinkEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, ${p.updated ? "the link for your online " + appt(p) + " has changed." : "here is the link for your online " + appt(p) + "."}`, `Join online: ${p.meetingUrl}`, detailsText({ ...p, online: { meetingUrl: p.meetingUrl } })),
  }),
  queue_moved_back: define<BookingPayload & { place: number }>({
    subject: (p) => `You are now #${p.place} in line at ${p.businessName}`,
    Email: (p) => <QueueMovedBackEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, you were not present when called at ${p.businessName}, so you were moved back. You are now number ${p.place} in line.`, `You get four calls in all: if you are not present for the fourth, this ${appt(p)} is closed. Your Rs 10 confirmation fee is kept, and you can rebook once without paying it again.`, p.trackUrl && `Track your place in line: ${p.trackUrl}`),
  }),
  queue_closed: define<BookingPayload & { reason: "missed" | "cancelled" | "session_closed"; feeKept?: boolean; loginUrl?: string }>({
    subject: (p) => (p.reason === "missed" ? `You missed your ${appt(p)} at ${p.businessName}` : p.reason === "session_closed" ? `The queue at ${p.businessName} closed before your turn` : `Your ${appt(p)} at ${p.businessName} was cancelled`),
    Email: (p) => <QueueClosedEmail {...p} />,
    text: (p) => lines(p.reason === "missed" ? `Hi ${first(p.clientName)}, your number was called four times at ${p.businessName} and you were not present, so the ${appt(p)} was closed.` : p.reason === "session_closed" ? `Hi ${first(p.clientName)}, the queue at ${p.businessName} closed before your turn, so your ${appt(p)} could not be seen today.` : `Hi ${first(p.clientName)}, your ${appt(p)} at ${p.businessName} was cancelled.`, p.feeKept ? "Your Rs 10 confirmation fee is kept, and you can rebook once at " + p.businessName + " without paying it again." : "You can book again on any date.", p.loginUrl && `Book another date: ${p.loginUrl}`),
  }),
  invoice: define<InvoicePayload>({
    subject: (p) => `Receipt from ${p.businessName}: ${formatCurrencyAmount(p.price ?? 0, p.currency ?? "INR")}`,
    Email: (p) => <InvoiceEmail {...p} />,
    text: (p) => lines(`Receipt #${p.invoiceNumber} from ${p.businessName}`, `Billed to: ${p.clientName}`, `${p.serviceName}, ${p.date}, ${p.time}`, `Total paid: ${formatCurrencyAmount(p.price ?? 0, p.currency ?? "INR")}`, p.paymentRef && `Payment reference: ${p.paymentRef}`),
  }),
  queue_next: define<BookingPayload & { ahead: number }>({
    subject: (p) => `Your turn is coming up at ${p.businessName}`,
    Email: (p) => <QueueNextEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, your turn at ${p.businessName} is coming up: ${p.ahead} ${p.ahead === 1 ? "person is" : "people are"} ahead of you. Please be ready.`, p.token && `Your number is #${p.token.number}.`, p.trackUrl && `Track your place in line: ${p.trackUrl}`),
  }),
  status_change: define<BookingPayload & { status: "completed" | "no_show"; rebookUrl?: string; followUpUntil?: string }>({
    subject: (p) => (p.status === "completed" ? `Thanks for visiting ${p.businessName}` : `Your ${appt(p)} at ${p.businessName} was marked as missed`),
    Email: (p) => <StatusChangeEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, your ${appt(p)} at ${p.businessName} is marked as ${p.status === "completed" ? "completed" : "missed"}.`, p.followUpUntil && `You can book one free follow-up until ${p.followUpUntil}. Sign in to My bookings to use it.`, detailsText(p), p.rebookUrl && `Book again: ${p.rebookUrl}`),
  }),
  review_request: define<{ clientName: string; businessName: string; reviewUrl: string }>({
    subject: (p) => `How was your visit to ${p.businessName}?`,
    Email: (p) => <ReviewRequestEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.clientName)}, thanks for choosing ${p.businessName}. If you have a minute, a Google review helps others find us.`, `Review us on Google: ${p.reviewUrl}`),
  }),
  welcome: define<{ name: string; dashboardUrl: string }>({
    subject: () => "Welcome to Calvy",
    Email: (p) => <WelcomeEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.name)}, your Calvy account is ready. Add your services and working hours, then share your booking page.`, `Open your dashboard: ${p.dashboardUrl}`),
  }),
  subscription_notice: define<SubscriptionNoticeProps>({
    subject: (p) => subscriptionNoticeSubject(p),
    Email: (p) => <SubscriptionNoticeEmail {...p} />,
    text: (p) => lines(...subscriptionNoticeLines(p), p.billingUrl),
  }),
  business_live: define<{ name: string; businessName: string; websiteUrl: string }>({
    subject: (p) => `${p.businessName} is live`,
    Email: (p) => <BusinessLiveEmail {...p} />,
    text: (p) => lines(`Hi ${first(p.name)}, ${p.businessName} is online and ready to take bookings.`, `Share this link with your customers: ${p.websiteUrl}`),
  }),
  business_alert: define<Omit<BusinessAlertProps, "terms" | "tenant">>({
    subject: (p) => businessAlertHeadline(p),
    Email: (p) => <BusinessAlertEmail {...p} />,
    text: (p) => lines(
      businessAlertHeadline(p),
      p.patientName && normalizeName(p.patientName) !== normalizeName(p.clientName) && `For: ${p.patientName}`,
      `${t(p.terms ?? {}, "service", { cap: true })}: ${p.serviceName}`,
      p.staffName && `With: ${p.staffName}`,
      p.oldDate && p.oldTime && `Was: ${p.oldDate}, ${p.oldTime}`,
      `${p.oldDate ? "Now" : "Date"}: ${p.date}, ${p.time}`,
      p.token && `Queue number: #${p.token.number} (${p.token.sessionName})`,
      typeof p.price === "number" && `${p.kind === "paid" ? "Paid" : "Price"}: ${formatCurrencyAmount(p.price, p.currency ?? "INR")}`,
      `Open your dashboard: ${p.dashboardUrl}`,
    ),
  }),
  daily_summary: define<Omit<DailySummaryProps, "terms" | "tenant">>({
    subject: (p) => `${p.businessName}: your day, ${p.dateLabel}`,
    Email: (p) => <DailySummaryEmail {...p} />,
    text: (p) => lines(
      `Your day: ${p.dateLabel}`,
      "Yesterday:",
      `New ${t(p.terms ?? {}, "appointment", { plural: true })}: ${p.counts.bookings}`,
      `Completed: ${p.counts.completed}`, `Cancelled: ${p.counts.cancelled}`, `Missed: ${p.counts.noShows}`,
      typeof p.paidTotal === "number" && `Paid: ${formatCurrencyAmount(p.paidTotal, p.currency ?? "INR")}`,
      ...p.upcoming.map((u) => `${u.time}: ${u.clientName}, ${u.serviceName}`),
      `Open your dashboard: ${p.dashboardUrl}`,
    ),
  }),
  verification: define<AuthPayload>({
    subject: () => "Verify your Calvy account",
    Email: (p) => <EmailVerificationEmail name={p.name} verifyUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, confirm your email address to activate your Calvy account.`, p.secret, "This link expires in 24 hours."),
  }),
  owner_account_setup: define<AuthPayload>({
    subject: () => "Verify your email and set your Calvy password",
    Email: (p) => <OwnerAccountSetupEmail name={p.name} setupUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, welcome to Calvy. Confirm your email and choose a password:`, p.secret, "This link expires in 7 days. If you did not sign up, ignore this message."),
  }),
  owner_verify_code: define<AuthPayload>({
    subject: () => "Your Calvy verification code",
    Email: (p) => <OwnerVerifyCodeEmail name={p.name} code={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, your Calvy verification code is:`, p.secret, "It expires in 15 minutes. If you did not sign up, ignore this message."),
  }),
  customer_booking_code: define<AuthPayload & { businessName: string }>({
    subject: (p) => `Your code to book at ${p.businessName}`,
    Email: (p) => <CustomerBookingCodeEmail name={p.name} businessName={p.businessName} code={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, your code to continue booking at ${p.businessName} is:`, p.secret, "It expires in 15 minutes. If you did not ask for it, ignore this message."),
  }),
  password_reset: define<AuthPayload>({
    subject: () => "Reset your Calvy password",
    Email: (p) => <PasswordResetEmail name={p.name} resetUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, use this link to reset your Calvy password.`, p.secret, "This link expires in 1 hour. If you did not ask for this, ignore this message."),
  }),
  team_invite: define<AuthPayload & { businessName: string; roleName: string }>({
    subject: (p) => `You have been invited to ${p.businessName} on Calvy`,
    Email: (p) => <TeamInviteEmail name={p.name} businessName={p.businessName} roleName={p.roleName} acceptUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, you have been invited to join ${p.businessName} on Calvy as ${p.roleName}.`, p.secret, "This link expires in 48 hours and works once."),
  }),
  customer_verification: define<AuthPayload>({
    subject: () => "Verify your email",
    Email: (p) => <CustomerVerifyEmail name={p.name} verifyUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, confirm your email address to see your bookings in one place.`, p.secret, "This link expires in 24 hours."),
  }),
  customer_account_setup: define<AuthPayload>({
    subject: () => "Verify your account to keep track of your appointments",
    Email: (p) => <CustomerAccountSetupEmail name={p.name} setupUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, thanks for your booking. Verify your account and set a password to keep track of all your appointments.`, p.secret, "Your booking is confirmed either way. This link expires in 24 hours."),
  }),
  deletion_requested: define<{ name: string; executeAfterLabel: string; secret: string }>({
    subject: () => "Your account deletion request",
    Email: (p) => <DeletionRequestedEmail name={p.name} executeAfterLabel={p.executeAfterLabel} cancelUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, we received your request to delete your Calvy account. We will delete it on ${p.executeAfterLabel}. Until then nothing changes.`, `To keep your account, cancel the request here: ${p.secret}`, "After that date your name, email, phone number and login are removed. Businesses keep their own booking records without your details."),
  }),
  billing_links_mode: define<{ businessName: string; businessId: string; reason: string; adminUrl: string }>({
    subject: (p) => `Links mode: ${p.businessName}`,
    Email: (p) => <BillingLinksModeEmail {...p} />,
    text: (p) => lines(`Razorpay refused recurring card billing for ${p.businessName} (${p.businessId}), so it was put on renewal payment links with email reminders.`, `Reason: ${p.reason}`, p.adminUrl),
  }),
  owner_magic_link: define<AuthPayload>({
    subject: () => "Your Calvy sign-in link",
    Email: (p) => <OwnerMagicLinkEmail name={p.name} linkUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, tap the link to sign in to Calvy. No password needed.`, p.secret, "This link works once and expires in 15 minutes. If you did not ask for it, ignore this message."),
  }),
  email_verified: define<{ name: string }>({
    subject: () => "Your email is verified \u2713",
    Email: (p) => <EmailVerifiedEmail name={p.name} />,
    text: (p) => lines(`Hi ${first(p.name)}, your email is verified \u2713`, "Thanks for confirming it. Payments, WhatsApp and exports are now available in your Calvy account.", "If you did not do this, reply to this email and we will help."),
  }),
  onboarding_reminder: define<{ name: string; n: number; secret: string }>({
    subject: (p) => onboardingReminderSubject(p.n),
    Email: (p) => <OnboardingReminderEmail name={p.name} n={p.n} resumeUrl={p.secret} unsubscribeUrl={(p as { unsubscribeUrl?: string }).unsubscribeUrl} />,
    text: (p) => lines(`Hi ${first(p.name)}, ${onboardingReminderLead(p.n)}`, `Continue setup: ${p.secret}`, "The link signs you in, works once and is valid for 7 days."),
  }),
  verify_reminder: define<{ name: string; businessName: string | null; deleteOnLabel: string; finishSetup: boolean; secret: string }>({
    subject: (p) => verifyReminderSubject(p.businessName),
    Email: (p) => { const s = parseVerifySecret(p.secret); return <VerifyReminderEmail name={p.name} businessName={p.businessName} deleteOnLabel={p.deleteOnLabel} code={s.code} verifyUrl={s.link} finishSetup={p.finishSetup} />; },
    text: (p) => { const s = parseVerifySecret(p.secret); return lines(`Hi ${first(p.name)}, ${verifyReminderSubject(p.businessName)}. If it is not verified, it will be deleted on ${p.deleteOnLabel}.`, `Verify with one click (signs you in, works once): ${s.link}`, `Or type this code on your Calvy dashboard: ${s.code} (valid for 3 days).`, "If you did not sign up for Calvy, ignore this email."); },
  }),
  account_deleted: define<{ name: string; businessName: string | null; restoreUntilLabel: string }>({
    subject: () => "Your Calvy account was deleted",
    Email: (p) => <AccountDeletedEmail name={p.name} businessName={p.businessName} restoreUntilLabel={p.restoreUntilLabel} supportEmail={SUPPORT_EMAIL} />,
    text: (p) => lines(`Hi ${first(p.name)}, the email address of your Calvy account was not verified within 7 days, so your account${p.businessName ? ` and ${p.businessName} have` : " has"} been deleted.`, `If this was a mistake, reply to this email (or write to ${SUPPORT_EMAIL}) by ${p.restoreUntilLabel} and we will restore everything. After that date it is removed for good.`),
    headers: () => ({ "Reply-To": SUPPORT_EMAIL }),
  }),
  member_link: define<{ name: string; secret: string }>({
    subject: () => "Sign in to pay your member price",
    Email: (p) => <MemberLinkEmail name={p.name} linkUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, tap the link to sign in and go back to your booking with your member price. No password needed.`, p.secret, "This link works once and expires in 15 minutes. If you did not ask for it, ignore this email."),
  }),
  level_up: define<{ level: string; levelLabel: string; feeMinor: number; baseFeeMinor: number; perk: string | null; accountUrl: string }>({
    subject: (p) => `You reached ${p.levelLabel} on Calvy`,
    Email: (p) => <LevelUpEmail levelLabel={p.levelLabel} feeLabel={`Rs ${p.feeMinor / 100}`} perk={p.perk} accountUrl={p.accountUrl} />,
    text: (p) => lines(`You reached ${p.levelLabel}. Your Calvy confirmation fee is now Rs ${p.feeMinor / 100} at businesses where it applies.`, p.perk ?? "", p.accountUrl),
  }),
  customer_password_reset: define<AuthPayload>({
    subject: () => "Reset your password",
    Email: (p) => <CustomerResetEmail name={p.name} resetUrl={p.secret} />,
    text: (p) => lines(`Hi ${first(p.name)}, use this link to reset your password.`, p.secret, "This link expires in 1 hour. If you did not ask for this, ignore this message."),
  }),
  lead: define<{ name: string; demoRequested: boolean }>({
    subject: (p) => (p.demoRequested ? "Your Calvy demo is booked" : "Thanks for reaching out to Calvy"),
    Email: (p) => <LeadAcknowledgmentEmail {...p} />,
    text: (p) => (p.demoRequested ? `Thanks ${first(p.name)}. A member of our team will reach out by phone or email to agree a time for your demo.` : `Thanks ${first(p.name)}. A member of the Calvy team will be in touch very shortly.`),
  }),
  form_notification: define<FormNotificationPayload>({
    subject: (p) => p.title,
    Email: (p) => <FormNotificationEmail title={p.title} fields={p.fields} at={p.at} />,
    text: (p) => lines(p.title, ...filled(p.fields).map(([k, v]) => `${k}: ${display(v)}`), `Received ${p.at}`),
  }),
};

export type TemplateId = keyof typeof TEMPLATES;

/** Pure: everything comes in as arguments, so a retry renders the same message unless the brand changed. */
export async function renderTemplate(template: string, payload: unknown, brand?: RenderBrand, unsubscribe?: UnsubscribeLinks, whatsappStopUrl?: string): Promise<Rendered> {
  const entry = Object.hasOwn(TEMPLATES, template) ? TEMPLATES[template as TemplateId] : undefined;
  if (!entry) throw new Error(`Unknown notification template: ${template}`);
  const p = { ...(payload as object), ...brand, unsubscribeUrl: unsubscribe?.page };
  let html = await render(entry.Email(p));
  let text = unsubscribe ? `${entry.text(p)}\n\nStop these emails: ${unsubscribe.page}` : entry.text(p);
  // Customers who opted in to WhatsApp can stop it from any email we send them about their booking.
  if (whatsappStopUrl) {
    const href = whatsappStopUrl.replace(/&/g, "&amp;");
    html = html.replace("</body>", `<p style="text-align:center;font-size:12px;color:#6b6b80;font-family:Arial,sans-serif;margin:12px 0"><a href="${href}" style="color:#6b6b80;text-decoration:underline">Stop WhatsApp updates</a></p></body>`);
    text = `${text}\n\nStop WhatsApp updates: ${whatsappStopUrl}`;
  }
  return {
    subject: entry.subject(p),
    html,
    text,
    attachments: entry.attachments?.(p),
    ...(unsubscribe || entry.headers ? { headers: { ...entry.headers?.(p), ...(unsubscribe ? { "List-Unsubscribe": `<${unsubscribe.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}) } } : {}),
  };
}
