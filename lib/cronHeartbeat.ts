// Cron monitoring. Each successful notifications-cron run records a heartbeat (CronRun row + CronMonitor.lastSuccessAt). /api/health reports
// "cron": "ok" | "stale" (stale = no successful run in 10 minutes). A watchdog inside the production server (instrumentation.ts, every minute)
// emails team@calvy.io when the cron has been stale for more than 10 more minutes, at most once an hour while it stays stale; the next
// successful run sends one recovery email. The watchdog does not depend on the cron (or on Coolify's scheduler) to notice that it stopped.
import type { Prisma, PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications/enqueue";
import { TEAM_EMAIL } from "@/lib/site";

type Db = PrismaClient | Prisma.TransactionClient;
const MIN = 60_000;

export const NOTIFICATIONS_JOB = "notifications";
/** No successful run for this long = stale. */
export const STALE_MS = 10 * MIN;
/** Alert once it has been stale for more than 10 minutes, i.e. 20 minutes after the last success. */
export const ALERT_AFTER_MS = STALE_MS + 10 * MIN;
/** At most one stale alert per hour while it stays stale. */
export const ALERT_EVERY_MS = 60 * MIN;
/** CronRun rows are kept this long. */
export const KEEP_RUNS_MS = 7 * 24 * 60 * MIN;

export type CronStatus = "ok" | "stale";

/** Pure: ok when the last successful run is under 10 minutes old. */
export function cronStatus(lastSuccessAt: Date | null | undefined, now = new Date()): CronStatus {
  return lastSuccessAt && now.getTime() - lastSuccessAt.getTime() < STALE_MS ? "ok" : "stale";
}

/**
 * Pure: should the watchdog send a stale alert now? `since` is the last success, or when this server started if there has never been one
 * (so a fresh server does not alert before the cron had a chance to run).
 */
export function staleAlertDue(m: { lastSuccessAt: Date | null; lastAlertAt: Date | null } | null, bootAt: Date, now = new Date()): boolean {
  const since = m?.lastSuccessAt ?? bootAt;
  if (now.getTime() - since.getTime() <= ALERT_AFTER_MS) return false;
  return !m?.lastAlertAt || now.getTime() - m.lastAlertAt.getTime() >= ALERT_EVERY_MS;
}

const fmt = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
const minutes = (ms: number) => `${Math.round(ms / MIN)} min`;

/** The numbers worth keeping from a cron reply: everything except `ok`. Counts only (the route never returns personal data). */
export function cronCounts(reply: Record<string, unknown>): Record<string, unknown> {
  const { ok: _ok, ...rest } = reply;
  return rest;
}

/** Record one successful run: the heartbeat, a CronRun row, old rows pruned, and one recovery email if an alert was outstanding. */
export async function recordCronRun(db: PrismaClient, job: string, startedAt: Date, counts: Record<string, unknown>, now = new Date()): Promise<{ recovered: boolean }> {
  await db.cronRun.create({ data: { job, startedAt, finishedAt: now, durationMs: Math.max(0, now.getTime() - startedAt.getTime()), counts: counts as Prisma.InputJsonValue } });
  const before = await db.cronMonitor.findUnique({ where: { job }, select: { lastSuccessAt: true, alertingSince: true } });
  await db.cronMonitor.upsert({ where: { job }, create: { job, lastSuccessAt: now }, update: { lastSuccessAt: now } });
  await db.cronRun.deleteMany({ where: { job, finishedAt: { lt: new Date(now.getTime() - KEEP_RUNS_MS) } } });

  if (!before?.alertingSince) return { recovered: false };
  // Clear the alert conditionally, so two runs (or two containers) send one recovery email between them.
  const cleared = await db.cronMonitor.updateMany({ where: { job, alertingSince: before.alertingSince }, data: { alertingSince: null, lastAlertAt: null } });
  if (cleared.count !== 1) return { recovered: false };
  try {
    await notify({
      event: "platform.alert", audience: "PLATFORM", subjectId: `cron-recovered-${job}`, version: String(before.alertingSince.getTime()), recipient: TEAM_EMAIL, template: "form_notification",
      payload: {
        title: `Recovered: the ${job} cron is running again`,
        fields: { "Last success before the outage": before.lastSuccessAt ? fmt(before.lastSuccessAt) : "none recorded", "Running again since": fmt(now), "Down for about": before.lastSuccessAt ? minutes(now.getTime() - before.lastSuccessAt.getTime()) : "unknown" },
        at: now.toUTCString(),
      },
    });
  } catch (err) {
    logger.error("[cron-heartbeat] recovery email not queued", { err, job });
  }
  return { recovered: true };
}

/** One watchdog check: email the team if the cron is stale (claimed with a conditional update, so several servers send one email). */
export async function cronWatchdogTick(db: PrismaClient, bootAt: Date, now = new Date(), job = NOTIFICATIONS_JOB): Promise<"alerted" | "ok" | "waiting"> {
  const m = await db.cronMonitor.findUnique({ where: { job }, select: { lastSuccessAt: true, lastAlertAt: true, alertingSince: true } });
  if (cronStatus(m?.lastSuccessAt ?? null, now) === "ok") return "ok";
  if (!staleAlertDue(m, bootAt, now)) return "waiting";
  if (!m) await db.cronMonitor.upsert({ where: { job }, create: { job }, update: {} });
  const claimed = await db.cronMonitor.updateMany({
    where: { job, lastSuccessAt: m?.lastSuccessAt ?? null, OR: [{ lastAlertAt: null }, { lastAlertAt: { lte: new Date(now.getTime() - ALERT_EVERY_MS) } }] },
    data: { lastAlertAt: now, alertingSince: m?.alertingSince ?? now },
  });
  if (claimed.count !== 1) return "waiting";
  const last = m?.lastSuccessAt ?? null;
  logger.error("[cron-heartbeat] cron is stale: alert emailed", { job, lastSuccessAt: last?.toISOString() ?? null });
  try {
    await notify({
      event: "platform.alert", audience: "PLATFORM", subjectId: `cron-stale-${job}`, version: String(now.getTime()), recipient: TEAM_EMAIL, template: "form_notification",
      payload: {
        title: `Cron stale: the ${job} cron has not run successfully for ${last ? minutes(now.getTime() - last.getTime()) : "a while"}`,
        fields: {
          "Last successful run": last ? fmt(last) : "none recorded",
          "Effect": "Reminders, the email/WhatsApp retry queue, daily summaries and the verification expiry are not running.",
          "Check": "Coolify → calvy-v2 → Scheduled Tasks → notifications-cron (runs and errors), and Admin → Overview.",
          "Next": "This email repeats at most once an hour while it stays stale; you get one email when it recovers.",
        },
        at: now.toUTCString(),
      },
    });
  } catch (err) {
    logger.error("[cron-heartbeat] stale alert not queued", { err, job });
  }
  return "alerted";
}

/** For /api/health: "ok" or "stale", nothing else. */
export async function cronHealth(db: Db, now = new Date()): Promise<CronStatus> {
  const m = await db.cronMonitor.findUnique({ where: { job: NOTIFICATIONS_JOB }, select: { lastSuccessAt: true } });
  return cronStatus(m?.lastSuccessAt ?? null, now);
}

/** For Admin → Overview: last success, status and the last 20 runs. */
export async function cronOverview(db: Db, now = new Date()) {
  const [m, runs] = await Promise.all([
    db.cronMonitor.findUnique({ where: { job: NOTIFICATIONS_JOB }, select: { lastSuccessAt: true, alertingSince: true, lastAlertAt: true } }),
    db.cronRun.findMany({ where: { job: NOTIFICATIONS_JOB }, orderBy: { finishedAt: "desc" }, take: 20, select: { id: true, startedAt: true, finishedAt: true, durationMs: true, counts: true } }),
  ]);
  return { status: cronStatus(m?.lastSuccessAt ?? null, now), lastSuccessAt: m?.lastSuccessAt ?? null, alertingSince: m?.alertingSince ?? null, runs };
}

/** Only where crons run (production, CRON_ENABLED; never Vercel staging, never dev or CI) does the watchdog start. */
export function watchdogEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== "production") return false;
  const v = env.CRON_ENABLED?.trim().toLowerCase();
  return v === "true" || v === "1";
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Started once per server from instrumentation.ts. Ticks every minute; never throws. */
export function startCronWatchdog(db: PrismaClient, bootAt = new Date(), everyMs = MIN): void {
  if (timer) return;
  timer = setInterval(() => {
    cronWatchdogTick(db, bootAt).catch((err) => logger.error("[cron-heartbeat] watchdog tick failed", { err }));
  }, everyMs);
  timer.unref?.();
}
