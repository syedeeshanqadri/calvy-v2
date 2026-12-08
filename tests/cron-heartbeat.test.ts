// Cron monitoring (lib/cronHeartbeat.ts): heartbeat on each successful run, "ok"/"stale" health, the stale alert (after more than 10 stale
// minutes, at most once an hour, one email across servers), one recovery email, the admin panel and the delivery-log count.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { ALERT_EVERY_MS, cronCounts, cronHealth, cronStatus, cronWatchdogTick, recordCronRun, staleAlertDue, watchdogEnabled, KEEP_RUNS_MS } from "@/lib/cronHeartbeat";
import { CronPanel } from "@/components/admin/CronPanel";
import { retryingWhere } from "@/lib/notifications/log";

const MIN = 60_000;
const T0 = new Date("2026-12-08T12:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

type Mon = { job: string; lastSuccessAt: Date | null; lastAlertAt: Date | null; alertingSince: Date | null };
const same = (a: Date | null | undefined, b: Date | null | undefined) => (a ?? null)?.getTime() === (b ?? null)?.getTime();
function fakeDb(initial?: Partial<Mon>) {
  const state = { mon: initial ? ({ job: "notifications", lastSuccessAt: null, lastAlertAt: null, alertingSince: null, ...initial } as Mon) : null, runs: [] as { finishedAt: Date; counts: unknown }[], pruned: 0 };
  const db = {
    state,
    cronRun: {
      create: vi.fn(async ({ data }: { data: { finishedAt: Date; counts: unknown } }) => { state.runs.push(data); return data; }),
      deleteMany: vi.fn(async ({ where }: { where: { finishedAt: { lt: Date } } }) => { const before = state.runs.length; state.runs = state.runs.filter((r) => r.finishedAt >= where.finishedAt.lt); state.pruned += before - state.runs.length; return { count: before - state.runs.length }; }),
    },
    cronMonitor: {
      findUnique: vi.fn(async () => (state.mon ? { ...state.mon } : null)),
      upsert: vi.fn(async ({ create, update }: { create: Partial<Mon>; update: Partial<Mon> }) => {
        state.mon = state.mon ? { ...state.mon, ...update } : ({ job: "notifications", lastSuccessAt: null, lastAlertAt: null, alertingSince: null, ...create } as Mon);
        return state.mon;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Mon> }) => {
        const m = state.mon;
        if (!m) return { count: 0 };
        if ("alertingSince" in where && !same(m.alertingSince, where.alertingSince as Date)) return { count: 0 };
        if ("lastSuccessAt" in where && !same(m.lastSuccessAt, where.lastSuccessAt as Date | null)) return { count: 0 };
        if ("OR" in where) {
          const lte = ((where.OR as Record<string, unknown>[])[1].lastAlertAt as { lte: Date }).lte;
          if (m.lastAlertAt && m.lastAlertAt > lte) return { count: 0 };
        }
        Object.assign(m, data);
        return { count: 1 };
      }),
    },
  };
  return db;
}
const titles = () => notify.mock.calls.map((c) => c[0].payload.title as string);

beforeEach(() => vi.clearAllMocks());

describe("status: ok or stale", () => {
  it("stale when there is no successful run in 10 minutes (or none at all)", () => {
    expect(cronStatus(at(-9 * MIN), T0)).toBe("ok");
    expect(cronStatus(at(-10 * MIN), T0)).toBe("stale");
    expect(cronStatus(null, T0)).toBe("stale");
  });
  it("/api/health stays public and minimal: it adds only cron ok/stale", async () => {
    expect(await cronHealth(fakeDb({ lastSuccessAt: at(-2 * MIN) }) as never, T0)).toBe("ok");
    expect(await cronHealth(fakeDb({ lastSuccessAt: at(-30 * MIN) }) as never, T0)).toBe("stale");
    expect(await cronHealth(fakeDb() as never, T0)).toBe("stale");
    const src = readFileSync("app/api/health/route.ts", "utf8");
    expect(src).toContain('NextResponse.json({ status: "ok", db: "up", cron, rateLimit');
    expect(src).not.toMatch(/lastSuccessAt|cronOverview|cronRun/);
  });
});

