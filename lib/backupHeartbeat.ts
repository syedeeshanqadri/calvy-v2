// Backup monitoring. Coolify takes a daily pg_dump of the production database to Cloudflare R2 (docs/selfhost.md section 9). Coolify itself has no email
// channel, so a failed backup would go unnoticed. This module lists the bucket (read-only), and:
//   - records the newest valid backup in CronMonitor (job "backup"): lastSuccessAt = when that backup was written;
//   - is "ok" while the newest backup is under 26 hours old AND over 1 KB (an empty or truncated dump does not count), otherwise "stale";
//   - emails team@calvy.io when stale (immediately when the bucket holds no valid backup at all), at most once a day, and once when it recovers.
// It runs inside the production server (instrumentation.ts, hourly) beside the stale-cron watchdog and needs the R2_BACKUP_* env names.
import type { Prisma, PrismaClient } from "@prisma/client";
import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications/enqueue";
import { TEAM_EMAIL } from "@/lib/site";

type Db = PrismaClient | Prisma.TransactionClient;
const MIN = 60_000;
const HOUR = 60 * MIN;

export const BACKUP_JOB = "backup";
/** A newest backup older than this is stale: the schedule is daily at 02:00 UTC, so this leaves two hours of slack. */
export const BACKUP_MAX_AGE_MS = 26 * HOUR;
/** A dump smaller than this does not count (an empty pg_dump is a few hundred bytes; ours is hundreds of KB). */
export const BACKUP_MIN_BYTES = 1024;
/** At most one stale email per day while it stays stale. */
export const BACKUP_ALERT_EVERY_MS = 24 * HOUR;
/** How often the server looks at the bucket. */
export const BACKUP_CHECK_EVERY_MS = HOUR;
/** Where Coolify writes the dumps inside the bucket. */
export const BACKUP_DEFAULT_PREFIX = "data/coolify/backups/databases/";

export type BackupObject = { key: string; size: number; lastModified: Date };
export type BackupStatus = "ok" | "stale";
export type BackupConfig = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; prefix: string };

/** Names only are documented in lib/env.ts. Null when any is missing: the monitor stays off. */
export function backupConfig(env: Record<string, string | undefined> = process.env): BackupConfig | null {
  const get = (n: string) => env[n]?.trim() || "";
  const c = { endpoint: get("R2_BACKUP_ENDPOINT"), bucket: get("R2_BACKUP_BUCKET"), accessKeyId: get("R2_BACKUP_ACCESS_KEY_ID"), secretAccessKey: get("R2_BACKUP_SECRET_ACCESS_KEY") };
  if (!c.endpoint || !c.bucket || !c.accessKeyId || !c.secretAccessKey) return null;
  return { ...c, prefix: get("R2_BACKUP_PREFIX") || BACKUP_DEFAULT_PREFIX };
}

/** Pure: the newest dump (`.dmp`) over 1 KB, or null. */
export function newestValidBackup(objects: BackupObject[]): BackupObject | null {
  let best: BackupObject | null = null;
  for (const o of objects) {
    if (!o.key.endsWith(".dmp") || o.size <= BACKUP_MIN_BYTES) continue;
    if (!best || o.lastModified.getTime() > best.lastModified.getTime()) best = o;
  }
  return best;
}

/** Pure: ok when the newest valid backup is under 26 hours old. */
export function backupStatus(newestAt: Date | null | undefined, now = new Date()): BackupStatus {
  return newestAt && now.getTime() - newestAt.getTime() < BACKUP_MAX_AGE_MS ? "ok" : "stale";
}

/** Read-only listing of the bucket (ListObjectsV2 only; nothing is downloaded, written or deleted). */
export async function listBackups(cfg: BackupConfig): Promise<BackupObject[]> {
  const { S3Client, ListObjectsV2Command } = await import("@aws-sdk/client-s3");
  const client = new S3Client({ region: "auto", endpoint: cfg.endpoint, forcePathStyle: true, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } });
  const out: BackupObject[] = [];
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await client.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: cfg.prefix, ContinuationToken: token }));
    for (const o of r.Contents ?? []) if (o.Key && o.LastModified) out.push({ key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified });
    if (!r.IsTruncated || !r.NextContinuationToken) break;
    token = r.NextContinuationToken;
  }
  return out;
}

const fmt = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
const hours = (ms: number) => `${Math.round(ms / HOUR)} h`;

export type BackupTick = "ok" | "alerted" | "waiting";

/**
 * One check. `list` returns the bucket's objects (or throws when R2 cannot be reached: then the last known backup time decides, and a
 * server that has never seen a backup waits 26 hours from its own start before alerting). Emails are claimed with a conditional update,
 * so several servers send one.
 */
