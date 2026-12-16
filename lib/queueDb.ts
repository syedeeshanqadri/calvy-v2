// Token queue: database side of lib/queue.ts. All writes for one (session, date) run in a
// transaction under the same advisory lock the booking path uses, so a reception action and an
// online booking never interleave.
import { meetingUrlFor } from "@/lib/online";
import type { Prisma } from "@prisma/client";
import { sessionWhere, type QueueScope } from "@/lib/queueScope";
import { prisma } from "@/lib/prisma";
import { findOrCreateClient } from "@/lib/clients";
import { notify } from "@/lib/notifications/enqueue";
import { ownerAlert } from "@/lib/notifications/business";
import { queueClosed, queueMovedBack, queueNext, whatsappReachable, type Notice } from "@/lib/notifications/events";
import { resolvePrefs } from "@/lib/notifications/prefs";
import { planNear } from "@/lib/queueNear";
import { notifyTokenVisitCompleted } from "@/lib/notifications/completion";
import { recordWhatsAppConsent, whatsappOffered } from "@/lib/whatsapp/consent";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import { keepConfirmationFee } from "@/lib/waiver";
import { getEffectiveLimits } from "@/lib/getFeatures";
import { assertMonthlyHeadroom, startOfBusinessMonth, LimitReachedError } from "@/lib/limits";
import { logger } from "@/lib/logger";
import {
  QueueActionError, computeEtas, describeOutcome, isOpen, openQueue, placeInLine, planNext, planNotComing,
  planAttend, planSkip, planClose, addLateMinutes, canCheckIn, planNotPresent, planWalkIn, positionsFor, stateOf, type ItemUpdate, type QueueItem, type QueuePlan, type QueueState,
} from "@/lib/queue";
import { t } from "@/lib/terms";
import { followUpOffer } from "@/lib/followUp";
import { formatDateLabel, parseYMD, utcToZoned, weekdayOf, zonedToUtc } from "@/lib/time";
import { minToHhmm, sessionCapacity } from "@/lib/tokens";
import { BOOKING_TX_OPTIONS } from "@/lib/booking";
import { trackingUrl } from "@/lib/tracking";
import { bookingForLabel } from "@/lib/patients";
import { recordAttended, releaseReward } from "@/lib/rewards/service";

type Tx = Prisma.TransactionClient;

const dateOnly = (d: string) => new Date(`${d}T00:00:00Z`);
const lockKey = (sessionId: string, date: string) => `token:${sessionId}:${date}`;
const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

export interface QueueBusiness { id: string; timezone: string; name: string; packId: string; termsOverride: unknown; currency: string | null }

export interface QueueRow {
  id: string;
  tokenNumber: number;
  state: QueueState;
  clientName: string;
  clientPhone: string | null;
  serviceName: string;
  source: "ONLINE" | "DASHBOARD" | "WALK_IN";
  /** Estimated time, HH:MM in the business timezone. */
  etaTime: string;
  /** 1-based place in the open queue (0 when closed). */
  place: number;
  notPresentCount: number;
  carried: boolean;
  /** Online consultation: staff see a Join button (queue is session-protected). */
  isOnline: boolean;
  meetingUrl: string | null;
  /** Arrival: null until someone sets it. */
  checkIn: "NOT_ARRIVED" | "ON_THE_WAY" | "ARRIVED" | null;
  age: number | null;
  gender: string | null;
  /** This booking is a free follow-up of an earlier visit. */
  followUp: boolean;
}

export interface QueueSessionInfo {
  id: string; name: string; staffId: string | null; staffName: string | null; staffSpecialty: string | null; staffPhoto: string | null;
  startTime: string; endTime: string; minutesPerToken: number; capacity: number;
  issued: number; open: number;
}

export interface QueueView {
  session: QueueSessionInfo;
  date: string;
  open: QueueRow[];
  closed: QueueRow[];
  /** Minutes the doctor announced they are running late today. */
  lateMinutes: number;
  /** The session was closed for today (waiting tokens were closed and told). */
  sessionClosed: boolean;
}

/** Why a request cannot be served (mapped to HTTP errors by the routes). */
export class QueueRequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function assertRealDate(date: string): void {
  if (!parseYMD(date)) throw new QueueRequestError("Invalid date.");
}