describe("heartbeat on each successful run", () => {
  it("records a run with its per-step counts (not the ok flag), updates the last success and prunes runs older than 7 days", async () => {
    const db = fakeDb();
    db.state.runs.push({ finishedAt: at(-KEEP_RUNS_MS - MIN), counts: {} });
    await recordCronRun(db as never, "notifications", at(-3000), cronCounts({ ok: true, remindersQueued: 2, sent: 5, verifyExpiry: { skipped: "not production" } }), T0);
    expect(db.state.runs).toHaveLength(1);
    expect(db.state.runs[0].counts).toEqual({ remindersQueued: 2, sent: 5, verifyExpiry: { skipped: "not production" } });
    expect(db.state.mon?.lastSuccessAt).toEqual(T0);
    expect(db.state.pruned).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });
  it("the cron route records it after the steps, and a heartbeat failure never fails the run", () => {
    const src = readFileSync("app/api/cron/notifications/route.ts", "utf8");
    expect(src).toMatch(/await recordCronRun\(prisma, NOTIFICATIONS_JOB, startedAt, cronCounts\(reply\)\)\.catch\(/);
    expect(src.indexOf("recordCronRun(")).toBeGreaterThan(src.indexOf("runOutbox()"));
  });
});

describe("stale alert to team@calvy.io", () => {
  it("only after more than 10 stale minutes (20 since the last success), then at most once an hour; a fresh server waits from its start", () => {
    const m = { lastSuccessAt: T0, lastAlertAt: null };
    expect(staleAlertDue(m, at(-60 * MIN), at(20 * MIN))).toBe(false);
    expect(staleAlertDue(m, at(-60 * MIN), at(20 * MIN + 1000))).toBe(true);
    expect(staleAlertDue({ ...m, lastAlertAt: at(21 * MIN) }, at(-60 * MIN), at(21 * MIN + ALERT_EVERY_MS - 1000))).toBe(false);
    expect(staleAlertDue({ ...m, lastAlertAt: at(21 * MIN) }, at(-60 * MIN), at(21 * MIN + ALERT_EVERY_MS))).toBe(true);
    expect(staleAlertDue(null, T0, at(15 * MIN))).toBe(false);
    expect(staleAlertDue(null, T0, at(21 * MIN))).toBe(true);
  });
  it("timeline: cron stops, the watchdog ticks every minute for 3 hours: 3 alerts; then it recovers: exactly one recovery email", async () => {
    const db = fakeDb({ lastSuccessAt: T0 });
    for (let t = MIN; t <= 180 * MIN; t += MIN) await cronWatchdogTick(db as never, at(-60 * MIN), at(t));
    expect(titles()).toHaveLength(3);
    expect(titles()[0]).toMatch(/^Cron stale: the notifications cron has not run successfully for 21 min$/);
    expect(notify.mock.calls[0][0]).toMatchObject({ recipient: "team@calvy.io", audience: "PLATFORM", template: "form_notification" });
    expect(notify.mock.calls.map((c) => c[0].version)).toEqual([at(21 * MIN), at(81 * MIN), at(141 * MIN)].map((d) => String(d.getTime())));

    await recordCronRun(db as never, "notifications", at(181 * MIN - 2000), {}, at(181 * MIN));
    await recordCronRun(db as never, "notifications", at(183 * MIN - 2000), {}, at(183 * MIN));
    expect(titles().slice(3)).toEqual(["Recovered: the notifications cron is running again"]);
    expect(notify.mock.calls[3][0].payload.fields["Down for about"]).toBe("181 min");

    for (let t = 184 * MIN; t <= 200 * MIN; t += MIN) await cronWatchdogTick(db as never, at(-60 * MIN), at(t));
    expect(titles()).toHaveLength(4); // healthy again: nothing more
  });
  it("two servers ticking at the same moment send one alert", async () => {
    const db = fakeDb({ lastSuccessAt: T0 });
    const r = await Promise.all([cronWatchdogTick(db as never, at(-60 * MIN), at(25 * MIN)), cronWatchdogTick(db as never, at(-60 * MIN), at(25 * MIN))]);
    expect(r.filter((x) => x === "alerted")).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it("a run that lands between the read and the claim wins: no alert", async () => {
    const db = fakeDb({ lastSuccessAt: T0 });
    // The watchdog reads a stale snapshot, but a run has landed by the time it claims the alert slot.
    db.cronMonitor.findUnique.mockImplementationOnce(async () => ({ job: "notifications", lastSuccessAt: T0, lastAlertAt: null, alertingSince: null }));
    db.state.mon!.lastSuccessAt = at(24 * MIN);
    expect(await cronWatchdogTick(db as never, at(-60 * MIN), at(25 * MIN))).toBe("waiting");
    expect(notify).not.toHaveBeenCalled();
  });
  it("the watchdog runs only where crons run: production with CRON_ENABLED (never Vercel staging, dev or CI)", () => {
    expect(watchdogEnabled({ NODE_ENV: "production", CRON_ENABLED: "true" })).toBe(true);
    expect(watchdogEnabled({ NODE_ENV: "production", CRON_ENABLED: "1" })).toBe(true);
    expect(watchdogEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(watchdogEnabled({ NODE_ENV: "production", CRON_ENABLED: "false" })).toBe(false);
    expect(watchdogEnabled({ NODE_ENV: "development", CRON_ENABLED: "true" })).toBe(false);
    expect(readFileSync("instrumentation.ts", "utf8")).toMatch(/if \(watchdogEnabled\(\)\) \{[\s\S]*startCronWatchdog\(prisma\)/);
  });
});

describe("admin screens", () => {
  const runs = [
    { id: "r2", startedAt: at(-3000), finishedAt: T0, durationMs: 3000, counts: { remindersQueued: 2, onboardingReminders: -1, verifyExpiry: { started: 0, reminded: 1 } } },
    { id: "r1", startedAt: at(-2 * MIN - 2000), finishedAt: at(-2 * MIN), durationMs: 2000, counts: { remindersQueued: 0, onboardingReminders: 0, verifyExpiry: null } },
  ];
  it("Overview: last run time, the runs with per-step counts (a failed step in red), no banner when ok", () => {
    const html = renderToStaticMarkup(createElement(CronPanel, { status: "ok", lastSuccessAt: T0, runs, now: at(MIN) }));
    expect(html).toContain("Last successful run: <b>12-08 12:00 UTC · 1 min ago</b>");
    expect(html).toContain(">remindersQueued<");
    expect(html).toContain('<span class="text-red-700 font-semibold">failed</span>');
    expect(html).toContain("started 0 · reminded 1");
    expect(html).not.toContain("Cron stale");
  });
  it('Overview: a red "Cron stale" banner when stale', () => {
    const html = renderToStaticMarkup(createElement(CronPanel, { status: "stale", lastSuccessAt: at(-45 * MIN), runs: [], now: T0 }));
    expect(html).toContain('data-testid="cron-stale"');
    expect(html).toContain("Cron stale");
    expect(html).toContain("45 min ago");
    expect(readFileSync("app/admin/page.tsx", "utf8")).toContain("cronOverview(prisma)");
  });
  it("Delivery log: a red failed / retrying count (retrying = pending or sending after a failed attempt)", () => {
    expect(retryingWhere).toEqual({ status: { in: ["PENDING", "SENDING"] }, attempts: { gt: 0 } });
    const page = readFileSync("app/admin/notifications/log/page.tsx", "utf8");
    expect(page).toContain('data-testid="failed-retrying"');
    expect(page).toContain("prisma.notificationOutbox.count({ where: retryingWhere })");
    expect(page).toContain("border-red-300 bg-red-50");
  });
});
