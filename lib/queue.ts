// Token queue rules (pure): Next, Not present, Not coming, walk-ins, ETAs.
// Rules: docs/steps-3-5-design.md "Queue actions". The DB layer (lib/queueDb.ts) applies the plans.

export type QueueState = "WAITING" | "SERVING" | "DONE" | "NO_SHOW" | "MOVED" | "CANCELLED";

export interface QueueItem {
  id: string;
  tokenNumber: number;
  /** Order in the open queue (null until the first queue action: the token number is the order). */
  position: number | null;
  state: QueueState | null;
  notPresentCount: number;
  /** Set when this booking is itself a carry-over from an earlier day. */
  carriedFromId: string | null;
}

export const stateOf = (i: Pick<QueueItem, "state">): QueueState => i.state ?? "WAITING";
export const isOpen = (i: Pick<QueueItem, "state">) => stateOf(i) === "WAITING" || stateOf(i) === "SERVING";

/** Open tokens in queue order; the one being served is always first. */
export function openQueue<T extends QueueItem>(items: T[]): T[] {
  return items
    .filter(isOpen)
    .sort((a, b) => {
      const sa = stateOf(a) === "SERVING" ? 0 : 1;
      const sb = stateOf(b) === "SERVING" ? 0 : 1;
      return sa - sb || (a.position ?? a.tokenNumber) - (b.position ?? b.tokenNumber) || a.tokenNumber - b.tokenNumber;
    });
}

/**
 * Moves `id` back by `by` places. With fewer than `by` tokens behind it, it goes to the end.
 * [A,B,C,D] move A back 2 -> [B,C,A,D]; [A,B,C] -> [B,C,A].
 */