const rowInclude = {
  client: { select: { name: true, email: true, phone: true, whatsappConsent: true } },
  service: { select: { name: true, meetingUrl: true } },
  staff: { select: { meetingUrl: true } },
} satisfies Prisma.AppointmentInclude;

type RowWithRelations = Prisma.AppointmentGetPayload<{ include: typeof rowInclude }>;

/** Appointments of a session/day that belong on the queue screen (not held, expired or customer-cancelled). */
async function loadRows(db: Tx | typeof prisma, businessId: string, sessionId: string, date: string): Promise<RowWithRelations[]> {
  return db.appointment.findMany({
    where: {
      businessId, tokenSessionId: sessionId, sessionDate: dateOnly(date), tokenNumber: { not: null },
      OR: [{ status: { in: ["confirmed", "completed", "no-show"] } }, { status: "cancelled", queueState: { in: ["MOVED", "NO_SHOW", "DONE", "CANCELLED"] } }],
    },
    include: rowInclude,
    orderBy: { tokenNumber: "asc" },
  });
}

const toItem = (a: RowWithRelations): QueueItem => ({
  id: a.id, tokenNumber: a.tokenNumber ?? 0, position: a.queuePosition, state: a.queueState,
  notPresentCount: a.notPresentCount, carriedFromId: a.carriedFromId,
});

/** ETAs for the open queue as it stands. */
function etasFor(order: string[], rows: RowWithRelations[], session: { startMin: number; minutesPerToken: number }, date: string, tz: string, lateMinutes = 0) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const servingId = order.find((id) => byId.get(id)?.queueState === "SERVING") ?? null;
  return computeEtas({
    order, servingId, sessionStart: zonedToUtc(date, session.startMin, tz),
    servingStartedAt: servingId ? byId.get(servingId)?.servingStartedAt ?? null : null,
    minutesPerToken: session.minutesPerToken, lateMinutes,
  });
}

function toRow(a: RowWithRelations, eta: Date | undefined, place: number, tz: string): QueueRow {
  return {
    id: a.id, tokenNumber: a.tokenNumber ?? 0, state: stateOf({ state: a.queueState }),
    clientName: bookingForLabel(a), clientPhone: a.client.phone, serviceName: a.service.name, source: a.source,
    etaTime: eta ? utcToZoned(eta, tz).time : "", place, notPresentCount: a.notPresentCount, carried: a.carriedFromId !== null,
    isOnline: a.isOnline, meetingUrl: meetingUrlFor(a),
    checkIn: a.checkIn, age: a.patientAge, gender: a.patientGender, followUp: a.followUpOfId !== null,
  };
}

/** Rows that belong on the queue screen: not held, expired or cancelled by the customer. */
const onScreen = (a: { status: string; queueState: string | null }) =>
  ["confirmed", "completed", "no-show"].includes(a.status) || (a.status === "cancelled" && ["MOVED", "NO_SHOW", "DONE", "CANCELLED"].includes(a.queueState ?? ""));

type SessionWithStaff = Prisma.TokenSessionGetPayload<{ include: { staff: { select: { name: true, specialisation: true, photoUrl: true } } } }>;

function infoFor(s: SessionWithStaff, rows: { tokenNumber: number | null; queueState: string | null; status: string }[]): QueueSessionInfo {
  return {
    id: s.id, name: s.name, staffId: s.staffId, staffName: s.staff?.name ?? null, staffSpecialty: s.staff?.specialisation ?? null, staffPhoto: s.staff?.photoUrl ?? null,
    startTime: minToHhmm(s.startMin), endTime: minToHhmm(s.endMin), minutesPerToken: s.minutesPerToken, capacity: sessionCapacity(s),
    issued: Math.max(0, ...rows.map((r) => r.tokenNumber ?? 0)),
    open: rows.filter((r) => r.status === "confirmed" && isOpen({ state: r.queueState as QueueState | null })).length,
  };
}

export interface QueueScreen { sessions: QueueSessionInfo[]; queue: QueueView | null }

/**
 * Everything the reception screen shows, in two queries (sessions, then all their appointments for the
 * day): the day's sessions with counts, and the live queue of the chosen one (default: the first).
 */
