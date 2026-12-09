// Backup monitoring (lib/backupHeartbeat.ts): newest dump over 1 KB and under 26 h old = ok; otherwise one email a day and one recovery email;
// the admin tile; the config and wiring (names only, read-only listing).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/notifications/enqueue", () => ({ notify }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { BACKUP_ALERT_EVERY_MS, BACKUP_MAX_AGE_MS, backupCheckTick, backupConfig, backupOverview, backupStatus, newestValidBackup, type BackupObject } from "@/lib/backupHeartbeat";
import { BackupTile } from "@/components/admin/BackupTile";

const H = 3_600_000;
const T0 = new Date("2026-12-10T02:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const dump = (when: Date, size = 267_881, key = `data/coolify/backups/databases/x/pg-dump-calvy-${when.getTime()}.dmp`): BackupObject => ({ key, size, lastModified: when });

type Mon = { job: string; lastSuccessAt: Date | null; lastAlertAt: Date | null; alertingSince: Date | null };
const same = (a: Date | null | undefined, b: Date | null | undefined) => (a ?? null)?.getTime() === (b ?? null)?.getTime();
function fakeDb(initial?: Partial<Mon>) {
  const state = { mon: initial ? ({ job: "backup", lastSuccessAt: null, lastAlertAt: null, alertingSince: null, ...initial } as Mon) : null };
  return {
    state,
    cronMonitor: {
      findUnique: vi.fn(async () => (state.mon ? { ...state.mon } : null)),
      upsert: vi.fn(async ({ create, update }: { create: Partial<Mon>; update: Partial<Mon> }) => {
        state.mon = state.mon ? { ...state.mon, ...update } : ({ job: "backup", lastSuccessAt: null, lastAlertAt: null, alertingSince: null, ...create } as Mon);
        return state.mon;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { alertingSince?: Date; OR?: { lastAlertAt: null | { lte: Date } }[] }; data: Partial<Mon> }) => {
        const m = state.mon;
        if (!m) return { count: 0 };
        if ("alertingSince" in where && !same(m.alertingSince, where.alertingSince)) return { count: 0 };
        if (where.OR && !where.OR.some((c) => (c.lastAlertAt === null ? m.lastAlertAt === null : m.lastAlertAt !== null && m.lastAlertAt <= c.lastAlertAt.lte))) return { count: 0 };
        state.mon = { ...m, ...data };
        return { count: 1 };
      }),
    },
  };
}
const titles = () => notify.mock.calls.map((c) => c[0].payload.title as string);
beforeEach(() => notify.mockReset());

describe("what counts as a good backup", () => {
  it("newest .dmp over 1 KB; tiny, non-dump and older files are ignored", () => {
    const objs = [dump(at(-30 * H)), dump(at(-6 * H), 900), dump(at(-3 * H), 5000, "data/x/readme.txt"), dump(at(-2 * H))];
    expect(newestValidBackup(objs)?.lastModified).toEqual(at(-2 * H));
    expect(newestValidBackup([dump(at(-1 * H), 1024)])).toBeNull(); // exactly 1 KB is not over 1 KB
    expect(newestValidBackup([])).toBeNull();
  });
  it("ok under 26 hours, stale from 26 hours or when there is none", () => {
    expect(backupStatus(at(-25 * H - 59 * 60_000), T0)).toBe("ok");
    expect(backupStatus(at(-26 * H), T0)).toBe("stale");
    expect(backupStatus(null, T0)).toBe("stale");
    expect(BACKUP_MAX_AGE_MS).toBe(26 * H);
  });
});

