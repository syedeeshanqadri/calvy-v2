// Runs once when the Next.js server starts.
export async function register() {
  // Error tracking (server and edge). Disabled unless SENTRY_DSN is set.
  if (process.env.SENTRY_DSN) {
    const Sentry = await import("@sentry/nextjs");
    Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 0, sendDefaultPii: false });
  }

  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // Appointments are stored as UTC instants and converted in each business's own
  // timezone, so any server timezone is correct. A non-UTC process is still worth a
  // note: logs and any code using server-local Date methods will not read as UTC.
  const serverTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (serverTz !== "UTC" && serverTz !== "Etc/UTC") {
    console.warn(`[time] server timezone is ${serverTz}, not UTC. Bookings are unaffected (stored as UTC), but running with TZ=UTC is recommended.`);
  }

  // One line so it is obvious which mode this server is in (limits and gates apply only when ON).
  const { isPlanEnforcementOn } = await import("@/lib/flags");
  console.warn(`[plans] PLAN_ENFORCEMENT is ${isPlanEnforcementOn() ? "ON: plan limits and feature gates apply" : "OFF: every business has every feature and no limits"}`);

  // Payment configuration (lib/payments/envGuard.ts): strict CASHFREE_ENV, keys that match the mode, and live keys only on https://calvy.io.
  // A bad configuration stops the server here, with the reason, instead of quietly running in the wrong mode.
  const { paymentEnvError } = await import("@/lib/payments/envGuard");
  const paymentError = paymentEnvError();
  if (paymentError) {
    console.error(paymentError);
    throw new Error(paymentError);
  }

  const { checkEnv, disabledServices, missingStorageEnv, emailSenderWarning } = await import("@/lib/env");
  const { missingRequired } = checkEnv();

  // Names only, never values.
  for (const service of disabledServices()) {
    console.warn(`[env] ${service} disabled (missing configuration)`);
  }

  const senderWarning = emailSenderWarning();
  if (senderWarning) console.warn(senderWarning);

  const missingStorage = missingStorageEnv();
  if (missingStorage.length > 0) {
    console.warn(`[env] uploads will fail: no image storage is configured (Vercel Blob is the default; or set STORAGE_DRIVER=s3 with S3_*). Missing: ${missingStorage.join(", ")}`);
  }

  // Stale-cron watchdog (lib/cronHeartbeat.ts): only where crons run (production with CRON_ENABLED, so never Vercel staging, dev or CI).
  const { startCronWatchdog, watchdogEnabled } = await import("@/lib/cronHeartbeat");
  if (watchdogEnabled()) {
    const { prisma } = await import("@/lib/prisma");
    startCronWatchdog(prisma);
    console.warn("[cron] stale-cron watchdog on (checks every minute)");
  }

  // Database backup monitor (lib/backupHeartbeat.ts): same places as the watchdog, and only when the R2_BACKUP_* names are set.
  const { backupConfig, startBackupMonitor } = await import("@/lib/backupHeartbeat");
  if (watchdogEnabled()) {
    const cfg = backupConfig();
    if (cfg) {
      const { prisma } = await import("@/lib/prisma");
      startBackupMonitor(prisma, cfg);
      console.warn("[backup] backup monitor on (checks the R2 bucket hourly, alerts when the newest backup is over 26 h old)");
    } else {
      console.warn("[backup] backup monitor off: R2_BACKUP_* not set");
    }
  }

  if (missingRequired.length > 0 && process.env.NODE_ENV === "production") {
    const msg = `[env] missing required environment variables: ${missingRequired.join(", ")}`;
    console.error(msg);
    throw new Error(msg);
  }
}