export async function loadQueueScreen(biz: QueueBusiness, date: string, sessionId?: string, scope: QueueScope = { kind: "all" }): Promise<QueueScreen> {
  assertRealDate(date);
  const all = await prisma.tokenSession.findMany({
    where: { businessId: biz.id, isActive: true, ...sessionWhere(scope) }, include: { staff: { select: { name: true, specialisation: true, photoUrl: true } } }, orderBy: { startMin: "asc" },
  });
  const today = all.filter((s) => s.weekdays.includes(weekdayOf(date)));
  if (today.length === 0) return { sessions: [], queue: null };
  const apps = await prisma.appointment.findMany({
    where: { businessId: biz.id, tokenSessionId: { in: today.map((s) => s.id) }, sessionDate: dateOnly(date), tokenNumber: { not: null } },
    include: rowInclude,
    orderBy: { tokenNumber: "asc" },
  });
  const sessions = today.map((s) => infoFor(s, apps.filter((a) => a.tokenSessionId === s.id)));

  const chosen = today.find((s) => s.id === sessionId) ?? today[0];
  const rows = apps.filter((a) => a.tokenSessionId === chosen.id && onScreen(a));
  const order = openQueue(rows.map(toItem)).map((i) => i.id);
  const day = await prisma.sessionDay.findUnique({ where: { tokenSessionId_date: { tokenSessionId: chosen.id, date: dateOnly(date) } }, select: { lateMinutes: true, closedAt: true } });
  const late = day?.lateMinutes ?? 0;
  const etas = etasFor(order, rows, chosen, date, biz.timezone, late);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    sessions,
    queue: {
      session: sessions.find((x) => x.id === chosen.id)!, date,
      open: order.map((id, i) => toRow(byId.get(id)!, etas[id], i + 1, biz.timezone)),
      closed: rows.filter((r) => !isOpen({ state: r.queueState })).map((r) => toRow(r, undefined, 0, biz.timezone)),
      lateMinutes: late, sessionClosed: !!day?.closedAt,
    },
  };
}

export interface ReceptionCard {
  session: QueueSessionInfo;
  /** The token in the cabin now. */
  serving: QueueRow | null;
  /** The next three waiting tokens. */
  next: QueueRow[];
  /** Everyone still waiting (for search). */
  waiting: QueueRow[];
  lateMinutes: number;
  sessionClosed: boolean;
}

/** One card per doctor session running on `date`, each with who is in the cabin and who is next (reception home). */
export async function loadReceptionScreen(biz: QueueBusiness, date: string, scope: QueueScope = { kind: "all" }): Promise<{ cards: ReceptionCard[] }> {
  assertRealDate(date);
  const all = await prisma.tokenSession.findMany({
    where: { businessId: biz.id, isActive: true, ...sessionWhere(scope) }, include: { staff: { select: { name: true, specialisation: true, photoUrl: true } } }, orderBy: [{ startMin: "asc" }, { name: "asc" }],
  });
  const today = all.filter((s) => s.weekdays.includes(weekdayOf(date)));
  if (today.length === 0) return { cards: [] };
  const [apps, days] = await Promise.all([
    prisma.appointment.findMany({
      where: { businessId: biz.id, tokenSessionId: { in: today.map((s) => s.id) }, sessionDate: dateOnly(date), tokenNumber: { not: null } },
      include: rowInclude, orderBy: { tokenNumber: "asc" },
    }),
    prisma.sessionDay.findMany({ where: { tokenSessionId: { in: today.map((s) => s.id) }, date: dateOnly(date) }, select: { tokenSessionId: true, lateMinutes: true, closedAt: true } }),
  ]);
  const cards = today.map((s) => {
    const mine = apps.filter((a) => a.tokenSessionId === s.id);
    const rows = mine.filter(onScreen);
    const day = days.find((d) => d.tokenSessionId === s.id);
    const late = day?.lateMinutes ?? 0;
    const order = openQueue(rows.map(toItem)).map((i) => i.id);
    const etas = etasFor(order, rows, s, date, biz.timezone, late);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const open = order.map((id, i) => toRow(byId.get(id)!, etas[id], i + 1, biz.timezone));
    const serving = open.find((r) => r.state === "SERVING") ?? null;
    const waiting = open.filter((r) => r.state !== "SERVING");
    return { session: infoFor(s, mine), serving, next: waiting.slice(0, 3), waiting, lateMinutes: late, sessionClosed: !!day?.closedAt };
  });
  return { cards };
}

const STATUS_FOR: Partial<Record<QueueState, string>> = { DONE: "completed", NO_SHOW: "no-show", MOVED: "cancelled", CANCELLED: "cancelled" };