describe("the check", () => {
  it("fresh backup: ok, records its time, no email", async () => {
    const db = fakeDb();
    expect(await backupCheckTick(db as never, async () => [dump(at(-3 * H))], at(-9 * H), T0)).toBe("ok");
    expect(db.state.mon?.lastSuccessAt).toEqual(at(-3 * H));
    expect(notify).not.toHaveBeenCalled();
  });
  it("a missed night: stale 26 h after the last backup, then one email a day (not hourly); the next good backup sends exactly one recovery email", async () => {
    const db = fakeDb();
    const list = vi.fn(async () => [dump(at(0))]);
    const results: string[] = [];
    for (let t = H; t <= 80 * H; t += H) results.push(await backupCheckTick(db as never, list, at(-9 * H), at(t)));
    expect(results.slice(0, 25).every((r) => r === "ok")).toBe(true); // up to 25 h
    expect(results[25]).toBe("alerted"); // 26 h
    expect(titles()).toHaveLength(3); // 26 h, 50 h, 74 h: day by day
    expect(titles()[0]).toBe("Backup stale: the newest database backup is 26 h old");
    expect(notify.mock.calls[0][0]).toMatchObject({ recipient: "team@calvy.io", audience: "PLATFORM", template: "form_notification" });
    const gaps = notify.mock.calls.map((c) => Number(c[0].version));
    expect(gaps[1] - gaps[0]).toBe(BACKUP_ALERT_EVERY_MS);

    list.mockResolvedValue([dump(at(0)), dump(at(81 * H))]);
    await backupCheckTick(db as never, list, at(-9 * H), at(82 * H));
    await backupCheckTick(db as never, list, at(-9 * H), at(83 * H));
    expect(titles().slice(3)).toEqual(["Recovered: the database backup is current again"]);
    for (let t = 84; t <= 100; t++) await backupCheckTick(db as never, list, at(-9 * H), at(t * H));
    expect(titles()).toHaveLength(4);
  });
  it("an empty bucket alerts at once; a truncated dump does not count", async () => {
    const a = fakeDb();
    expect(await backupCheckTick(a as never, async () => [], at(-1 * H), T0)).toBe("alerted");
    expect(titles()[0]).toBe("Backup stale: no valid database backup found");
    notify.mockReset();
    const b = fakeDb();
    expect(await backupCheckTick(b as never, async () => [dump(at(-1 * H), 300)], at(-1 * H), T0)).toBe("alerted");
  });
  it("R2 unreachable: the last known backup decides; a server that never saw one waits 26 h from its start", async () => {
    const down = async () => { throw new Error("boom"); };
    const known = fakeDb({ lastSuccessAt: at(-20 * H) });
    expect(await backupCheckTick(known as never, down, at(-1 * H), T0)).toBe("ok");
    expect(await backupCheckTick(known as never, down, at(-1 * H), at(7 * H))).toBe("alerted"); // 27 h since that backup
    expect(titles()[0]).toBe("Backup stale: the newest database backup is 27 h old");
    notify.mockReset();
    const fresh = fakeDb();
    expect(await backupCheckTick(fresh as never, down, T0, at(25 * H))).toBe("ok");
    expect(await backupCheckTick(fresh as never, down, T0, at(27 * H))).toBe("alerted");
    expect(notify.mock.calls[0][0].payload.fields["Newest valid backup"]).toMatch(/could not be read/);
  });
  it("two servers checking at the same moment send one email", async () => {
    const db = fakeDb();
    const r = await Promise.all([backupCheckTick(db as never, async () => [], T0, T0), backupCheckTick(db as never, async () => [], T0, T0)]);
    expect(r.filter((x) => x === "alerted")).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it("an email that cannot be queued never throws out of the check", async () => {
    notify.mockRejectedValueOnce(new Error("queue down"));
    await expect(backupCheckTick(fakeDb() as never, async () => [], T0, T0)).resolves.toBe("alerted");
  });
});

describe("admin tile and wiring", () => {
  it("overview: not monitored until the first check; then ok or stale with the last time", async () => {
    expect((await backupOverview(fakeDb() as never, T0)).monitored).toBe(false);
    expect(await backupOverview(fakeDb({ lastSuccessAt: at(-3 * H) }) as never, T0)).toMatchObject({ monitored: true, status: "ok", lastAt: at(-3 * H) });
    expect(await backupOverview(fakeDb({ lastSuccessAt: at(-30 * H) }) as never, T0)).toMatchObject({ monitored: true, status: "stale" });
  });
  it("tile: green ok with the time, a red alert when stale, a quiet note before the first check", () => {
    const ok = renderToStaticMarkup(createElement(BackupTile, { monitored: true, status: "ok", lastAt: at(-3 * H), now: T0 }));
    expect(ok).toMatch(/Backup:.*ok/); expect(ok).toContain("2026-12-09 23:00 UTC"); expect(ok).not.toContain("backup-stale");
    const stale = renderToStaticMarkup(createElement(BackupTile, { monitored: true, status: "stale", lastAt: at(-30 * H), now: T0 }));
    expect(stale).toContain('data-testid="backup-stale"'); expect(stale).toContain("Backup stale"); expect(stale).toContain("last at 2026-12-08 20:00 UTC");
    expect(renderToStaticMarkup(createElement(BackupTile, { monitored: false, status: "stale", lastAt: null, now: T0 }))).toContain("Not checked yet");
    expect(readFileSync("app/admin/page.tsx", "utf8")).toMatch(/<BackupTile /);
  });
  it("config needs all four R2_BACKUP_* names; the monitor starts only where the cron watchdog does", () => {
    const all = { R2_BACKUP_ENDPOINT: "https://x.r2.cloudflarestorage.com", R2_BACKUP_BUCKET: "b", R2_BACKUP_ACCESS_KEY_ID: "k", R2_BACKUP_SECRET_ACCESS_KEY: "s" };
    expect(backupConfig(all)).toMatchObject({ bucket: "b", prefix: "data/coolify/backups/databases/" });
    expect(backupConfig({ ...all, R2_BACKUP_PREFIX: "p/" })?.prefix).toBe("p/");
    for (const k of Object.keys(all)) expect(backupConfig({ ...all, [k]: "  " })).toBeNull();
    expect(readFileSync("instrumentation.ts", "utf8")).toMatch(/if \(watchdogEnabled\(\)\) \{\s*const cfg = backupConfig\(\);[\s\S]*startBackupMonitor\(prisma, cfg\)/);
  });
  it("the monitor only lists the bucket: no write, delete or download command is used", () => {
    const src = readFileSync("lib/backupHeartbeat.ts", "utf8");
    expect(src).toContain("ListObjectsV2Command");
    expect(src).not.toMatch(/PutObject|DeleteObject|GetObject|CopyObject/);
  });
});
