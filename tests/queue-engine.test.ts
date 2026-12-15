import { describe, it, expect } from "vitest";
import {
  LATE_STEPS, MAX_LATE_MINUTES, QueueActionError, addLateMinutes, bookingClosed, canCheckIn, computeEtas, describeOutcome, openQueue, planAttend,
  planClose, planNext, planNotPresent, planSkip, stateOf, type ItemUpdate, type QueueItem, type QueuePlan,
} from "@/lib/queue";
import { assignToken, onlineBookingClosed, onlineCapacity, tokensLeft } from "@/lib/tokens";

const NOW = new Date("2026-12-15T04:00:00Z");
const mk = (n: number, state: QueueItem["state"] = null, extra: Partial<QueueItem> = {}): QueueItem => ({ id: `t${n}`, tokenNumber: n, position: null, state, notPresentCount: 0, carriedFromId: null, ...extra });
const queue = (n: number, serving = 1): QueueItem[] => Array.from({ length: n }, (_, i) => mk(i + 1, i + 1 === serving ? "SERVING" : null));

/** Apply a plan to the items the way the DB layer does: states from updates, positions from the open order. */
function apply(items: QueueItem[], plan: QueuePlan): QueueItem[] {
  return items.map((i) => {
    const u: ItemUpdate | undefined = plan.updates[i.id];
    const idx = plan.order.indexOf(i.id);
    return { ...i, state: u?.state ?? i.state, notPresentCount: u?.notPresentCount ?? i.notPresentCount, position: idx >= 0 ? idx + 1 : i.position };
  });
}
const openIds = (items: QueueItem[]) => openQueue(items).map((i) => i.id);

describe("attend", () => {
  it("finishes the serving token and calls the next by default", () => {
    const p = planAttend(queue(3), "t1", NOW);
    expect(p.updates.t1.state).toBe("DONE");
    expect(p.updates.t2.state).toBe("SERVING");
    expect(p.order).toEqual(["t2", "t3"]);
    expect(p.outcome).toBe("advanced");
  });
  it("can leave the queue quiet (callNext false)", () => {
    const p = planAttend(queue(3), "t1", NOW, { callNext: false });
    expect(p.updates.t2).toBeUndefined();
    expect(p.order).toEqual(["t2", "t3"]);
  });
  it("refuses a token that is not being served, and a repeat is refused (idempotent)", () => {
    expect(() => planAttend(queue(3), "t2", NOW)).toThrow(QueueActionError);
    const after = apply(queue(3), planAttend(queue(3), "t1", NOW));
    expect(() => planAttend(after, "t1", NOW)).toThrow(QueueActionError);
  });
});

describe("skip", () => {
  it("moves a waiting token back one place with no strike", () => {
    const p = planSkip(queue(4), "t2", NOW);
    expect(p.order).toEqual(["t1", "t3", "t2", "t4"]);
    expect(p.updates).toEqual({});
    expect(p.outcome).toBe("skipped");
  });
  it("moving the serving token back calls the next one, with no missed call counted", () => {
    const p = planSkip(queue(3), "t1", NOW);
    expect(p.order).toEqual(["t2", "t1", "t3"]);
    expect(p.updates.t1).toMatchObject({ state: "WAITING", servingStartedAt: null });
    expect(p.updates.t1.notPresentCount).toBeUndefined();
    expect(p.updates.t2.state).toBe("SERVING");
  });
  it("does nothing when nobody is behind", () => {
    expect(planSkip(queue(1), "t1", NOW).outcome).toBe("idle");
  });
  it("never reaches the 4-call close however often it is pressed", () => {
    let items = queue(2);
    for (let i = 0; i < 10; i++) items = apply(items, planSkip(items, openIds(items)[0], NOW));
    expect(items.every((i) => i.notPresentCount === 0 && stateOf(i) !== "NO_SHOW")).toBe(true);
  });
});

describe("close session", () => {
  it("closes waiting tokens, leaves the serving one, and is idempotent", () => {
    const p = planClose(queue(4));
    expect(Object.keys(p.updates).sort()).toEqual(["t2", "t3", "t4"]);
    expect(Object.values(p.updates).every((u) => u.state === "MOVED")).toBe(true);
    expect(p.order).toEqual(["t1"]);
    expect(p.outcome).toBe("closed");
    const again = planClose(apply(queue(4), p));
    expect(again.outcome).toBe("idle");
    expect(again.updates).toEqual({});
  });
  it("an empty queue closes quietly", () => {
    expect(planClose([]).outcome).toBe("idle");
  });
});