async function writePlan(tx: Tx, rows: RowWithRelations[], plan: QueuePlan, session: { startMin: number; minutesPerToken: number }, date: string, tz: string, lateMinutes = 0) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const apply = (u: ItemUpdate) => ({
    ...(u.state ? { queueState: u.state, ...(STATUS_FOR[u.state] ? { status: STATUS_FOR[u.state] } : {}) } : {}),
    ...(u.notPresentCount !== undefined ? { notPresentCount: u.notPresentCount } : {}),
    ...(u.servingStartedAt !== undefined ? { servingStartedAt: u.servingStartedAt } : {}),
  });
  // Final serving token and when it started, to recompute the open queue's ETAs.
  const finalState = (id: string) => plan.updates[id]?.state ?? stateOf({ state: byId.get(id)?.queueState ?? null });
  const servingId = plan.order.find((id) => finalState(id) === "SERVING") ?? null;
  const startedAt = servingId
    ? (plan.updates[servingId]?.servingStartedAt !== undefined ? plan.updates[servingId].servingStartedAt : byId.get(servingId)?.servingStartedAt) ?? null
    : null;
  const etas = computeEtas({ order: plan.order, servingId, sessionStart: zonedToUtc(date, session.startMin, tz), servingStartedAt: startedAt, minutesPerToken: session.minutesPerToken, lateMinutes });
  const positions = positionsFor(plan.order);

  // State changes touch at most a few rows; positions and ETAs are one batched statement.
  for (const [id, u] of Object.entries(plan.updates)) {
    const data = apply(u);
    if (Object.keys(data).length) await tx.appointment.update({ where: { id }, data });
    // Served = attended (counts toward the loyalty reward); cancelled gives a used reward back.
    if (u.state === "DONE") await recordAttended(tx, id);
    if (u.state === "CANCELLED" || u.state === "MOVED") await releaseReward(tx, id);
  }
  if (plan.order.length) {
    const ids = plan.order;
    const pos = ids.map((id) => positions[id]);
    const eta = ids.map((id) => etas[id].toISOString());
    await tx.$executeRaw`
      UPDATE "Appointment" AS a
      SET "queuePosition" = v.pos, "estimatedAt" = v.eta::timestamptz
      FROM unnest(${ids}::text[], ${pos}::int[], ${eta}::text[]) AS v(id, pos, eta)
      WHERE a.id = v.id`;
  }
  return { etas };
}

export type QueueAction = "next" | "not_present" | "not_coming" | "attend" | "skip" | "close" | "late" | "check_in";
export type CheckInValue = "NOT_ARRIVED" | "ON_THE_WAY" | "ARRIVED";

export interface QueueActionResult {
  outcome: QueuePlan["outcome"];
  /** Plain-language result for the reception screen. */
  message: string;
}