export async function backupCheckTick(db: PrismaClient, list: () => Promise<BackupObject[]>, bootAt: Date, now = new Date(), job = BACKUP_JOB): Promise<BackupTick> {
  const m = await db.cronMonitor.findUnique({ where: { job }, select: { lastSuccessAt: true, lastAlertAt: true, alertingSince: true } });
  let listed = true;
  let newest: BackupObject | null = null;
  try {
    newest = newestValidBackup(await list());
  } catch (err) {
    listed = false;
    logger.error("[backup-monitor] could not list the backup bucket", { err });
  }

  if (newest && newest.lastModified.getTime() !== m?.lastSuccessAt?.getTime()) {
    await db.cronMonitor.upsert({ where: { job }, create: { job, lastSuccessAt: newest.lastModified }, update: { lastSuccessAt: newest.lastModified } });
  }
  const last = newest?.lastModified ?? (listed ? null : m?.lastSuccessAt ?? null);
  // Listed fine but nothing valid in the bucket: stale now. Could not list and never saw one: wait 26 h from boot.
  const since = last ?? (listed ? new Date(0) : bootAt);
  const stale = backupStatus(since, now) === "stale";

  if (!stale) {
    if (!m?.alertingSince) return "ok";
    const cleared = await db.cronMonitor.updateMany({ where: { job, alertingSince: m.alertingSince }, data: { alertingSince: null, lastAlertAt: null } });
    if (cleared.count !== 1) return "ok";
    try {
      await notify({
        event: "platform.alert", audience: "PLATFORM", subjectId: `backup-recovered-${job}`, version: String(m.alertingSince.getTime()), recipient: TEAM_EMAIL, template: "form_notification",
        payload: {
          title: "Recovered: the database backup is current again",
          fields: { "Newest backup": last ? fmt(last) : "unknown", "Stale since": fmt(m.alertingSince) },
          at: now.toUTCString(),
        },
      });
    } catch (err) {
      logger.error("[backup-monitor] recovery email not queued", { err });
    }
    return "ok";
  }

  if (m?.lastAlertAt && now.getTime() - m.lastAlertAt.getTime() < BACKUP_ALERT_EVERY_MS) return "waiting";
  if (!m) await db.cronMonitor.upsert({ where: { job }, create: { job }, update: {} });
  const claimed = await db.cronMonitor.updateMany({
    where: { job, OR: [{ lastAlertAt: null }, { lastAlertAt: { lte: new Date(now.getTime() - BACKUP_ALERT_EVERY_MS) } }] },
    data: { lastAlertAt: now, alertingSince: m?.alertingSince ?? now },
  });
  if (claimed.count !== 1) return "waiting";
  logger.error("[backup-monitor] backup is stale: alert emailed", { newest: last?.toISOString() ?? null, listed });
  try {
    await notify({
      event: "platform.alert", audience: "PLATFORM", subjectId: `backup-stale-${job}`, version: String(now.getTime()), recipient: TEAM_EMAIL, template: "form_notification",
      payload: {
        title: last ? `Backup stale: the newest database backup is ${hours(now.getTime() - last.getTime())} old` : "Backup stale: no valid database backup found",
        fields: {
          "Newest valid backup": last ? fmt(last) : listed ? "none in the bucket" : "unknown (the bucket could not be read)",
          "Rule": "The newest dump must be under 26 hours old and over 1 KB. The schedule is daily at 02:00 UTC.",
          "Check": "Coolify → calvy-prod-db → Backups (executions and errors), and the R2 bucket calvy-db-backups.",
          "Next": "This email repeats at most once a day while it stays stale; you get one email when it recovers.",
        },
        at: now.toUTCString(),
      },
    });
  } catch (err) {
    logger.error("[backup-monitor] stale alert not queued", { err });
  }
  return "alerted";
}

/** For Admin → Overview. `monitored` is false until the first check has run (no row yet, e.g. on staging or before the first hourly tick). */
export async function backupOverview(db: Db, now = new Date()) {
  const m = await db.cronMonitor.findUnique({ where: { job: BACKUP_JOB }, select: { lastSuccessAt: true, alertingSince: true } });
  if (!m) return { monitored: false as const, status: "stale" as BackupStatus, lastAt: null as Date | null, alertingSince: null as Date | null };
  return { monitored: true as const, status: backupStatus(m.lastSuccessAt, now), lastAt: m.lastSuccessAt, alertingSince: m.alertingSince };
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Started once per server from instrumentation.ts (production with CRON_ENABLED and R2_BACKUP_* set). First check 2 minutes after start, then hourly; never throws. */
export function startBackupMonitor(db: PrismaClient, cfg: BackupConfig, bootAt = new Date(), everyMs = BACKUP_CHECK_EVERY_MS, firstMs = 2 * MIN): void {
  if (timer) return;
  const run = () => backupCheckTick(db, () => listBackups(cfg), bootAt).catch((err) => logger.error("[backup-monitor] check failed", { err }));
  const first = setTimeout(run, firstMs);
  first.unref?.();
  timer = setInterval(run, everyMs);
  timer.unref?.();
}