describe("running late and ETAs", () => {
  const start = new Date("2026-12-15T04:30:00Z");
  const base = { order: ["a", "b", "c"], servingId: null as string | null, sessionStart: start, servingStartedAt: null, minutesPerToken: 10 };
  it("adds the offset to every waiting patient", () => {
    const on = computeEtas(base);
    const late = computeEtas({ ...base, lateMinutes: 30 });
    for (const id of base.order) expect(late[id].getTime() - on[id].getTime()).toBe(30 * 60_000);
  });
  it("is unchanged with no offset", () => {
    expect(computeEtas({ ...base, lateMinutes: 0 })).toEqual(computeEtas(base));
  });
  it("does not move a token already being served, and counts from when it started once past the late start", () => {
    const started = new Date("2026-12-15T05:00:00Z");
    const e = computeEtas({ ...base, servingId: "a", servingStartedAt: started, lateMinutes: 15 });
    expect(e.a).toEqual(started);
    expect(e.b.getTime()).toBe(started.getTime() + 10 * 60_000);
  });
  it("accepts only +15 and +30 and caps the total", () => {
    expect(addLateMinutes(0, 15)).toBe(15);
    expect(addLateMinutes(15, 30)).toBe(45);
    expect(() => addLateMinutes(0, 20)).toThrow(QueueActionError);
    let m = 0;
    for (let i = 0; i < 20; i++) m = addLateMinutes(m, LATE_STEPS[1]);
    expect(m).toBe(MAX_LATE_MINUTES);
  });
});

describe("check-in, booking window, max tokens", () => {
  it("only a waiting token can be checked in", () => {
    expect(canCheckIn(mk(1))).toBe(true);
    expect(canCheckIn(mk(1, "SERVING"))).toBe(false);
    expect(canCheckIn(mk(1, "DONE"))).toBe(false);
  });
  it("maxTokens lowers what online booking can take, never raises it", () => {
    const s = { startMin: 540, endMin: 660, minutesPerToken: 10 };
    expect(onlineCapacity(s)).toBe(12);
    expect(onlineCapacity({ ...s, maxTokens: 5 })).toBe(5);
    expect(onlineCapacity({ ...s, maxTokens: 99 })).toBe(12);
    expect(assignToken({ ...s, maxTokens: 5 }, 4)?.number).toBe(5);
    expect(assignToken({ ...s, maxTokens: 5 }, 5)).toBeNull();
    expect(tokensLeft({ ...s, maxTokens: 5 }, 3)).toBe(2);
    expect(assignToken(s, 11)?.number).toBe(12);
  });
  it("booking closes bookingClosesMin before the session starts", () => {
    const startUtc = new Date("2026-12-15T04:30:00Z");
    expect(onlineBookingClosed({ bookingClosesMin: null }, startUtc, NOW)).toBe(false);
    expect(onlineBookingClosed({ bookingClosesMin: 30 }, startUtc, new Date("2026-12-15T03:59:59Z"))).toBe(false);
    expect(onlineBookingClosed({ bookingClosesMin: 30 }, startUtc, new Date("2026-12-15T04:00:00Z"))).toBe(true);
    expect(bookingClosed({ now: NOW, sessionStart: startUtc, bookingClosesMin: 30 })).toBe(true);
  });
  it("describes the new outcomes", () => {
    expect(describeOutcome({ outcome: "skipped", token: 2 })).toContain("moved back one place");
    expect(describeOutcome({ outcome: "closed" })).toContain("closed");
  });
});

describe("order invariants over random action sequences", () => {
  it("never loses or duplicates a token, and at most one is serving", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 200; run++) {
      let items = queue(1 + rnd(8), 0);
      const all = items.map((i) => i.id).sort();
      for (let step = 0; step < 40; step++) {
        const open = openQueue(items);
        const pick = open.length ? open[rnd(open.length)].id : "none";
        try {
          const kind = rnd(6);
          const plan =
            kind === 0 ? planNext(items, NOW) : kind === 1 ? planAttend(items, pick, NOW, { callNext: rnd(2) === 0 }) : kind === 2 ? planSkip(items, pick, NOW)
            : kind === 3 ? planNotPresent(items, pick, NOW) : kind === 4 ? planClose(items) : planNext(items, NOW);
          items = apply(items, plan);
        } catch (e) {
          if (!(e instanceof QueueActionError)) throw e;
        }
        expect(items.map((i) => i.id).sort()).toEqual(all);
        const open2 = openQueue(items);
        expect(new Set(open2.map((i) => i.id)).size).toBe(open2.length);
        expect(open2.filter((i) => stateOf(i) === "SERVING").length).toBeLessThanOrEqual(1);
      }
    }
  });
  it("two devices pressing Next one after the other (the lock serialises them) serve two different tokens", () => {
    let items = queue(4);
    const first = planNext(items, NOW); items = apply(items, first);
    const second = planNext(items, NOW); items = apply(items, second);
    expect(items.filter((i) => stateOf(i) === "DONE").map((i) => i.id)).toEqual(["t1", "t2"]);
    expect(items.find((i) => stateOf(i) === "SERVING")?.id).toBe("t3");
  });
});