/** Run a reception action on a session's queue. */
export async function runQueueAction(
  biz: QueueBusiness,
  input: { sessionId: string; date: string; action: QueueAction; appointmentId?: string; minutes?: number; checkIn?: CheckInValue; callNext?: boolean; userId?: string },
  scope: QueueScope = { kind: "all" },
): Promise<QueueActionResult> {
  assertRealDate(input.date);
  const tz = biz.timezone;
  const now = new Date();

  const done = await prisma.$transaction(async (tx) => {
    await lock(tx, lockKey(input.sessionId, input.date));
    const session = await tx.tokenSession.findFirst({ where: { id: input.sessionId, businessId: biz.id, ...sessionWhere(scope) } });
    if (!session) throw new QueueRequestError("Session not found.", 404);
    const rows = await loadRows(tx, biz.id, session.id, input.date);
    const items = rows.map(toItem);

    const dayWhere = { tokenSessionId_date: { tokenSessionId: session.id, date: dateOnly(input.date) } };
    const day = await tx.sessionDay.findUnique({ where: dayWhere, select: { lateMinutes: true } });
    let late = day?.lateMinutes ?? 0;
    let plan: QueuePlan;
    try {
      const needId = () => { if (!input.appointmentId) throw new QueueRequestError("Choose a token."); return input.appointmentId; };
      switch (input.action) {
        case "next": plan = planNext(items, now); break;
        case "not_present": plan = planNotPresent(items, needId(), now); break;
        case "not_coming": plan = planNotComing(items, needId(), now); break;
        case "attend": plan = planAttend(items, needId(), now, { callNext: input.callNext }); break;
        case "skip": plan = planSkip(items, needId(), now); break;
        case "close": plan = planClose(items); break;
        case "late": {
          late = addLateMinutes(late, input.minutes ?? 0);
          await tx.sessionDay.upsert({ where: dayWhere, create: { tokenSessionId: session.id, date: dateOnly(input.date), lateMinutes: late }, update: { lateMinutes: late } });
          plan = { order: openQueue(items).map((i) => i.id), updates: {}, outcome: "late" };
          break;
        }
        case "check_in": {
          const id = needId();
          const item = items.find((i) => i.id === id);
          if (!item || !canCheckIn(item)) throw new QueueActionError("Only a waiting token can be checked in.");
          if (!input.checkIn) throw new QueueRequestError("Choose a check-in state.");
          await tx.appointment.update({ where: { id }, data: { checkIn: input.checkIn } });
          plan = { order: openQueue(items).map((i) => i.id), updates: {}, outcome: "checked_in", subjectId: id };
          break;
        }
      }
    } catch (e) {
      if (e instanceof QueueActionError) throw new QueueRequestError(e.message, 409);
      throw e;
    }
    if (input.action === "close") {
      await tx.sessionDay.upsert({
        where: dayWhere, create: { tokenSessionId: session.id, date: dateOnly(input.date), closedAt: now, closedByUserId: input.userId ?? null },
        update: { closedAt: now, closedByUserId: input.userId ?? null },
      });
    }

    const { etas } = await writePlan(tx, rows, plan, session, input.date, tz, late);
    const subject = plan.subjectId ? rows.find((r) => r.id === plan.subjectId) : undefined;

    // A booking closed here (missed four calls, or cancelled) keeps its Rs 10 confirmation fee, and the customer can rebook once
    // at this business without paying it again. Nothing is refunded and nothing moves to another day.
    let feeKept = false;
    if (subject && (plan.outcome === "no_show" || plan.outcome === "cancelled")) {
      feeKept = await keepConfirmationFee(tx, { businessId: biz.id, clientId: subject.clientId, appointmentId: subject.id });
    }

    // Closing the session: everyone still waiting keeps their fee and can rebook once without paying it again.
    const closedRows: { r: RowWithRelations; kept: boolean }[] = [];
    if (plan.outcome === "closed") {
      for (const id of Object.keys(plan.updates)) {
        const r = rows.find((x) => x.id === id);
        if (!r) continue;
        const kept = await keepConfirmationFee(tx, { businessId: biz.id, clientId: r.clientId, appointmentId: r.id });
        closedRows.push({ r, kept });
      }
    }

    return { plan, subject, etas, feeKept, session, rows, closedRows };
  }, BOOKING_TX_OPTIONS);

  const { plan, subject, etas, feeKept, session } = done;

  if (done.closedRows.length) await notifySessionClosed(biz, session, input.date, done.closedRows, tz);

  // Customer emails are queued after the transaction; a failed one never undoes the queue action.
  if (subject && plan.subjectId && (subject.client.email || whatsappReachable(subject.client))) {
    const full = await prisma.business.findUnique({ where: { id: biz.id }, select: { name: true, slug: true, packId: true, termsOverride: true, currency: true } });
    if (full) {
      try {
        const eta = etas[plan.subjectId] ? utcToZoned(etas[plan.subjectId], tz).time : "";
        const time = eta || minToHhmm(session.startMin);
        const staffName = session.staffId ? (await prisma.staff.findUnique({ where: { id: session.staffId }, select: { name: true } }))?.name ?? "" : `Your ${t(full, "staff")}`;
        const notice: Notice = {
          appointmentId: subject.id,
          businessId: biz.id,
          to: subject.client.email,
          whatsapp: whatsappReachable(subject.client),
          payload: {
            clientName: subject.client.name, patientName: subject.patientName ?? undefined, businessName: full.name, serviceName: subject.service.name,
            staffName, date: formatDateLabel(zonedToUtc(input.date, session.startMin, tz), tz), time,
            duration: session.minutesPerToken, price: subject.price, currency: full.currency ?? DEFAULT_CURRENCY,
            token: { number: subject.tokenNumber ?? 0, estimatedTime: eta, sessionName: session.name },
            trackUrl: trackingUrl(full.slug, subject.id) ?? undefined,
          },
        };
        if (plan.outcome === "moved_back") {
          // The key carries the miss count, so the second and third missed calls are told as well.
          await notify(queueMovedBack(notice, placeInLine(plan.order, plan.subjectId), plan.updates[subject.id]?.notPresentCount ?? subject.notPresentCount));
        } else if (plan.outcome === "no_show" || plan.outcome === "cancelled") {
          await notify(plan.outcome === "cancelled"
            ? await ownerAlert(notice, "cancelled")
            : await ownerAlert(notice, "status", { version: "no_show", statusLabel: "closed after missed calls" }));
          await notify(queueClosed(notice, {
            reason: plan.outcome === "no_show" ? "missed" : "cancelled",
            feeKept: feeKept || undefined,
            loginUrl: `${(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/account`,
          }));
        }
      } catch (e) {
        logger.error("[Queue] notification failed:", { err: e });
      }
    }
  }

  // Serving the next token completes the one before it: the same "visit completed" notices as marking it completed.
  if (plan.outcome === "advanced" && plan.subjectId) await notifyTokenVisitCompleted(plan.subjectId, biz.id);

  if (plan.outcome !== "late" && plan.outcome !== "checked_in" && plan.outcome !== "closed") await notifyComingUp(biz, session, input.date, plan, done.rows, etas, tz);

  const calledId = Object.entries(plan.updates).find(([, u]) => u.state === "SERVING")?.[0];
  const called = calledId ? done.rows.find((r) => r.id === calledId) : undefined;
  return {
    outcome: plan.outcome,
    message: describeOutcome({
      outcome: plan.outcome, token: subject?.tokenNumber ?? undefined, name: subject?.client.name,
      place: plan.subjectId ? placeInLine(plan.order, plan.subjectId) : undefined,
      called: called ? { token: called.tokenNumber ?? 0, name: called.client.name } : undefined,
      misses: subject ? (plan.updates[subject.id]?.notPresentCount ?? subject.notPresentCount) : undefined,
      feeKept: plan.outcome === "no_show" || plan.outcome === "cancelled" ? feeKept : undefined,
      emailed: !!subject?.client.email,
    }),
  };
}