export function moveBack(order: string[], id: string, by = 2): string[] {
  const idx = order.indexOf(id);
  if (idx === -1) return order;
  const rest = order.filter((x) => x !== id);
  const behind = order.length - 1 - idx;
  const at = behind < by ? rest.length : idx + by;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** 1-based place in the open queue (people ahead + 1). */
export function placeInLine(order: string[], id: string): number {
  return order.indexOf(id) + 1;
}

export interface ItemUpdate {
  state?: QueueState;
  notPresentCount?: number;
  /** Time the token started being served (null clears it). */
  servingStartedAt?: Date | null;
}

export interface QueuePlan {
  /** Open queue after the action, head first. */
  order: string[];
  updates: Record<string, ItemUpdate>;
  outcome: "advanced" | "moved_back" | "no_show" | "cancelled" | "idle" | "skipped" | "closed" | "late" | "checked_in";
  /** The token the action was about, when there is one. */
  subjectId?: string;
}

export class QueueActionError extends Error {}

/** Promote the head of the queue to SERVING when nobody is being served. */
function promoteHead(order: string[], updates: Record<string, ItemUpdate>, now: Date): void {
  const head = order[0];
  if (head) updates[head] = { ...updates[head], state: "SERVING", servingStartedAt: now };
}

/** Next: the current token is DONE, the next waiting token starts being served. */
export function planNext(items: QueueItem[], now: Date): QueuePlan {
  const open = openQueue(items);
  const serving = open.find((i) => stateOf(i) === "SERVING");
  const updates: Record<string, ItemUpdate> = {};
  if (serving) updates[serving.id] = { state: "DONE" };
  const remaining = open.filter((i) => i.id !== serving?.id);
  const next = remaining[0];
  if (next) updates[next.id] = { state: "SERVING", servingStartedAt: now };
  if (!serving && !next) return { order: [], updates, outcome: "idle" };
  return { order: remaining.map((i) => i.id), updates, outcome: "advanced", subjectId: serving?.id };
}

/**
 * Attend: the doctor finished with the token being served (DONE). With `callNext` the next waiting token is
 * called at once; without it the queue stays quiet until someone presses Send in next.
 */
export function planAttend(items: QueueItem[], id: string, now: Date, opts: { callNext?: boolean } = {}): QueuePlan {
  const open = openQueue(items);
  const item = open.find((i) => i.id === id);
  if (!item || stateOf(item) !== "SERVING") throw new QueueActionError("Only the token being served can be marked attended.");
  const updates: Record<string, ItemUpdate> = { [id]: { state: "DONE" } };
  const order = open.filter((i) => i.id !== id).map((i) => i.id);
  if (opts.callNext !== false) promoteHead(order, updates, now);
  return { order, updates, outcome: "advanced", subjectId: id };
}

/**
 * Skip: move the token one place back with no strike (it is not counted as a missed call). A token being
 * served goes back to WAITING and whoever is now first is called. Nothing to do when nobody is behind it.
 */
export function planSkip(items: QueueItem[], id: string, now: Date): QueuePlan {
  const open = openQueue(items);
  const item = open.find((i) => i.id === id);
  if (!item) throw new QueueActionError("That token is not in the queue.");
  const ids = open.map((i) => i.id);
  if (ids.length < 2) return { order: ids, updates: {}, outcome: "idle", subjectId: id };
  const order = moveBack(ids, id, 1);
  const updates: Record<string, ItemUpdate> = {};
  if (stateOf(item) === "SERVING") {
    updates[id] = { state: "WAITING", servingStartedAt: null };
    updates[order[0]] = { state: "SERVING", servingStartedAt: now };
  }
  return { order, updates, outcome: "skipped", subjectId: id };
}

/** Close session: every token still WAITING is closed (MOVED); the one being served is left to finish. */
export function planClose(items: QueueItem[]): QueuePlan {
  const open = openQueue(items);
  const updates: Record<string, ItemUpdate> = {};
  for (const i of open) if (stateOf(i) === "WAITING") updates[i.id] = { state: "MOVED" };
  const order = open.filter((i) => stateOf(i) === "SERVING").map((i) => i.id);
  return { order, updates, outcome: Object.keys(updates).length ? "closed" : "idle" };
}

/** Longest total delay the doctor can announce for one session day. */
export const MAX_LATE_MINUTES = 240;
export const LATE_STEPS = [15, 30] as const;

/** Running late: add 15 or 30 minutes to what is announced (it can be pressed again, up to the cap). */
export function addLateMinutes(current: number, by: number): number {
  if (!(LATE_STEPS as readonly number[]).includes(by)) throw new QueueActionError("Choose +15 or +30 minutes.");
  return Math.min(MAX_LATE_MINUTES, Math.max(0, current) + by);
}

/** Check-in is allowed only for a token that is still in the queue. */
export function canCheckIn(item: Pick<QueueItem, "state">): boolean {
  return stateOf(item) === "WAITING";
}

/** Booking window: a session stops taking online bookings `bookingClosesMin` minutes before it starts. */
export function bookingClosed(p: { now: Date; sessionStart: Date; bookingClosesMin: number | null }): boolean {
  return p.bookingClosesMin != null && p.now.getTime() >= p.sessionStart.getTime() - p.bookingClosesMin * 60_000;
}

/** Calls a token gets before the booking is closed as missed. */
export const MAX_CALLS = 4;

/**
 * Not present: the token being served did not show up. Misses 1 and 2 move it back 2 places, miss 3
 * moves it to the end of the queue, miss 4 closes the booking as missed (NO_SHOW). The next token is
 * called each time. Nothing moves to another day; a closed booking keeps its Rs 10 fee and the customer can rebook once without paying it again.
 */
export function planNotPresent(items: QueueItem[], id: string, now: Date): QueuePlan {
  const open = openQueue(items);
  const item = open.find((i) => i.id === id);
  if (!item || stateOf(item) !== "SERVING") throw new QueueActionError("Only the token being served can be marked not present.");
  const misses = item.notPresentCount + 1;
  const updates: Record<string, ItemUpdate> = {};

  if (misses >= MAX_CALLS) {
    updates[id] = { state: "NO_SHOW", notPresentCount: misses };
    const order = open.filter((i) => i.id !== id).map((i) => i.id);
    promoteHead(order, updates, now);
    return { order, updates, outcome: "no_show", subjectId: id };
  }
  updates[id] = { state: "WAITING", notPresentCount: misses, servingStartedAt: null };
  const ids = open.map((i) => i.id);
  // Misses 1 and 2: back two places. Miss 3: to the end, behind everyone booked so far.
  const order = misses === MAX_CALLS - 1 ? [...ids.filter((x) => x !== id), id] : moveBack(ids, id, 2);
  // The token that moved back must not stay at the head; call whoever is now first.
  if (order[0] !== id) updates[order[0]] = { state: "SERVING", servingStartedAt: now };
  return { order, updates, outcome: "moved_back", subjectId: id };
}

/** Not coming: the customer cancels. The booking closes; the Rs 10 fee is kept and valid for one rebooking. */
export function planNotComing(items: QueueItem[], id: string, now: Date): QueuePlan {
  const open = openQueue(items);
  const item = open.find((i) => i.id === id);
  if (!item) throw new QueueActionError("That token is not in the queue.");
  const updates: Record<string, ItemUpdate> = { [id]: { state: "CANCELLED" } };
  const order = open.filter((i) => i.id !== id).map((i) => i.id);
  if (stateOf(item) === "SERVING") promoteHead(order, updates, now);
  return { order, updates, outcome: "cancelled", subjectId: id };
}

/** Walk-in: next token number and the last place in the queue. No fee, no capacity limit (reception decides). */
export function planWalkIn(lastTokenNumber: number, openPositions: number[]): { tokenNumber: number; position: number } {
  return { tokenNumber: lastTokenNumber + 1, position: Math.max(0, ...openPositions) + 1 };
}

/** Open queue positions 1..n in order. */
export function positionsFor(order: string[]): Record<string, number> {
  return Object.fromEntries(order.map((id, i) => [id, i + 1]));
}

/**
 * ETAs for the open queue: max(session start, time the current token started) + k x minutes, where
 * k counts the tokens ahead of it (the token being served counts as one).
 */
export function computeEtas(p: {
  /** Open queue, head first. */
  order: string[];
  servingId: string | null;
  sessionStart: Date;
  servingStartedAt: Date | null;
  minutesPerToken: number;
  /** Minutes the doctor announced they are running late (SessionDay.lateMinutes): the session start moves back by this much. */
  lateMinutes?: number;
}): Record<string, Date> {
  const start = p.sessionStart.getTime() + Math.max(0, p.lateMinutes ?? 0) * 60_000;
  const base = Math.max(start, p.servingStartedAt?.getTime() ?? start);
  const out: Record<string, Date> = {};
  let k = p.servingId ? 1 : 0;
  for (const id of p.order) {
    if (id === p.servingId) {
      out[id] = new Date(p.servingStartedAt ?? start);
      continue;
    }
    out[id] = new Date(base + k * p.minutesPerToken * 60_000);
    k++;
  }
  return out;
}

export interface OutcomeFacts {
  outcome: QueuePlan["outcome"];
  token?: number;
  name?: string;
  /** This was the customer's Nth missed call (1 to 4). */
  misses?: number;
  /** Place in line after "Not present" moved the token back (1 = next up). */
  place?: number;
  /** The token now being served after the action. */
  called?: { token: number; name: string };
  /** The Rs 10 confirmation fee was kept (cancelled or not attended): the customer can rebook once without paying it again. */
  feeKept?: boolean;
  /** Whether the customer has an email on file (so one was sent). */
  emailed?: boolean;
}

/** Plain-language result of a queue action, shown on the reception screen. */
export function describeOutcome(f: OutcomeFacts): string {
  const who = f.token !== undefined ? `Token ${f.token}${f.name ? ` (${f.name})` : ""}` : "This token";
  const calling = f.called ? ` Now serving token ${f.called.token} (${f.called.name}).` : "";
  const mail = (sent: string, none: string) => (f.emailed ? ` ${sent}` : ` ${none}`);
  const wallet = f.feeKept ? " The Rs 10 confirmation fee is kept, and they can rebook once without paying it again." : "";
  switch (f.outcome) {
    case "advanced":
      return `${who} is done.${calling || " No one else is waiting."}`;
    case "moved_back": {
      const where = f.misses === MAX_CALLS - 1 ? "the end of the line" : `place ${f.place ?? "?"} in line`;
      return `${who} was not here when called (missed call ${f.misses ?? "?"} of ${MAX_CALLS}), so it moved to ${where}.${calling}${mail("They were emailed.", "No email on file, so tell them yourself.")}`;
    }
    case "no_show":
      return `${who} closed: not present after being called ${MAX_CALLS} times.${wallet}${calling}${mail("They were emailed how to book another date.", "No email on file, so tell them yourself.")}`;
    case "cancelled":
      return `${who} cancelled.${wallet}${calling}${mail("They were emailed how to book another date.", "No email on file, so tell them yourself.")}`;
    case "skipped":
      return `${who} moved back one place.${calling}`;
    case "closed":
      return "The session is closed. Everyone still waiting was told and can rebook once without paying the fee again.";
    case "checked_in":
      return `${who} is marked as arrived.`;
    case "late":
      return "Waiting patients now see the new time.";
    default:
      return "No one is waiting.";
  }
}