/** Follow-up window in days: the business's own setting, or 14 for a clinic that has not set one. */
export const followUpDaysFor = (b: { followUpDays: number; packId: string }): number => (b.followUpDays > 0 ? b.followUpDays : b.packId === "CLINIC" ? 14 : 0);

/**
 * Can this attended token still earn a free follow-up (same doctor and service, within the window)? The visit itself is
 * booked through the existing follow-up flow; this only tells reception whether to offer it and until when.
 */
export async function followUpStatus(
  biz: QueueBusiness,
  appointmentId: string | undefined,
  scope: QueueScope = { kind: "all" },
): Promise<{ outcome: "follow_up"; eligible: boolean; until: string | null; message: string }> {
  if (!appointmentId) throw new QueueRequestError("Choose a token.");
  const a = await prisma.appointment.findFirst({
    where: { id: appointmentId, businessId: biz.id, tokenNumber: { not: null }, ...(scope.kind === "all" ? {} : { staffId: scope.kind === "staff" ? scope.staffId : "__none__" }) },
    select: { status: true, followUpOfId: true, date: true, followUp: { select: { id: true } } },
  });
  if (!a) throw new QueueRequestError("Token not found.", 404);
  const b = await prisma.business.findUnique({ where: { id: biz.id }, select: { followUpDays: true, packId: true } });
  const days = followUpDaysFor({ followUpDays: b?.followUpDays ?? 0, packId: b?.packId ?? biz.packId });
  const tz = biz.timezone;
  const offer = followUpOffer(
    { status: a.status, followUpOfId: a.followUpOfId, hasFollowUp: !!a.followUp, staffId: null, serviceId: "", localDate: utcToZoned(a.date, tz).date, patientName: "" },
    days, utcToZoned(new Date(), tz).date,
  );
  return offer
    ? { outcome: "follow_up", eligible: true, until: offer.until, message: `A free follow-up can be booked until ${offer.until}.` }
    : { outcome: "follow_up", eligible: false, until: null, message: "No free follow-up: it is off, not attended yet, already used, or past the window." };
}

/** Tell every patient still waiting that the session closed, and that their fee stays valid for one rebooking. Never fails the action. */
async function notifySessionClosed(
  biz: QueueBusiness, session: { startMin: number; minutesPerToken: number; name: string; staffId: string | null },
  date: string, rows: { r: RowWithRelations; kept: boolean }[], tz: string,
) {
  try {
    const full = await prisma.business.findUnique({ where: { id: biz.id }, select: { name: true, slug: true, currency: true } });
    if (!full) return;
    const staffName = session.staffId ? (await prisma.staff.findUnique({ where: { id: session.staffId }, select: { name: true } }))?.name ?? "" : "";
    const loginUrl = `${(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/account`;
    for (const { r, kept } of rows) {
      if (!r.client.email && !whatsappReachable(r.client)) continue;
      const notice: Notice = {
        appointmentId: r.id, businessId: biz.id, to: r.client.email, whatsapp: whatsappReachable(r.client),
        payload: {
          clientName: r.client.name, patientName: r.patientName ?? undefined, businessName: full.name, serviceName: r.service.name, staffName,
          date: formatDateLabel(zonedToUtc(date, session.startMin, tz), tz), time: minToHhmm(session.startMin), duration: session.minutesPerToken,
          price: r.price, currency: full.currency ?? DEFAULT_CURRENCY, token: { number: r.tokenNumber ?? 0, estimatedTime: "", sessionName: session.name },
        },
      };
      await notify(queueClosed(notice, { reason: "session_closed", feeKept: kept || undefined, loginUrl }));
    }
  } catch (e) {
    logger.error("[Queue] session-closed notification failed:", { err: e });
  }
}

/**
 * "Your turn is coming up" to the waiting tokens that are now `tokenNextAhead` or fewer places from the front
 * (business setting, default 3). Once per booking per move-back epoch, at most twice (lib/queueNear.ts); the
 * outbox key (event + booking + epoch) makes a repeat of the same action add nothing. Never fails the queue action.
 */
export async function notifyComingUp(
  biz: QueueBusiness,
  session: { startMin: number; minutesPerToken: number; name: string; staffId: string | null },
  date: string,
  plan: QueuePlan,
  rows: RowWithRelations[],
  etas: Record<string, Date>,
  tz: string,
) {
  try {
    if (plan.outcome === "idle" || plan.order.length < 2) return;
    const full = await prisma.business.findUnique({ where: { id: biz.id }, select: { name: true, slug: true, packId: true, termsOverride: true, currency: true, notificationPrefs: true } });
    if (!full) return;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const info: Record<string, { waiting: boolean; notPresentCount: number }> = {};
    for (const id of plan.order) {
      const r = byId.get(id);
      if (!r) continue;
      const state = plan.updates[id]?.state ?? stateOf({ state: r.queueState });
      info[id] = { waiting: state === "WAITING" && r.status === "confirmed", notPresentCount: plan.updates[id]?.notPresentCount ?? r.notPresentCount };
    }
    const decisions = planNear({ order: plan.order, n: resolvePrefs(full.notificationPrefs).customer.tokenNextAhead, info, movedBackId: plan.outcome === "moved_back" ? plan.subjectId : undefined });
    if (!decisions.length) return;
    const staffName = session.staffId ? (await prisma.staff.findUnique({ where: { id: session.staffId }, select: { name: true } }))?.name ?? "" : `Your ${t(full, "staff")}`;
    const items = decisions.flatMap((d) => {
      const r = byId.get(d.id);
      if (!r) return [];
      const eta = etas[d.id] ? utcToZoned(etas[d.id], tz).time : "";
      const notice: Notice = {
        appointmentId: r.id, businessId: biz.id, to: r.client.email, whatsapp: whatsappReachable(r.client),
        payload: {
          clientName: r.client.name, patientName: r.patientName ?? undefined, businessName: full.name, serviceName: r.service.name,
          staffName, date: formatDateLabel(zonedToUtc(date, session.startMin, tz), tz), time: eta || minToHhmm(session.startMin),
          duration: session.minutesPerToken, price: r.price, currency: full.currency ?? DEFAULT_CURRENCY,
          token: { number: r.tokenNumber ?? 0, estimatedTime: eta, sessionName: session.name },
          trackUrl: trackingUrl(full.slug, r.id) ?? undefined,
        },
      };
      const item = queueNext(notice, d.ahead, d.epoch, d.markOnly);
      return item ? [item] : [];
    });
    if (items.length) await notify(...items);
  } catch (e) {
    logger.error("[Queue] coming-up notification failed:", { err: e });
  }
}

/** Reception adds a customer who walked in: name + phone, no email needed, no fee, last in the queue. */
export async function addWalkIn(
  biz: QueueBusiness & { plan: string; planStatus: string; trialEndsAt: Date | null },
  input: { sessionId: string; date: string; name: string; phone: string; serviceId?: string; whatsappConsent?: boolean; consentBy?: string },
  scope: QueueScope = { kind: "all" },
): Promise<{ tokenNumber: number; etaTime: string }> {
  assertRealDate(input.date);
  const tz = biz.timezone;

  // Reads and the client lookup happen before the transaction so it stays short (each query is a
  // network round trip to the database).
  const [limits, session] = await Promise.all([
    getEffectiveLimits(biz),
    prisma.tokenSession.findFirst({ where: { id: input.sessionId, businessId: biz.id, isActive: true, ...sessionWhere(scope) } }),
  ]);
  if (!session) throw new QueueRequestError("Session not found.", 404);
  if (!session.weekdays.includes(weekdayOf(input.date))) throw new QueueRequestError("That session does not run on this date.");
  const service = await prisma.service.findFirst({
    where: {
      businessId: biz.id, isActive: true, ...(input.serviceId ? { id: input.serviceId } : {}),
      ...(session.staffId ? { staff: { some: { staffId: session.staffId } } } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
  if (!service) throw new QueueRequestError("No service available for this session.");
  const client = await findOrCreateClient(prisma, biz.id, { name: input.name, phone: input.phone }, tz, { trusted: true });
  // Desk consent: the customer said yes at the counter. Same gate as the booking form (WhatsApp connected, plan allows),
  // and it records who asked and when. Never opts anyone in silently.
  if (input.whatsappConsent && input.consentBy) {
    try {
      if (await whatsappOffered(biz.id)) await recordWhatsAppConsent(prisma, client, input.phone, tz, "DESK", new Date(), input.consentBy);
    } catch (err) {
      logger.error("[WhatsApp] desk consent not recorded:", { err });
    }
  }
  const monthStart = startOfBusinessMonth(tz);

  try {
    const result = await prisma.$transaction(async (tx) => {
      await lock(tx, lockKey(session.id, input.date));
      await assertMonthlyHeadroom(tx, biz.id, limits.maxMonthlyAppointments, monthStart);
      const rows = await loadRows(tx, biz.id, session.id, input.date);
      const last = await tx.appointment.aggregate({ where: { tokenSessionId: session.id, sessionDate: dateOnly(input.date) }, _max: { tokenNumber: true } });
      const openIds = openQueue(rows.map(toItem)).map((i) => i.id);
      const plan = planWalkIn(last._max.tokenNumber ?? 0, openIds.map((_, i) => i + 1));
      const lateMin = (await tx.sessionDay.findUnique({ where: { tokenSessionId_date: { tokenSessionId: session.id, date: dateOnly(input.date) } }, select: { lateMinutes: true } }))?.lateMinutes ?? 0;
      const estimatedAt = etasFor([...openIds, "new"], rows, session, input.date, tz, lateMin)["new"];

      await tx.appointment.create({
        data: {
          businessId: biz.id, clientId: client.id, staffId: session.staffId, serviceId: service.id,
          date: estimatedAt, endAt: new Date(estimatedAt.getTime() + session.minutesPerToken * 60_000),
          duration: session.minutesPerToken, price: service.price, status: "confirmed", paymentStatus: "unpaid", paymentMode: "postpaid",
          source: "WALK_IN", tokenSessionId: session.id, sessionDate: dateOnly(input.date), tokenNumber: plan.tokenNumber,
          queuePosition: plan.position, estimatedAt,
        },
      });
      return { tokenNumber: plan.tokenNumber, estimatedAt };
    }, BOOKING_TX_OPTIONS);

    await prisma.client.update({ where: { id: client.id }, data: { totalAppointments: { increment: 1 }, lastVisit: result.estimatedAt } });
    return { tokenNumber: result.tokenNumber, etaTime: utcToZoned(result.estimatedAt, tz).time };
  } catch (e) {
    if (e instanceof LimitReachedError) throw new QueueRequestError("Your plan's monthly appointment limit has been reached.", 402);
    throw e;
  }
}
